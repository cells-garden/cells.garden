#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs, parseEnv } from 'node:util';
import { csvRows } from './csv.mjs';

const HELP = `Read Notion tasks into a file for cells.garden

  npm run notion -- --database <database ID or URL>
  npm run notion -- --data-source <data source ID>
  npm run notion -- --csv <table.csv> --data-source <data source ID>

  --out <file.notion.json>   Write a new file (default in your home folder)
  --name <plant name>       Override the source name
  --status <column>         Status, select or checkbox property (CSV default Status)
  --done <label>            Override completed labels, repeat for more than one
  --layer <column>          Read an explicit garden layer from a select or status
  --id <column>             CSV page UUID column (default Page ID)
  --title <column>          CSV task title column (default Name)

Online reads use NOTION_TOKEN or NOTION_API_KEY from the environment or .env.local.
Give the connection read access to the database. CSV mode runs offline.
See notion/README.md for the import steps.`;

const MAX_TASKS = 10_000;
const LIMIT_BYTES = 5 * 1024 * 1024;

function uuid(raw) {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (/^[0-9a-f]{32}$/.test(value)) return value.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)) return value;
    throw new Error('Expected a Notion UUID with 32 hexadecimal digits. For CSV use a formula column containing id().');
}

function databaseId(value) {
    if (!URL.canParse(value)) return uuid(value);
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/(^|\.)notion\.(so|com|site)$/.test(url.hostname)) {
        throw new Error('Supply a Notion database ID or its https link.');
    }
    // A view ID in ?v= is not the database ID. Never send a token to the pasted URL.
    return uuid(url.pathname.match(/([a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i)?.[1]);
}

function clean(value, maxLength) {
    const text = value?.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
    if (!text || text.length > maxLength) throw new Error('Each title must have 1–' + maxLength + ' characters.');
    return text;
}

function plainText(richText) {
    if (!Array.isArray(richText) || richText.some(part => typeof part?.plain_text !== 'string')) {
        throw new Error('Notion returned an unreadable title. Check read access to the source.');
    }
    return richText.map(part => part.plain_text).join('');
}

function snapshot(sourceId, name, rows, options) {
    const source = { id: uuid(sourceId), title: clean(options.name ?? name, 200) };
    const complete = new Set((options.done ?? ['done', 'complete', 'completed', 'true', 'yes']).map(s => s.trim().toLowerCase()));
    const tasks = [];
    const ids = new Set();
    for (const row of rows) {
        const id = uuid(row.id);
        if (ids.has(id)) throw new Error('Duplicate Notion page ID. Check the source or rerun the export.');
        ids.add(id);
        if (ids.size > MAX_TASKS) throw new Error('Choose a smaller source with at most 10,000 tasks.');
        const isComplete = typeof row.status === 'boolean' ? row.status : complete.has(row.status.trim().toLowerCase());
        const layer = row.layer?.trim().toLowerCase() || (isComplete ? 'stem' : 'minerals');
        if (!['minerals', 'roots', 'stem', 'flowers'].includes(layer)) {
            throw new Error('Unknown layer for ' + id + '. Use Minerals, Roots, Stem or Flowers.');
        }
        tasks.push({ id, title: clean(row.title, 2000), layer, isComplete });
    }
    if (!tasks.length) throw new Error('No active tasks found. No file was written.');
    return { format: 'cells.garden/notion', version: 1, source, tasks };
}

export function fromCSV(text, options) {
    return snapshot(options['data-source'], 'Notion tasks', csvRows(text, options), options);
}

function localToken() {
    const token = env => env.NOTION_TOKEN?.trim() || env.NOTION_API_KEY?.trim();
    const local = new URL('../.env.local', import.meta.url);
    return token(process.env) || (existsSync(local) && token(parseEnv(readFileSync(local, 'utf8'))));
}

function client(token, request, sleep) {
    if (!token) throw new Error('Set NOTION_TOKEN or NOTION_API_KEY in the environment or ignored .env.local.');
    return async (path, body) => {
        for (let attempt = 0; ; attempt++) {
            const response = await request('https://api.notion.com/v1/' + path, {
                method: body ? 'POST' : 'GET',
                headers: { Authorization: 'Bearer ' + token, 'Notion-Version': '2026-12-01', 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                redirect: 'error',
                signal: AbortSignal.timeout(30_000),
            }).catch(() => { throw new Error('Could not reach Notion. Check your connection and retry.'); });
            if (response.ok) return response.json().catch(() => { throw new Error('Invalid response from Notion.'); });
            // Keep response bodies and credentials out of terminal logs.
            await response.body?.cancel();
            if ((response.status === 429 || response.status === 529) && attempt < 3) {
                const delay = Number(response.headers.get('Retry-After') ?? 2 ** attempt);
                if (Number.isFinite(delay) && delay >= 0 && delay <= 300) {
                    await sleep(delay * 1000);
                    continue;
                }
            }
            const hint = {
                401: 'Check the local Notion token.',
                403: 'Give the connection read access to this database.',
                404: 'Check the ID and share the original database with the connection.',
                429: 'Rate limited. Retry later.',
                529: 'Notion is busy. Retry later.',
            }[response.status] ?? 'Check the source and retry.';
            throw new Error('Notion returned HTTP ' + response.status + '. ' + hint);
        }
    };
}

function mapping(source, options) {
    const props = source.properties;
    if (!props || !Object.values(props).some(p => p.type === 'title')) throw new Error('No title property found.');
    const candidates = Object.keys(props).filter(key => props[key].type === 'status');
    if (!options.status && candidates.length > 1) throw new Error('Choose a status property using --status.');
    const status = options.status ?? candidates[0] ?? ['Status', 'Done', 'Completed', 'Complete']
        .find(key => ['select', 'checkbox'].includes(props[key]?.type));
    if (!['status', 'select', 'checkbox'].includes(props[status]?.type)) {
        throw new Error('Use --status to choose a status, select or checkbox column.');
    }
    if (options.layer && !['select', 'status'].includes(props[options.layer]?.type)) {
        throw new Error('Use --layer to choose a select or status column.');
    }
    const group = props[status].status?.groups?.find(g => g.name === 'Complete');
    const filter = new URLSearchParams();
    for (const property of new Set(['title', status, options.layer])) {
        if (property) filter.append('filter_properties', property);
    }

    function read(page, key, completion = false) {
        const prop = page.properties?.[key];
        if (!prop || prop.type !== props[key].type) throw new Error('A mapped property is missing. Check the schema and retry.');
        const value = prop[prop.type];
        if (typeof value === 'boolean' && prop.type === 'checkbox') return value;
        if (value === null) return '';
        if (typeof value?.name !== 'string') throw new Error('Invalid Notion selection.');
        if (completion && group && !options.done) return group.option_ids.includes(value.id);
        return value.name;
    }

    return {
        filter,
        row(page) {
            const title = Object.values(page.properties ?? {}).find(p => p.type === 'title');
            return {
                id: page.id, title: plainText(title?.title), status: read(page, status, true),
                layer: options.layer ? read(page, options.layer) : undefined,
            };
        },
    };
}

export async function fromNotion(options, token, request = fetch, sleep = wait) {
    const api = client(token, request, sleep);
    let id = options['data-source'];
    if (options.database) {
        const database = await api('databases/' + databaseId(options.database));
        const sources = database.data_sources;
        if (!sources?.length) throw new Error('No accessible data source found. Share the original database with the connection.');
        if (sources.length > 1) {
            const choices = sources.map(s => clean(s.name || 'Untitled', 200) + '  ' + uuid(s.id));
            throw new Error('Choose one source using --data-source instead of --database.\n' + choices.join('\n'));
        }
        id = sources[0].id;
    }
    id = uuid(id);
    const source = await api('data_sources/' + id);
    if (uuid(source.id) !== id || source.in_trash || source.is_archived) throw new Error('Expected an active data source.');
    const { filter, row } = mapping(source, options);
    const rows = [];
    const seen = new Set();
    let cursor;
    do {
        const result = await api('data_sources/' + id + '/query?' + filter, {
            result_type: 'page', page_size: 100, start_cursor: cursor,
        });
        if (result.request_status?.type === 'incomplete') throw new Error('Notion truncated the results. Choose a smaller source.');
        if (!Array.isArray(result.results) || typeof result.has_more !== 'boolean') throw new Error('Invalid Notion query result.');
        for (const page of result.results) {
            if (page.object !== 'page') throw new Error('Expected a Notion task page.');
            if (!page.in_trash && !page.is_archived && !page.archived) rows.push(row(page));
        }
        if (!result.has_more) break;
        cursor = result.next_cursor;
        if (!cursor || typeof cursor !== 'string' || seen.has(cursor) || rows.length >= MAX_TASKS) {
            throw new Error('Could not get a complete list of tasks. Check the data source and retry.');
        }
        seen.add(cursor);
    } while (true);
    return snapshot(id, plainText(source.title).trim() || 'Notion tasks', rows, options);
}

async function main() {
    const string = { type: 'string' };
    const { values } = parseArgs({ options: {
        help: { type: 'boolean', short: 'h' }, database: string, 'data-source': string,
        out: string, name: string, status: string, done: { ...string, multiple: true },
        layer: string, csv: string, id: string, title: string,
    } });
    if (values.help || process.argv.length === 2) return console.log(HELP);
    if (!!values.database === !!values['data-source'] || (values.csv && values.database)) {
        throw new Error('Specify --database or --data-source. Use --data-source for CSV.');
    }
    if (!values.csv && (values.id || values.title)) throw new Error('--id and --title are for CSV only.');
    const path = resolve(values.out ?? join(homedir(), 'tasks-' + Date.now() + '.notion.json'));
    if (!path.endsWith('.notion.json')) throw new Error('Choose a file ending in .notion.json.');
    const data = values.csv
        ? fromCSV(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(values.csv)), values)
        : await fromNotion(values, localToken());
    const body = JSON.stringify(data, null, 2) + '\n';
    if (Buffer.byteLength(body) > LIMIT_BYTES) throw new Error('File exceeds 5 MiB. Choose a smaller source.');
    writeFileSync(path, body, { flag: 'wx', mode: 0o600 });
    console.log('Saved ' + data.tasks.length + ' tasks to ' + path + '\nIn cells.garden, choose Export or import → Files… and select Import Notion tasks.');
}

if (import.meta.main) {
    main().catch(error => {
        console.error(error.code === 'EEXIST' ? 'File exists. Choose a new --out path.' : error.message);
        process.exitCode = 1;
    });
}
