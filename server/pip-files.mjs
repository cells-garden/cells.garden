import { createHmac, timingSafeEqual } from 'node:crypto';
import extensions from '../src/core/pip-formats.json' with { type: 'json' };

const limit = 40 * 1024 * 1024;
const partSize = 3 * 1024 * 1024;
const formats = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint', xls: 'application/vnd.ms-excel',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf',
    md: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values',
};
const archivePart = {
    docx: 'word/document.xml', pptx: 'ppt/presentation.xml', xlsx: 'xl/workbook.xml', odt: 'content.xml',
};
const extension = name => /\.([a-z]+)$/i.exec(name)?.[1].toLowerCase();

function fileType(name) {
    const ext = extension(name);
    if (Object.hasOwn(formats, ext)) return formats[ext];
    if (extensions.text.includes(ext)) return 'text/plain';
}

function filename(name) {
    return fileType(name) === 'text/plain' && extension(name) !== 'txt' ? name + '.txt' : name;
}

function validName(name) {
    return typeof name === 'string' && name.length <= 160 && !/[\/\\\p{Cc}\p{Bidi_Control}]/u.test(name) && !!fileType(name);
}

function decode(data) {
    if (typeof data !== 'string' || !data || data.length > 4194304) return;
    const bytes = Buffer.from(data, 'base64');
    if (bytes.toString('base64') === data) return bytes;
}

function validBytes(name, bytes, first, last, state) {
    const type = fileType(name);
    if (type.startsWith('text/')) {
        if (bytes.includes(0)) return false;
        const input = state.tail ? Buffer.concat([Buffer.from(state.tail, 'base64'), bytes]) : bytes;
        try {
            const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input, { stream: !last });
            if (!last) state.tail = input.toString('base64', Buffer.byteLength(text));
            return !text.includes('\ufffd');
        } catch { return false; }
    }
    const start = bytes.toString('latin1', 0, 12);
    const part = archivePart[extension(name)];
    if (part) {
        if (first && !start.startsWith('PK\x03\x04')) return false;
        state.found ||= bytes.includes(part) || ((state.tail ?? '') + bytes.toString('latin1', 0, part.length)).includes(part);
        state.tail = bytes.subarray(-part.length).toString('latin1');
        return !last || state.found;
    }
    if (!first) return true;
    if (type === 'application/pdf') return start.startsWith('%PDF-');
    if (type === 'image/jpeg') return start.startsWith('\xff\xd8\xff');
    if (type === 'image/png') return start.startsWith('\x89PNG\r\n\x1a\n');
    if (type === 'image/webp') return start.startsWith('RIFF') && start.endsWith('WEBP');
    if (type === 'application/rtf') return start.startsWith('{\\rtf');
    return start.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1');
}

function signature(value, user, key) {
    return createHmac('sha256', key).update('pip-file:' + user + ':' + value).digest();
}

function sign(state, user, key) {
    const data = Buffer.from(JSON.stringify(state)).toString('base64url');
    return data + '.' + signature(data, user, key).toString('base64url');
}

function read(token, user, key) {
    if (typeof token !== 'string' || token.length > 4096) return;
    const [data, mac, extra] = token.split('.');
    if (!mac || extra !== undefined) return;
    const actual = Buffer.from(mac, 'base64url');
    const expected = signature(data, user, key);
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return;
    const state = JSON.parse(Buffer.from(data, 'base64url').toString());
    if (state.expires > Date.now()) return state;
}

export function validFiles(files) {
    if (!Array.isArray(files) || !files.length || files.length > 12) return false;
    let inline = 0;
    return files.every(file => {
        if (!validName(file?.name) || Object.keys(file).length !== 2) return false;
        if (file.ticket !== undefined) return typeof file.ticket === 'string' && file.ticket.length <= 4096;
        const bytes = decode(file.data);
        if (!bytes) return false;
        inline += bytes.length;
        return inline <= partSize && validBytes(file.name, bytes, true, true, {});
    });
}

export function fileInputs(files, user, key) {
    let total = 0;
    const result = [];
    for (const { name, data, ticket } of files) {
        const type = fileType(name);
        const image = type.startsWith('image/');
        if (ticket !== undefined) {
            const state = read(ticket, user, key);
            if (!state?.file || state.name !== name) return;
            total += state.size;
            result.push({ type: image ? 'input_image' : 'input_file', file_id: state.file });
        } else {
            total += Buffer.byteLength(data, 'base64');
            const url = 'data:' + type + ';base64,' + data;
            result.push(image ? { type: 'input_image', image_url: url } : { type: 'input_file', filename: filename(name), file_data: url });
        }
    }
    if (total <= limit) return result;
}

export async function uploadPart(upload, user, config, transport, signal) {
    const { key, endpoint } = config;
    const { name, size, data, ticket } = upload;
    if (!validName(name) || !Number.isSafeInteger(size) || size < 1 || size > limit) return { status: 413 };
    const state = ticket === undefined
        ? { name, size, parts: [], expires: Date.now() + 900000 }
        : read(ticket, user, key);
    if (!state?.parts || state.name !== name || state.size !== size) return { status: 400 };
    const bytes = decode(data);
    const remaining = size - partSize * state.parts.length;
    if (!bytes || bytes.length !== Math.min(partSize, remaining)) return { status: 400 };
    const last = remaining <= partSize;
    if (!validBytes(name, bytes, !state.parts.length, last, state)) return { status: 415 };
    const headers = { Authorization: 'Bearer ' + key };
    const post = async (path, body) => {
        const form = body instanceof FormData;
        const response = await transport(new URL('uploads' + path, endpoint).href, {
            method: 'POST', redirect: 'error', signal,
            headers: form ? headers : { ...headers, 'Content-Type': 'application/json' },
            body: form ? body : JSON.stringify(body),
        });
        if (!response.ok) throw new Error('Upload failed');
        return response.json();
    };
    if (!state.id) {
        const type = fileType(name);
        const created = await post('', {
            filename: filename(name), bytes: size, mime_type: type, purpose: type.startsWith('image/') ? 'vision' : 'assistants',
            expires_after: { anchor: 'created_at', seconds: 3600 },
        });
        if (!created.id) return { status: 502 };
        state.id = created.id;
    }
    const path = '/' + encodeURIComponent(state.id);
    const form = new FormData();
    form.set('data', new Blob([bytes]), 'part');
    const part = await post(path + '/parts', form);
    if (!part.id) return { status: 502 };
    state.parts.push(part.id);
    if (!last) return { status: 200, ticket: sign(state, user, key) };
    const complete = await post(path + '/complete', { part_ids: state.parts });
    const file = complete.file?.id;
    if (!file || complete.status !== 'completed') return { status: 502 };
    return { status: 200, ticket: sign({ name, size, file, expires: state.expires }, user, key) };
}

export async function releaseFiles(parts, { endpoint, key }, transport) {
    const ids = new Set(parts.map(part => part.file_id).filter(Boolean));
    await Promise.allSettled([...ids].map(id => transport(new URL('files/' + encodeURIComponent(id), endpoint).href, {
        method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(4000), headers: { Authorization: 'Bearer ' + key },
    })));
}
