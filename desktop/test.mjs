import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron as electron } from 'playwright';
import { popupBounds } from './position.cjs';
import { dev, productName as name } from './channel.cjs';

assert.deepEqual(popupBounds({ x: -40, y: 1040, width: 20, height: 20 },
    { x: -1920, y: 0, width: 1920, height: 1040 }, 400), { x: -320, y: 634, width: 320, height: 400 });
assert.deepEqual(popupBounds({ x: 0, y: 0, width: 16, height: 20 },
    { x: 0, y: 24, width: 800, height: 500 }, 600), { x: 0, y: 24, width: 320, height: 500 });

const folder = resolve(process.env.DESKTOP_PACKAGE_DIR || 'dist-desktop', name + '-' + process.platform + '-' + process.arch);
const executablePath = join(folder, process.platform === 'win32' ? name + '.exe' :
    process.platform === 'darwin' ? name + '.app/Contents/MacOS/' + name : name);
const profile = await mkdtemp(join(tmpdir(), 'garden-desktop-test-'));
const errors = [];
const profileArg = '--user-data-dir=' + profile;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const shots = process.env.SCREENSHOTS;
if (shots) await mkdir(shots, { recursive: true });
let instance;
async function launch(quick = false) {
    instance = await electron.launch({ executablePath, env, args: quick ? [profileArg, '--quick-add'] : [profileArg] });
    const context = instance.context();
    context.setDefaultTimeout(12000);
    context.on('weberror', err => errors.push(err.error().message));
    const view = async file => {
        const url = 'garden://app/' + file;
        const pages = instance.windows();
        const page = pages.find(p => p.url() === url) ?? await Promise.any(pages.map(async p => {
            await p.waitForURL(url);
            return p;
        }));
        await page.waitForFunction(() => window.garden?.view && !!document.querySelector('.garden-plant-wrapper'));
        return page;
    };
    await instance.firstWindow();
    if (!quick && instance.windows().length < 2) await instance.waitForEvent('window', { timeout: 12000 });
    await instance.evaluate(async ({ app }) => { await app.whenReady(); });
    assert.equal(await instance.evaluate(({ app }) => app.getName()), name);
    // macOS resolves /var into /private/var when Electron opens the profile.
    const userData = await instance.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(await realpath(userData), await realpath(profile));
    const garden = quick ? null : await view('newtab.html');
    const popup = await view('popup.html');
    assert.equal(await popup.evaluate(() => window.gardenDesktop.dev), dev);
    return { garden, popup, view };
}
async function trayClick() {
    await instance.evaluate(({ app }) => {
        const load = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/main.cjs');
        const tray = load('./main.cjs').getTray();
        if (tray.isDestroyed()) throw new Error('Tray unavailable');
        tray.emit('click');
    });
}
const task = 'Collect new seed samples';
try {
    const { garden, popup } = await launch();
    const field = popup.getByRole('textbox', { name: 'New task' });
    assert.equal(await garden.evaluate(() => typeof window.require), 'undefined');
    assert.equal(await garden.evaluate(() => fetch('/../main.cjs').then(r => r.status)), 404);
    // Intercept the request before it leaves the app. No account or email is created.
    let otp, exchange;
    await garden.route('**/auth/v1/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/auth/v1/otp' && request.method() === 'POST') {
            const { email, code_challenge } = request.postDataJSON();
            otp = { email, redirect: url.searchParams.get('redirect_to'), challenge: code_challenge };
            await route.fulfill({ json: {} });
        } else if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
            const { auth_code, code_verifier } = request.postDataJSON();
            exchange = { code: auth_code, challenge: createHash('sha256').update(code_verifier).digest('base64url') };
            await route.fulfill({ status: 400, json: { msg: 'Expired test code' } });
        } else await route.abort();
    });
    await garden.locator('.auth-pill').click();
    await garden.locator('.garden-menu-label:text-is("Sign in")').click();
    await garden.getByRole('button', { name: 'Email me a link instead' }).click();
    await garden.getByPlaceholder('you@example.com').fill('garden-test@example.invalid');
    await garden.getByRole('button', { name: 'Send link' }).click();
    const code = garden.getByPlaceholder('Desktop code');
    await code.waitFor();
    assert.equal(otp.email, 'garden-test@example.invalid');
    assert.equal(otp.redirect, dev ? 'https://dev.cells.garden/desktop/return/' : 'https://cells.garden/desktop/return/');
    assert.match(otp.challenge, /^[\w-]{43}$/);
    await code.fill('https://example.invalid');
    await code.press('Enter');
    await garden.getByText('Paste the full desktop code from your browser.').waitFor();
    assert.equal(exchange, undefined);
    const example = '55555555-5555-4444-8111-222222222222';
    await code.fill(example);
    await code.press('Enter');
    await garden.getByText(/Start sign-in again on this device/).waitFor();
    assert.deepEqual(exchange, { code: example, challenge: otp.challenge });
    await code.press('Escape');
    await garden.locator('.modal').waitFor({ state: 'hidden' });
    if (shots) await garden.screenshot({ path: join(shots, 'windows-garden.png') });
    const mainWindow = await instance.browserWindow(garden);
    await mainWindow.evaluate(win => win.close());
    assert.equal(await mainWindow.evaluate(win => win.isVisible()), false);
    await trayClick();
    await field.fill(task);
    await popup.waitForFunction(() => innerHeight === 400);
    await popup.getByLabel('Task layer').selectOption('stem');
    if (shots) await popup.screenshot({ path: join(shots, 'windows-widget.png') });
    await field.press('Enter');
    await garden.locator('[data-array="stem"] .garden-item').filter({ hasText: task }).first().waitFor({ state: 'attached' });
    await popup.getByLabel('Show Kanban').click();
    await popup.waitForFunction(() => innerHeight === 600);
    await popup.locator('.popup-kanban-body').getByText(task, { exact: true }).waitFor();
    if (shots) await popup.screenshot({ path: join(shots, 'windows-kanban.png') });
    await field.fill('Resume after restart');
    await popup.getByLabel('Open full garden').click();
    await garden.waitForFunction(() => document.visibilityState === 'visible');
    await instance.close();
    const reopened = await launch();
    await trayClick();
    assert.equal(await reopened.popup.getByLabel('New task').inputValue(), 'Resume after restart');
    assert.equal(await reopened.garden.getByText(task, { exact: true }).count(), 1);
    const compact = await instance.browserWindow(reopened.popup);
    assert.equal(await compact.evaluate(win => win.isVisible()), true);
    await reopened.popup.getByLabel('Task layer').focus();
    // The popup is hidden by the keydown handler. Send the keystroke through
    // Electron so waiting for a renderer input acknowledgement cannot race it.
    await compact.evaluate(win => {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    });
    await compact.evaluate(win => {
        if (!win.isVisible()) return;
        return new Promise((resolve, reject) => {
            win.once('hide', resolve);
            setTimeout(() => reject(new Error('Escape did not hide the popup')), 2000);
        });
    });
    assert.equal(await compact.evaluate(win => win.isVisible()), false);
    if (process.platform === 'win32') {
        // The Windows taskbar invokes the installed executable with this switch.
        // Check a second invocation and a cold start against the same test profile.
        await promisify(execFile)(executablePath, [profileArg, '--quick-add'], { env, windowsHide: true, timeout: 15000 });
        await reopened.popup.waitForFunction(() => document.visibilityState === 'visible');
        await reopened.popup.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'New task');
        assert.equal(await compact.evaluate(win => win.isVisible()), true);
        assert.equal(instance.windows().length, 2);
        await instance.close();
        const quick = await launch(true);
        assert.equal(instance.windows().length, 1, 'widget launch does not open a second garden window');
        assert.equal(await quick.popup.getByLabel('New task').inputValue(), 'Resume after restart');
        await quick.popup.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'New task');
        // Opening the garden hides the widget immediately. As with Escape,
        // verify the button is actionable, then send the click through Electron
        // so the test never waits on the hidden renderer to acknowledge it.
        const open = quick.popup.getByLabel('Open full garden');
        await open.click({ trial: true });
        const point = await open.evaluate(button => {
            const rect = button.getBoundingClientRect();
            return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
        });
        const widget = await instance.browserWindow(quick.popup);
        const opening = instance.waitForEvent('window', { timeout: 12000 });
        await widget.evaluate((win, at) => {
            const click = { ...at, button: 'left', clickCount: 1 };
            win.webContents.sendInputEvent({ type: 'mouseDown', ...click });
            win.webContents.sendInputEvent({ type: 'mouseUp', ...click });
        }, point);
        await opening;
        assert.equal(await widget.evaluate(win => win.isVisible()), false);
        const full = await quick.view('newtab.html');
        await full.getByText(task, { exact: true }).first().waitFor();
        console.log('Windows taskbar passed. Quick add resumes a draft on both warm and cold starts.');
    }
    assert.deepEqual(errors, []);
    console.log('Packaged desktop passed: tray, capture, shared board, draft, restart, window sizing, isolation and Escape.');
} finally {
    await instance?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
