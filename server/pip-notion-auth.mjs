import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { del, get, put } from '@vercel/blob';

export const notionEndpoint = 'https://mcp.notion.com/mcp';
const cookie = '__Host-pip-notion';
const random = () => randomBytes(32).toString('base64url');

export function notionAccounts({ origin, secret, token }, transport = fetch, storage = { get, put, del }) {
    if (!token || !secret || Buffer.from(secret, 'base64url').length !== 32) return;
    const key = Buffer.from(secret, 'base64url');
    const client_id = origin + '/pip-notion-client.json';
    const redirect_uri = origin + '/api/pip';
    const path = id => 'pip/' + createHash('sha256').update(id).digest('hex');
    const options = { access: 'private', token };

    function seal(id, data) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(Buffer.from(origin + '/' + id));
        return Buffer.concat([iv, cipher.update(JSON.stringify(data)), cipher.final(), cipher.getAuthTag()]).toString('base64url');
    }

    function open(id, value) {
        const bytes = Buffer.from(value, 'base64url');
        const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        cipher.setAAD(Buffer.from(origin + '/' + id));
        cipher.setAuthTag(bytes.subarray(-16));
        return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString());
    }

    async function read(id, signal) {
        const hit = await storage.get(path(id), { ...options, useCache: false, abortSignal: signal });
        if (!hit) return;
        return { ...open(id, await new Response(hit.stream).text()), etag: hit.blob.etag };
    }

    async function save(id, { etag, ...account }, signal) {
        const result = await storage.put(path(id), seal(id, account), {
            ...options, addRandomSuffix: false, allowOverwrite: !!etag, ifMatch: etag, abortSignal: signal,
        });
        return { ...account, etag: result.etag };
    }

    async function exchange(args, signal) {
        const response = await transport('https://mcp.notion.com/token', {
            method: 'POST', redirect: 'error', signal,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: new URLSearchParams({ client_id, resource: notionEndpoint, ...args }).toString(),
        });
        const data = await response.json();
        if (!response.ok || !data.access_token || !(data.expires_in > 0)) throw new Error('Reconnect Notion.');
        return { access: data.access_token, refresh: data.refresh_token || args.refresh_token, expires: Date.now() + data.expires_in * 1000 };
    }

    function authorize(id, returnPath) {
        const back = /^\/garden\/[a-z0-9_-]+$/i.test(returnPath) ? returnPath : '/garden/local';
        const verifier = random();
        const state = random();
        const params = new URLSearchParams({
            response_type: 'code', resource: notionEndpoint, client_id, redirect_uri, state, scope: 'default',
            code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        });
        const flow = seal('oauth', { id, verifier, state, back, until: Date.now() + 600000 });
        return Response.json({ url: 'https://mcp.notion.com/authorize?' + params }, { headers: {
            'Cache-Control': 'private, no-store',
            'Set-Cookie': cookie + '=' + flow + '; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax',
        } });
    }

    async function callback(request) {
        const query = new URL(request.url).searchParams;
        const value = request.headers.get('cookie')?.split(/;\s*/).find(v => v.startsWith(cookie + '='))?.slice(cookie.length + 1);
        let back = '/garden/local';
        let status = 'cancelled';
        try {
            const flow = open('oauth', value);
            if (flow.until < Date.now() || flow.state !== query.get('state')) throw new Error();
            back = flow.back;
            const code = query.get('code');
            if (code && !query.has('error')) {
                const signal = AbortSignal.timeout(18000);
                const current = await read(flow.id, signal);
                const grant = await exchange({ grant_type: 'authorization_code', redirect_uri, code, code_verifier: flow.verifier }, signal);
                await save(flow.id, { ...grant, etag: current?.etag }, signal);
                status = 'connected';
            }
        } catch { status = 'failed'; }
        return new Response(null, { status: 303, headers: {
            Location: origin + back + '?pip-notion=' + status, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
            'Set-Cookie': cookie + '=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax',
        } });
    }

    async function active(id, account, signal) {
        if (account.expires > Date.now() + 60000) return account;
        if (!account.refresh) throw new Error('Reconnect Notion.');
        try {
            const grant = await exchange({ grant_type: 'refresh_token', refresh_token: account.refresh }, signal);
            return await save(id, { ...account, ...grant }, signal);
        } catch {
            const fresh = await read(id, signal);
            if (fresh?.source === account.source && fresh?.expires > Date.now() + 60000) return fresh;
            throw new Error('Reconnect Notion.');
        }
    }

    async function disconnect(id, account, signal) {
        if (account) await storage.del(path(id), { token, ifMatch: account.etag, abortSignal: signal });
    }

    return { authorize, callback, read, save, active, disconnect };
}
