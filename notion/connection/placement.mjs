import { createHmac } from 'node:crypto';
import { get, put } from '@vercel/blob';
import { Problem } from './auth.mjs';

// Each array index is a permanent spot. Nothing from a title, an OAuth
// session or a device participates in the identity of a spot.
const digest = (key, value) => createHmac('sha256', key).update(value).digest('base64url');
const unavailable = () => new Problem(503, 'placement');

function readIndex(values) {
    if (!Array.isArray(values)) throw unavailable();
    const index = new Map();
    for (const [i, value] of values.entries()) {
        if (typeof value !== 'string' || !/^[\w-]{43}$/.test(value) || index.has(value)) throw unavailable();
        index.set(value, i);
    }
    return index;
}

/** Call only with page IDs returned by the authenticated, bound source query.
 * A partial result, a removed grant or a deleted page must never recycle a spot.
 * Only opaque digests live in the private store. No access is granted by a slot. */
export function gardenPositions(token, key, storage = { get, put }) {
    // A warm function may reuse a committed prefix. An unseen ID always goes
    // back to the origin, including when another device just extended the list.
    let recent;
    return async (source, ids) => {
        if (!ids.length) return [];
        if (!token || !key) throw unavailable();
        const garden = digest(key, 'notion-garden/v1/' + source.toLowerCase());
        const path = 'notion-garden/dev/v1/' + garden + '.json';
        const keys = ids.map(id => digest(key, garden + '/' + id.toLowerCase()));
        if (recent?.garden === garden && keys.every(id => recent.index.has(id))) {
            return keys.map(id => recent.index.get(id));
        }
        const options = { access: 'private', token, abortSignal: AbortSignal.timeout(10000) };
        try {
            let failedVersion;
            for (let attempt = 0; attempt < 5; attempt++) {
                const file = await storage.get(path, { ...options, useCache: false });
                if (file && (file.statusCode !== 200 || !file.blob.etag)) throw unavailable();
                const etag = file?.blob.etag;
                const existing = file ? await new Response(file.stream).json() : [];
                const index = readIndex(existing);
                for (const id of keys) {
                    if (!index.has(id)) index.set(id, index.size);
                }
                if (index.size > existing.length) {
                    // Retry a failed create/overwrite only against a newer
                    // version. Never replace a concurrent writer's assignment.
                    if (attempt && failedVersion === etag) throw unavailable();
                    try {
                        await storage.put(path, JSON.stringify([...index.keys()]), {
                            ...options, addRandomSuffix: false, contentType: 'application/json',
                            allowOverwrite: Boolean(etag), ifMatch: etag,
                        });
                    } catch {
                        failedVersion = etag;
                        continue;
                    }
                }
                recent = { garden, index };
                return keys.map(id => index.get(id));
            }
        } catch {
            // Fail closed on damaged data or a service error. A temporary
            // layout would move the cells a second time on recovery.
            throw unavailable();
        }
        throw unavailable();
    };
}
