import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron as electron } from 'playwright';
import { popupBounds } from './position.cjs';

assert.deepEqual(popupBounds({ x: -40, y: 1040, width: 20, height: 20 },
    { x: -1920, y: 0, width: 1920, height: 1040 }, 400), { x: -320, y: 634, width: 320, height: 400 });
assert.deepEqual(popupBounds({ x: 0, y: 0, width: 16, height: 20 },
    { x: 0, y: 24, width: 800, height: 500 }, 600), { x: 0, y: 24, width: 320, height: 500 });

const name = 'cells.garden';
const folder = resolve('dist-desktop', name + '-' + process.platform + '-' + process.arch);
const executablePath = join(folder, process.platform === 'win32' ? name + '.exe' :
    process.platform === 'darwin' ? name + '.app/Contents/MacOS/' + name : name);
const profile = await mkdtemp(join(tmpdir(), 'garden-desktop-test-'));
const errors = [];
let instance;
async function launch() {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    instance = await electron.launch({ executablePath, env, args: ['--user-data-dir=' + profile] });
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
    if (instance.windows().length < 2) await instance.waitForEvent('window', { timeout: 12000 });
    await instance.evaluate(async ({ app }) => { await app.whenReady(); });
    const garden = await view('newtab.html');
    const popup = await view('popup.html');
    return { garden, popup };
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
    assert.equal(otp.redirect, 'https://cells.garden/desktop/return/');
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
    const mainWindow = await instance.browserWindow(garden);
    await mainWindow.evaluate(win => win.close());
    assert.equal(await mainWindow.evaluate(win => win.isVisible()), false);
    await trayClick();
    await field.fill(task);
    await popup.waitForFunction(() => innerHeight === 400);
    await popup.getByLabel('Task layer').selectOption('stem');
    await field.press('Enter');
    await garden.locator('[data-array="stem"] .garden-item').filter({ hasText: task }).first().waitFor({ state: 'attached' });
    await popup.getByLabel('Show Kanban').click();
    await popup.waitForFunction(() => innerHeight === 600);
    await popup.locator('.popup-kanban-body').getByText(task, { exact: true }).waitFor();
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
    await reopened.popup.getByLabel('New task').press('Escape');
    await compact.evaluate(win => {
        if (!win.isVisible()) return;
        return new Promise((resolve, reject) => {
            win.once('hide', resolve);
            setTimeout(() => reject(new Error('Escape did not hide the popup')), 2000);
        });
    });
    assert.equal(await compact.evaluate(win => win.isVisible()), false);
    assert.deepEqual(errors, []);
    console.log('Packaged desktop passed: tray, capture, shared board, draft, restart, window sizing, isolation and Escape.');
} finally {
    await instance?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
