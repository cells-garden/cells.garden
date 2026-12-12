import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5196, watch: { ignored: ['**/*'] } } });
let browser;
try {
    await server.listen();
    browser = await chromium.launch();
    const shots = process.env.SCREENSHOTS;
    if (shots) mkdirSync(shots, { recursive: true });
    for (const width of [1240, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 844 }, hasTouch: width < 500, serviceWorkers: 'block' });
        page.setDefaultTimeout(7000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(new URL('/garden/local', server.resolvedUrls.local[0]).href);
        await page.waitForFunction(() => window.garden?.view);
        await page.evaluate(() => {
            const app = window.garden;
            window.requests = [];
            app.askPip = (request, signal) => new Promise((resolve, reject) => {
                window.requests.push({ text: request.messages.at(-1).text, resolve, signal });
                signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
            });
            app.view.flyPip = async () => true;
        });
        const composer = page.locator('.pip-composer');
        const bell = page.getByRole('button', { name: 'Notifications', exact: true });
        await bell.click();
        const panel = page.getByRole('dialog', { name: 'Notifications', exact: true });
        assert.equal(await composer.count(), 0);
        const idle = async () => {
            assert.doesNotMatch(await panel.innerText(), /queued|open pip|nothing yet|assigns you/i);
            assert.ok((await panel.boundingBox()).height <= 112);
            assert.ok(await panel.getByLabel('Queued message').isVisible());
            assert.ok(await panel.getByRole('button', { name: 'Queue', exact: true }).isDisabled());
        };
        await idle();
        assert.equal(await panel.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
        if (shots) await page.screenshot({ path: `${shots}/pip-empty-${width}.png` });
        await page.keyboard.press('Escape');
        await bell.press('Enter');
        assert.ok(await panel.evaluate(el => el.matches(':focus') && getComputedStyle(el).outlineStyle !== 'none'));
        await page.keyboard.press('Tab');
        assert.ok(await panel.getByRole('button', { name: 'Close notifications' }).evaluate(el => el.matches(':focus-visible')));
        await panel.getByLabel('Queued message').fill('Show examples');
        await panel.getByLabel('Queued message').press('Enter');
        await panel.getByRole('button', { name: 'Open Pip' }).click();
        assert.equal(await composer.locator('.pip-prompt').count(), 3);
        await page.keyboard.press('Escape');
        await bell.click();
        await idle();
        const queue = async text => {
            await panel.getByLabel('Queued message', { exact: true }).fill(text);
            await panel.getByRole('button', { name: 'Queue', exact: true }).click();
        };
        await queue('Help me reflect on this project.');
        await page.waitForFunction(() => window.requests.length === 1);
        assert.match(await panel.innerText(), /Help me reflect/);
        assert.equal(await composer.count(), 1);
        assert.equal(await page.evaluate(() => window.requests[0].signal.aborted), false);
        await queue('What should I consider next?');
        await queue('Help me review the milestones.');
        await queue('This message should be removed.');
        await panel.getByRole('button', { name: 'Remove queued message 3', exact: true }).click();
        assert.match(await panel.innerText(), /2 queued/);
        if (width < 500) {
            const session = await page.context().newCDPSession(page);
            const swipe = async (dx, dy) => {
                const row = panel.locator('.garden-pip-row').last();
                await row.scrollIntoViewIfNeeded();
                const rect = await row.boundingBox();
                const point = n => [{ x: rect.x + rect.width * .65 + dx * n, y: rect.y + rect.height / 2 + dy * n }];
                await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
                for (const n of [.25, .5, 1]) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(n) });
                await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            };
            await queue('Swipe away.');
            await swipe(-12, -56);
            assert.equal(await panel.locator('.garden-pip-row').count(), 3);
            await swipe(-100, 4);
            await panel.getByText('Swipe away.').waitFor({ state: 'detached' });
            assert.equal(await panel.locator('.garden-pip-row').count(), 2);
            await session.detach();
        }
        assert.equal(await page.evaluate(() => window.requests.length), 1);
        if (shots) await page.screenshot({ path: `${shots}/pip-queue-${width}.png` });
        await page.keyboard.press('Escape');
        await composer.waitFor({ state: 'visible' });
        await page.mouse.click(6, 280);
        await composer.waitFor({ state: 'hidden' });
        await bell.click();
        assert.match(await panel.innerText(), /2 queued/);
        assert.equal(await page.evaluate(() => window.requests[0].signal.aborted), false);
        await page.evaluate(() => window.requests[0].resolve({ reply: 'Start with one observation.', actions: [], choices: ['Show examples'] }));
        await page.waitForFunction(() => window.requests.length === 2);
        assert.equal(await page.evaluate(() => window.requests[1].text), 'What should I consider next?');
        await page.evaluate(() => window.requests[1].resolve({ reply: 'Here is a possible next step.', actions: [{ kind: 'add_task', text: 'Gather the favourite passages', index: 0 }] }));
        await panel.getByText(/Review:.*Gather the favourite passages/).waitFor();
        assert.equal(await page.evaluate(() => window.requests.length), 2);
        assert.match(await panel.innerText(), /1 queued/);
        if (shots) await page.screenshot({ path: `${shots}/pip-plan-${width}.png` });
        await panel.getByRole('button', { name: 'Open Pip' }).click();
        await panel.waitFor({ state: 'detached' });
        assert.equal(await composer.count(), 1);
        await composer.locator('.pip-suggestions button').click();
        await page.waitForFunction(() => window.requests.length === 3);
        assert.equal(await page.evaluate(() => window.requests[2].text), 'Help me review the milestones.');
        await bell.click();
        await queue('Do not send this after stopping.');
        await panel.getByRole('button', { name: 'Stop and clear queue', exact: true }).click();
        await page.waitForFunction(() => window.requests[2].signal.aborted && !window.garden.pipActivity.state.message);
        assert.deepEqual(await page.evaluate(() => window.garden.pipActivity.state.queued), []);
        assert.equal(await page.evaluate(() => window.requests.length), 3);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await composer.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => window.garden.pipActivity.state), { message: '', status: '', queued: [], planned: [], hasReply: false });
        await bell.click();
        await page.evaluate(() => {
            window.garden.view.flyPip = () => new Promise(resolve => { window.finishFlight = resolve; });
        });
        await queue('Add task Check the sketch\nAdd tag Design');
        await panel.getByText('Add tag Design', { exact: true }).waitFor();
        assert.match(await panel.innerText(), /Check the sketch/);
        await panel.getByRole('button', { name: 'Stop and clear queue' }).click();
        await page.evaluate(() => window.finishFlight(true));
        await page.waitForFunction(() => !window.garden.pipActivity.state.message);
        assert.deepEqual(await page.evaluate(() => window.garden.pipActivity.state.planned), []);
        assert.equal(await page.evaluate(() => window.garden.gardenData.some(p => p.minerals.some(t => t.content === 'Check the sketch'))), false);
        await queue('What should I draw first?');
        await page.waitForFunction(() => window.requests.length === 4);
        await queue('Private follow-up.');
        await page.evaluate(() => window.garden.preparePrivateUser('another-account'));
        await composer.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.requests[3].signal.aborted), true);
        await idle();
        assert.doesNotMatch(await panel.innerText(), /Private follow-up|draw first/);
        await page.keyboard.press('Escape');
        await page.evaluate(async core => {
            const { NotificationBell } = await import(core + 'notify-panel.ts');
            const activity = window.garden.pipActivity;
            const inbox = new NotificationBell(document.body, () => undefined, () => {}, { activity, open: () => {} });
            inbox.show({ unread: 0, list: [], canDismiss: true, watch: () => () => {} });
            inbox.el.click();
            window.testInbox = inbox;
        }, '/@fs/' + fileURLToPath(new URL('../src/core/', import.meta.url)).replaceAll('\\', '/'));
        await idle();
        await page.evaluate(() => {
            const inbox = window.testInbox;
            const list = Array.from({ length: 30 }, (_, index) => ({
                id: String(index), title: 'Assignment ' + index, body: 'Sketch the cover', createdAt: new Date().toISOString(),
            }));
            inbox.show({ unread: 30, list, canDismiss: true, watch: () => () => {} });
            window.garden.pipActivity.update({ queued: ['One more question', 'Very long '.repeat(140)], message: 'Working through the outline.' });
            inbox.el.click();
        });
        const count = panel.getByRole('heading', { name: '2 queued' });
        const before = await count.boundingBox();
        for (const selector of ['.garden-notifications', '.garden-pip-details']) {
            const bounds = await panel.locator(selector).evaluate(el => {
                el.scrollTop = el.scrollHeight;
                return { height: el.clientHeight, scroll: el.scrollTop, overflow: el.scrollWidth - el.clientWidth };
            });
            assert.ok(bounds.height >= 38 && bounds.scroll > 0 && bounds.overflow <= 1, JSON.stringify({ selector, width, bounds }));
            assert.deepEqual(await count.boundingBox(), before);
        }
        if (shots) await page.screenshot({ path: `${shots}/pip-inbox-${width}.png` });
        assert.deepEqual(errors, []);
        console.log(`${width}px: empty queue, send without chat, dismiss, resume, FIFO, review pause, remove, stop and inbox scrolling passed`);
        await page.close();
    }
} finally {
    await browser?.close();
    await server.close();
}
