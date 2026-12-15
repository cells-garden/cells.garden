import { packager } from '@electron/packager';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dev, productName, appId } from './channel.cjs';

const source = resolve('dist-ext');
const output = resolve('dist-desktop');
const pkg = JSON.parse(await readFile('desktop/package.json', 'utf8'));
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
if (pkg.version !== manifest.version) throw new Error('Rebuild the extension and check desktop version.');

// Wrap the original PNGs in native icon containers without resampling the artwork.
async function bundleIcon() {
    if (process.platform === 'linux') return;
    const sizes = [16, 32, 48, 128];
    const images = await Promise.all(sizes.map(size => readFile(join(source, 'icons', 'icon-' + size + '.png'))));
    if (process.platform === 'darwin') {
        const chunk = (id, body) => {
            const header = Buffer.alloc(8);
            header.write(id);
            header.writeUInt32BE(body.length + 8, 4);
            return Buffer.concat([header, body]);
        };
        const file = join(output, 'garden.icns');
        await writeFile(file, chunk('icns', Buffer.concat([
            chunk('icp4', images[0]), chunk('icp5', images[1]), chunk('ic07', images[3]),
            chunk('ic09', await readFile('public/icon-512.png')),
        ])));
        return file;
    }
    const header = Buffer.alloc(6 + images.length * 16);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(images.length, 4);
    let offset = header.length;
    images.forEach((image, i) => {
        const at = 6 + 16 * i;
        header[at] = header[at + 1] = sizes[i];
        header.writeUInt16LE(1, at + 4);
        header.writeUInt16LE(32, at + 6);
        header.writeUInt32LE(image.length, at + 8);
        header.writeUInt32LE(offset, at + 12);
        offset += image.length;
    });
    const file = join(output, 'garden.ico');
    await writeFile(file, Buffer.concat([header, ...images]));
    return file;
}

// Stage an allowlist. No local environments, browser profiles, or development tools ship.
await mkdir(output, { recursive: true });
const stage = await mkdtemp(join(tmpdir(), 'garden-package-'));
try {
    for (const file of ['main.cjs', 'position.cjs', 'preload.cjs']) {
        await cp(join('desktop', file), join(stage, file));
    }
    await writeFile(join(stage, 'package.json'), JSON.stringify({
        ...pkg, name: dev ? pkg.name + '-dev' : pkg.name, productName, appId, dev,
    }));
    await cp('LICENSE', join(stage, 'LICENSE'));
    for (const file of ['newtab.html', 'popup.html', 'assets', 'icons']) {
        await cp(join(source, file), join(stage, 'ui', file), { recursive: true });
    }
    await writeFile(join(stage, 'ui', 'csp.txt'), manifest.content_security_policy.extension_pages);
    const folders = await packager({
        dir: stage, out: output, name: productName, appVersion: pkg.version,
        appBundleId: appId, icon: await bundleIcon(),
        electronVersion: pkg.devDependencies.electron, asar: true, prune: false, overwrite: true,
    });
    console.log(folders.join('\n'));
} finally {
    await rm(stage, { recursive: true, force: true });
}
