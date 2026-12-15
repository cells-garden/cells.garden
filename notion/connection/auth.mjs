// Only the server exchanges authorization codes. Neither API credentials
// nor task content belong in a URL, browser storage or a diagnostic.
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

export const API = 'https://api.notion.com/v1/';
const version = '2026-12-01';
const sessionName = '__Host-garden-notion';
const stateName = sessionName + '-auth';
const week = 7 * 24 * 60 * 60;
const random = () => randomBytes(32).toString('base64url');

export class Problem extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
    }
}

export function same(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const left = Buffer.from(a), right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
}

// Authenticate the cookie name as well as the payload. A login nonce cannot
// be replayed as a session, and expiry is checked even if the cookie is copied.
function cookies(request, response, key) {
    const output = new Map();
    function write(name, value, expires) {
        let data = '';
        if (value) {
            const iv = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm', key, iv);
            cipher.setAAD(Buffer.from(name));
            const clear = JSON.stringify({ value, expires });
            data = Buffer.concat([iv, cipher.update(clear, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
            if (data.length > 3900) throw new Problem(502, 'session');
        }
        const ttl = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
        output.set(name, name + '=' + data + '; Path=/; Max-Age=' + ttl + '; Secure; HttpOnly; SameSite=Lax');
        response.setHeader('Set-Cookie', [...output.values()]);
    }
    function read(name) {
        const entry = request.headers.cookie?.split(/;\s*/).find(part => part.startsWith(name + '='));
        if (!entry || entry.length > 4096) return null;
        try {
            const raw = Buffer.from(entry.slice(name.length + 1), 'base64url');
            const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
            cipher.setAAD(Buffer.from(name));
            cipher.setAuthTag(raw.subarray(-16));
            const json = Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()]);
            const box = JSON.parse(json.toString('utf8'));
            return box.expires > Date.now() ? box.value : null;
        } catch {
            return null;
        }
    }
    return { read, write };
}

export function authorization(req, res, settings) {
    const { origin, client, secret, key, fetcher = fetch } = settings;
    const jar = cookies(req, res, Buffer.from(key, 'hex'));
    const session = jar.read(sessionName);
    const redirect = origin + '/api/notion/callback';
    const basic = 'Basic ' + Buffer.from(client + ':' + secret).toString('base64');
    const clear = () => jar.write(sessionName, null, 0);
    const save = () => jar.write(sessionName, session, session.until);

    async function send(path, method, auth, data) {
        const response = await fetcher(API + path, {
            method, redirect: 'error', signal: AbortSignal.timeout(12000),
            headers: { Authorization: auth, 'Notion-Version': version, 'Content-Type': 'application/json' },
            body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (response.status === 401) throw new Problem(401, 'expired');
        if (response.status === 403 || response.status === 404) throw new Problem(403, 'access');
        if (response.status === 429) throw new Problem(429, 'retry');
        if (!response.ok) throw new Problem(502, 'notion');
        return path === 'oauth/revoke' ? null : response.json();
    }

    async function tokens(data) {
        const result = await send('oauth/token', 'POST', basic, data);
        if (!result.access_token || typeof result.access_token !== 'string') throw new Problem(401, 'expired');
        return { access: result.access_token, refresh: result.refresh_token };
    }

    return {
        session, save,
        start() {
            const state = random();
            jar.write(stateName, state, Date.now() + 10 * 60_000);
            const params = new URLSearchParams({ client_id: client, redirect_uri: redirect, response_type: 'code', owner: 'user', state });
            return API + 'oauth/authorize?' + params;
        },
        async finish(params) {
            if (!same(jar.read(stateName), params.get('state'))) return 'expired';
            jar.write(stateName, null, 0);
            if (params.get('error') === 'access_denied') return 'cancelled';
            const code = params.get('code');
            if (!code || code.length > 1024 || params.has('error')) return 'failed';
            const pair = await tokens({ grant_type: 'authorization_code', code, redirect_uri: redirect });
            const until = Date.now() + week * 1000;
            jar.write(sessionName, { ...pair, id: random(), until }, until);
            return 'connected';
        },
        async request(method, path, body) {
            const attempt = () => send(path, method, 'Bearer ' + session.access, body);
            try {
                return await attempt();
            } catch (error) {
                if (error.status !== 401 || !session.refresh) throw error;
                const pair = await tokens({ grant_type: 'refresh_token', refresh_token: session.refresh });
                session.access = pair.access;
                session.refresh = pair.refresh;
                save();
                return attempt();
            }
        },
        async disconnect() {
            if (session) {
                try {
                    await send('oauth/revoke', 'POST', basic, { token: session.access });
                } catch (error) {
                    if (error.status !== 401) throw error;
                }
            }
            clear();
            jar.write(stateName, null, 0);
        },
    };
}
