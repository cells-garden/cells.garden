// A fresh local garden, a simulated login and an intercepted chat endpoint.
// No accounts, journals or external generation requests are needed.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 5198 } });
let browser;
try {
    await server.listen();
    browser = await chromium.launch();
    for (const width of [1240, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500, serviceWorkers: 'block' });
        page.setDefaultTimeout(10000);
        const errors = [];
        const requests = [];
        let respond;
        page.on('pageerror', e => errors.push(e.message));
        await page.route('**/api/pip', async route => {
            const req = route.request();
            requests.push({ data: req.postDataJSON(), auth: req.headers().authorization });
            await respond(route);
        });
        await page.goto(new URL('/garden/local', server.resolvedUrls.local[0]).href);
        await page.waitForFunction(() => window.garden?.view);
        await page.evaluate(async core => {
            const app = window.garden;
            if (app.account) throw new Error('Tests require an anonymous garden');
            const { pipRequest } = await import(core + 'pip-request.ts');
            const session = { user: { id: 'local-test' }, access_token: 'test-token' };
            app.askPip = pipRequest({ auth: { getSession: async () => ({ data: { session } }) } }, session.user.id);
            const projects = ['Picture book', 'Snow'].map((seed, order) => ({
                id: 'test-' + order, name: seed, seed, order, plantType: 'plant_1', standby: false, hue: 0,
                description: 'private description', tags: ['private tag'], roots: [], stem: [], flowers: [],
                minerals: [{ id: 'task-' + order, content: 'Draw Pip the crow', note: 'private metadata', isComplete: false }],
            }));
            await app.replaceGarden({ ...app.toGarden(), projects });
            const { openPip } = await import(core + 'pip.ts');
            openPip(app, app.gardenData[0]);
        }, '/@fs/' + fileURLToPath(new URL('../src/core/', import.meta.url)).replaceAll('\\', '/'));
        const dialog = page.locator('.pip-journal');
        const click = name => dialog.getByRole('button', { name, exact: true }).click();
        const draft = dialog.getByLabel('Private note');
        const field = dialog.getByLabel('Message Pip');
        const include = dialog.getByLabel('Include project');
        const log = dialog.locator('.pip-chat-log');
        const suggestion = dialog.locator('.pip-suggestions button');
        const tasks = () => page.evaluate(() => window.garden.gardenData[0].minerals.map(t => t.content));
        const send = async text => {
            await field.fill(text);
            await click('Send');
        };
        const answer = (reply, actions = []) => route => route.fulfill({ json: { reply, actions } });
        await draft.fill('private draft');
        await click('Ask Pip');
        await field.fill('Separate message.');
        await page.keyboard.press('Shift+Enter');
        assert.equal(await field.inputValue(), 'Separate message.\n');
        await page.keyboard.press('Backspace');
        await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
        await field.dispatchEvent('keydown', { key: 'Enter', repeat: true });
        await page.keyboard.press('Control+Shift+Enter');
        assert.equal(await draft.inputValue(), 'private draft');
        await page.keyboard.press('Control+Shift+Enter');
        assert.equal(await field.inputValue(), 'Separate message.');
        assert.equal(requests.length, 0);
        respond = answer('Start with a sketch.', [{ kind: 'add_task', text: 'Sketch the cover', index: 0 }]);
        await send('Help me get started.');
        await suggestion.waitFor();
        assert.deepEqual(requests[0], { auth: 'Bearer test-token', data: { messages: [{ role: 'user', text: 'Help me get started.' }] } });
        assert.deepEqual(await tasks(), ['Draw Pip the crow']);
        await suggestion.click();
        await dialog.getByText('Added the task.', { exact: true }).waitFor();
        assert.deepEqual(await tasks(), ['Sketch the cover', 'Draw Pip the crow']);
        await include.check();
        respond = answer('Ready to finish?', [{ kind: 'complete_task', text: '', index: 2 }]);
        await send('What is next?');
        await suggestion.waitFor();
        assert.equal(requests[1].data.messages.length, 3);
        assert.match(requests[1].data.messages[1].text, /Added the task/);
        assert.deepEqual(requests[1].data.project, { name: 'Picture book', tasks: ['Sketch the cover', 'Draw Pip the crow'],
            roots: [], flowers: [], finished: [] });
        assert.doesNotMatch(JSON.stringify(requests), /private/);
        if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, width + '-pip.png') });
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
        await page.evaluate(() => { window.garden.gardenData[0].minerals[1].content = 'Draw Pip in flight'; });
        await suggestion.click();
        await dialog.getByText(/task or flower changed/).waitFor();
        assert.deepEqual(await tasks(), ['Sketch the cover', 'Draw Pip in flight']);
        await include.uncheck();
        assert.equal(await log.textContent(), '');
        await click('Just listen');
        assert.equal(await draft.inputValue(), 'private draft');
        await draft.fill('');
        await click('Ask Pip');
        respond = route => route.fulfill({ status: 429, json: { error: 'unavailable' } });
        await send('Try this.');
        await dialog.getByText(/short break/).waitFor();
        assert.deepEqual(requests[2].data, { messages: [{ role: 'user', text: 'Try this.' }] });
        assert.equal(await field.inputValue(), 'Try this.');
        respond = route => route.fulfill({ status: 402, json: { error: 'unavailable' } });
        await click('Retry');
        await dialog.getByText(/out of credits/).waitFor();
        assert.equal(await field.inputValue(), 'Try this.');
        assert.deepEqual(await tasks(), ['Sketch the cover', 'Draw Pip in flight']);
        respond = answer('<b>Ready.</b>');
        await click('Retry');
        await log.getByText('<b>Ready.</b>', { exact: true }).waitFor();
        assert.equal(await log.locator('b').count(), 0);
        await click('Clear chat');
        assert.equal(await log.textContent(), '');
        const sent = requests.length;
        await send('Add task Draw a fox');
        await suggestion.waitFor();
        assert.deepEqual(await tasks(), ['Sketch the cover', 'Draw Pip in flight']);
        await suggestion.click();
        await dialog.getByText('Added the task.', { exact: true }).waitFor();
        assert.deepEqual(await tasks(), ['Draw a fox', 'Sketch the cover', 'Draw Pip in flight']);
        assert.equal(requests.length, sent);
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        respond = async route => { await pending; await answer('Too late.')(route); };
        const request = page.waitForRequest('**/api/pip');
        await send('Cancel this.');
        await request;
        assert.deepEqual(requests.at(-1).data, { messages: [{ role: 'user', text: 'Cancel this.' }] });
        if (width < 500) await click('Stop');
        else {
            await page.keyboard.press('Escape');
            await field.dispatchEvent('keydown', { key: 'Escape', repeat: true });
            assert.equal(await field.evaluate(el => !el.readOnly && document.activeElement === el), true);
        }
        release();
        assert.equal(await field.inputValue(), 'Cancel this.');
        await dialog.getByLabel('Journal project').selectOption('test-1');
        assert.equal(await field.inputValue(), '');
        assert.equal(await log.textContent(), '');
        await page.evaluate(() => window.garden.preparePrivateUser(null));
        await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(errors, []);
        await page.close();
        console.log('Pip chat passed at ' + width + 'px');
    }
} finally {
    await browser?.close();
    await server.close();
}
