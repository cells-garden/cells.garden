#!/usr/bin/env node
// Renders the PNG icons for the Chrome extension and the PWA from
// public/icon.svg, in Chromium. Run with "npm run icons".
//
// Outputs:
//   ext/public/icons/icon-{16,32,48,128}.png   rounded corners, transparent outside
//   public/icon-{180,192,512}.png             square, full-bleed (180 is the iOS home screen icon)
//   public/icon-maskable-512.png               full-bleed, artwork in the central 80%
//   public/badge-96.png                        the plant alone, white on nothing: the
//                                              status bar badge of a notification (push-sw.js)
//
// "npm run icons -- --badge" renders the badge alone.
// "npm run icons -- --dev" packages the native star flower for dev installs only.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(ROOT, 'public', 'icon.svg'));
const src = `data:image/svg+xml;base64,${svg.toString('base64')}`;
// The icon's own background, so the maskable icon's margin continues it.
const BACKGROUND = /<rect width="\d+" height="\d+" fill="(#[0-9a-f]{6})"/i.exec(svg.toString())?.[1] ?? '#000000';

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(file, size, { radius = 0, inset = 0 } = {}) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:transparent">
        <div style="width:${size}px;height:${size}px;border-radius:${radius}px;overflow:hidden;background:${BACKGROUND};display:grid;place-items:center">
        <img src="${src}" style="width:${size - 2 * inset}px;height:${size - 2 * inset}px;display:block"></div></body>`);
    await page.locator('img').evaluate((img) => img.decode());
    writeFileSync(file, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
    console.log(`wrote ${relative(ROOT, file)}`);
}

/** A monochrome badge: the background gone, everything else white. Only its shape is shown. */
async function renderBadge(file, size) {
    const shape = svg.toString()
        .replace(/<rect width="\d+" height="\d+" fill="#[0-9a-f]{6}"\/>/i, '')
        .replace(/fill="#[0-9a-f]{6}"/gi, 'fill="#ffffff"');
    const shapeSrc = `data:image/svg+xml;base64,${Buffer.from(shape).toString('base64')}`;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:transparent">
        <img src="${shapeSrc}" style="width:${size}px;height:${size}px;display:block"></body>`);
    await page.locator('img').evaluate((img) => img.decode());
    writeFileSync(file, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
    console.log(`wrote ${relative(ROOT, file)}`);
}

if (process.argv.includes('--dev')) {
    const flower = readFileSync(join(ROOT, 'src/assets/pack/plant_11/flowers/flower2.png'));
    // Frame the bloom at (30.5, 16) in its 47 x 24 sprite within the maskable safe area.
    for (const size of [180, 192, 512]) {
        await page.setViewportSize({ width: size, height: size });
        await page.setContent(`<body style="margin:0;background:#1e1e1e;overflow:hidden">
            <img style="position:absolute;width:172%;left:-61.6%;top:-8.5%;image-rendering:pixelated"
                src="data:image/png;base64,${flower.toString('base64')}"></body>`);
        await page.locator('img').evaluate((img) => img.decode());
        await page.screenshot({ path: join(ROOT, 'public', `dev-icon-${size}.png`) });
    }
} else if (!process.argv.includes('--badge')) {
    for (const size of [16, 32, 48, 128]) {
        await render(join(ROOT, 'ext', 'public', 'icons', `icon-${size}.png`), size, { radius: Math.round(size * 3 / 16) });
    }
    for (const size of [180, 192, 512]) {
        await render(join(ROOT, 'public', `icon-${size}.png`), size);
    }
    await render(join(ROOT, 'public', 'icon-maskable-512.png'), 512, { inset: 512 * 0.1 });
}
if (!process.argv.includes('--dev')) await renderBadge(join(ROOT, 'public', 'badge-96.png'), 96);

await browser.close();
