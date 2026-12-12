import type { SupabaseClient } from '@supabase/supabase-js';

type Row = { id: string; rev: number; name?: string; data?: unknown };
type Source = 'gardens' | 'plants';
type Document = { name: string; lines: string[] };
type Cached = { rev: number; name?: string; documents: Document[] };
const clean = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

// Only synced project text enters this index. No settings, identities, private
// journals, logbooks, credentials, imported metadata, or device storage.
export function documents(source: Source, row: Row): Document[] {
    const data = row.data;
    if (!record(data)) return [];
    const items = source === 'gardens' ? array(data.projects) : [data];
    const result: Document[] = [];
    for (const project of items) {
        if (!record(project) || project.sharedPlantId) continue; // Read shared cells from their own authorized row.
        const title = clean(project.seed) || clean(project.name);
        if (!title) continue;
        const garden = source === 'plants' ? 'Shared plant' : clean(row.name) || 'My garden';
        const lines = [clean(project.description), array(project.tags).map(clean).join(' ')].filter(Boolean);
        for (const [key, label] of [['roots', 'Reason'], ['minerals', 'Task'], ['stem', 'Finished'], ['flowers', 'Result']]) {
            for (const cell of array(project[key])) {
                if (!record(cell)) continue;
                const text = [clean(cell.content), clean(cell.note)].filter(Boolean).join(' — ');
                if (text) lines.push(label + ' · ' + text);
            }
        }
        result.push({ name: garden + ' / ' + title, lines });
    }
    return result;
}

const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const ignored = new Set(words('the this with can what which how have want should for my are all and from about you show tell help please where find project projects garden gardens task tasks'));

export function relevant(docs: Document[], question: string) {
    const keys = new Set(words(question).filter(w => w.length > 1 && !ignored.has(w)));
    const score = (text: string) => [...new Set(words(text))].filter(w => keys.has(w)).length;
    const overview = /\b(what next|do next|work on|today|gardens?|projects?|tasks?|prioriti[sz]e|overview|workload|progress|deadlines?|boards?)\b/i.test(question);
    const matches = docs.map(doc => {
        const name = score(doc.name);
        const lines = doc.lines.map(text => ({ text, rank: score(text) })).sort((a, b) => b.rank - a.rank);
        return { name: doc.name, lines, rank: name * 3 + (lines[0]?.rank ?? 0) };
    }).filter(d => overview || d.rank).sort((a, b) => b.rank - a.rank);
    const excerpts: string[] = [];
    for (const match of matches.slice(0, 20)) {
        const detail = match.lines.slice(0, match.rank ? 8 : 3).map(l => l.text.slice(0, 300));
        excerpts.push([match.name.slice(0, 200), ...detail].join('\n').slice(0, match.rank ? 1000 : 280));
        if (excerpts.join('\n').length >= 6000) break;
    }
    return excerpts.join('\n\n').slice(0, 6000);
}

/** Per-login, in memory. Recheck visible IDs and revisions before every lookup.
 * A missing row immediately stops contributing, even if its old contents are cached. */
export function preloadKnowledge(client: SupabaseClient, userId: string) {
    async function refresh(source: Source, cache: Map<string, Cached>, signal: AbortSignal) {
        const next = new Map<string, Cached>();
        const fields = source === 'gardens' ? 'id,rev,name' : 'id,rev';
        for (let offset = 0; ; offset += 100) {
            const { data, error } = await client.from(source).select(fields).order('id')
                .range(offset, offset + 99).abortSignal(signal);
            if (error || !data) throw new Error('Unavailable');
            const rows = data as unknown as Row[];
            const changed = rows.filter(row => {
                const old = cache.get(row.id);
                if (!old || old.rev !== row.rev || old.name !== row.name) return true;
                next.set(row.id, old);
                return false;
            });
            for (let i = 0; i < changed.length; i += 20) {
                const batch = await client.from(source).select(fields + ',data')
                    .in('id', changed.slice(i, i + 20).map(row => row.id)).abortSignal(signal);
                if (batch.error || !batch.data) throw new Error('Unavailable');
                for (const row of batch.data as unknown as Row[]) {
                    next.set(row.id, { rev: row.rev, name: row.name, documents: documents(source, row) });
                }
            }
            if (rows.length < 100) break;
        }
        return next;
    }
    const caches = { gardens: new Map<string, Cached>(), plants: new Map<string, Cached>() };
    async function load(signal: AbortSignal) {
        const sources = ['gardens', 'plants'] as const;
        const results = await Promise.all(sources.map(async source => {
            const rows = await refresh(source, caches[source], signal).catch(() => new Map<string, Cached>());
            return { source, rows };
        }));
        signal.throwIfAborted();
        const { data } = await client.auth.getSession();
        if (data.session?.user.id !== userId) return [];
        for (const { source, rows } of results) caches[source] = rows;
        return results.flatMap(({ rows }) => [...rows.values()].flatMap(r => r.documents));
    }
    // Older Home Screen browsers lack AbortSignal.any and timeout.
    async function bounded(parent?: AbortSignal) {
        const controller = new AbortController();
        const abort = () => controller.abort();
        const timers = typeof window === 'undefined' ? { setTimeout, clearTimeout } : window;
        const timer = timers.setTimeout(abort, 5000);
        parent?.addEventListener('abort', abort, { once: true });
        try {
            return await load(controller.signal);
        } catch {
            return [];
        } finally {
            timers.clearTimeout(timer);
            parent?.removeEventListener('abort', abort);
        }
    }
    const ready = bounded().then(() => undefined);
    return async (question: string, signal: AbortSignal) => {
        await ready;
        signal.throwIfAborted();
        const docs = await bounded(signal);
        signal.throwIfAborted();
        return relevant(docs, question);
    };
}
