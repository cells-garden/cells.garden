import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const reserved = new BlockList();
for (const [ip, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
    ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) reserved.addSubnet(ip, bits);

export function pageKey(link) {
    const url = new URL(link);
    for (const name of [...url.searchParams.keys()]) if (/^utm_/i.test(name)) url.searchParams.delete(name);
    url.searchParams.sort();
    return url.host.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') + url.search;
}

export async function redirectedSource(link, sources, signal) {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(5500)]);
    let url = new URL(link);
    for (let i = 0; i < 3; i++) {
        if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname) ||
            !url.hostname.includes('.') || url.hostname.endsWith('.local')) return;
        const { address } = await lookup(url.hostname, { family: 4 });
        if (reserved.check(address)) return;
        const next = await new Promise((resolve, reject) => {
            const req = request(url, {
                method: 'HEAD', signal: timeout, agent: false, family: 4,
                lookup: (_host, _options, cb) => cb(null, address, 4),
            }, response => {
                response.resume();
                resolve([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location);
            });
            req.on('error', reject);
            req.end();
        });
        if (!next) return;
        url = new URL(next, url);
        const found = sources.find(source => pageKey(source.url) === pageKey(url));
        if (found && url.protocol === 'https:' && !url.username && !url.password && !url.port) return found;
    }
}
