export function notionSite(text) {
    const match = /https:\/\/[a-z0-9][a-z0-9-]{0,62}\.notion\.site\/(?:[^/\s?#]*-)?([a-f0-9]{32})(?=$|[\s?#/.,!])/i.exec(text);
    if (!match) return;
    const url = new URL(match[0]);
    const id = match[1].toLowerCase().replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
    return { url: url.href, id };
}

export async function readNotionSite(site, transport, signal) {
    const response = await transport(new URL('/api/v3/loadCachedPageChunkV2', site.url).href, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
        body: JSON.stringify({ page: { id: site.id }, limit: 100, cursor: { stack: [] }, chunkNumber: 0, verticalColumns: false }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (!response.ok || Number(response.headers.get('content-length')) > 3000000) return;
    const { recordMap } = await response.json();
    const block = id => {
        const entry = recordMap?.block?.[id]?.value;
        return entry?.role === 'reader' ? entry.value : undefined;
    };
    const root = block(site.id);
    if (root?.id !== site.id || root.type !== 'page') return;
    const label = item => (item.properties?.title ?? []).map(part => typeof part[0] === 'string' ? part[0] : '')
        .join('').replace(/\s+/g, ' ').trim().slice(0, 1600);
    const title = label(root).slice(0, 150) || 'Notion';
    const lines = [];
    const seen = new Set([site.id]);
    function walk(parent) {
        for (const id of parent.content ?? []) {
            if (seen.has(id) || seen.size >= 100) continue;
            seen.add(id);
            const item = block(id);
            if (!item || item.parent_id !== parent.id) continue;
            const line = label(item);
            if (line) lines.push(line);
            if (!['page', 'collection_view_page', 'collection_view', 'transclusion_reference'].includes(item.type)) walk(item);
        }
    }
    walk(root);
    if (!lines.length) return;
    return { url: site.url, title, text: [title, ...lines].join('\n').slice(0, 12000) };
}
