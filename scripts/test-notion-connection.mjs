import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import { testConnection, testStore, source } from './notion-test-server.mjs';
import { gardenPositions } from '../notion/connection/placement.mjs';
import notion from '../api/notion/[action].js';

const shots = process.env.SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

test('only the dev preview on its registered host can reach the connection', async () => {
    const original = process.env;
    try {
        for (const [mode, branch, host] of [
            ['production', 'dev', 'dev.cells.garden'],
            ['preview', 'main', 'dev.cells.garden'],
            ['preview', 'dev', 'cells.garden'],
        ]) {
            process.env = { VERCEL_ENV: mode, VERCEL_GIT_COMMIT_REF: branch };
            let status;
            await notion({ headers: { host } }, {
                writeHead(code) { status = code; return { end() {} }; },
            });
            assert.equal(status, 404);
        }
    } finally {
        process.env = original;
    }
});

test('slots survive cold starts, partial reads, deletion and restoration without storing page IDs', async () => {
    const storage = testStore();
    const service = () => gardenPositions('test-blob', 'layout-test-key', storage);
    const ids = Array.from({ length: 999 }, (_, i) => 'example-page-' + i);
    const first = service();
    assert.deepEqual(await first(source, []), []);
    assert.equal(storage.writes, 0);
    assert.deepEqual(await first(source, ids.slice(0, 100)), Array.from({ length: 100 }, (_, i) => i));
    assert.deepEqual(await first(source, [ids[70], ids[12]]), [70, 12]);
    assert.equal(storage.reads, 1, 'a repeated read can reuse an already committed slot');
    assert.deepEqual(await service()(source, [ids[2], ids[0]]), [2, 0]);
    assert.equal(storage.writes, 1, 'an unchanged view on another device needs no write');
    const more = await service()(source, ids);
    assert.equal(more.at(-1), 998);
    assert.deepEqual(await first(source, [ids[998], 'new-page', ids[40]]), [998, 999, 40]);
    assert.deepEqual(await service()(source, [ids[1], ids[998], 'new-page']), [1, 998, 999]);
    assert.deepEqual(await service()('another-source', [ids[1]]), [0]);
    const records = [...storage.files.entries()];
    assert.equal(records.length, 2);
    const stored = JSON.stringify(records);
    for (const hidden of [source, 'test-blob', 'layout-test-key', 'example-page', 'new-page', 'another-source']) {
        assert(!stored.includes(hidden));
    }
    const digests = records.map(([, file]) => JSON.parse(file.body));
    assert.notEqual(digests[0][1], digests[1][0], 'the same page cannot be tracked across two databases');
});

test('simultaneous first opens and additions preserve both writers and converge on the same spots', async () => {
    const storage = testStore();
    const service = () => gardenPositions('test-blob', 'layout-test-key', storage);
    const phone = service(), laptop = service();
    const [left, right] = await Promise.all([
        phone(source, ['one', 'two']), laptop(source, ['two', 'one', 'three']),
    ]);
    assert.deepEqual(left, right.slice(0, 2).reverse());
    const [a, b] = await Promise.all([
        phone(source, ['two', 'four']), laptop(source, ['five', 'four', 'three']),
    ]);
    assert.equal(a[1], b[1]);
    const all = await service()(source, ['one', 'two', 'three', 'four', 'five']);
    assert.deepEqual(all, [left[0], left[1], right[2], a[1], b[0]]);
    assert.equal(new Set(all).size, 5);
    assert(storage.conflicts >= 2, 'the test exercised both create and update collisions');
});

test('storage errors never replace a saved layout with a reordered garden', async () => {
    const storage = testStore();
    const service = () => gardenPositions('test-blob', 'layout-test-key', storage);
    await service()(source, ['a']);
    const file = [...storage.files.values()][0];
    file.body = '["bad"]';
    await assert.rejects(service()(source, ['b']), { status: 503, message: 'placement' });
    assert.equal(file.body, '["bad"]');
    assert.equal(storage.writes, 1);
    await assert.rejects(gardenPositions('', '', storage)(source, ['a']), { status: 503 });
    storage.files.clear();
    storage.put = async () => { throw new Error('private-error-detail'); };
    await assert.rejects(service()(source, ['a']), { status: 503, message: 'placement' });
});

test('sign-in, isolated page reads, rejected writes, renewal and revocation', async t => {
    const { settings, events, rows, storage, close } = await testConnection();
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
    events.deny = true;
    assert.equal((await request('pages', query)).status, 403);
    events.deny = false;
    rows.push(structuredClone(rows[0]));
    assert.equal((await request('pages', query)).status, 409);
    rows.pop();
    assert.equal(storage.reads + storage.writes, 0, 'only a valid, authorised page set can reach storage');
    const list = (await request('pages', query)).data;
    assert.equal(list.pages.length, 6);
    assert.equal(list.pages[0].title, 'Basil');
    assert.deepEqual(Object.keys(list.pages[0]).sort(), ['id', 'slot', 'title']);
    assert.deepEqual(list.pages.map(p => p.slot), [0, 1, 2, 3, 4, 5]);
    assert.equal(storage.writes, 1);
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

async function mockConsent(page, origin) {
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
}

test('page locations and species survive a new sign-in, browser and server instance', { timeout: 65000 }, async t => {
    const phone = await testConnection();
    const desktop = await testConnection({ storage: phone.storage, key: phone.settings.key });
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); await phone.close(); await desktop.close(); });
    const errors = [];
    async function signIn(server, mobile) {
        const page = await browser.newPage({
            viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
            isMobile: mobile, hasTouch: mobile, colorScheme: 'dark',
        });
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(10000);
        const { origin } = server.settings;
        await mockConsent(page, origin);
        await page.goto(origin + '/notion/');
        await page.locator('#connect').click();
        await page.locator('#source').selectOption({ value: source });
        await page.locator('#open').click();
        return page;
    }
    const add = (n, name) => {
        const next = structuredClone(phone.rows[0]);
        next.id = '20202020-0000-4000-8000-' + String(n).padStart(12, '0');
        next.properties.Name.title[0].plain_text = name;
        return next;
    };
    async function snapshot(page, count) {
        await page.waitForFunction(count => {
            const cells = document.querySelectorAll('.garden-part[role=link]');
            return cells.length === count && [...cells].every(el => el.offsetHeight > 0);
        }, count);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        return page.locator('.garden-part[role=link]').evaluateAll(list =>
            Object.fromEntries(list.map(el => [el.dataset.itemId, {
                plant: el.closest('.garden-plant-wrapper').dataset.projectId,
                layer: el.classList.contains('garden-stem-part') ? 'stem' : 'mineral',
                level: el.style.top, image: el.style.backgroundImage, flip: el.dataset.flipped === 'true',
            }])));
    }
    const compare = (a, b) => {
        for (const id of Object.keys(a)) assert.deepEqual(b[id], a[id], 'Stable location and sprite for ' + id);
    };
    async function refresh(page) {
        const before = await page.locator('.garden-world').elementHandle();
        await page.locator('.garden-options summary').click();
        await page.locator('#refresh').click();
        await page.waitForFunction(el => !el.isConnected, before);
        await before.dispose();
    }
    const handset = await signIn(phone, true);
    const start = await snapshot(handset, 6);
    const seedX = async () => {
        const box = await handset.locator('.garden-seed-part').first().boundingBox();
        return box.x + box.width / 2;
    };
    const x = await seedX();
    for (let n = 7; n <= 10; n++) phone.rows.push(add(n, 'Herb ' + n));
    await refresh(handset);
    const ten = await snapshot(handset, 10);
    compare(start, ten);
    assert(Math.abs(await seedX() - x) <= 1, 'adding leaves must not move the plant');
    const extra = add(11, 'Aloe');
    phone.rows.unshift(extra);
    await refresh(handset);
    const eleven = await snapshot(handset, 11);
    compare(ten, eleven);
    assert.equal(eleven[extra.id].plant, 'group_1');
    const both = await handset.locator('.garden-seed-part').evaluateAll(seeds =>
        seeds.every(seed => seed.getBoundingClientRect().left > 0 && seed.getBoundingClientRect().right < innerWidth));
    assert(both, 'both plants should be visible when the new one fits beside the first');
    if (shots) await handset.screenshot({ path: join(shots, 'stable-growth.png') });
    const removed = phone.rows.splice(1, 2);
    extra.properties.Name.title[0].plain_text = 'Zebra aloe';
    phone.rows.reverse();
    await refresh(handset);
    const remaining = await snapshot(handset, 9);
    compare(remaining, eleven);
    for (const row of removed) assert(!(row.id in remaining));
    await handset.reload();
    compare(remaining, await snapshot(handset, 9));
    await handset.context().close();

    desktop.rows.splice(0, desktop.rows.length, ...structuredClone(phone.rows).reverse());
    const laptop = await signIn(desktop, false);
    compare(remaining, await snapshot(laptop, 9));
    await laptop.getByRole('link', { name: 'Zebra aloe' }).waitFor();
    assert.equal(phone.storage.writes, 3, 'a new session reuses the saved placements');
    desktop.rows.unshift(...removed);
    for (let n = 12; n <= 110; n++) desktop.rows.push(add(n, 'Herb ' + n));
    await refresh(laptop);
    compare(eleven, await snapshot(laptop, 100));
    await laptop.locator('#garden-more').click();
    const all = await snapshot(laptop, 110);
    compare(eleven, all);
    assert.equal(new Set(Object.values(all).map(p => p.plant)).size, 11);
    const shapes = await laptop.locator('.garden-plant-wrapper').evaluateAll(plants =>
        plants.map(el => Array.from(el.querySelectorAll('.garden-stem-part'), part => part.style.backgroundImage).join('|')));
    assert.equal(new Set(shapes).size, 11, 'each plant has a distinct species before the cycle repeats');
    if (shots) await laptop.screenshot({ path: join(shots, 'garden-species.png') });
    assert.equal(phone.events.grants, 1);
    assert.equal(desktop.events.grants, 1);
    assert.equal(phone.events.writes + desktop.events.writes, 0);
    for (const [path, { body }] of phone.storage.files) {
        assert(!(path + body).includes('Aloe'));
        for (const row of desktop.rows) assert(!(path + body).includes(row.id));
    }
    assert.deepEqual(errors, []);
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
    await mockConsent(page, origin);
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
