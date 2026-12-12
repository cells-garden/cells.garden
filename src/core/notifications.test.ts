import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { NotificationCenter } from './notifications';

const rows = [
    { id: 'a', created_at: '2026-12-12T03:00:00+00:00', read_at: null },
    { id: 'b', created_at: '2026-12-12T02:00:00+00:00', read_at: null },
];

/** Exercise the real query builder while keeping all requests in memory. */
function inbox(fetch: typeof globalThis.fetch) {
    const client = createClient('https://example.supabase.co', 'test', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch },
    });
    return new NotificationCenter(client, 'me', () => {});
}

test('a late poll keeps a new assignment without bringing back a dismissed row', async () => {
    const requests: URLSearchParams[] = [];
    let update: Record<string, string> = {};
    let finish!: (response: Response) => void;
    const late = new Promise<Response>(resolve => { finish = resolve; });
    const center = inbox(async (input, init) => {
        requests.push(new URL(String(input)).searchParams);
        if (init?.method === 'PATCH') {
            update = JSON.parse(String(init.body)) as Record<string, string>;
            return new Response(null, { status: 204 });
        }
        return requests.length === 1 ? Response.json(rows) : late;
    });
    await center.load();
    assert.equal(center.unread, 2);
    const pending = center.load();
    assert.equal(await center.dismiss('a'), true);
    finish(Response.json([{ id: 'new', created_at: '2026-12-12T03:01:00Z', read_at: null }, ...rows]));
    await pending;
    for (const query of requests) {
        assert.equal(query.get('user_id'), 'eq.me');
        assert.equal(query.get('dismissed_at'), 'is.null');
    }
    assert.equal(requests.at(-1)?.get('id'), 'eq.a');
    assert.ok(update.dismissed_at);
    assert.equal(update.read_at, update.dismissed_at);
    assert.equal(center.unread, 2);
    assert.deepEqual(center.list.map(n => n.id), ['new', 'b']);
});

test('a late realtime insert cannot move the Clear all cutoff back', async t => {
    let cutoff: string | null = null;
    const newest = { ...rows[0], created_at: '2026-12-12T03:00:00.123456+00:00' };
    const center = inbox(async (input, init) => {
        if (init?.method !== 'PATCH') return Response.json([newest, rows[1]]);
        cutoff = new URL(String(input)).searchParams.get('created_at');
        return new Response(null, { status: 204 });
    });
    await center.load();
    let insert!: (payload: { new: typeof newest }) => void;
    t.mock.method(center['client'], 'channel', () => ({
        on(_: string, filter: { event: string }, callback: typeof insert) {
            if (filter.event === 'INSERT') insert = callback;
            return this;
        },
        subscribe() {},
    }));
    center['join']();
    insert({ new: { ...newest, id: 'late', created_at: '2026-12-12T04:00:00.12345+01:00' } });
    assert.deepEqual(center.list.map(n => n.id), ['a', 'late', 'b']);
    assert.equal(await center.dismiss(null), true);
    assert.equal(cutoff, `lte.${newest.created_at}`);
    assert.equal(center.list.length, 0);
});

test('Clear all filters older rows in a pending poll and keeps later ones', async () => {
    let finish!: (response: Response) => void;
    const late = new Promise<Response>(resolve => { finish = resolve; });
    const center = inbox(async (_, init) => {
        if (init?.method === 'PATCH') return new Response(null, { status: 204 });
        return center.available ? late : Response.json([rows[0]]);
    });
    await center.load();
    const pending = center.load();
    assert.equal(await center.dismiss(null), true);
    finish(Response.json([{ id: 'new', created_at: '2026-12-12T03:00:00.000001Z', read_at: null }, ...rows]));
    await pending;
    assert.deepEqual(center.list.map(n => n.id), ['new']);
});

test('clear all reaches older pages and leaves incoming notifications alone', async () => {
    let cleared: URLSearchParams | undefined;
    const center = inbox(async (input, init) => {
        if (init?.method !== 'PATCH') return Response.json(rows);
        cleared = new URL(String(input)).searchParams;
        // A realtime insert arrived after the recipient pressed Clear all.
        center.list = [{ ...center.list[0], id: 'new', createdAt: '2026-12-12T03:01:00Z' }, ...center.list];
        return new Response(null, { status: 204 });
    });
    await center.load();
    assert.equal(await center.dismiss(null), true);
    assert.equal(cleared?.get('user_id'), 'eq.me');
    assert.equal(cleared?.get('id'), null);
    assert.equal(cleared?.get('created_at'), `lte.${rows[0].created_at}`);
    assert.deepEqual(center.list.map(n => n.id), ['new']);
});

test('a failed dismissal leaves both rows and badge alone', async () => {
    const center = inbox(async (_, init) => init?.method === 'PATCH'
        ? Response.json({ code: '42501' }, { status: 403 })
        : Response.json(rows));
    await center.load();
    assert.equal(await center.dismiss(null), false);
    assert.equal(center.unread, 2);
    assert.equal(center.list.length, 2);
});

test('mark as read persists just that recipient’s row without dismissing it', async () => {
    const saved = rows.map(row => ({ ...row, read_at: null as string | null }));
    const center = inbox(async (input, init) => {
        if (init?.method !== 'PATCH') return Response.json(saved);
        const query = new URL(String(input)).searchParams;
        assert.equal(query.get('user_id'), 'eq.me');
        assert.equal(query.get('read_at'), 'is.null');
        assert.equal(query.get('dismissed_at'), 'is.null');
        assert.equal(query.get('id'), 'in.(b)');
        const update = JSON.parse(String(init.body)) as Record<string, string>;
        assert.deepEqual(Object.keys(update), ['read_at']);
        saved[1].read_at = update.read_at;
        return new Response(null, { status: 204 });
    });
    await center.load();
    assert.equal(await center.markRead(['b']), true);
    await center.load();
    assert.equal(center.unread, 1);
    assert.deepEqual(center.list.map(n => !!n.readAt), [false, true]);
});

test('mark all read covers older pages but leaves later assignments unread', async () => {
    const center = inbox(async (input, init) => {
        if (init?.method !== 'PATCH') return Response.json(rows);
        const query = new URL(String(input)).searchParams;
        assert.equal(query.get('user_id'), 'eq.me');
        assert.equal(query.get('id'), null);
        assert.equal(query.get('created_at'), `lte.${rows[0].created_at}`);
        assert.equal(query.get('read_at'), 'is.null');
        center.list = [{ ...center.list[0], id: 'later', createdAt: '2026-12-12T03:00:00.000001Z' }, ...center.list];
        return new Response(null, { status: 204 });
    });
    await center.load();
    assert.equal(await center.markAllRead(), true);
    assert.deepEqual(center.list.map(n => !!n.readAt), [false, true, true]);
    assert.equal(center.unread, 1);
});

test('one unread assignment beyond 50 read rows keeps the badge and Mark all read available', async () => {
    const saved = Array.from({ length: 51 }, (_, index) => ({
        id: String(index),
        created_at: new Date(Date.parse(rows[0].created_at) - index * 1000).toISOString(),
        read_at: index < 50 ? rows[0].created_at : null,
    }));
    let counts = 0;
    const center = inbox(async (input, init) => {
        const query = new URL(String(input)).searchParams;
        if (init?.method === 'HEAD') {
            counts++;
            assert.equal(query.get('user_id'), 'eq.me');
            assert.equal(query.get('read_at'), 'is.null');
            assert.equal(query.get('dismissed_at'), 'is.null');
            const unread = saved.filter(n => !n.read_at).length;
            return new Response(null, { headers: { 'Content-Range': `*/${unread}` } });
        }
        if (init?.method === 'PATCH') {
            const cutoff = query.get('created_at')?.slice(4) ?? '';
            const update = JSON.parse(String(init.body)) as { read_at: string };
            for (const n of saved) if (!n.read_at && n.created_at <= cutoff) n.read_at = update.read_at;
            return new Response(null, { status: 204 });
        }
        return Response.json(saved.slice(0, Number(query.get('limit'))));
    });
    await center.load();
    assert.equal(center.list.length, 50);
    assert(center.list.every(n => n.readAt));
    assert.equal(center.unread, 1);
    assert.equal(await center.markAllRead(), true);
    assert.ok(saved[50].read_at);
    assert.equal(center.unread, 0);
    await center.load();
    assert.equal(center.unread, 0);
    assert.equal(counts, 2);
    saved.splice(49);
    await center.load();
    assert.equal(counts, 2, 'a short page needs no count request');
});

test('if saving a read fails, the notification stays unread', async () => {
    const center = inbox(async (_, init) => init?.method === 'PATCH'
        ? Response.json({ code: '42501' }, { status: 403 })
        : Response.json(rows));
    await center.load();
    assert.equal(await center.markRead(['a']), false);
    assert.equal(await center.markAllRead(), false);
    assert.equal(center.unread, 2);
});

test('before migration 0015 the bell and read controls still work', async () => {
    const center = inbox(async (input, init) => {
        if (new URL(String(input)).searchParams.has('dismissed_at')) {
            return Response.json({ code: '42703' }, { status: 400 });
        }
        return init?.method === 'PATCH' ? new Response(null, { status: 204 }) : Response.json(rows);
    });
    await center.load();
    assert.equal(center.available, true);
    assert.equal(center.canDismiss, false);
    assert.equal(await center.dismiss(null), false);
    assert.equal(center.unread, 2);
    await center.markAllRead();
    assert.equal(center.unread, 0);
    assert.equal(center.list.length, 2);
});
