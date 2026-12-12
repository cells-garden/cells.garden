// Read the actual table export, including UTF-8 BOM, escaped quotes, CRLF and
// multiline cells. A malformed record must never shift IDs onto other tasks.
function* records(text) {
    let i = text.startsWith('\uFEFF') ? 1 : 0;
    while (i < text.length) {
        const row = [];
        for (;;) {
            let value = '';
            if (text[i] === '"') {
                i++;
                for (;;) {
                    const end = text.indexOf('"', i);
                    if (end < 0) throw new Error('Unclosed quote in CSV.');
                    value += text.slice(i, end);
                    i = end + 1;
                    if (text[i] !== '"') break;
                    value += '"';
                    i++;
                }
            } else {
                const start = i;
                while (i < text.length && !',"\r\n'.includes(text[i])) i++;
                value = text.slice(start, i);
            }
            row.push(value);
            if (text[i] !== ',') break;
            i++;
        }
        if (text[i] === '\r') i++;
        else if (i < text.length && text[i] !== '\n') throw new Error('Unexpected quote or text in CSV.');
        if (text[i] === '\n') i++;
        if (row.length > 1 || row[0]) yield row;
    }
}

export function* csvRows(text, options) {
    const rows = records(text);
    const header = rows.next().value?.map(name => name.trim());
    if (!header || new Set(header).size !== header.length) throw new Error('CSV needs a header with distinct column names.');
    const index = name => {
        const i = header.indexOf(name);
        if (i < 0) throw new Error('Missing CSV column "' + name + '". Check --id, --title, --status and --layer.');
        return i;
    };
    const id = index(options.id ?? 'Page ID');
    const title = index(options.title ?? 'Name');
    const status = index(options.status ?? 'Status');
    const layer = options.layer ? index(options.layer) : -1;
    let record = 1;
    for (const row of rows) {
        record++;
        if (row.length !== header.length) throw new Error('Wrong column count in CSV record ' + record + '.');
        yield { id: row[id], title: row[title], status: row[status], layer: row[layer] };
    }
}
