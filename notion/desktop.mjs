// Local companion for a Notion task source. The browser only sees task
// titles, page IDs and checkbox values. The Notion CLI owns the sign-in.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function executable() {
    if (process.platform !== 'win32') return 'ntn';
    // The global npm command on Windows is a script. Invoke its binary
    // directly so no shell ever parses a task or an API request.
    const npm = join(process.env.APPDATA ?? '', 'npm/node_modules/ntn/bin/ntn.exe');
    return existsSync(npm) ? npm : 'ntn.exe';
}

async function notion(method, path, body, filters = []) {
    const args = ['api', '/v1/' + path, '-X', method, '--notion-version', '2026-12-01'];
    if (body) args.push('-d', JSON.stringify(body));
    for (const prop of filters) args.push('filter_properties==' + prop);
    const request = run(executable(), args, {
        windowsHide: true, timeout: 25_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8',
    });
    // Without a body, the CLI checks stdin for JSON. Signal EOF on GET too.
    request.child.stdin?.end();
    const { stdout } = await request;
    return JSON.parse(stdout);
}

class Conflict extends Error {}

export function taskSource(sourceId, api = notion) {
    if (!uuid.test(sourceId)) throw new Error('Use a hyphenated Notion data source ID.');
    const known = new Set();
    let databaseId;
    function check(page) {
        if (typeof page.id !== 'string' || !uuid.test(page.id) || page.parent?.data_source_id !== sourceId || page.in_trash || page.archived
            || page.properties?.Done?.type !== 'checkbox' || typeof page.properties.Done.checkbox !== 'boolean') {
            throw new Conflict('Task unavailable or moved.');
        }
    }

    return {
        async list(limit) {
            if (!Number.isInteger(limit) || limit < 1 || limit > 999) throw new RangeError();
            const tasks = [];
            let cursor;
            do {
                const batch = await api('POST', 'data_sources/' + sourceId + '/query', {
                    page_size: Math.min(100, limit - tasks.length),
                    sorts: [{ property: 'Task name', direction: 'ascending' }],
                    ...(cursor ? { start_cursor: cursor } : {}),
                }, ['title', 'Done']);
                for (const page of batch.results) {
                    check(page);
                    if (uuid.test(page.parent.database_id)) databaseId = page.parent.database_id;
                    const property = page.properties['Task name'];
                    if (property?.type !== 'title') throw new Conflict('Task name unavailable.');
                    const title = property.title.map(part => part.plain_text).join('').trim() || 'Untitled task';
                    tasks.push({ id: page.id, title, isComplete: page.properties.Done.checkbox });
                }
                cursor = batch.has_more && batch.next_cursor;
                if (!batch.results.length) break;
            } while (cursor && tasks.length < limit);
            known.clear();
            for (const task of tasks) known.add(task.id);
            return { tasks, hasMore: Boolean(cursor), databaseId };
        },
        async change({ id, done, previous }) {
            if (!known.has(id) || typeof done !== 'boolean' || typeof previous !== 'boolean') throw new RangeError();
            // Recheck the parent and the last known value before writing.
            const path = 'pages/' + id;
            const page = await api('GET', path);
            check(page);
            if (page.properties.Done.checkbox === done) return;
            if (page.properties.Done.checkbox !== previous) throw new Conflict('Task has changed.');
            const updated = await api('PATCH', path, { properties: { Done: { checkbox: done } } });
            check(updated);
            if (updated.properties.Done.checkbox !== done) throw new Conflict('Checkbox update was not saved.');
        },
    };
}

function files() {
    const root = new URL('./desktop/dist/', import.meta.url);
    const assets = new Map([['', ['text/html', readFileSync(new URL('index.html', root))]]]);
    for (const file of readdirSync(new URL('assets/', root))) {
        if (!/\.(css|js)$/.test(file)) continue;
        const path = 'assets/' + file;
        assets.set(path, [file.endsWith('.js') ? 'text/javascript' : 'text/css', readFileSync(new URL(path, root))]);
    }
    return assets;
}

export async function serve(source) {
    const assets = files();
    const prefix = '/' + randomBytes(24).toString('hex') + '/';
    let host;
    let lastUse = Date.now();
    const server = createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'");
        const send = (status, data = '', type = 'application/json') => {
            res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
            res.end(data);
        };
        if (req.headers.host !== host || !req.url?.startsWith(prefix)) return send(404);
        const route = req.url.slice(prefix.length);
        if (req.method === 'GET' && assets.has(route)) {
            const [type, bytes] = assets.get(route);
            return send(200, bytes, type);
        }
        if (req.method !== 'POST' || !['tasks', 'done'].includes(route)) return send(404);
        if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return send(403);
        if (!(Number(req.headers['content-length']) <= 256)) return send(413);
        try {
            let body = '';
            for await (const chunk of req) body += chunk;
            const input = JSON.parse(body);
            if (!input || typeof input !== 'object') return send(400);
            lastUse = Date.now();
            if (route === 'tasks') return send(200, JSON.stringify(await source.list(input.limit)));
            await source.change(input);
            send(200, '{}');
        } catch (error) {
            // CLI diagnostics can contain details about the workspace.
            send(error instanceof Conflict ? 409 : error instanceof SyntaxError || error instanceof RangeError ? 400 : 502);
        }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    host = '127.0.0.1:' + server.address().port;
    const idle = setInterval(() => {
        if (Date.now() - lastUse > 60 * 60 * 1000) server.close();
    }, 60_000);
    idle.unref();
    server.once('close', () => clearInterval(idle));
    return { server, url: 'http://' + host + prefix };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const args = process.argv.slice(2);
    const id = args[0] === '--data-source' && args[1];
    if (!id || !uuid.test(id)) {
        console.error('Usage: npm run notion:desktop -- --data-source <uuid> [--open]');
        process.exitCode = 1;
    } else {
        const { url } = await serve(taskSource(id));
        if (args.includes('--open')) {
            const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
            spawn(command, [url], { windowsHide: true, stdio: 'ignore' }).on('error', () => console.log(url));
        } else console.log('Open the local garden at ' + url);
    }
}
