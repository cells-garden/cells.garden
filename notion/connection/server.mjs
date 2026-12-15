import { authorization, Problem } from './auth.mjs';
import { gardenRequest } from './pages.mjs';

async function input(req, origin) {
    if (req.method !== 'POST') throw new Problem(405, 'method');
    if (req.headers.origin !== origin || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        throw new Problem(403, 'origin');
    }
    const max = 4096;
    if (Number(req.headers['content-length']) > max) throw new Problem(413, 'large');
    try {
        // Vercel may have parsed the body already. The local tests use the Node stream.
        let data = req.body;
        if (data === undefined) {
            data = '';
            req.setEncoding('utf8');
            for await (const chunk of req) {
                data += chunk;
                if (data.length > max) throw new Error();
            }
        }
        if (typeof data === 'string') data = JSON.parse(data);
        if (!data || typeof data !== 'object' || Array.isArray(data) || JSON.stringify(data).length > max) throw new Error();
        return data;
    } catch {
        throw new Problem(400, 'invalid');
    }
}

export async function handle(req, res, settings) {
    const { origin, client, secret, key } = settings;
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
    const redirect = location => res.writeHead(303, { Location: location }).end();
    const url = new URL(req.url, origin);
    const action = /^\/api\/notion\/([a-z]+)$/.exec(url.pathname)?.[1];
    if (!action || url.origin !== origin) return json(404, { error: 'unknown' });
    const oauth = action === 'start' || action === 'callback';
    if (!secret || !client || !/^[a-f0-9]{64}$/i.test(key ?? '')) {
        return oauth ? redirect('/notion/?result=unavailable') : json(503, { error: 'unavailable' });
    }
    try {
        const auth = authorization(req, res, settings);
        if (oauth) {
            if (req.method !== 'GET') return json(405, { error: 'method' });
            if (action === 'start') return redirect(auth.start());
            return redirect('/notion/?result=' + await auth.finish(url.searchParams));
        }
        const body = await input(req, origin);
        if (action === 'session') {
            // Previous sign-ins may also contain an obsolete property binding.
            const source = auth.session?.binding;
            const binding = source ? { id: source.id, name: source.name, database: source.database } : null;
            return json(200, { connected: Boolean(auth.session), binding });
        }
        if (action === 'disconnect') {
            await auth.disconnect();
            return json(200, { connected: false });
        }
        return json(200, await gardenRequest(action, auth, body, settings.positions));
    } catch (error) {
        // Never forward Notion errors, page data or request URLs to clients or logs.
        if (oauth) return redirect('/notion/?result=failed');
        if (error instanceof Problem) return json(error.status, { error: error.message });
        return json(502, { error: 'notion' });
    }
}
