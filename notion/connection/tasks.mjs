import { Problem } from './auth.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const active = item => item && !item.in_trash && !item.is_archived && !item.archived;
const plain = parts => Array.isArray(parts) ? parts.map(part => part.plain_text).join('').trim() : '';
const name = source => plain(source.title).slice(0, 100) || 'Untitled database';
const props = item => Object.values(item.properties ?? {});
const invalid = () => { throw new Problem(400, 'invalid'); };

async function sources(request, input) {
    const { cursor, query = '' } = input;
    if (typeof query !== 'string' || query.length > 200 ||
        (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 1024))) invalid();
    const result = await request('POST', 'search', {
        filter: { property: 'object', value: 'data_source' },
        page_size: 50, query, start_cursor: cursor,
    });
    return {
        sources: result.results.filter(item => active(item) && uuid(item.id) && item.object === 'data_source')
            .map(item => ({ id: item.id, name: name(item) })),
        cursor: result.has_more ? result.next_cursor : null,
    };
}

async function fields(auth, input, select) {
    if (!uuid(input.source)) invalid();
    const source = await auth.request('GET', 'data_sources/' + input.source);
    if (!active(source) || source.id !== input.source || source.object !== 'data_source') throw new Problem(403, 'access');
    const choices = props(source).filter(p => p.type === 'checkbox').map(p => ({ id: p.id, name: p.name }));
    if (!select) return { fields: choices };
    const field = choices.find(c => c.id === input.field);
    if (!field || !props(source).some(p => p.type === 'title')) throw new Problem(409, 'schema');
    const binding = {
        id: source.id, name: name(source), field: field.id, label: field.name.slice(0, 100),
        database: uuid(source.parent?.database_id) ? source.parent.database_id : null,
    };
    auth.session.binding = binding;
    auth.save();
    return { binding };
}

function checkbox(page, binding) {
    if (!active(page) || !uuid(page.id) || page.object !== 'page' || page.parent?.data_source_id !== binding.id) return;
    const field = props(page).find(p => p.id === binding.field && p.type === 'checkbox');
    return typeof field?.checkbox === 'boolean' ? field.checkbox : undefined;
}

async function list({ request, session }, input) {
    const { binding } = session;
    const { limit } = input;
    if (!Number.isInteger(limit) || limit < 1 || limit > 999) invalid();
    const filter = new URLSearchParams([['filter_properties', 'title'], ['filter_properties', binding.field]]);
    const path = 'data_sources/' + binding.id + '/query?' + filter;
    const tasks = [];
    let cursor;
    const seen = new Set();
    do {
        const batch = await request('POST', path, {
            page_size: Math.min(100, limit - tasks.length), start_cursor: cursor,
            sorts: [{ property: 'title', direction: 'ascending' }],
        });
        if (batch.request_status?.type === 'incomplete') throw new Problem(502, 'incomplete');
        for (const page of batch.results) {
            if (!active(page)) continue;
            const done = checkbox(page, binding);
            const title = props(page).find(p => p.type === 'title');
            if (done === undefined || !title) throw new Problem(409, 'schema');
            const label = plain(title.title).slice(0, 2000) || 'Untitled task';
            tasks.push({ id: page.id, title: label, isComplete: done });
        }
        cursor = batch.has_more && batch.next_cursor;
        if (!batch.has_more) break;
        if (!cursor || seen.has(cursor) || seen.size >= 12) throw new Problem(502, 'incomplete');
        seen.add(cursor);
    } while (tasks.length < limit);
    return { tasks, hasMore: Boolean(cursor) };
}

export async function tasks(action, auth, input) {
    if (!auth.session) throw new Problem(401, 'expired');
    if (action === 'sources') return sources(auth.request, input);
    if (action === 'fields' || action === 'select') return fields(auth, input, action === 'select');
    const binding = auth.session.binding;
    if (!binding || input.source !== binding.id || input.field !== binding.field) throw new Problem(409, 'switched');
    if (action === 'tasks') return list(auth, input);
    throw new Problem(404, 'unknown');
}
