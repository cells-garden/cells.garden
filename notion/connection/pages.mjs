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

async function selectGarden(auth, input) {
    if (!uuid(input.source)) invalid();
    const source = await auth.request('GET', 'data_sources/' + input.source);
    if (!active(source) || source.id !== input.source || source.object !== 'data_source') throw new Problem(403, 'access');
    if (!props(source).some(p => p.type === 'title')) throw new Problem(409, 'schema');
    const binding = {
        id: source.id, name: name(source),
        database: uuid(source.parent?.database_id) ? source.parent.database_id : null,
    };
    auth.session.binding = binding;
    auth.save();
    return { binding };
}

async function list({ request, session }, input, positions) {
    const { binding } = session;
    const { limit } = input;
    if (!Number.isInteger(limit) || limit < 1 || limit > 999) invalid();
    const path = 'data_sources/' + binding.id + '/query?filter_properties=title';
    const pages = [];
    const ids = new Set();
    let cursor;
    const seen = new Set();
    do {
        const batch = await request('POST', path, {
            page_size: Math.min(100, limit - pages.length), start_cursor: cursor,
            sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
        });
        if (batch.request_status?.type === 'incomplete') throw new Problem(502, 'incomplete');
        for (const page of batch.results) {
            if (!active(page)) continue;
            if (!uuid(page.id) || page.object !== 'page' || page.parent?.data_source_id !== binding.id || ids.has(page.id.toLowerCase())) {
                throw new Problem(409, 'schema');
            }
            ids.add(page.id.toLowerCase());
            const title = props(page).find(p => p.type === 'title');
            if (!Array.isArray(title?.title)) throw new Problem(409, 'schema');
            pages.push({ id: page.id, title: plain(title.title).slice(0, 2000) || 'Untitled page' });
        }
        cursor = batch.has_more && batch.next_cursor;
        if (!batch.has_more) break;
        if (!cursor || seen.has(cursor) || seen.size >= 12) throw new Problem(502, 'incomplete');
        seen.add(cursor);
    } while (pages.length < limit);
    const slots = await positions(binding.id, [...ids]);
    return { pages: pages.map((page, i) => ({ ...page, slot: slots[i] })), hasMore: Boolean(cursor) };
}

export async function gardenRequest(action, auth, input, positions) {
    if (!auth.session) throw new Problem(401, 'expired');
    if (action === 'sources') return sources(auth.request, input);
    if (action === 'select') return selectGarden(auth, input);
    if (action !== 'pages') throw new Problem(404, 'unknown');
    const binding = auth.session.binding;
    if (!binding || input.source !== binding.id) throw new Problem(409, 'switched');
    return list(auth, input, positions);
}
