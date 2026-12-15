import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import { testConnection, source } from './notion-test-server.mjs';

const shots = process.env.SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

test('sign-in, isolated page reads, rejected writes, renewal and revocation', async t => {
    const { settings, events, rows, close } = await testConnection();
    t.after(close);
    const origin = settings.origin;
    const url = origin + '/api/notion/';
    let cookie = '';
    async function request(path, data, headers = {}) {
        const response = await fetch(url + path, {
            redirect: 'manual', method: data ? 'POST' : 'GET',
            headers: { origin, cookie, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(data),
        });
        assert.match(response.headers.get('cache-control'), /no-store/);
        const text = await response.text();
        for (const hidden of ['private-error-detail', 'test-access', 'test-renew', 'private-unmapped-column', settings.secret, settings.key]) {
            assert(!text.includes(hidden), 'No service credentials or unrequested properties in the response');
        }
        const set = response.headers.getSetCookie().map(line => {
            assert(!line.includes('test-access') && !line.includes('test-renew'));
            assert.match(line, /^__Host-.+; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
            return line.split(';')[0];
        });
        return { status: response.status, location: response.headers.get('location'), data: text && JSON.parse(text), set };
    }
    const start = await request('start');
    assert.equal(start.status, 303);
    const signIn = new URL(start.location);
    assert.equal(signIn.origin + signIn.pathname, 'https://api.notion.com/v1/oauth/authorize');
    assert.equal(signIn.searchParams.get('redirect_uri'), url + 'callback');
    assert.equal(signIn.searchParams.get('owner'), 'user');
    const state = signIn.searchParams.get('state');
    assert(state.length > 32);
    cookie = start.set[0];
    assert.match((await request('callback?code=approved&state=wrong')).location, /expired$/);
    assert.match((await request('callback?error=access_denied&state=' + state)).location, /cancelled$/);
    assert.equal(events.grants, 0);
    const fresh = await request('start');
    cookie = fresh.set[0];
    const callback = await request('callback?code=approved&state=' + new URL(fresh.location).searchParams.get('state'));
    assert.equal(events.grants, 1);
    assert.equal(callback.location, '/notion/?result=connected');
    cookie = callback.set.find(line => line.startsWith('__Host-garden-notion='));
    assert(cookie);
    assert.equal((await request('session', {})).data.connected, true);
    assert.equal((await request('session', {}, { cookie: cookie.slice(0, -6) + 'broken' })).data.connected, false);
    assert.equal((await request('session', {}, { origin: 'https://example.test' })).status, 403);
    assert.equal((await request('session', {}, { origin: 'null' })).status, 403);
    assert.equal((await request('sources')).status, 405);
    assert.equal((await request('pages', { text: 'a'.repeat(4100) })).status, 413);
    assert.equal((await request('sources', {})).data.sources.length, 2);
    assert.equal((await request('fields', { source })).status, 404);
    const selection = { source };
    const selected = await request('select', selection);
    assert.deepEqual(Object.keys(selected.data.binding).sort(), ['database', 'id', 'name']);
    assert.equal(selected.data.binding.name, 'Windowsill herbs');
    cookie = selected.set[0];
    const query = { ...selection, limit: 100 };
    assert.equal((await request('pages', { ...query, limit: 1000 })).status, 400);
    assert.equal((await request('pages', { ...query, source: rows[0].id })).status, 409);
    const list = (await request('pages', query)).data;
    assert.equal(list.pages.length, 6);
    assert.equal(list.pages[0].title, 'Basil');
    assert.deepEqual(Object.keys(list.pages[0]).sort(), ['id', 'title']);
    assert.equal((await request('done', { ...selection, id: rows[0].id, done: false })).status, 404);
    assert.equal(events.writes, 0);
    const properties = rows[0].properties;
    rows[0].properties = { Plant: { type: 'title', id: 'title', title: [] } };
    assert.equal((await request('pages', query)).data.pages[0].title, 'Untitled page');
    rows[0].properties = { Plant: properties.Name };
    assert.equal((await request('pages', query)).data.pages[0].title, 'Basil');
    rows[0].properties = properties;
    rows[0].parent.data_source_id = rows[1].id;
    assert.equal((await request('pages', query)).status, 409);
    rows[0].parent.data_source_id = source;
    events.deny = true;
    assert.equal((await request('pages', query)).status, 403);
    events.deny = false;
    events.expire = true;
    const renewed = await request('pages', query);
    assert.equal(renewed.status, 200);
    assert.equal(events.refreshes, 1);
    cookie = renewed.set[0];
    assert.equal((await request('pages', { ...query, limit: 3 })).data.hasMore, true);
    assert.equal((await request('disconnect', {})).data.connected, false);
    assert.equal(events.revocations, 1);
    cookie = '';
    assert.equal((await request('pages', query)).status, 401);
    settings.secret = undefined;
    assert.equal((await request('session', {})).status, 503);
});

async function checkSample(page) {
    const sample = page.locator('.garden-part[data-item-id="garden-demo-5"]');
    await sample.waitFor();
    assert.equal(await page.locator('.garden-part[role=link], .garden-part[title], .garden-part[tabindex]').count(), 0);
    await sample.tap();
    assert.equal(await page.locator('.garden-messages :visible').count(), 0, 'sample taps keep the garden clear');
    assert.equal(page.context().pages().length, 1, 'sample cells have no Notion destination');
}

test('mobile WebKit can start the Notion connection without disclosing the page URL', async t => {
    const { settings, close, events } = await testConnection();
    t.after(close);
    const browser = await webkit.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    const session = page.waitForResponse(settings.origin + '/api/notion/session');
    await page.goto(settings.origin + '/notion/?result=connected');
    const response = await session;
    assert.equal(response.status(), 200);
    const headers = await response.request().allHeaders();
    assert.equal(headers.origin, settings.origin);
    assert.equal(headers.referer, settings.origin + '/');
    const connect = page.getByRole('link', { name: 'Connect Notion' });
    await connect.waitFor();
    assert.equal(await connect.getAttribute('href'), '/api/notion/start');
    await checkSample(page);
    assert.equal(await page.locator('input[type=checkbox], #task-list, #task-count').count(), 0);
    assert.equal(events.writes, 0);
});

test('open Notion pages from garden cells and follow edits made in Notion', { timeout: 65000 }, async t => {
    const { settings, rows, events, close } = await testConnection();
    const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    t.after(async () => { await browser.close(); await close(); });
    const origin = settings.origin;
    const page = await browser.newPage({
        viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2048 / 1440 : 1,
        colorScheme: 'dark', hasTouch: true,
    });
    const errors = [];
    page.setDefaultTimeout(7500);
    page.on('pageerror', error => errors.push(error.message));
    // Intercept the first response. The browser follows a 303 directly
    // without consulting Playwright's route handler a second time.
    await page.route(origin + '/api/notion/start', async route => {
        const response = await route.fetch({ maxRedirects: 0 });
        const approve = new URL(response.headers().location);
        assert.equal(approve.origin, 'https://api.notion.com');
        const target = new URL(origin + '/api/notion/callback');
        target.searchParams.set('state', approve.searchParams.get('state'));
        target.searchParams.set('code', 'approved');
        return route.fulfill({ response, headers: { ...response.headers(), location: target.href } });
    });
    const shot = async name => {
        if (!shots) return;
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(shots, 'notion-' + name + '.png'), fullPage: true });
    };
    const settle = async () => {
        await page.locator('.garden-seed-part').first().waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const checkHidden = async () => {
        const visible = await page.locator('#root [hidden], nav [hidden], #notice:empty').evaluateAll(elements =>
            elements.filter(el => getComputedStyle(el).display !== 'none').map(el => el.id || el.className));
        assert.deepEqual(visible, [], 'hidden controls must stay out of the layout');
    };
    await page.goto(origin + '/notion/');
    await page.locator('#connect').waitFor();
    await settle();
    await checkHidden();
    await checkSample(page);
    await shot('sample');
    assert.equal(events.writes, 0);
    await page.locator('#connect').click();
    await page.locator('#source option[value="' + source + '"]').waitFor({ state: 'attached' });
    assert.equal(page.url(), origin + '/notion/');
    assert.equal(await page.locator('#setup-title').innerText(), 'Choose a garden');
    assert.doesNotMatch(await page.locator('body').innerText(), /task|checkbox|completion/i);
    assert.equal(await page.locator('#setup select').count(), 1);
    await page.locator('#source').selectOption({ label: 'Reading list' });
    assert(await page.locator('#open').isEnabled(), 'a database needs only its title property');
    await page.locator('#source').selectOption(source);
    await checkHidden();
    await shot('choose');
    await page.locator('#open').click();
    const cell = page.getByRole('link', { name: 'Parsley' });
    await cell.waitFor();
    assert.equal(await page.locator('input[type=checkbox], #task-list, #task-count').count(), 0);
    assert.equal(await page.locator('#garden-source').innerText(), 'Windowsill herbs');
    assert.equal(await page.evaluate(() => document.cookie), '');
    await settle();
    await checkHidden();
    await shot('connected');
    const opened = [];
    await page.context().route('https://app.notion.com/**', async route => {
        opened.push(route.request().url());
        await route.fulfill({ contentType: 'text/html', body: '<title>Original page</title>' });
    });
    const checkPage = async action => {
        const popup = page.context().waitForEvent('page', { timeout: 8000 });
        await action();
        const original = await popup;
        await original.waitForLoadState();
        assert.equal(opened.at(-1), 'https://app.notion.com/p/' + rows[4].id.replaceAll('-', ''));
        await original.close();
    };
    await checkPage(() => cell.press('Enter'));
    rows[4].properties.Name.title[0].plain_text = 'Flat-leaf parsley';
    await page.reload();
    await page.locator('.garden-stem-part[data-item-id="' + rows[4].id + '"]').waitFor();
    await settle();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('html[data-display-mode=light]').waitFor();
    await settle();
    await checkHidden();
    await shot('mobile');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal(await page.locator('.garden-scene').evaluate(el => el.clientHeight), 844);
    await checkPage(() => page.getByRole('link', { name: 'Flat-leaf parsley' }).tap());
    const seedX = async () => {
        const seed = await page.locator('.garden-seed-part').first().boundingBox();
        return seed.x + seed.width / 2;
    };
    const middle = await seedX();
    assert(Math.abs(middle - 195) < 3, 'a narrower viewport keeps the same plant in view');
    const before = await page.locator('.garden-world').elementHandle();
    rows[0].properties.Name.title[0].plain_text = 'Sweet basil';
    await page.locator('.garden-options summary').click();
    await page.locator('#refresh').click();
    await page.waitForFunction(old => !old.isConnected, before);
    await before.dispose();
    await settle();
    const after = await seedX();
    assert(Math.abs(after - middle) < 3, 'refresh after resizing shifted the plant from ' + middle + ' to ' + after);
    await page.getByRole('link', { name: 'Sweet basil' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Basil', exact: true }).count(), 0);
    assert.equal(events.writes, 0);
    await page.locator('.garden-options summary').click();
    await page.locator('#disconnect').click();
    await page.locator('#confirm button[value=disconnect]').click();
    await page.locator('#connect').waitFor();
    await checkHidden();
    assert.equal(events.revocations, 1);
    assert.equal(await page.locator('#garden-source').innerText(), 'Sample garden');
    await checkSample(page);
    assert.deepEqual(errors, []);
});
