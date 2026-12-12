import { notionEndpoint } from './pip-notion-auth.mjs';

const version = '2026-07-28';
const uuid = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const normalize = value => value.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
const compact = value => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160);
const sourceId = value => typeof value === 'string' && value.startsWith('collection://') && uuid.test(value.slice(13));
const label = value => compact(value) || 'Untitled database';

function notionId(value) {
    if (uuid.test(value)) return value;
    let url;
    try { url = new URL(value); } catch { return; }
    if (url.protocol !== 'https:' || url.username || url.password || !/(^|\.)notion\.(com|so|site)$/.test(url.hostname)) return;
    const id = url.pathname.replace(/\/$/, '').split('/').at(-1);
    return uuid.test(id) ? id : id.match(/[a-f0-9]{32}$/i)?.[0];
}

export function notionClient(access, transport, signal) {
    return async (name, args) => {
        const response = await transport(notionEndpoint, {
            method: 'POST', redirect: 'error', signal,
            headers: {
                Authorization: 'Bearer ' + access, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': name,
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
                name, arguments: args, _meta: {
                    'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientCapabilities': {},
                    'io.modelcontextprotocol/clientInfo': { name: 'cells.garden', version: '1.0.0' },
                },
            } }),
        });
        if (!response.ok) throw new Error(response.status === 401 ? 'Reconnect Notion.' : 'Notion is unavailable.');
        const rpc = response.headers.get('content-type')?.includes('text/event-stream')
            ? (await response.text()).split(/\r?\n/).filter(line => line.startsWith('data:') && line.includes('{'))
                .map(line => JSON.parse(line.slice(5))).find(item => item.id === 1)
            : await response.json();
        const result = rpc?.result;
        if (!result || rpc.error || result.isError) throw new Error('Check Notion access.');
        const data = result.structuredContent ?? JSON.parse(result.content.find(c => c.type === 'text').text);
        if (!data || data.error || data.object === 'error') throw new Error('Check Notion access.');
        return data;
    };
}

function state(text) {
    const match = text.match(/<data-source-state>\s*([\s\S]*?)\s*<\/data-source-state>/);
    return match && JSON.parse(match[1]);
}

export async function findSources(call, link) {
    const id = sourceId(link) ? link : notionId(link);
    if (!id) return [];
    const { metadata, text, title } = await call('notion-fetch', { id });
    const choices = new Map();
    if (metadata?.type === 'data_source' && sourceId(id)) choices.set(id, label(title));
    if (metadata?.type === 'database' || metadata?.type === 'data_source') {
        for (const [, source, body] of text.matchAll(/<data-source url="([^"]+)"[^>]*>([\s\S]*?)<\/data-source>/g)) {
            if (sourceId(source)) choices.set(source, label(state(body)?.name || title));
        }
    }
    if (metadata?.type === 'page') {
        for (const [, source, name] of text.matchAll(/<database\b[^>]*data-source-url="([^"]+)"[^>]*>([^<]*)<\/database>/g)) {
            if (sourceId(source)) choices.set(source, label(name));
        }
    }
    return Array.from(choices, ([source, name]) => ({ source, name })).slice(0, 60);
}

export async function describeSource(call, source) {
    if (!sourceId(source)) throw new Error('Choose a database.');
    const item = await call('notion-fetch', { id: source });
    if (item.metadata?.type !== 'data_source' || !item.text.includes('<data-source url="' + source + '"')) throw new Error('Check Notion access.');
    const info = state(item.text);
    const schema = info?.schema;
    const title = Object.keys(schema).find(k => schema[k].type === 'title');
    if (!title) throw new Error('Missing title property.');
    return { source, name: label(info.name || item.title), title, schema };
}

const words = value => normalize(value).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
const fillers = new Set(words('notion what how when from are the and this which about that have for database show list tell please with'));

async function rowsFor(call, source, filter) {
    const rows = [];
    let cursor;
    do {
        const page = await call('notion-query-data-sources', {
            data: { mode: 'rows', data_source_url: source, limit: 100, filter, start_cursor: cursor },
        });
        if (!Array.isArray(page.results)) throw new Error('Check Notion access.');
        rows.push(...page.results);
        if (!page.has_more) return { rows, partial: false };
        if (!page.next_cursor || cursor === page.next_cursor) break;
        cursor = page.next_cursor;
    } while (rows.length < 1000);
    return { rows, partial: true };
}

function titleFilter(title, terms, operator) {
    return { type: 'group', operator: 'or', filters: terms.map(value => ({
        type: 'property', property: title, propertyType: 'title', operator, value: { type: 'exact', value },
    })) };
}

async function verifyRow(call, source, row) {
    const id = notionId(row.url);
    if (!id) throw new Error('Unknown row.');
    const page = await call('notion-fetch', { id });
    const parent = page.text.match(/<ancestor-path>\s*<parent-data-source url="([^"]+)"/)?.[1];
    if (page.metadata?.type !== 'page' || parent !== source.source
        || normalize(page.title) !== normalize(row[source.title])) throw new Error('The row changed.');
    return page;
}

export async function databaseContext(call, source, question) {
    const { rows, partial } = await rowsFor(call, source.source);
    const search = normalize(question);
    const terms = [...new Set(words(question).filter(word => !fillers.has(word)))];
    if (partial && terms.length) {
        const more = await rowsFor(call, source.source, titleFilter(source.title, terms.slice(0, 8), 'string_contains'));
        const seen = new Set(rows.map(r => r.url));
        rows.push(...more.rows.filter(r => !seen.has(r.url)));
    }
    const score = text => terms.filter(word => text.includes(word)).length;
    const ranked = rows.map(row => {
        const title = normalize(String(row[source.title] ?? ''));
        const exact = title.length > 2 && search.includes(title);
        return { row, exact, score: (exact ? 1000 : 0) + score(title) * 3 + score(normalize(JSON.stringify(row))) };
    }).sort((a, b) => b.score - a.score);
    const entries = [];
    let size = 0;
    for (const { row } of ranked) {
        const entry = { [source.title]: compact(row[source.title]) };
        for (const [key, value] of Object.entries(row)) {
            if (key === source.title || key === 'url' || key === '__proto__' || value == null || value === '') continue;
            entry[key] = typeof value === 'string' ? value.slice(0, 700) : typeof value === 'object' ? JSON.stringify(value).slice(0, 400) : value;
            if (JSON.stringify(entry).length >= 2400) break;
        }
        size += JSON.stringify(entry).length;
        if (size > 12000) break;
        entries.push(entry);
    }
    const match = ranked[0]?.exact && !ranked[1]?.exact ? ranked[0].row : undefined;
    const page = match && await verifyRow(call, source, match).catch(() => undefined);
    const content = page?.text.match(/<content>([\s\S]*?)<\/content>/)?.[1].slice(0, 4000);
    return { name: source.name, rows: entries, content, partial: partial || entries.length < rows.length,
        total: partial ? undefined : rows.length, link: page && match.url };
}

export async function manageNotion(accounts, id, input, transport, signal) {
    if (input.action === 'authorize') return accounts.authorize(id, input.path);
    const saved = await accounts.read(id, signal);
    if (input.action === 'disconnect') {
        await accounts.disconnect(id, saved, signal);
        return { connected: false };
    }
    if (!saved) return { connected: false };
    if (input.action === 'status') return { connected: true, name: saved.name };
    const account = await accounts.active(id, saved, signal);
    const call = notionClient(account.access, transport, signal);
    if (input.action === 'lookup') return { connected: true, sources: await findSources(call, input.link) };
    const { source, name, title } = await describeSource(call, input.source);
    await call('notion-query-data-sources', { data: { mode: 'rows', data_source_url: source, limit: 1, filter_properties: [title] } });
    await accounts.save(id, { ...account, source, name, title }, signal);
    return { connected: true, name };
}

const create = /^(?:add|new|create|insert|make|save|legg til|ny|lag|opprett)\b/i;
const update = /^(?:change|edit|update|set|mark|check|uncheck|complete|finish|move|rename|reschedule|endre|oppdater|sett|merk|marker|flytt|fullfør|kryss av|gi)\b/i;
const trash = /^(?:delete|remove|trash|slett|fjern)\b/i;

function imperative(text) {
    return text.trim().replace(/^(?:hey )?(?:pip[, ]+)?(?:(?:can|could|would|will) you |kan du )?(?:please )?/i, '')
        .replace(/^(?:(?:in|i|on|på) (?:my |our )?)?\/?notion\b[\s,:-]*/i, '');
}

function trashTitle(text) {
    const name = imperative(text).replace(trash, '').trim().replace(/^(?:the )?(?:notion )?(?:row|entry|task|page|rad|oppgave|oppgåve)\s+/i, '')
        .replace(/\s+(?:from|in|fra|frå|i) (?:my |our )?notion(?: database)?[.?!]?$/i, '')
        .replace(/^["“](.+)["”][.?!]?$/, '$1').trim();
    if (!name || /^(?:all|everything|every|alle|alt)\b/i.test(name)) return;
    return name;
}

export function writeIntent(text) {
    if (!/\bnotion\b/i.test(text) || /\b(?:never|do not|not|don['’]t|if|unless|ikke|ikkje|aldri|hvis|viss)\b|https?:\/\//i.test(text)) return;
    const command = imperative(text);
    if (/^(?:\w+\s+)(?:(?:a|the|my|an|new)\s+)*(?:garden|plant|plante|hage|project|prosjekt)\b/i.test(command)) return;
    if (trash.test(command)) return 'trash';
    if (create.test(command)) return 'create';
    if (update.test(command)) return 'update';
}

export const editSchema = {
    type: 'object', additionalProperties: false, required: ['edits'],
    properties: { edits: { type: 'array', maxItems: 8, items: {
        type: 'object', additionalProperties: false, required: ['title', 'changes'],
        properties: {
            title: { type: 'string', maxLength: 240 },
            changes: { type: 'array', maxItems: 8, items: {
                type: 'object', additionalProperties: false, required: ['field', 'value'],
                properties: { field: { type: 'string' }, value: { type: 'string', maxLength: 1000 } },
            } },
        },
    } } },
};

function writable(schema) {
    return Object.entries(schema).filter(([name, field]) => !field.readOnly && !['url', 'id', '__proto__', 'constructor', 'prototype'].includes(name)
        && ['title', 'text', 'number', 'date', 'checkbox', 'select', 'status'].includes(field.type))
        .map(([name, field]) => ({ name, type: field.type, options: field.options?.map(o => o.name) }));
}

function properties(changes, columns, question) {
    const props = Object.create(null);
    const seen = new Set();
    for (const { field, value } of changes) {
        const col = columns.find(c => c.name === field);
        if (!col || seen.has(field) || typeof value !== 'string' || !value.trim() || value.length > 1000 || /[\p{Cc}\p{Bidi_Control}]/u.test(value)) return;
        seen.add(field);
        if (col.type === 'checkbox') {
            if (!['true', 'false'].includes(value)) return;
            props[field] = value === 'true' ? '__YES__' : '__NO__';
        } else if (col.type === 'number') {
            if (!Number.isFinite(Number(value)) || !question.includes(value)) return;
            props[field] = Number(value);
        } else if (col.type === 'date') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
                || new Date(value).toISOString().slice(0, 10) !== value) return;
            props['date:' + field + ':start'] = value;
            props['date:' + field + ':is_datetime'] = 0;
        } else if (col.type === 'select' || col.type === 'status') {
            if (!col.options?.includes(value)) return;
            props[field] = value;
        } else {
            if (!normalize(question).includes(normalize(value))) return;
            props[field] = value;
        }
    }
    return props;
}

export async function changeRows(call, account, question, intent, plan, stillConnected) {
    const fail = reply => ({ reply, actions: [] });
    const unclear = () => fail('Use the exact Notion row title and the change you want.');
    const source = await describeSource(call, account.source);
    const columns = writable(source.schema);
    const { edits } = intent === 'trash' ? { edits: [{ title: trashTitle(question), changes: [] }] } : await plan({ intent, columns });
    if (!Array.isArray(edits) || !edits.length || edits.length > 8) return unclear();
    const pending = [];
    const seen = new Set();
    for (const edit of edits) {
        const { title, changes } = edit;
        if (typeof title !== 'string' || !title.trim() || title.length > 240 || /[\p{Cc}\p{Bidi_Control}]/u.test(title)
            || !normalize(question).includes(normalize(title)) || seen.has(normalize(title))
            || !Array.isArray(changes) || changes.length > 8 || (intent === 'trash' && changes.length)) return unclear();
        seen.add(normalize(title));
        const props = properties(changes, columns, question);
        if (!props || (intent === 'update' && !changes.length)) return unclear();
        const { rows, partial } = await rowsFor(call, source.source, titleFilter(source.title, [title], 'string_is'));
        const matches = rows.filter(r => typeof r[source.title] === 'string' && normalize(r[source.title]) === normalize(title));
        if (partial || matches.length > 1) return fail('More than one Notion row could match “' + title + '”.');
        if (intent === 'create') {
            if (matches.length) return fail('“' + title + '” is already in Notion.');
            if (Object.hasOwn(props, source.title) || !columns.some(c => c.name === source.title)) return unclear();
            props[source.title] = title;
        } else if (!matches.length) return fail('No Notion row named “' + title + '”.');
        pending.push({ title, props, row: matches[0] });
    }
    let done = 0;
    let link;
    for (const { row, props } of pending) {
        try {
            if (row) await verifyRow(call, source, row);
            if (!await stillConnected()) return fail('The Notion connection changed. Check your database.');
            const page_id = row && notionId(row.url);
            const result = intent === 'create'
                ? await call('notion-create-pages', { parent: { data_source_id: source.source.slice(13) }, pages: [{ properties: props }] })
                : intent === 'trash' ? await call('notion-delete-pages', { page_ids: [page_id], user_confirmed: true })
                    : await call('notion-update-page', { page_id, command: 'update_properties', properties: props });
            if (!Object.keys(result).length || result.async_task || result.type === 'async_task' || result.warnings?.length || result.success === false
                || result.failed?.length || result.errors?.length) throw new Error();
            link = intent === 'create' ? result.pages?.[0]?.url : intent === 'update' ? row.url : undefined;
            done++;
        } catch {
            return fail((done ? done + ' saved. ' : '') + 'I couldn’t verify the next change. Check Notion before retrying.');
        }
    }
    const verb = { create: 'Added', update: 'Updated', trash: 'Trashed' }[intent];
    const reply = verb + ' ' + (done === 1 ? '“' + pending[0].title + '”' : done + ' rows') + ' in ' + source.name + '.';
    return { reply, actions: [], link: done === 1 && link && notionId(link) ? link : undefined };
}
