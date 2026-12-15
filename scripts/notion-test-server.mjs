// Serve the built connection on loopback. Only the outgoing Notion API is
// replaced. The OAuth exchange, encrypted cookies and serving code are real.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { handle } from '../notion/connection/server.mjs';

export const source = '10101010-0000-4000-8000-000000000001';
const second = '10101010-0000-4000-8000-000000000002';
const db = '10101010-0000-4000-8000-000000000003';
export const box = '%3AxDN';
const texts = plain_text => [{ plain_text }];
const fixture = JSON.parse(readFileSync(new URL('../notion/fixtures/worker_tasks.json', import.meta.url)));
const options = [
    { object: 'data_source', id: source, title: texts('Windowsill herbs') },
    { object: 'data_source', id: second, title: texts('Reading list') },
];
const directory = new URL('../dist/notion/', import.meta.url);
const assets = new Map(['index.html', 'privacy/index.html', 'terms/index.html', 'guide.css',
    ...readdirSync(new URL('assets/', directory)).map(file => 'assets/' + file),
].map(path => ['/notion/' + path.replace(/index\.html$/, ''), new URL(path, directory)]));

export async function testConnection() {
    const rows = fixture.rows.map((row, i) => ({
        object: 'page', id: '20202020-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
        last_edited_time: '2026-01-01T00:00:00Z', parent: { data_source_id: source, database_id: db },
        properties: {
            Name: { type: 'title', id: 'title', title: texts(row.title) },
            Finished: { type: 'checkbox', id: box, checkbox: row.done },
            Extra: { type: 'rich_text', rich_text: texts('private-unmapped-column') },
        },
    }));
    const events = { grants: 0, refreshes: 0, revocations: 0, reads: 0, writes: 0, deny: false, expire: false, errors: [] };
    const settings = {
        key: randomBytes(32).toString('hex'), client: 'sample', secret: randomBytes(24).toString('hex'),
        async fetcher(target, init) {
            try {
                const url = new URL(target);
                assert.equal(url.origin, 'https://api.notion.com');
                assert.equal(init.redirect, 'error');
                assert.equal(init.headers['Notion-Version'], '2026-12-01');
                const path = url.pathname;
                const body = init.body && JSON.parse(init.body);
                if (path.startsWith('/v1/oauth/')) {
                    assert(init.headers.Authorization === 'Basic ' + Buffer.from('sample:' + settings.secret).toString('base64'));
                    assert.equal(init.method, 'POST');
                    if (path === '/v1/oauth/revoke') {
                        events.revocations++;
                        return new Response(null, { status: 204 });
                    }
                    assert.equal(path, '/v1/oauth/token');
                    if (body.grant_type === 'refresh_token') {
                        assert.equal(body.refresh_token, 'test-renew');
                        events.refreshes++;
                        events.expire = false;
                    } else {
                        assert.deepEqual(body, { grant_type: 'authorization_code', code: 'approved', redirect_uri: settings.origin + '/api/notion/callback' });
                        events.grants++;
                    }
                    return Response.json({ access_token: 'test-access', refresh_token: 'test-renew' });
                }
                assert.equal(init.headers.Authorization, 'Bearer test-access');
                if (events.expire) return new Response(null, { status: 401 });
                if (events.deny) return Response.json({ message: 'private-error-detail' }, { status: 403 });
                if (path === '/v1/search') {
                    assert.deepEqual(body.filter, { property: 'object', value: 'data_source' });
                    return Response.json({ results: options, has_more: false });
                }
                if (path.startsWith('/v1/data_sources/') && init.method === 'GET') {
                    const item = options.find(source => path.endsWith(source.id));
                    if (!item) return new Response(null, { status: 404 });
                    const properties = { Name: { id: 'title', type: 'title', name: 'Name' } };
                    if (item.id === source) {
                        properties.Finished = { name: 'Finished', type: 'checkbox', id: box };
                        properties.Urgent = { name: 'Urgent', type: 'checkbox', id: 'second' };
                    }
                    return Response.json({ ...item, parent: { database_id: db }, properties });
                }
                if (path === '/v1/data_sources/' + source + '/query') {
                    assert.equal(init.method, 'POST');
                    assert.deepEqual(url.searchParams.getAll('filter_properties'), ['title', box]);
                    const offset = Number(body.start_cursor || 0);
                    const end = offset + body.page_size;
                    events.reading = true;
                    events.reads++;
                    return Response.json({ results: rows.slice(offset, end), has_more: rows.length > end, next_cursor: String(end) });
                }
                const row = rows.find(row => path === '/v1/pages/' + row.id);
                assert(row);
                if (init.method === 'GET') assert.deepEqual(url.searchParams.getAll('filter_properties'), [box]);
                else {
                    assert.equal(init.method, 'PATCH');
                    const done = body.properties[box].checkbox;
                    assert.equal(typeof done, 'boolean');
                    assert.deepEqual(body, { properties: { [box]: { checkbox: done } } });
                    row.properties.Finished.checkbox = done;
                    events.writes++;
                }
                return Response.json(row);
            } catch (error) {
                events.errors.push(error);
                throw error;
            }
        },
    };
    const server = createServer((req, res) => {
        if (req.url.startsWith('/api/notion/')) return handle(req, res, settings);
        const file = assets.get(new URL(req.url, settings.origin).pathname);
        if (!file) return res.writeHead(404).end();
        const type = { css: 'text/css', html: 'text/html', js: 'text/javascript', png: 'image/png' }[file.pathname.split('.').pop()];
        res.writeHead(200, { 'Content-Type': type || 'application/octet-stream' }).end(readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    settings.origin = 'http://127.0.0.1:' + server.address().port;
    return {
        settings, rows, events,
        async close() {
            await new Promise(resolve => server.close(resolve));
            assert.deepEqual(events.errors, []);
        },
    };
}
