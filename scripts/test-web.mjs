#!/usr/bin/env node
// Browser smoke test for the web build plus the PWA. Run with "npm run test:web".
//
// Starts "vite preview" on port 4173 (TEST_WEB_PORT overrides it, so two
// checkouts can test at once) against dist/ (building first when dist/
// is missing) and drives the garden with Playwright: plants seeds, adds cells
// to every zone, context menus, a plant's description and tags under its name,
// pan/zoom, reload persistence, the part a hover
// or a click means, one part's chip with the board hidden (hover, click, tap
// and hold, through a sync and a zoom), a mobile viewport with board toggles and the
// calm click flash. Then the PWA: the manifest and sw.js are served, the service
// worker takes control of the page, and the garden still renders offline.
//
// Console errors that are exactly network failures to Supabase/Google are
// tolerated (a sandbox may block those hosts; the app copes). Any other
// console error or page error fails the run. Set SCREENSHOTS=<dir> to save
// screenshots along the way.

import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { publicConfig } from './public-config.mjs';
import { collectChangelog } from './changelog.mjs';
import { checkPinStacks, checkPinTitles } from './test-pins.mjs';
import { checkAppearance } from './test-appearance.mjs';
import { checkDisplaySettings } from './test-display.mjs';
import { checkEmail } from './test-email.mjs';
import { checkAndRecycleTutorial, TUTORIAL_CELL_COUNT } from './test-tutorial.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_WEB_PORT) || 4173;
const BASE = `http://127.0.0.1:${PORT}/`;
const VITE = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const SHOTS = process.env.SCREENSHOTS || '';
const ICONS = ['icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
// The plant types in the pack, found the way assets.ts finds them: a folder with stem/ or flowers/ in it.
const PACK = join(ROOT, 'src', 'assets', 'pack');
const PLANT_TYPES = readdirSync(PACK, { withFileTypes: true })
    .filter((d) => d.isDirectory() && (existsSync(join(PACK, d.name, 'stem')) || existsSync(join(PACK, d.name, 'flowers'))))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

// "What's new" as the build has it: the same commits scripts/changelog.mjs gave
// vite build, so its newest sha is the one the popup counts from.
const CHANGELOG = await collectChangelog({ cwd: ROOT });
const CHANGELOG_SEEN_KEY = 'cells.garden/changelog-seen'; // src/core/changelog.ts

// Hosts the app talks to that a sandbox may block; failures to them are noise.
const BLOCKED_HOSTS = /supabase\.co|google\.com/;
const NETWORK_FAILURE = /ERR_TUNNEL_CONNECTION_FAILED|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_FAILED|Failed to fetch|Failed to load resource/;

function isBlockedNetworkNoise(text, url = '') {
    if (!NETWORK_FAILURE.test(text)) return false;
    if (BLOCKED_HOSTS.test(url) || BLOCKED_HOSTS.test(text)) return true;
    // "TypeError: Failed to fetch" carries no URL; only the Supabase client uses fetch() here.
    return /Failed to fetch/.test(text) && !/localhost|127\.0\.0\.1/.test(text);
}

async function shot(page, name) {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, name) });
}

function watchErrors(page, label, errors) {
    page.on('pageerror', (e) => {
        if (!isBlockedNetworkNoise(e.message)) errors.push(`${label} pageerror: ${e.message}`);
    });
    page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const url = m.location()?.url;
        if (isBlockedNetworkNoise(m.text(), url)) return;
        // "Failed to load resource" names no URL in its text; the console message carries it.
        errors.push(`${label} console: ${m.text()}${url && /Failed to load resource/.test(m.text()) ? ` (${url})` : ''}`);
    });
}

/**
 * What a seed cell shows under its name (garden.ts, createSeedMeta), counting
 * only what is on screen. Runs in the page, given the cell's selector.
 */
function seedMetaOf(selector) {
    const cell = document.querySelector(selector);
    const shown = (el) => !!el && el.getClientRects().length > 0;
    return {
        active: !!cell?.classList.contains('is-active'),
        meta: shown(cell?.querySelector('.seed-meta')),
        description: shown(cell?.querySelector('.seed-description')) ? cell.querySelector('.seed-description').textContent : null,
        addDescription: shown(cell?.querySelector('.seed-description-add')),
        tags: [...(cell?.querySelectorAll('.seed-tag') ?? [])].filter(shown).map((chip) => chip.dataset.tag),
        removable: [...(cell?.querySelectorAll('.seed-tag-remove') ?? [])].filter(shown).map((b) => b.getAttribute('aria-label')),
        addTag: shown(cell?.querySelector('.seed-tag-add')),
        field: cell?.querySelector('input')?.className ?? null,
        focused: document.activeElement?.className ?? null,
    };
}

/** A cell's menu: another of its kind first; in a build with accounts, Assign follows the highlight. */
async function cellMenu(page, highlight, kind) {
    const accounts = (await page.$('.auth-pill')) !== null;
    return [`New ${kind}`, 'Pin to garden', 'Delete', highlight, ...(accounts ? ['Assign'] : []), 'Move to', 'Convert to stem'];
}

// The zone icons are the pixel art in src/assets/pack/kanban_icons, masked in
// the text colour: each zone its own drawing, never smoothed, and a whole
// number of CSS pixels to each of the 9 art pixels a side, so no pixel is
// smeared across two.
async function checkZoneIcons(page, label) {
    const icons = await page.$$eval('.garden-zone .zone-icon', (els) => els.map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
            zone: el.closest('.garden-zone')?.classList[1],
            mask: style.maskImage || style.webkitMaskImage,
            rendering: style.imageRendering,
            scaleX: rect.width / 9,
            scaleY: rect.height / 9,
        };
    }));
    const zones = new Set(icons.map((icon) => icon.zone));
    assert(['flowers-zone', 'stem-zone', 'roots-zone', 'minerals-zone'].every((z) => zones.has(z)), `${label}: a zone lost its icon: ${JSON.stringify(icons)}`);
    const drawings = new Map();
    for (const icon of icons) {
        assert(/^url\(/.test(icon.mask), `${label}: a zone icon has no drawing: ${JSON.stringify(icon)}`);
        assert.equal(drawings.get(icon.zone) ?? icon.mask, icon.mask, `${label}: one zone shows two drawings`);
        drawings.set(icon.zone, icon.mask);
        assert.equal(icon.rendering, 'pixelated', `${label}: a zone icon is smoothed: ${JSON.stringify(icon)}`);
        assert(Number.isInteger(icon.scaleX) && icon.scaleX >= 1 && icon.scaleX === icon.scaleY,
            `${label}: a zone icon is not a whole number of CSS pixels per art pixel: ${JSON.stringify(icon)}`);
    }
    assert.equal(new Set(drawings.values()).size, drawings.size, `${label}: two zones share a drawing`);
    console.log(`${label} zone icons:`, [...new Set(icons.map((icon) => `9x9 at ${icon.scaleX}x`))].join(', '));
}

// The garden on screen is the stored one, drawn whole: no redraw under way,
// every plant drawn part by part (renderPlantSprite leaves data-width when it
// is done), then a moment for the horizon, which settles two frames after a
// swap. A save writes the store before it draws, so counting the parts against
// the store waits out the redraw an edit starts, too. A plant on standby draws
// no minerals while the garden hides them (standbyHidesMinerals, on unless off).
async function gardenSettled(page) {
    await page.waitForFunction(() => {
        const garden = JSON.parse(localStorage.getItem('cells.garden/v1') || 'null');
        if (!garden || document.querySelector('.garden-render-stage')) return false;
        const wrappers = [...document.querySelectorAll('.garden-plant-wrapper')];
        const parts = document.querySelectorAll('.garden-plant-wrapper .garden-part[data-item-id]').length;
        const hidesMinerals = garden.settings?.standbyHidesMinerals !== false;
        const cells = garden.projects.reduce((n, p) => n + 1 + p.flowers.length + p.stem.length + p.roots.length
            + (p.standby && hidesMinerals ? 0 : p.minerals.length), 0);
        return wrappers.length === garden.projects.length && wrappers.every((w) => w.dataset.width) && parts === cells;
    });
    await page.waitForTimeout(200);
}

// In the page: a part's sprite read the way the garden reads it, to tell its
// own pixels from the see-through rest of its box (drawnAt) and to find where
// they are on screen (drawnRect). Installed once per page load.
function spriteReader() {
    if (window.__parts) return;
    const sprites = new Map();
    const spriteOf = async (part) => {
        const url = /url\("?(.*?)"?\)/.exec(part.style.backgroundImage || part.style.getPropertyValue('mask-image'))?.[1];
        if (!url) return null;
        if (!sprites.has(url)) {
            const img = new Image();
            img.src = url;
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            sprites.set(url, { w: canvas.width, h: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data });
        }
        return sprites.get(url);
    };
    // Firmly drawn at a point: a spot to point at, not an edge.
    const drawnAt = async (part, x, y) => {
        const sprite = await spriteOf(part);
        if (!sprite) return true;
        const r = part.getBoundingClientRect();
        const col = Math.floor(((x - r.left) / r.width) * sprite.w);
        const row = Math.floor(((y - r.top) / r.height) * sprite.h);
        const ax = part.dataset.flipped ? sprite.w - 1 - col : col;
        return ax >= 0 && row >= 0 && ax < sprite.w && row < sprite.h && sprite.data[(row * sprite.w + ax) * 4 + 3] > 128;
    };
    const drawnRect = async (part) => {
        const sprite = await spriteOf(part);
        const r = part.getBoundingClientRect();
        let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
        for (let y = 0; sprite && y < sprite.h; y++) {
            for (let x = 0; x < sprite.w; x++) {
                if (sprite.data[(y * sprite.w + x) * 4 + 3] <= 32) continue;
                x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            }
        }
        if (x1 < 0) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        const sx = r.width / sprite.w, sy = r.height / sprite.h;
        const [from, to] = part.dataset.flipped ? [sprite.w - 1 - x1, sprite.w - x0] : [x0, x1 + 1];
        return { left: r.left + from * sx, top: r.top + y0 * sy, right: r.left + to * sx, bottom: r.top + (y1 + 1) * sy };
    };
    window.__parts = { spriteOf, drawnAt, drawnRect };
}

// A point on a plant part's own pixels with no part drawn over it there: the
// part a tap or a hover at that point means. A sprite's box is mostly
// see-through; `covered` asks for a point under another part's box, where only
// a pixel-true hit test finds the part underneath. Whole pixels, as a mouse
// event reports them.
async function partSpot(page, selector, { covered = false } = {}) {
    await page.evaluate(spriteReader);
    return page.evaluate(async ({ selector, covered }) => {
        const { spriteOf, drawnAt } = window.__parts;
        for (const part of document.querySelectorAll(selector)) {
            const sprite = await spriteOf(part);
            if (!sprite) continue;
            const r = part.getBoundingClientRect();
            const cells = [];
            for (let row = 0; row < sprite.h; row++) for (let col = 0; col < sprite.w; col++) cells.push([col, row]);
            cells.sort((a, b) => Math.hypot(a[0] - sprite.w / 2, a[1] - sprite.h / 2) - Math.hypot(b[0] - sprite.w / 2, b[1] - sprite.h / 2));
            for (const [col, row] of cells) {
                const x = Math.floor(r.left + ((col + 0.5) * r.width) / sprite.w);
                const y = Math.floor(r.top + ((row + 0.5) * r.height) / sprite.h);
                if (!(await drawnAt(part, x, y))) continue;
                const stack = document.elementsFromPoint(x, y);
                const at = stack.indexOf(part);
                // On screen, and under nothing but other parts' boxes (not the board, a button, a chip).
                if (at === -1 || stack.slice(0, at).some((el) => !el.matches('.garden-part'))) continue;
                if (covered !== (at > 0)) continue;
                let over = false;
                for (const el of stack.slice(0, at)) over ||= await drawnAt(el, x, y);
                if (!over) return { x, y, itemId: part.dataset.itemId, covered: at > 0 };
            }
        }
        return null;
    }, { selector, covered });
}

// A point on the garden with nothing on it: no part, no chip, no worm (which
// starts drawing), no menu, no button.
async function emptySpot(page) {
    return page.evaluate(() => {
        const frame = document.querySelector('.garden-canvas-viewport').getBoundingClientRect();
        for (let fy = 0.92; fy > 0.08; fy -= 0.04) {
            for (let fx = 0.1; fx < 0.95; fx += 0.08) {
                const x = Math.floor(frame.left + frame.width * fx);
                const y = Math.floor(frame.top + frame.height * fy);
                const el = document.elementFromPoint(x, y);
                if (el?.closest('.garden-canvas-viewport') && !el.closest('.garden-part, .garden-peek-chip, .garden-worm-hitbox, .garden-context-menu, button')) return { x, y };
            }
        }
        return null;
    });
}

// The chip over the garden and the part it speaks for, as a reader sees them:
// the part is its own pixels, not its mostly see-through box.
async function checkBoardToggle(page) {
    const button = page.locator('.garden-board-toggle');
    const original = await button.getAttribute('aria-expanded');
    assert.equal(await page.locator('.garden-pan-toggle, .garden-pan-layer, .garden-pan-exit').count(), 0);
    const snapshot = () => page.evaluate(() => {
        const rect = el => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height];
        };
        return [...document.querySelectorAll('.garden-world, .garden-plant-wrapper, .garden-pin-head')].map(rect);
    });
    const before = await snapshot();
    assert(before.length > 0);
    for (const expanded of [original === 'false', original === 'true']) {
        await button.click();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await button.getAttribute('aria-expanded'), String(expanded));
        assert.equal(await page.locator('.garden-bottom-half').isVisible(), expanded);
        assert.deepEqual(await snapshot(), before, 'the board must leave the camera, plants and pinned titles in place');
    }
}

async function checkDrawingFrame(page, frame) {
    const toolbar = page.getByRole('group', { name: 'Drawing tools' });
    await toolbar.waitFor();
    assert.deepEqual(await toolbar.boundingBox(), frame, 'the drawing tools keep the exact account frame');
    assert.equal(await page.locator('.auth-pill, .garden-files-button').first().isVisible(), false);
    assert.equal(await page.locator('.garden-board-toggle').isVisible(), true);
    assert.equal(await toolbar.locator('button').count(), 4);
    assert(await toolbar.locator('button').evaluateAll(buttons => buttons.every(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return width > 0 && height > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === button;
    })), 'each drawing control is directly tappable');
}

async function chipState(page) {
    await page.evaluate(spriteReader);
    return page.evaluate(async () => {
        const chips = [...document.querySelectorAll('.garden-peek-chip.is-visible')];
        const parts = [...document.querySelectorAll('.garden-part-peeked')];
        const chip = chips[0];
        if (!chip) return { count: 0, marked: parts.length, rings: document.querySelectorAll('.garden-peek-ring').length };
        const c = chip.getBoundingClientRect();
        const p = parts[0] ? await window.__parts.drawnRect(parts[0]) : null;
        const frame = chip.closest('.garden-canvas-viewport').getBoundingClientRect();
        return {
            count: chips.length,
            id: chip.dataset.id,
            text: chip.textContent.trim(),
            column: !!chip.querySelector('.project-column, .column-card, .garden-zone, .zone-add-btn'),
            pinned: chip.classList.contains('is-selected'),
            editing: chip.classList.contains('is-editing'),
            pointer: getComputedStyle(chip).pointerEvents,
            marked: parts.length,
            markedId: parts[0]?.dataset.itemId,
            markedPlant: parts[0]?.closest('.garden-plant-wrapper')?.dataset.projectId,
            // One ring, on the marked part's plant.
            rings: document.querySelectorAll('.garden-peek-ring').length,
            ringOnPlant: !!parts[0] && document.querySelector('.garden-peek-ring')?.parentElement === parts[0].closest('.garden-plant-wrapper'),
            inView: c.left >= Math.max(0, frame.left) && c.top >= Math.max(0, frame.top)
                && c.right <= Math.min(innerWidth, frame.right) && c.bottom <= Math.min(innerHeight, frame.bottom),
            overlapsPart: !!p && c.left < p.right && c.right > p.left && c.top < p.bottom && c.bottom > p.top,
            rect: [Math.round(c.left), Math.round(c.top), Math.round(c.width), Math.round(c.height)],
            part: p && [p.left, p.top, p.right, p.bottom].map(Math.round),
        };
    });
}

// The title is the top edge of the note, even at the bottom of the screen.
async function pinnedTitle(page, selector) {
    return page.locator(selector).evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect();
        const pane = el.parentElement.getBoundingClientRect();
        const header = 3 + 34 + Math.max(0, Math.floor((height - 4) / 24) - 1) * 24;
        return [left, Math.max(pane.top, Math.min(top, pane.bottom - header - 170 - 8)), width, header];
    });
}

async function pinFrame(page, selector = '.garden-pin') {
    return page.locator(selector).evaluate(el => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return [left, top, width, height];
    });
}

// Measure against the rendered canvas, independently of the saved pin data.
async function canvasPoint(page, selector = '.garden-pin') {
    return page.locator(selector).evaluate(el => {
        const world = document.querySelector('.garden-world');
        const rect = world.getBoundingClientRect();
        const zoom = rect.width / world.offsetWidth;
        const sky = parseFloat(getComputedStyle(world).getPropertyValue('--sky'));
        const pin = el.getBoundingClientRect();
        return [(pin.left - rect.left) / zoom, (pin.top - rect.top) / zoom - sky];
    });
}

// Measure the whole tab in garden coordinates, including its body and controls.
async function canvasSize(page, selector) {
    return page.locator(selector).evaluate(el => {
        const world = document.querySelector('.garden-world');
        const scale = world.getBoundingClientRect().width / world.offsetWidth;
        const rect = el.getBoundingClientRect();
        return [rect.width / scale, rect.height / scale];
    });
}

function samePoint(actual, expected, message) {
    assert(actual.every((value, i) => Math.abs(value - expected[i]) < 0.01),
        `${message}: ${actual} vs ${expected}`);
}

// Wait for the chip, its ring and any menu to be gone; say what stayed if they do not go.
async function peekGone(page, label) {
    try {
        await page.waitForFunction(() => !document.querySelector('.garden-context-menu, .garden-peek-chip.is-visible, .garden-part-peeked, .garden-peek-ring'), null, { timeout: 5000 });
    } catch {
        const left = await page.evaluate(() => ({
            menu: !!document.querySelector('.garden-context-menu'),
            chips: [...document.querySelectorAll('.garden-peek-chip')].map((c) => `${c.className} ${c.dataset.id} ${c.isConnected}`),
            peeked: [...document.querySelectorAll('.garden-part-peeked')].map((p) => p.dataset.itemId),
            rings: document.querySelectorAll('.garden-peek-ring').length,
            active: document.activeElement?.className ?? document.activeElement?.tagName,
        }));
        throw new Error(`${label}: the chip should be gone: ${JSON.stringify(left)}`);
    }
}

// Watch a board cell through its click flash, frame by frame: it must never
// grow past its own box (a scaled cell was clipped by its card).
function watchFlash(page, itemId) {
    return page.evaluate((id) => {
        window.__flash = [];
        const start = performance.now();
        const tick = () => {
            const cell = [...document.querySelectorAll('.kanban-scroll-container .garden-item, .kanban-scroll-container .seed-content')]
                .find((el) => el.dataset.id === id);
            if (cell?.classList.contains('is-click-flash')) {
                const r = cell.getBoundingClientRect();
                const card = cell.closest('.column-card').getBoundingClientRect();
                const style = getComputedStyle(cell);
                window.__flash.push({
                    transform: style.transform,
                    background: style.backgroundColor,
                    animation: style.animationName,
                    inside: r.left >= card.left - 0.5 && r.right <= card.right + 0.5 && r.top >= card.top - 0.5 && r.bottom <= card.bottom + 0.5,
                });
            }
            if (performance.now() - start < 1100) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }, itemId);
}

async function checkFlash(page, label) {
    await page.waitForTimeout(1200);
    const samples = await page.evaluate(() => window.__flash);
    const colours = new Set(samples.map((s) => s.background));
    console.log(`${label} click flash:`, samples.length, 'frames,', colours.size, 'colours, transforms', [...new Set(samples.map((s) => s.transform))]);
    assert(samples.length > 0, `${label}: the cell never flashed`);
    assert(samples.every((s) => s.transform === 'none'), `${label}: the flash transformed the cell: ${JSON.stringify(samples)}`);
    assert(samples.every((s) => s.inside), `${label}: the flash reached past the cell's card: ${JSON.stringify(samples)}`);
    assert(samples.some((s) => s.animation === 'garden-cell-click-flash') && colours.size > 1, `${label}: the flash should tint the cell: ${JSON.stringify(samples)}`);
}

// ---------------------------------------------------------------------------
// Build + preview server
// ---------------------------------------------------------------------------

function ensureBuild() {
    if (existsSync(join(ROOT, 'dist', 'index.html'))) return;
    console.log('dist/index.html missing, running "npm run build:web" first');
    execSync('npm run build:web', { cwd: ROOT, stdio: 'inherit' });
}

async function startPreview() {
    const child = spawn(process.execPath, [VITE, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    let exited = null;
    child.on('exit', (code, signal) => { exited = { code, signal }; });

    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        if (exited) throw new Error(`vite preview exited early (${exited.code ?? exited.signal}):\n${output}`);
        // Vite colors its startup banner, so matching raw stdout is brittle.
        // --strictPort guarantees another process cannot silently steal the port;
        // poll the actual loopback endpoint instead.
        try {
            const res = await fetch(BASE);
            if (res.ok) return child;
        } catch {
            // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    child.kill('SIGKILL');
    throw new Error(`vite preview did not answer on ${BASE} within 30 s:\n${output}`);
}

function stopPreview(child) {
    return new Promise((resolve) => {
        if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
        const force = setTimeout(() => child.kill('SIGKILL'), 3000);
        child.once('exit', () => { clearTimeout(force); resolve(); });
        child.kill('SIGTERM');
    });
}

// ---------------------------------------------------------------------------
// The scenario
// ---------------------------------------------------------------------------

/**
 * Every context but changelogScenario's has already seen "What's new", so the
 * popup never covers what a scenario clicks. Returns the unmarked newContext.
 */
function changelogSeenByDefault(browser) {
    const seen = (ctx) => ctx.addInitScript(({ key, sha }) => {
        try { if (!localStorage.getItem(key)) localStorage.setItem(key, sha); } catch { /* no storage */ }
    }, { key: CHANGELOG_SEEN_KEY, sha: CHANGELOG.entries[0]?.sha ?? '' });
    const newContext = browser.newContext.bind(browser);
    const newPage = browser.newPage.bind(browser);
    browser.newContext = async (...args) => {
        const ctx = await newContext(...args);
        await seen(ctx);
        return ctx;
    };
    browser.newPage = async (...args) => {
        const page = await newPage(...args);
        await seen(page.context());
        return page;
    };
    return newContext;
}

/**
 * "What's new" (src/web/changelog.ts): nothing on a first visit, the changes
 * since the last visit on a return, and gone for good after "Nice".
 */
async function changelogScenario(newContext, errors) {
    const { entries } = CHANGELOG;
    assert(entries.length > 0, 'the build carries at least the commit it was built from');
    const ctx = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, colorScheme: 'dark' });
    const page = await ctx.newPage();
    watchErrors(page, 'changelog', errors);
    const settle = async () => {
        await page.waitForFunction(() => !!window.garden);
        await page.waitForTimeout(1500);
    };
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await settle();
    assert.equal(await page.locator('.garden-changelog-modal').count(), 0, "a first visit has no What's new");
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHANGELOG_SEEN_KEY), entries[0].sha, 'a first visit counts from the newest change');

    // Back after one more deploy (or, with a one-commit history, after a long time away).
    const older = entries[1]?.sha ?? 'a-deploy-long-gone';
    await page.evaluate(({ key, sha }) => localStorage.setItem(key, sha), { key: CHANGELOG_SEEN_KEY, sha: older });
    await page.reload({ waitUntil: 'networkidle' });
    const modal = page.locator('.garden-changelog-modal');
    await modal.waitFor({ timeout: 5000 });
    assert.equal(await modal.locator('h2').textContent(), "What's new");
    const titles = await modal.locator('.garden-changelog li span').allTextContents();
    assert.deepEqual(titles, entries[1] ? [entries[0].title] : entries.slice(0, 6).map(e => e.title), 'only what is new since the last visit');
    const box = await modal.boundingBox();
    assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, 'the popup fits a phone');
    await shot(page, '21-whats-new-phone.png');
    await modal.getByRole('button', { name: 'Nice' }).click();
    await modal.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHANGELOG_SEEN_KEY), entries[0].sha);
    await page.reload({ waitUntil: 'networkidle' });
    await settle();
    assert.equal(await page.locator('.garden-changelog-modal').count(), 0, 'shown once, not again');
    await ctx.close();
    console.log(`What's new: ${titles.length} shown of ${entries.length}, newest "${entries[0].title}"`);
}

async function snowScenario(browser, errors) {
    const layer = async (url, options = {}) => {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'UTC', ...options });
        const page = await ctx.newPage();
        watchErrors(page, 'snow', errors);
        await page.clock.setFixedTime(new Date('2026-12-01T00:30:00Z'));
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.waitForSelector('.garden-bg-layer');
        return { ctx, page, snow: page.locator('.garden-snow-layer') };
    };
    const falling = await layer(`${BASE}?snow`);
    const scene = falling.page.locator('.garden-world.is-frosty');
    assert.equal(await scene.locator('.garden-ant, .garden-firefly').count(), 0, 'insects sleep during frost');
    assert.equal(await scene.locator('.garden-sky-light').evaluate(el => getComputedStyle(el).mixBlendMode), 'multiply');
    assert.equal(await scene.locator('.garden-sky-light').evaluate(el => getComputedStyle(el).opacity), '0.27');
    const depths = await scene.evaluate(world => {
        // Check the item layer's stacking order even on days with no items.
        const probe = document.createElement('div');
        world.append(probe);
        const layers = ['garden-bg-layer', 'garden-snow-back-layer', 'garden-items-layer',
            'garden-grass-layer', 'garden-plants-layer', 'garden-snow-layer'];
        const values = layers.map(name => {
            probe.className = name;
            return Number(getComputedStyle(world.querySelector('.' + name)).zIndex);
        });
        probe.remove();
        return values;
    });
    assert(depths.every((z, i) => !i || z > depths[i - 1]), 'dim flakes behind items, bright flakes above plants: ' + depths);
    const style = await falling.snow.evaluate(el => {
        const css = getComputedStyle(el);
        const ground = document.querySelector('.garden-ground-layer').getBoundingClientRect();
        // Measured in the world's own CSS pixels (clientWidth), as the sprites are sized: the
        // garden's pan and zoom transform scales the canvas with everything else on screen.
        return { tag: el.tagName, render: css.imageRendering, z: css.zIndex, events: css.pointerEvents, bottom: el.getBoundingClientRect().bottom, horizon: ground.top, scale: [el.clientWidth / el.width, el.clientHeight / el.height] };
    });
    assert.equal(style.tag, 'CANVAS', 'the snow is drawn flake by flake');
    assert.deepEqual([style.render, style.z, style.events], ['pixelated', '9', 'none'], 'in front of the plants, on the pixel grid, never in the way of a click');
    assert(style.scale.every((s) => Math.abs(s - 4) < 0.1), `one canvas pixel per art pixel, ${style.scale}`);
    assert(Math.abs(style.bottom - style.horizon) < 1, 'it falls to the horizon, not into the ground');
    const flakes = () => falling.snow.evaluate(el => {
        const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
        const lit = [];
        for (let i = 3; i < data.length; i += 4) if (data[i]) lit.push(i);
        return lit;
    });
    await falling.page.waitForTimeout(300);
    const before = await flakes();
    await falling.page.waitForTimeout(600);
    const after = await flakes();
    assert(before.length > 20, `flakes in the sky: ${before.length}`);
    assert.notDeepEqual(before, after, 'and they fall');
    await falling.page.waitForSelector('.garden-part.has-snow-cap');
    const caps = await falling.page.evaluate(() => {
        const parts = [...document.querySelectorAll('.garden-plants-layer .garden-part')];
        const capped = parts.filter(p => p.classList.contains('has-snow-cap'));
        const after = getComputedStyle(capped[0], '::after');
        return {
            kinds: [...new Set(capped.map(p => [...p.classList].find(c => /^garden-(stem|flower|seed|root|mineral)-part$/.test(c))))],
            image: after.backgroundImage,
            events: after.pointerEvents,
        };
    });
    assert(caps.kinds.length && caps.kinds.every(k => k === 'garden-stem-part' || k === 'garden-flower-part'), `snow lies only on what grows above ground: ${caps.kinds}`);
    assert.match(caps.image, /^url\("data:image\/png/, 'the snow on a part is drawn from its own pixels');
    assert.equal(caps.events, 'none', 'the snow on a part is never in the way of a click');
    const grass = readFileSync(join(ROOT, 'src/assets/grass.png')).toString('base64');
    const checkGrass = async page => {
        const layer = page.locator('.garden-grass-layer');
        assert.equal(await layer.count(), 1, 'one strip of grass along the horizon');
        const bare = await layer.evaluate((el, png) =>
            getComputedStyle(el).backgroundImage === `url("data:image/png;base64,${png}")`
            && !el.matches('.has-snow, .has-snow-cap')
            && getComputedStyle(el, '::after').backgroundImage === 'none', grass);
        assert(bare, 'the grass shows the native artwork without a snow cap');
    };
    await checkGrass(falling.page);
    await shot(falling.page, '22-snow.png');
    await falling.page.emulateMedia({ reducedMotion: 'reduce' });
    await falling.snow.waitFor({ state: 'detached' });
    assert.equal(await scene.locator('.garden-snow-back-layer').count(), 0, 'both layers stop when motion is reduced');
    await scene.locator('.garden-part.has-snow-cap').first().waitFor({ state: 'attached' });
    await falling.page.emulateMedia({ reducedMotion: 'no-preference' });
    await falling.snow.waitFor({ state: 'attached' });
    assert.equal(await scene.locator('.garden-snow-back-layer').count(), 1, 'falling snow can resume without a reload');
    await falling.ctx.close();
    // iPhones and iPads run the garden light (data-lite); the snow falls there too.
    // Installed iOS can report a viewport one status bar shorter than the screen.
    const lite = await browser.newContext({
        viewport: { width: 390, height: 797 }, screen: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    await lite.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { value: true }); });
    const litePage = await lite.newPage();
    watchErrors(litePage, 'snow lite', errors);
    await litePage.goto(`${BASE}?snow`, { waitUntil: 'networkidle' });
    await litePage.waitForSelector('.garden-snow-layer');
    const launchStyle = await litePage.locator('head style[media*="standalone"]').textContent();
    assert.match(launchStyle, /html,\s*body,\s*#app\s*\{[^}]*height:\s*100vh/, 'the installed document must request the large viewport before scripts run');
    assert.equal(await litePage.evaluate(() => document.documentElement.dataset.lite), 'true', 'an iPhone runs the garden light');
    assert.equal(await litePage.evaluate(() => getComputedStyle(document.querySelector('.garden-snow-layer')).display), 'block', 'the snow falls in lite mode');
    await checkGrass(litePage);
    const bottom = selector => litePage.locator(selector).evaluate(el => el.getBoundingClientRect().bottom);
    async function fillsScreen(label, height = 844) {
        for (const selector of ['html', 'body', '#app', '.garden-canvas-viewport']) {
            assert.equal(await bottom(selector), height, label + ' ' + selector);
        }
        assert.equal(await litePage.locator('#app').evaluate(el => getComputedStyle(el).position), 'relative',
            'the garden contributes its height to the Home Screen page');
        await litePage.waitForFunction(h => {
            const world = document.querySelector('.garden-world').getBoundingClientRect();
            const ground = document.querySelector('.garden-ground-layer').getBoundingClientRect();
            return world.top <= 1 && ground.bottom >= h - 1 && world.left <= 1 && world.right >= innerWidth - 1;
        }, height);
        assert.match(await litePage.evaluate(() => getComputedStyle(document.documentElement).backgroundImage), /^url\(/,
            'the same void tile continues behind the full-screen garden');
    }
    assert.equal(await litePage.getAttribute('.garden-board-toggle', 'aria-expanded'), 'false', 'an iPhone starts with the board closed');
    await fillsScreen('board hidden');
    const touch = await lite.newCDPSession(litePage);
    async function zoomOut(label) {
        const pinch = d => [{ x: 195 - d, y: 400, id: 0 }, { x: 195 + d, y: 400, id: 1 }];
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pinch(120) });
        for (const spread of [95, 80, 60]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinch(spread) });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await litePage.waitForSelector('.garden-world.garden-fill-soil');
        await litePage.waitForTimeout(380);
        const bounds = await litePage.evaluate(() => {
            const box = cls => document.querySelector(cls).getBoundingClientRect();
            return { world: box('.garden-world').bottom, sky: box('.garden-sky-color-layer').bottom,
                horizon: box('.garden-ground-layer').top, soil: box('.garden-ground-layer').bottom };
        });
        assert(bounds.world < 800, label + ' the pinch still zooms out');
        assert(Math.abs(bounds.sky - bounds.horizon) < 1, label + ' soil begins at the original horizon');
        assert(bounds.soil >= 843 && bounds.soil < 846, label + ' the soil reaches the physical bottom after pinch');
    }
    await zoomOut('board hidden');
    await litePage.reload({ waitUntil: 'networkidle' });
    await fillsScreen('reopened with hidden board');
    await checkBoardToggle(litePage);
    const heights = await litePage.locator('.garden-canvas-viewport').evaluate(garden => ({
        viewport: innerHeight, screen: screen.height, app: document.querySelector('#app').clientHeight,
        garden: garden.clientHeight,
    }));
    assert.deepEqual(heights, { viewport: 797, screen: 844, app: 844, garden: 844 },
        'the installed garden reaches the bottom of the physical screen');
    await litePage.setViewportSize({ width: 390, height: 844 });
    await litePage.waitForFunction(() => document.documentElement.style.getPropertyValue('--app-height') === '844px');
    await fillsScreen('after the Home Screen expands');
    await zoomOut('expanded Home Screen');
    await checkBoardToggle(litePage);
    await shot(litePage, '22c-iphone-soil.png');
    await litePage.setViewportSize({ width: 844, height: 390 });
    await litePage.waitForFunction(() => document.querySelector('.garden-canvas-viewport').clientHeight === 390);
    assert.equal(await bottom('.garden-canvas-viewport'), 390, 'rotation to landscape uses the short screen side');
    await fillsScreen('landscape', 390);
    await litePage.setViewportSize({ width: 390, height: 844 });
    await litePage.waitForFunction(() => document.querySelector('.garden-canvas-viewport').clientHeight === 844);
    await fillsScreen('portrait again');
    await shot(litePage, '22b-iphone-garden.png');
    await litePage.tap('.garden-board-toggle');
    assert.equal(await bottom('.kanban-scroll-container'), 844, 'the board reaches the bottom after rotation');
    await litePage.clock.setFixedTime(new Date('2026-07-01T12:00:00Z'));
    await litePage.goto(BASE, { waitUntil: 'networkidle' });
    assert.equal(await litePage.getAttribute('.garden-board-toggle', 'aria-expanded'), 'true', 'the iPhone remembers an explicit choice');
    await litePage.tap('.garden-board-toggle');
    const ant = litePage.locator('.garden-ant');
    const start = await ant.evaluate(el => el.style.left);
    await litePage.waitForFunction(left => {
        const now = document.querySelector('.garden-ant')?.style.left;
        return now && now !== left;
    }, start, { timeout: 5000 });
    const mobileFlies = litePage.locator('.garden-firefly:visible');
    assert.equal(await mobileFlies.count(), 4, 'lite mode uses the mobile firefly count');
    const skyMotion = () => litePage.evaluate(() => ({
        clouds: getComputedStyle(document.querySelector('.garden-cloud-layer')).backgroundPositionX,
        flies: [...document.querySelectorAll('.garden-firefly')].map(f => f.style.transform),
    }));
    const summer = await skyMotion();
    await litePage.waitForTimeout(650);
    const later = await skyMotion();
    assert.notEqual(later.clouds, summer.clouds, 'clouds move in lite mode');
    assert.notDeepEqual(later.flies, summer.flies, 'fireflies move in lite mode');
    const summerFly = await mobileFlies.first().elementHandle();
    await litePage.emulateMedia({ reducedMotion: 'reduce' });
    await litePage.waitForFunction(() => window.garden.view.fireflyRAF === null);
    const quiet = await skyMotion();
    await litePage.waitForTimeout(450);
    assert.deepEqual(await skyMotion(), quiet, 'clouds and fireflies respect reduced motion');
    await litePage.emulateMedia({ reducedMotion: 'no-preference' });
    await litePage.waitForFunction(() => window.garden.view.fireflyRAF !== null);
    await litePage.waitForFunction(before => [...document.querySelectorAll('.garden-firefly')]
        .some((fly, i) => fly.style.transform !== before[i]), quiet.flies);
    assert(await summerFly.evaluate(fly => fly.isConnected), 'fireflies pause and resume without being replaced');
    await lite.close();
    for (const [url, options, why] of [
        [`${BASE}?snow=0`, {}, '?snow=0 turns it off'],
        [`${BASE}?snow`, { reducedMotion: 'reduce' }, 'not for those who asked for less motion'],
    ]) {
        const still = await layer(url, options);
        assert.equal(await still.snow.count(), 0, why);
        assert.equal(await still.page.locator('.garden-snow-back-layer').count(), 0, why);
        await still.page.waitForSelector('.garden-plants-layer .garden-part');
        await checkGrass(still.page);
        const capped = await still.page.locator('.garden-part.has-snow-cap').count();
        if (options.reducedMotion) assert(capped > 0, 'snow still lies on the plants without the falling');
        else {
            assert.equal(capped, 0, '?snow=0 leaves the plants bare');
            assert.equal(await still.page.locator('.garden-ant, .garden-firefly').count(), 0, 'insects sleep even on clear winter days');
            await still.page.clock.setFixedTime(new Date('2027-03-01T00:00:00Z'));
            await still.page.reload({ waitUntil: 'networkidle' });
            await still.page.waitForSelector('.garden-ant', { state: 'attached' });
            assert.equal(await still.page.locator('.garden-firefly').count(), 8, 'fireflies return on March 1');
            // Hold the first two flies over a transparent and an opaque pixel in
            // the bottom stem. Give them both a chance to land on the next frame.
            await still.page.evaluate(spriteReader);
            const landed = await still.page.evaluate(async () => {
                const stem = document.querySelector('.garden-stem-part');
                const plant = stem.closest('.garden-plant-wrapper');
                const { w, h, data } = await window.__parts.spriteOf(stem);
                const flies = window.garden.view.fireflyState.slice(0, 2);
                for (const [i, fly] of flies.entries()) {
                    // This far down the stem, no other sprite can overlap it.
                    const row = h - 4;
                    const col = Array.from({ length: w }, (_, x) => x)
                        .find(x => (data[(row * w + x) * 4 + 3] > 32) === Boolean(i));
                    if (col === undefined) throw new Error('Cannot find a test pixel in the tutorial stem');
                    Object.assign(fly, {
                        cx: parseFloat(plant.style.left) + (col - w / 2) * 4,
                        cy: parseFloat(plant.style.top) - 16,
                        perch: null, vx: 0, vy: 0, rx: 5, ry: 5, spX: 0, spY: 0, phase: 0,
                    });
                }
                const random = Math.random;
                try {
                    Math.random = () => 0;
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    return flies.map(f => f.perch === stem);
                } finally {
                    Math.random = random;
                }
            });
            assert.deepEqual(landed, [false, true], 'fireflies can land only on the drawn part of a stem');
        }
        await still.ctx.close();
    }
    console.log('snow: falls in front of the plants and settles on them with ?snow, lies still with reduced motion, and not at all with ?snow=0');
}

async function boldScenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    watchErrors(page, 'bold text', errors);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    const title = 'Grow <b>seeds</b> today';
    await page.locator('.minerals-zone .zone-add-btn').first().click();
    const draft = page.locator('.garden-item.is-draft');
    await draft.fill(title);
    await draft.press('ControlOrMeta+a');
    await draft.press('ControlOrMeta+b');
    await draft.press('Enter');
    const cell = page.locator('.garden-item[data-id]').filter({ hasText: title });
    await cell.locator('b').waitFor();
    assert.equal(await cell.locator('b').textContent(), title, 'a new bold task saves literal text');
    await cell.dblclick();
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.press('Enter');
    assert.equal(await cell.locator('b').count(), 0, 'toggling bold off changes no text');
    await cell.dblclick();
    await cell.evaluate(el => {
        const text = el.firstChild;
        window.getSelection().setBaseAndExtent(text, 8, text, 13);
    });
    await page.keyboard.press('ControlOrMeta+b');
    await page.keyboard.press('Enter');
    await page.waitForFunction(title => {
        const item = JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].minerals.find(i => i.content === title);
        return JSON.stringify(item?.bold) === '[[8,13]]' && !item.highlighted;
    }, title, { timeout: 5000 });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await cell.textContent(), title);
    assert.equal(await cell.locator('b').textContent(), 'seeds', 'only selected text stays bold across a reload');
    assert.equal(await cell.locator('b b').count(), 0, 'the literal tag is never parsed');
    // Inside an editor the next double-click should replace just one word.
    for (const field of [cell, page.locator('.seed-content').first()]) {
        await field.dblclick();
        await page.keyboard.insertText('First middle last');
        const point = await page.locator('.draggable-cell.is-editing').evaluate(el => {
            const text = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
            const range = el.ownerDocument.createRange();
            range.setStart(text, 7);
            range.setEnd(text, 10);
            const rect = range.getBoundingClientRect();
            return [rect.x + rect.width / 2, rect.y + rect.height / 2];
        });
        await page.mouse.click(...point);
        assert(await page.evaluate(() => getSelection().isCollapsed));
        await page.mouse.dblclick(...point);
        assert.equal(await page.evaluate(() => getSelection().toString()), 'middle');
        await page.keyboard.insertText('new');
        assert.equal(await page.locator('.draggable-cell.is-editing').innerText(), 'First new last');
        await page.keyboard.press('Enter');
        await gardenSettled(page);
    }
    await ctx.close();
}

async function skyScenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    watchErrors(page, 'sky editor', errors);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    const open = async () => {
        await page.click('.auth-pill');
        await page.click(rowOf('Settings'));
        await page.click('.garden-sky-summary');
        await page.locator('.garden-sky-details').evaluate(el => el.scrollIntoView({ block: 'center' }));
    };
    const times = () => page.locator('.garden-sky-node input[type=time]').evaluateAll(els => els.map(el => el.value));
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')).settings.skyNodes);
    const mark = page.getByRole('slider', { name: 'Node 1 time' });
    await open();
    assert.deepEqual(await times(), ['02:30', '04:00', '06:00', '18:00', '20:00', '22:00']);
    const bar = await page.locator('.garden-sky-bar').boundingBox();
    const y = bar.y + bar.height / 2;
    const handle = await mark.boundingBox();
    const before = await stored();
    await page.mouse.move(handle.x + handle.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width + 2, y, { steps: 10 });
    assert.equal((await times()).at(-1), '23:59');
    assert.deepEqual(await stored(), before, 'a drag only previews until release');
    await page.mouse.up();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cells.garden/v1')).settings.skyNodes[0].hour > 23);
    const updated = await stored();
    assert.equal(updated[0].color, before[0].color);
    assert.deepEqual(updated.slice(1), before.slice(1), 'moving one node preserves the other colours and times');
    await mark.press('Home');
    await mark.press('Shift+ArrowRight');
    assert.equal((await times())[0], '00:15');
    const touch = await ctx.newCDPSession(page);
    const start = await mark.boundingBox();
    const drag = async (type, x) => touch.send('Input.dispatchTouchEvent', {
        type, touchPoints: x === undefined ? [] : [{ x, y }],
    });
    for (const finish of ['touchCancel', 'touchEnd']) {
        await drag('touchStart', start.x + start.width / 2);
        await drag('touchMove', bar.x + bar.width / 2);
        await drag(finish);
        if (finish === 'touchCancel') assert.equal((await times())[0], '00:15');
    }
    await touch.detach();
    assert.match((await times())[2], /^(11:5[89]|12:0[0-2])$/);
    await page.locator('.garden-sky-node input[type=time]').nth(2).fill('21:15');
    assert.equal((await times())[4], '21:15', 'typing a time also reorders the list');
    await shot(page, 'sky-node-order.png');
    await page.reload({ waitUntil: 'networkidle' });
    await open();
    assert.equal(await mark.getAttribute('aria-valuetext'), '21:15');
    await page.getByRole('button', { name: 'Add node', exact: true }).click();
    assert.equal((await times())[2], '12:00');
    await page.getByRole('button', { name: 'Reset sky', exact: true }).click();
    assert.deepEqual(await times(), ['02:30', '04:00', '06:00', '18:00', '20:00', '22:00']);
    for (const width of [390, 290]) {
        await page.setViewportSize({ width, height: 844 });
        const readable = await page.locator('.garden-sky-node').evaluateAll(rows => rows.map(row => {
            const label = row.querySelector('.setting-item-name').getBoundingClientRect();
            const color = row.querySelector('input[type=color]').getBoundingClientRect();
            const time = row.querySelector('input[type=time]');
            // A native clock needs space for hours, minutes, AM/PM and the picker.
            return (label.right <= color.left || label.bottom <= color.top)
                && time.offsetWidth >= 7.5 * parseFloat(getComputedStyle(time).fontSize)
                && row.scrollWidth <= row.clientWidth;
        }));
        assert(readable.length === 6 && readable.every(Boolean), 'readable sky times and labels at ' + width);
    }
    await ctx.close();
}

async function smallBoardScenario(browser, errors) {
    for (const mobile of [false, true]) {
        const ctx = await browser.newContext({
            viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
            isMobile: mobile, hasTouch: mobile,
        });
        await ctx.addInitScript(() => {
            if (localStorage.getItem('cells.garden/v1')) return;
            localStorage.setItem('cells.garden/v1', JSON.stringify({
                version: 1, updatedAt: new Date().toISOString(), settings: {},
                projects: [{ id: 'one', name: 'One', seed: 'One', standby: false, hue: 0, order: 0,
                    plantType: 'plant_1', stem: [], flowers: [], roots: [], minerals: [] }],
            }));
        });
        const page = await ctx.newPage();
        watchErrors(page, 'single plant', errors);
        await page.goto(BASE, { waitUntil: 'networkidle' });
        await gardenSettled(page);
        const board = page.locator('.kanban-scroll-container');
        const position = () => board.evaluate(el => el.scrollLeft);
        const initial = await position();
        const box = await board.boundingBox();
        const column = await page.locator('.project-column').boundingBox();
        assert(initial > 40 && Math.abs(column.x + column.width / 2 - box.width / 2) <= 1, 'one plant starts centred with space to pan');
        const cdp = await ctx.newCDPSession(page);
        const swipe = async (x, y, dx) => {
            const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {
                type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 0 }],
            });
            await touch('touchStart', x);
            for (let i = 1; i <= 8; i++) await touch('touchMove', x + dx * i / 8);
            await touch('touchEnd', x + dx);
        };
        const x = box.x + box.width - 12, y = box.y + 16;
        if (mobile) await swipe(x, y, -96);
        else {
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x - 96, y, { steps: 6 });
            await page.mouse.up();
        }
        await page.waitForFunction(left => document.querySelector('.kanban-scroll-container').scrollLeft > left + 20, initial, { timeout: 3000 });
        await page.waitForTimeout(300);
        const panned = await position();
        await page.reload({ waitUntil: 'networkidle' });
        await gardenSettled(page);
        assert(Math.abs(await position() - panned) <= 1, 'a one-plant board keeps its pan across a reload');
        if (mobile) {
            // Tap the worm where it appears, then draw on the soil.
            const worm = page.locator('.garden-worm-hitbox');
            const pane = await page.locator('.garden-canvas-viewport').boundingBox();
            const ground = await page.locator('.garden-worm-trail-layer').boundingBox();
            const soilY = (ground.y + Math.min(ground.y + ground.height, pane.y + pane.height)) / 2;
            const visible = await worm.boundingBox();
            const corner = page.locator('.auth-pill, .garden-files-button').first();
            const frame = await corner.boundingBox();
            await page.touchscreen.tap(visible.x + visible.width / 2, visible.y + visible.height / 2);
            const toolbar = page.locator('.drawing-toolbar');
            await toolbar.waitFor({ timeout: 3000 });
            await checkDrawingFrame(page, frame);
            const tool = name => toolbar.getByRole('button', { name }).tap();
            await tool('Clear canvas');
            const ink = () => page.locator('.garden-worm-trail-layer canvas').evaluateAll(tiles =>
                tiles.reduce((n, c) => n + c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter(v => v).length, 0));
            const world = page.locator('.garden-world');
            const before = await world.boundingBox();
            await swipe(72, soilY, 100);
            const painted = await ink();
            assert(painted > 100, 'a finger paints a continuous stroke on the soil');
            assert.deepEqual(await world.boundingBox(), before, 'drawing leaves the camera still');
            await tool('Eraser');
            await swipe(72, soilY, 100);
            assert(await ink() < painted / 2, 'the eraser removes a touch stroke');
            await tool('Exit drawing mode');
            await toolbar.waitFor({ state: 'detached' });
            assert.deepEqual(await corner.boundingBox(), frame);
            assert(await corner.isVisible());
        }
        // A hidden reload fits the full pane. Check it after drawing because
        // opening the board can cover the worm without moving the canvas.
        const toggle = page.locator('.garden-board-toggle');
        await toggle.click();
        await page.evaluate(() => window.garden.view.onOpen());
        await toggle.click();
        assert(Math.abs(await position() - panned) <= 1, 'a hidden redraw preserves the board pan');
        await toggle.click();
        await page.reload({ waitUntil: 'networkidle' });
        await gardenSettled(page);
        await toggle.click();
        assert(Math.abs(await position() - panned) <= 1, 'reopening after a hidden reload preserves the board pan');
        await ctx.close();
    }
    console.log('Single plant board panned by mouse and touch, reloaded in place. Touch drawing and erasing passed.');
}

// On a high-DPI phone, pan and pinch across 48 plants with highlighted cells and snow.
async function largeGardenScenario(browser, errors) {
    const files = (dir) => readdirSync(join(PACK, dir)).filter((f) => f.endsWith('.png')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const roots = files('roots'), minerals = files('minerals'), seeds = files('seeds');
    const projects = Array.from({ length: 48 }, (_, p) => {
        const type = PLANT_TYPES[p % PLANT_TYPES.length];
        const sprites = (zone) => (existsSync(join(PACK, type, zone)) ? files(`${type}/${zone}`).map((f) => `${type}/${zone}/${f}`) : []);
        const stems = sprites('stem'), flowers = sprites('flowers');
        const count = (lo, hi) => lo + ((p * 7919) % (hi - lo + 1));
        // Every fourth plant has a highlighted cell in each zone: those parts pulse.
        const cells = (zone, n, path) => Array.from({ length: n }, (_, i) => ({
            id: `item_${p}_${zone}_${i}`, content: `${zone} ${p}.${i}`, isComplete: false,
            ...(path(i) ? { imagePath: path(i) } : {}), ...(i === 3 && p % 4 === 0 ? { highlighted: true } : {}),
        }));
        return {
            id: `proj_${p}`, name: `Plant ${p}`, seed: `Plant ${p}`, seedImagePath: `seeds/${seeds[p % seeds.length]}`,
            standby: p % 9 === 8, hue: (p * 37) % 360, order: p, plantType: type,
            stem: cells('stem', count(10, 34), (i) => stems[i % stems.length]),
            flowers: cells('flowers', count(2, 8), (i) => flowers[i % flowers.length]),
            roots: cells('roots', count(6, 20), (i) => `roots/${roots[(p + i) % roots.length]}`),
            minerals: cells('minerals', count(6, 20), (i) => `minerals/${minerals[(p * 3 + i) % minerals.length]}`),
        };
    });
    const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
    await ctx.addInitScript((garden) => {
        if (!localStorage.getItem('cells.garden/v1')) localStorage.setItem('cells.garden/v1', JSON.stringify(garden));
    }, { version: 1, updatedAt: new Date().toISOString(), settings: {}, projects });
    const page = await ctx.newPage();
    watchErrors(page, 'large garden', errors);
    await page.clock.setFixedTime(new Date('2026-12-10T10:00:00Z'));
    await page.goto(`${BASE}?snow`, { waitUntil: 'networkidle' });
    await gardenSettled(page);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.lite), 'true', 'an iPhone runs the garden light');
    await page.waitForSelector('.garden-snow-layer');
    await page.waitForSelector('.garden-part-slow-pulse');
    assert.equal(await page.getAttribute('.garden-board-toggle', 'aria-expanded'), 'false');

    // A finger across the garden, then two pinching it all the way out, then across again.
    const cdp = await ctx.newCDPSession(page);
    const box = await page.locator('.garden-canvas-viewport').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const pan = async (dx) => {
        await touch('touchStart', [{ x: cx, y: cy, id: 0 }]);
        for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: cx + (dx * i) / 8, y: cy, id: 0 }]);
        await touch('touchEnd', []);
    };
    for (let i = 0; i < 6; i++) await pan(-box.width * 0.8);
    const spread = (d) => [{ x: cx - d, y: cy, id: 0 }, { x: cx + d, y: cy, id: 1 }];
    for (let k = 0; k < 6; k++) {
        await touch('touchStart', spread(160));
        for (let d = 150; d >= 20; d -= 10) await touch('touchMove', spread(d));
        await touch('touchEnd', []);
    }
    for (let i = 0; i < 4; i++) await pan(i % 2 ? 120 : -120);
    await page.waitForTimeout(500);
    const zoom = await page.locator('.garden-world').evaluate(w => w.getBoundingClientRect().width / w.offsetWidth);
    assert(zoom < 0.1, `pinched all the way out: zoom ${zoom}`);

    // Every composited layer, and whether it is inside the world.
    let layers = null;
    cdp.on('LayerTree.layerTreeDidChange', (e) => { if (e.layers) layers = e.layers; });
    await cdp.send('DOM.getDocument', { depth: 0 });
    await cdp.send('LayerTree.enable');
    for (let i = 0; i < 50 && !layers; i++) await page.waitForTimeout(100);
    assert(layers?.length, 'the layer tree is there to read');
    const inWorld = [];
    for (const layer of layers) {
        if (!layer.backendNodeId) continue;
        const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: layer.backendNodeId }).catch(() => ({}));
        if (!object?.objectId) continue;
        const { result } = await cdp.send('Runtime.callFunctionOn', {
            objectId: object.objectId, returnByValue: true,
            functionDeclaration: 'function () { const el = this.nodeType === 1 ? this : this.parentElement; return el?.closest(".garden-world") ? el.className || el.tagName : null; }',
        });
        if (result.value && (layer.width > 1024 || layer.height > 1024)) {
            inWorld.push(`${result.value} ${Math.round(layer.width)}x${Math.round(layer.height)}`);
        }
    }
    await cdp.send('LayerTree.disable');
    assert.deepEqual(inWorld, [], 'a zoomed-out phone keeps no full-size world layers');

    const canvases = await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.width * c.height));
    const canvasMB = canvases.reduce((n, px) => n + px, 0) * 4 / 2 ** 20;
    assert(canvasMB < 16, `the garden's canvases hold ${canvasMB.toFixed(1)} MB`);
    assert(Math.max(...canvases) <= 16_777_216, `no canvas is bigger than Safari draws: ${Math.max(...canvases)} pixels`);
    console.log(`large garden: 48 plants at ${zoom.toFixed(2)} in a 3x phone viewport, bounded layers, ${canvases.length} canvases in ${canvasMB.toFixed(1)} MB`);
    await ctx.close();
}

async function routeScenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    watchErrors(page, 'routes', errors);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('.seed-content');
    assert.equal(await page.textContent('.seed-content'), 'Tutorial plant', 'a first garden has the editable tutorial');
    assert.equal(await page.locator('.project-column').count(), 1);
    await shot(page, '17-starter-phone.png');
    const starter = await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')));
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].id), starter.projects[0].id, 'reload does not duplicate the starter');
    await page.waitForFunction(() => !!window.garden);
    await page.evaluate(async () => {
        const garden = window.garden.toGarden();
        await window.garden.replaceGarden({ ...garden, projects: [] });
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.kanban-empty-message');
    assert.equal(await page.locator('.project-column').count(), 0, 'removing the starter stays removed');
    // Appearance and the practice garden work without signing in.
    if (await page.locator('.auth-pill').count()) {
        await page.locator('.auth-pill').click();
        await page.waitForSelector('.garden-context-menu');
        assert.deepEqual(await pillMenu(page), ['Sign in', 'Tutorial garden', 'Appearance', 'Settings', 'About'], 'the signed-out menu on the web');
        await page.click(rowOf('Tutorial garden'));
        await page.waitForURL('**/tutorial');
        await page.waitForSelector('.seed-content');
        await page.goBack({ waitUntil: 'networkidle' });
        await page.waitForSelector('.kanban-empty-message');
    }

    await page.goto(`${BASE}about/`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Give your projects a place to grow' }).waitFor();
    await shot(page, '18-about-phone.png');
    await page.getByRole('link', { name: 'Try the tutorial garden →' }).click();
    await page.waitForSelector('.seed-content');
    assert.equal(new URL(page.url()).pathname, '/tutorial');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.length), 0, 'practice does not replace the real garden');
    await page.waitForFunction(() => !!window.garden);
    await page.evaluate(async () => {
        window.garden.gardenData[0].seed = 'Practice edit';
        await window.garden.saveGardenData();
    });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.textContent('.seed-content'), 'Practice edit');
    await page.goBack({ waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/about/');
    await page.goForward({ waitUntil: 'networkidle' });
    assert.equal(await page.textContent('.seed-content'), 'Practice edit');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await ctx.setOffline(true);
    await page.goto(`${BASE}about/`, { waitUntil: 'load' });
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.goto(`${BASE}tutorial`, { waitUntil: 'load' });
    await page.waitForSelector('.seed-content');
    assert.equal(await page.textContent('.seed-content'), 'Practice edit', 'nested routes work offline');
    await ctx.setOffline(false);

    const token = '3f2c9a1e-5b7d-4c8e-9f10-2a3b4c5d6e7f';
    for (const [path, kind] of [[`invite/${token}`, 'garden'], [`invite/plant/${token}`, 'plant']]) {
        await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
        assert(!page.url().includes(token), 'invite is removed from the address');
        if (await page.locator('.auth-pill').count()) {
            await page.locator('.auth-note').waitFor();
            assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1/pendingJoin')).kind), kind);
        }
    }
    await page.evaluate(() => localStorage.removeItem('cells.garden/v1/pendingJoin'));
    await page.goto(`${BASE}garden/${token}`, { waitUntil: 'networkidle' });
    if (await page.locator('.auth-pill').count()) {
        await page.getByText('Sign in to open this garden.', { exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, `/garden/${token}`, 'the requested garden survives until sign-in');
    }
    await page.goto(`${BASE}user/${token}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Gardener', exact: true }).waitFor();
    await page.goto(`${BASE}invite/not-a-token`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'This page is not here' }).waitFor();
    await ctx.close();
    console.log('Routes: starter, deletion, practice isolation, reload, history, offline, invites and signed-out links passed');
}

async function legacyTutorialScenario(browser, errors, signedIn = false) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const fixture = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/legacy-tutorial.json'), 'utf8'));
    const state = signedIn ? await standInSupabase(ctx) : null;
    if (state) state.garden = fixture;
    else await ctx.addInitScript(garden => {
        if (localStorage.getItem('cells.garden/v1') === null) localStorage.setItem('cells.garden/v1', JSON.stringify(garden));
    }, fixture);
    const page = await ctx.newPage();
    watchErrors(page, `legacy tutorial ${signedIn ? 'account' : 'local'}`, errors);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForFunction(id => window.garden?.gardenData[0]?.id === id
        && window.garden.gardenData[0].seed === 'Tutorial plant', fixture.projects[0].id);
    await page.waitForFunction(count => document.querySelectorAll('.garden-plant-wrapper .garden-part[data-item-id]').length === count + 1, TUTORIAL_CELL_COUNT);
    assert.equal(await page.locator('.project-column').count(), 1, 'upgrade does not add a second plant');
    assert.equal(await page.locator('.garden-item').count(), TUTORIAL_CELL_COUNT);
    const art = await page.locator('.garden-plant-wrapper').evaluate(plant => {
        const above = [...plant.querySelectorAll('.garden-stem-part, .garden-flower-part')];
        const seed = plant.querySelector('.garden-seed-part').getBoundingClientRect();
        return {
            above: above.length,
            height: seed.top - Math.min(...above.map(part => part.getBoundingClientRect().top)),
            missingSprites: [...plant.querySelectorAll('.garden-part')].filter(part => getComputedStyle(part).backgroundImage === 'none').length,
        };
    });
    assert.equal(art.above, 22, 'nine stems and thirteen flowers above the seed');
    assert(art.height > 100, `the original tutorial must render tall on a phone: ${JSON.stringify(art)}`);
    assert.equal(art.missingSprites, 0, 'all original stems, flowers, roots, minerals and seed have artwork');
    await shot(page, signedIn ? '20-upgraded-account-tutorial-phone.png' : '19-upgraded-local-tutorial-phone.png');
    const saved = state?.garden ?? await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')));
    const ids = saved.projects[0].flowers.map(cell => cell.id);
    assert.equal(saved.projects[0].seed, 'Tutorial plant', 'the replacement is persisted');
    assert.equal(saved.projects[0].id, fixture.projects[0].id);
    if (state) assert.equal(state.saves, 1);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(id => window.garden?.gardenData[0]?.id === id, fixture.projects[0].id);
    assert.deepEqual(await page.evaluate(() => window.garden.gardenData[0].flowers.map(cell => cell.id)), ids);
    if (state) assert.equal(state.saves, 1, 'reloading the upgraded cloud garden does not write it again');
    await ctx.close();
    console.log(`Legacy tutorial: ${signedIn ? 'account' : 'local'} starter upgraded in place, tall artwork and reload verified`);
}

/**
 * A cell wears its own plant's sprites, never another type's (cell-sprites.ts).
 * Dragged on the board to a plant of another type, it takes one of that type's
 * stems and keeps it through a reload; cut from one plant and pasted into the
 * other, too. A cell an older client left on another type's sprite heals as
 * the garden opens, and only its sprite changes.
 */
async function plantTypeScenario(browser, errors) {
    const [from, to] = PLANT_TYPES;
    const stems = (type) => readdirSync(join(PACK, type, 'stem'))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .map((file) => `${type}/stem/${file}`);
    const cell = (id, content, imagePath, extra = {}) => ({ id, content, isComplete: false, imagePath, ...extra });
    const plant = (id, seed, order, plantType, stem) => ({ id, name: seed, seed, standby: false, hue: 0, order, plantType, flowers: [], stem, roots: [], minerals: [] });
    const chimera = cell('cell_chimera', 'Left by an older client', stems(from)[1], { highlighted: true });
    const fixture = {
        version: 1,
        updatedAt: '2026-12-11T09:00:00.000Z',
        settings: {},
        projects: [
            plant('proj_from', 'From', 0, from, [cell('cell_moving', 'Moves over', stems(from)[2]), cell('cell_cut', 'Cut and pasted', stems(from)[3])]),
            plant('proj_to', 'To', 1, to, [cell('cell_home', 'Grew here', stems(to)[0]), chimera]),
        ],
    };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript((garden) => {
        if (localStorage.getItem('cells.garden/v1') === null) localStorage.setItem('cells.garden/v1', JSON.stringify(garden));
    }, fixture);
    const page = await ctx.newPage();
    watchErrors(page, 'plant type', errors);

    const storedCell = (projectId, id) => page.evaluate(({ projectId, id }) => JSON.parse(localStorage.getItem('cells.garden/v1'))
        .projects.find((p) => p.id === projectId)?.stem.find((c) => c.id === id) ?? null, { projectId, id });
    // The sprite a cell's part wears in the garden, as the path it was drawn from; null when it is not on that plant.
    const drawn = (projectId, id) => page.evaluate(({ projectId, id }) => {
        const part = document.querySelector(`.garden-plant-wrapper[data-project-id="${projectId}"] .garden-part[data-item-id="${id}"]`);
        const garden = JSON.parse(localStorage.getItem('cells.garden/v1'));
        const path = garden.projects.find((p) => p.id === projectId)?.stem.find((c) => c.id === id)?.imagePath;
        if (!part || !path) return null;
        return part.style.backgroundImage === `url("${window.garden.assetManager.getImageUrlSync(path)}")` ? path : `not ${path}: ${part.style.backgroundImage.slice(0, 60)}`;
    }, { projectId, id });
    const own = (path, type) => typeof path === 'string' && path.startsWith(`${type}/stem/`);

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.garden);
    await gardenSettled(page);

    // Healed as it opened, and kept: the same cell, only its sprite one of its own plant's.
    const healed = await storedCell('proj_to', 'cell_chimera');
    assert(own(healed?.imagePath, to), `a ${from} stem on a ${to} should heal into a ${to} stem: ${JSON.stringify(healed)}`);
    assert.deepEqual({ ...healed, imagePath: chimera.imagePath }, chimera, 'healing changes nothing of the cell but its sprite');
    assert.equal(await drawn('proj_to', 'cell_chimera'), healed.imagePath, 'the healed cell is drawn in its new sprite');
    assert.equal((await storedCell('proj_to', 'cell_home')).imagePath, stems(to)[0], 'a cell that fits keeps its sprite');

    // Max's case: a cell dragged on the board from one plant to the other.
    const list = (projectId) => page.locator(`.kanban-list[data-project-id="${projectId}"][data-array="stem"]`).filter({ visible: true });
    await list('proj_from').locator('.garden-item[data-id="cell_moving"]').dragTo(list('proj_to').locator('.garden-item[data-id="cell_home"]'));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cells.garden/v1'))
        .projects.find((p) => p.id === 'proj_to').stem.some((c) => c.id === 'cell_moving'), null, { timeout: 5000 });
    await gardenSettled(page);
    const moved = await storedCell('proj_to', 'cell_moving');
    assert(own(moved.imagePath, to), `a cell dragged to a ${to} should wear a ${to} stem: ${moved.imagePath}`);
    assert.equal(await storedCell('proj_from', 'cell_moving'), null, 'the cell left the plant it came from');
    assert.equal(await drawn('proj_to', 'cell_moving'), moved.imagePath, 'the garden draws the moved cell in its new plant\'s stem');
    assert.equal(await drawn('proj_from', 'cell_moving'), null);
    await shot(page, '24-cell-moved-to-another-plant-type.png');

    // Cut from one plant and pasted into the other: a move made with the keyboard.
    await list('proj_from').locator('.garden-item[data-id="cell_cut"]').click();
    await page.keyboard.press('Control+X');
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('cells.garden/v1'))
        .projects.find((p) => p.id === 'proj_from').stem.some((c) => c.id === 'cell_cut'), null, { timeout: 5000 });
    await list('proj_to').locator('.garden-item[data-id="cell_home"]').click();
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cells.garden/v1'))
        .projects.find((p) => p.id === 'proj_to').stem.some((c) => c.content === 'Cut and pasted'), null, { timeout: 5000 });
    const pasted = await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1'))
        .projects.find((p) => p.id === 'proj_to').stem.find((c) => c.content === 'Cut and pasted'));
    assert(own(pasted.imagePath, to), `a cell cut from a ${from} and pasted into a ${to} should wear a ${to} stem: ${pasted.imagePath}`);

    // And so it stays.
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.garden);
    await gardenSettled(page);
    assert.deepEqual(await storedCell('proj_to', 'cell_moving'), moved, 'the moved cell comes back as it was left');
    assert.equal(await drawn('proj_to', 'cell_moving'), moved.imagePath, 'after a reload the moved cell still wears its new plant\'s stem');
    assert.equal(await drawn('proj_to', 'cell_chimera'), healed.imagePath, 'the healed cell keeps its sprite through a reload');
    assert.equal(await drawn('proj_to', pasted.id), pasted.imagePath);
    await ctx.close();
    console.log(`Plant type: a cell moved from a ${from} to a ${to} wears a ${to} stem (${moved.imagePath}), through a cut and paste, a reload and an old chimera healed`);
}

async function scenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    watchErrors(page, 'desktop', errors);

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForSelector('.garden-canvas-viewport');
    await checkAndRecycleTutorial(page);
    console.log('empty msg:', await page.textContent('.kanban-empty-message h3'));
    await shot(page, '01-empty.png');

    // Plant a seed
    await page.click('.add-column-btn-inner >> nth=1');
    await page.waitForSelector('.modal textarea');
    assert.equal(await page.locator('.garden-seed-modal').evaluate(el => getComputedStyle(el).boxShadow), 'none');
    await shot(page, '01a-plant-seed.png');
    await page.fill('.modal textarea', 'Port the garden to the web');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.project-column');
    console.log('seed:', await page.textContent('.seed-content'));

    const groundRatio = async (p) => p.evaluate(() => {
        const viewport = document.querySelector('.garden-canvas-viewport').getBoundingClientRect();
        const plant = document.querySelector('.garden-plant-wrapper').getBoundingClientRect();
        return (plant.top - viewport.top) / viewport.height;
    });
    const desktopGround = await groundRatio(page);
    assert(desktopGround > 0.45 && desktopGround < 0.84,
        `desktop garden opened with the horizon misplaced: ${desktopGround}`);
    // A flattened backdrop can still have the correct native size while painting a rectangle across the sky.
    for (const layer of ['cloud', 'mountains', 'bg']) {
        // A redraw can detach a locator between resolution and evaluation.
        // Read the URL from a mounted layer in the same frame we find it.
        const background = await page.waitForFunction(name => {
            const el = document.querySelector(`.garden-container > .garden-split-container .garden-${name}-layer`);
            if (!el) return false;
            const value = getComputedStyle(el).backgroundImage;
            return value.startsWith('url("') && value.endsWith('")') && value;
        }, layer, { timeout: 5000 });
        const coverage = await background.evaluate(async value => {
            const image = new Image();
            image.src = JSON.parse(value.slice(4, -1));
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            let visible = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) visible++;
            return visible / (canvas.width * canvas.height);
        });
        await background.dispose();
        assert(coverage > 0 && coverage < 1, `the ${layer} sprite needs both artwork and transparent sky`);
    }
    await checkBoardToggle(page);

    // Add items to each zone
    const zones = [
        ['flowers-zone', 'Runs in browser'],
        ['stem-zone', 'Scaffold + shim'],
        ['roots-zone', 'Friends can use it without Obsidian'],
        ['minerals-zone', 'Supabase sync'],
    ];
    for (const [zone, text] of zones) {
        await page.click(`.${zone} .zone-add-btn`);
        await page.waitForSelector('.garden-item.is-draft');
        await page.fill('.garden-item.is-draft', text);
        await page.keyboard.press('Enter');
        await page.waitForFunction((t) => [...document.querySelectorAll('.garden-item')].some((el) => el.textContent === t), text);
    }
    await page.waitForTimeout(600);
    const items = await page.$$eval('.garden-item', (els) => els.map((e) => e.textContent));
    console.log('items:', items);
    assert(items.length === zones.length, `expected ${zones.length} items, got ${items.length}`);
    console.log('plant parts:', await page.$$eval('.garden-stem-container > div', (els) => els.map((e) => e.className)));
    await gardenSettled(page);
    await checkZoneIcons(page, 'desktop');
    await shot(page, '02-one-plant.png');
    const mineral = page.locator('.minerals-zone .garden-item').first();
    await mineral.click({ button: 'right' });
    await page.getByText('Mineral icon', { exact: true }).click();
    const iconChoices = page.locator('.garden-menu-minerals button');
    assert(await iconChoices.count() > 1);
    const choice = page.locator('.garden-menu-minerals button[aria-pressed="false"]').first();
    const number = (await choice.getAttribute('aria-label')).split(' ')[1];
    await choice.click();
    await page.waitForFunction(path => JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].minerals[0].imagePath === path,
        'minerals/mineral' + number + '.png');
    await gardenSettled(page);

    // Second plant on the left
    await page.click('.add-column-btn-inner >> nth=0');
    await page.fill('.modal textarea', 'Second plant');
    await page.click('.modal button.mod-cta');
    await page.waitForFunction(() => document.querySelectorAll('.project-column').length === 2);
    console.log('columns:', await page.$$eval('.seed-content', (els) => els.map((e) => e.textContent)));

    // A kanban column is an abstract plant: the seed is one shared horizon,
    // blocks above it stay packed upward, blocks below stay packed downward.
    const kanbanHorizon = await page.evaluate(() => {
        const columns = [...document.querySelectorAll('.kanban-scroll-container > .project-column')];
        const seeds = columns.map((column) => column.querySelector('.seed-cell').getBoundingClientRect());
        const pluses = [...document.querySelectorAll('.kanban-scroll-container > .add-column-btn .add-column-btn-inner')]
            .map((el) => el.getBoundingClientRect());
        const seedTop = seeds.map((r) => r.top);
        const seedMid = seeds.reduce((sum, r) => sum + r.top + r.height / 2, 0) / Math.max(1, seeds.length);
        const topStacks = columns.map((column) => {
            const top = column.querySelector('.column-top-half');
            const zones = [...top.children];
            const rect = top.getBoundingClientRect();
            const zoneHeight = zones.reduce((sum, zone) => sum + zone.getBoundingClientRect().height, 0);
            return {
                height: rect.height,
                zoneHeight,
                extra: rect.height - zoneHeight,
                marginTop: parseFloat(getComputedStyle(column).marginTop) || 0,
            };
        });
        return {
            seedTop,
            seedSpread: Math.max(...seedTop) - Math.min(...seedTop),
            plusMid: pluses.map((r) => r.top + r.height / 2),
            seedMid,
            topStacks,
        };
    });
    console.log('kanban seed horizon:', kanbanHorizon);
    assert(kanbanHorizon.seedSpread <= 1.5, `seed rows drifted apart: ${JSON.stringify(kanbanHorizon)}`);
    assert(kanbanHorizon.plusMid.every((y) => Math.abs(y - kanbanHorizon.seedMid) <= 2), `add-plant controls are not aligned with seeds: ${JSON.stringify(kanbanHorizon)}`);
    assert(kanbanHorizon.topStacks.every((s) => Math.abs(s.extra) <= 1.5), `above-ground blocks contain floating gaps: ${JSON.stringify(kanbanHorizon)}`);

    // Context menu on a cell -> highlight
    await page.click('.garden-item >> nth=0', { button: 'right' });
    await page.waitForSelector('.garden-context-menu');
    console.log('cell menu:', await page.$$eval('.garden-context-menu button', (els) => els.map((e) => e.textContent)));
    await page.click('.garden-context-menu button:has-text("Highlight")');
    await page.waitForTimeout(300);

    // The plant's menu: Plant type, Seed and Plant hue open their lists in the menu itself.
    const plantId = await page.$eval('.seed-content >> nth=1', (el) => el.dataset.id);
    const stored = (id) => page.evaluate((pid) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === pid), id);
    const menuRow = (label) => `.garden-context-menu > .garden-menu-item:has-text("${label}")`;
    const openPlantMenu = async () => {
        await page.click('.seed-content >> nth=1', { button: 'right' });
        await page.waitForSelector('.garden-context-menu');
    };
    // Choosing redraws the whole garden; wait for the replacement to be attached and measurable.
    const settled = () => page.waitForFunction(() => {
        const viewport = document.querySelector('.garden-canvas-viewport');
        return viewport?.isConnected && viewport.getBoundingClientRect().width > 0;
    });
    // What an open panel holds, measured against its row and the menu.
    const openPanel = (label) => page.evaluate((text) => {
        const menu = document.querySelector('.garden-context-menu');
        const row = [...menu.querySelectorAll(':scope > .garden-menu-item')].find((el) => el.querySelector('.garden-menu-label').textContent === text);
        const panel = document.getElementById(row.getAttribute('aria-controls'));
        const options = [...panel.querySelectorAll('.garden-menu-item')];
        const rect = menu.getBoundingClientRect();
        return {
            expanded: row.getAttribute('aria-expanded'),
            open: panel.classList.contains('is-open'),
            openPanels: menu.querySelectorAll('.garden-menu-panel.is-open').length,
            sub: row.querySelector('.garden-menu-sub')?.textContent ?? null,
            underRow: row.nextElementSibling === panel,
            asWideAsMenu: Math.abs(panel.getBoundingClientRect().width - menu.clientWidth) <= 1,
            inView: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
            scrolls: panel.scrollHeight > panel.clientHeight,
            active: options.filter((o) => o.classList.contains('is-active')).map((o) => o.dataset.plantType ?? o.dataset.seed),
            types: options.map((o) => o.dataset.plantType).filter(Boolean),
            seeds: options.map((o) => o.dataset.seed).filter(Boolean),
        };
    }, label);

    await openPlantMenu();
    const plantMenu = await page.$$eval('.garden-context-menu > .garden-menu-item .garden-menu-label', (els) => els.map((e) => e.textContent));
    console.log('plant menu:', plantMenu);
    // Tags are written under the plant's name now (below), not in its menu.
    assert.deepEqual(plantMenu, ['Add', 'Standby', 'Plant type', 'Seed', 'Plant hue', 'Recycle plant']);

    // Plant type: every type, one stem each, the very sprite the plant's first stem becomes.
    await page.click(menuRow('Plant type'));
    const types = await openPanel('Plant type');
    console.log('plant type panel:', types);
    assert(types.expanded === 'true' && types.open && types.openPanels === 1 && types.underRow, `the type list should open under its row: ${JSON.stringify(types)}`);
    assert(types.asWideAsMenu && types.inView, `the type list must be as wide as the menu and on screen: ${JSON.stringify(types)}`);
    assert.deepEqual(types.types, PLANT_TYPES, 'the type list must hold every plant type in the pack');
    assert(types.active.length === 1, `exactly one type is the current one: ${JSON.stringify(types.active)}`);
    const stemsTrue = await page.evaluate(() => [...document.querySelectorAll('.garden-menu-panel.is-open .garden-menu-item')].every((row) => {
        const assets = window.garden.assetManager;
        const imgs = row.querySelectorAll('img');
        const path = assets.getPlantTypeImagePath('stem', row.dataset.plantType, 0);
        return imgs.length === 1 && imgs[0].dataset.path === path && imgs[0].getAttribute('src') === assets.getImageUrlSync(path)
            && getComputedStyle(imgs[0]).imageRendering !== 'auto';
    }));
    assert(stemsTrue, 'each type must show exactly one crisp stem: the first stem that type gives a plant');
    await shot(page, '02b-plant-type-menu.png');
    const typeChoice = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.garden-menu-panel.is-open .garden-menu-item')].find((el) => !el.classList.contains('is-active'));
        return { type: row.dataset.plantType, stem: row.querySelector('img').dataset.path };
    });
    await page.click(`.garden-menu-panel.is-open .garden-menu-item[data-plant-type="${typeChoice.type}"]`);
    await page.waitForFunction(({ id, type }) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === id).plantType === type, { id: plantId, type: typeChoice.type });
    assert(await page.$('.garden-context-menu') === null, 'choosing a type should close the menu');
    assert((await stored(plantId)).stem[0].imagePath === typeChoice.stem, 'the plant took another stem than the menu showed');
    await settled();

    // Seed: the 27 icons in number order; choosing one plants seeds/seed<n>.png, which the garden draws.
    await openPlantMenu();
    await page.click(menuRow('Plant type'));
    await page.click(menuRow('Seed'));
    const seeds = await openPanel('Seed');
    console.log('seed panel:', { ...seeds, seeds: seeds.seeds.length });
    assert(seeds.open && seeds.openPanels === 1 && seeds.asWideAsMenu && seeds.inView && seeds.scrolls, `the seed list should replace the type list and scroll inside the menu: ${JSON.stringify(seeds)}`);
    assert.deepEqual(seeds.seeds, Array.from({ length: 27 }, (_, i) => `seeds/seed${i + 1}.png`));
    assert(await page.$$eval('.garden-menu-panel.is-open .garden-menu-seed-icon', (els) => els.length) === 27, 'every seed shows its icon');
    const seedChoice = seeds.seeds.find((path) => !seeds.active.includes(path));
    await page.click(`.garden-menu-panel.is-open .garden-menu-item[data-seed="${seedChoice}"]`);
    await page.waitForFunction(({ id, path }) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === id).seedImagePath === path, { id: plantId, path: seedChoice });
    assert(await page.$('.garden-context-menu') === null, 'choosing a seed should close the menu');
    await page.waitForFunction(({ id, path }) => {
        const part = [...document.querySelectorAll('.garden-plant-wrapper')].find((w) => w.dataset.projectId === id)?.querySelector('.garden-seed-part');
        return part?.style.backgroundImage.includes(window.garden.assetManager.getImageUrlSync(path));
    }, { id: plantId, path: seedChoice });
    await settled();

    // Plant hue: the garden and the board follow every keystroke without being drawn again.
    const hueTargets = () => page.evaluate((id) => {
        const sprite = [...document.querySelectorAll('.garden-plant-wrapper')].find((w) => w.dataset.projectId === id).querySelector('.garden-stem-container');
        const seed = [...document.querySelectorAll('.kanban-scroll-container .project-column')].find((c) => c.dataset.projectId === id).querySelector('.seed-content');
        window.__hueSprite ??= sprite;
        return { sprite: sprite.style.filter, seed: seed.style.filter, same: window.__hueSprite === sprite };
    }, plantId);
    await openPlantMenu();
    await hueTargets();
    await page.click(menuRow('Plant hue'));
    assert(await page.evaluate(() => document.activeElement?.classList.contains('garden-menu-hue-field')), 'the hue field should take the focus');
    await page.fill('.garden-menu-hue-field', '200');
    let hue = await hueTargets();
    console.log('hue preview:', hue);
    assert(hue.sprite === 'hue-rotate(200deg)' && hue.seed === 'hue-rotate(200deg)' && hue.same, `the hue should show live on the plant and its card: ${JSON.stringify(hue)}`);
    assert((await openPanel('Plant hue')).sub === '200°', 'the row shows the hue being picked');
    assert(await page.$eval('.garden-menu-hue-slider', (el) => el.value) === '200', 'the slider follows the field');
    await shot(page, '02c-plant-hue.png');
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === id).hue === 200, plantId);
    assert(await page.$('.garden-context-menu') === null, 'Enter keeps the hue and closes the menu');
    // Past the end a number is held there; the arrows go round; Escape puts the hue back.
    await openPlantMenu();
    await page.click(menuRow('Plant hue'));
    await page.fill('.garden-menu-hue-field', '400');
    assert(await page.$eval('.garden-menu-hue-field', (el) => el.value) === '359', 'a hue past 359 is held at 359');
    await page.keyboard.press('ArrowUp');
    assert(await page.$eval('.garden-menu-hue-field', (el) => el.value) === '0', 'up from 359 goes round to 0');
    assert((await hueTargets()).sprite === 'hue-rotate(0deg)', 'the arrows preview too');
    await page.keyboard.press('Escape');
    hue = await hueTargets();
    assert(await page.$('.garden-context-menu') === null && hue.sprite === 'hue-rotate(200deg)' && hue.seed === 'hue-rotate(200deg)',
        `Escape should put the hue back: ${JSON.stringify(hue)}`);
    assert((await stored(plantId)).hue === 200, 'Escape must not keep the previewed hue');

    // Under a plant's name, on the board itself: a short description and its
    // tags. A plain plant shows nothing there; selecting its name offers "Add a
    // description" and "+ tag", each written in place and saved at once, and a
    // press outside the cell puts it back. Hiding a tag (the pill menu) takes
    // every plant with it out of the garden and off the board, on this device
    // only, and the board says so and brings them back.
    const plantsShown = () => page.evaluate(() => ({
        garden: [...document.querySelectorAll('.garden-plant-wrapper')].map((w) => w.dataset.projectId),
        board: [...document.querySelectorAll('.kanban-scroll-container > .project-column')].map((c) => c.dataset.projectId),
        note: document.querySelector('.kanban-hidden-note')?.textContent ?? null,
    }));
    const column = (id) => `.kanban-scroll-container > .project-column[data-project-id="${id}"]`;
    const seedCell = `${column(plantId)} .seed-cell`;
    const seedMeta = (id = plantId) => page.evaluate(seedMetaOf, `${column(id)} .seed-cell`);
    const storedMeta = async (id = plantId) => {
        const p = await stored(id);
        return { description: 'description' in p ? p.description : null, tags: 'tags' in p ? p.tags : null };
    };
    const metaStored = (expected, id = plantId) => page.waitForFunction(({ id, expected }) => {
        const p = JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((x) => x.id === id);
        return JSON.stringify({ description: 'description' in p ? p.description : null, tags: 'tags' in p ? p.tags : null }) === JSON.stringify(expected);
    }, { id, expected }, { timeout: 5000 });
    // A press on the empty board beside the plants: outside every seed cell.
    const pressOutside = async () => {
        const board = await page.$eval('.kanban-scroll-container', (el) => el.getBoundingClientRect().toJSON());
        await page.mouse.click(board.right - 30, board.top + 20);
        await page.waitForTimeout(100);
    };
    const allShown = await plantsShown();
    await pressOutside();
    let meta = await seedMeta();
    assert(!meta.active && !meta.meta, `a plain plant shows nothing under its name: ${JSON.stringify(meta)}`);
    assert.equal(await page.$eval(seedCell, (el) => el.getBoundingClientRect().height), 44, 'a plain plant keeps its seed cell as it was');

    await page.click(`${column(plantId)} .seed-content`);
    meta = await seedMeta();
    console.log('active seed cell:', meta);
    assert(meta.active && meta.addDescription && meta.addTag && meta.description === null && meta.tags.length === 0,
        `selecting the name should offer a description and a tag: ${JSON.stringify(meta)}`);
    // A press just under the active cell lands on what it was aimed at: the
    // cell shrinks back only once the press has clicked, so Roots' "+" right
    // below it opens a cell in Roots, not in whatever moved up into its place.
    const activeHeight = await page.$eval(seedCell, (el) => el.getBoundingClientRect().height);
    assert(activeHeight > 44, `the active cell is taller than the plain one: ${activeHeight}`);
    await page.click(`${column(plantId)} .roots-zone .zone-add-btn`);
    await page.waitForSelector(`${column(plantId)} .garden-item.is-draft`);
    assert.deepEqual(await page.$$eval(`${column(plantId)} .garden-item.is-draft`, (els) => els.map((el) => el.closest('.garden-zone').classList[1])), ['roots-zone'],
        'a click on the Roots "+" under an active seed cell opens a cell in Roots');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.garden-item.is-draft'));
    // The cell folds away once the press is over (at most a moment after it lifts), never under the click.
    await page.waitForFunction((cell) => !document.querySelector(cell)?.classList.contains('is-active'), `${column(plantId)} .seed-cell`, { timeout: 2000 }).catch(() => {});
    meta = await seedMeta();
    assert(!meta.active && !meta.meta, `that click ends the seed cell, once it has clicked: ${JSON.stringify(meta)}`);
    await page.click(`${column(plantId)} .seed-content`);
    assert((await seedMeta()).active);
    const descriptionField = `${seedCell} .seed-description-field`;
    await page.click(`${seedCell} .seed-description-add`);
    assert.deepEqual(await page.$eval(descriptionField, (el) => [el === document.activeElement, el.maxLength]), [true, 75], 'the description is written in place, at most 75 characters');
    // Longer than 75 characters: what is kept is cut there.
    const longDescription = 'Everything the garden needs before it grows on the web, written down in one line that runs on';
    const cutDescription = longDescription.slice(0, 75).trim();
    await page.fill(descriptionField, longDescription);
    await page.keyboard.press('Enter');
    await metaStored({ description: cutDescription, tags: null });
    meta = await seedMeta();
    assert(meta.description === cutDescription && !meta.addDescription && meta.field === null && meta.focused === 'seed-description',
        `Enter keeps the description, cut to 75, and the keyboard stays on it: ${JSON.stringify(meta)}`);
    // Escape leaves it as it was; an emptied one is taken away; spaces are tidied.
    await page.click(`${seedCell} .seed-description`);
    await page.fill(descriptionField, 'Not this');
    await page.keyboard.press('Escape');
    assert.equal((await seedMeta()).description, cutDescription, 'Escape keeps the description as it was');
    assert.equal((await storedMeta()).description, cutDescription);
    await page.keyboard.press('Enter');
    await page.fill(descriptionField, '   ');
    await page.keyboard.press('Enter');
    await metaStored({ description: null, tags: null });
    meta = await seedMeta();
    assert(meta.description === null && meta.addDescription, `an emptied description is removed: ${JSON.stringify(meta)}`);
    await page.click(`${seedCell} .seed-description-add`);
    await page.fill(descriptionField, '  Port   the garden, step by step ');
    // Leaving the field keeps it: a click on "+ tag" both keeps it and opens the tag field.
    await page.click(`${seedCell} .seed-tag-add`);
    await metaStored({ description: 'Port the garden, step by step', tags: null });

    // Tags: Enter and a comma each put one on, and the field stays open for the next.
    const tagField = `${seedCell} .seed-tag-field`;
    await page.waitForSelector(tagField);
    const tagFieldState = () => page.$eval(tagField, (el) => ({
        focused: el === document.activeElement,
        value: el.value,
        maxLength: el.maxLength,
        options: [...(el.list?.options ?? [])].map((o) => o.value),
    }));
    assert.deepEqual(await tagFieldState(), { focused: true, value: '', maxLength: 32, options: [] }, 'the tag field opens, ready, at most 32 characters');
    await page.fill(tagField, '  Side   project ');
    await page.keyboard.press('Enter');
    await metaStored({ description: 'Port the garden, step by step', tags: ['Side project'] });
    assert.deepEqual(await tagFieldState(), { focused: true, value: '', maxLength: 32, options: [] }, 'Enter keeps the tag field open for another');
    await page.keyboard.type('Errands,');
    await metaStored({ description: 'Port the garden, step by step', tags: ['Side project', 'Errands'] });
    assert.equal((await tagFieldState()).value, '', 'a comma ends a tag');
    meta = await seedMeta();
    console.log('tagged seed cell:', meta);
    assert(meta.description === 'Port the garden, step by step' && meta.tags.join() === 'Side project,Errands'
        && meta.removable.join() === 'Remove tag Side project,Remove tag Errands', `the tags show under the name, each with its ×: ${JSON.stringify(meta)}`);
    await shot(page, '02d-seed-description-and-tags.png');
    // A × takes its tag off, the field still open or not.
    await page.click(`${seedCell} .seed-tag[data-tag="Errands"] .seed-tag-remove`);
    await metaStored({ description: 'Port the garden, step by step', tags: ['Side project'] });
    assert.deepEqual((await seedMeta()).tags, ['Side project']);
    // A press outside ends the cell: what was written stays, the ways to change it go.
    await pressOutside();
    meta = await seedMeta();
    assert(!meta.active && meta.meta && meta.description === 'Port the garden, step by step' && meta.tags.join() === 'Side project'
        && meta.removable.length === 0 && !meta.addTag && !meta.addDescription && meta.field === null,
        `a press outside should end the seed cell and leave its description and tags: ${JSON.stringify(meta)}`);

    // From the keyboard: focus on the name makes the cell active, Tab reaches
    // "+ tag", Escape closes its field again, and Tab on out of the cell ends it.
    const seedActive = (active) => page.waitForFunction(({ sel, active }) => document.querySelector(sel)?.classList.contains('is-active') === active,
        { sel: seedCell, active }, { timeout: 2000 });
    await page.focus(`${column(plantId)} .seed-content`);
    await seedActive(true);
    for (let i = 0; i < 8 && (await seedMeta()).focused !== 'seed-tag-add'; i++) await page.keyboard.press('Tab');
    assert.equal((await seedMeta()).focused, 'seed-tag-add', 'Tab from the name reaches "+ tag"');
    await page.keyboard.press('Enter');
    assert((await tagFieldState()).focused, 'Enter on "+ tag" opens its field');
    await page.keyboard.press('Escape');
    meta = await seedMeta();
    assert(meta.field === null && meta.focused === 'seed-tag-add' && meta.active, `Escape closes the tag field and goes back to "+ tag": ${JSON.stringify(meta)}`);
    await page.keyboard.press('Tab');
    await seedActive(false).catch(() => assert.fail('the focus leaving the seed cell ends it'));
    assert.deepEqual(await storedMeta(), { description: 'Port the garden, step by step', tags: ['Side project'] }, 'the keyboard round changed nothing');

    // A tag's chip opens its menu, in any build (one without accounts has no
    // pill menu): hiding the tag takes every plant with it out of the garden
    // and off the board, on this device only, and the board says so and
    // brings them back.
    const hiddenPlant = (hidden, id = plantId) => page.waitForFunction(({ id, hidden }) => {
        const drawn = !!document.querySelector(`.garden-plant-wrapper[data-project-id="${id}"]`);
        return drawn !== hidden && !document.querySelector('.garden-render-stage') && !!document.querySelector('.kanban-hidden-note') === hidden;
    }, { id, hidden }, { timeout: 5000 });
    const menuRows = () => page.$$eval('.garden-context-menu > .garden-menu-heading, .garden-context-menu > .garden-menu-item .garden-menu-label', (els) => els.map((e) => e.textContent));
    const tagMenuRow = (label) => `.garden-context-menu > .garden-menu-item:has(.garden-menu-label:text-is("${label}"))`;
    await page.click(`${seedCell} .seed-tag[data-tag="Side project"] .seed-tag-label`);
    assert.deepEqual(await menuRows(), ['Side project', 'Hide in the garden', 'Solo', 'Remove from this plant'], "a tag's chip opens its menu");
    await page.click(tagMenuRow('Solo'));
    await page.getByText('Exit solo', { exact: true }).waitFor();
    assert.deepEqual(await plantsShown(), { garden: [plantId], board: [plantId], note: 'Exit solo' });
    await page.click('.kanban-hidden-note');
    await hiddenPlant(false);
    assert.deepEqual(await plantsShown(), allShown);
    await page.click(`${seedCell} .seed-tag[data-tag="Side project"] .seed-tag-label`);
    await page.click(tagMenuRow('Hide in the garden'));
    await hiddenPlant(true);
    const whileHidden = await plantsShown();
    assert(!whileHidden.garden.includes(plantId) && !whileHidden.board.includes(plantId) && whileHidden.garden.length === allShown.garden.length - 1 && whileHidden.note === '1 plant hidden',
        `hiding a tag should take its plant out of the garden and off the board: ${JSON.stringify({ allShown, whileHidden })}`);
    assert.deepEqual((await stored(plantId)).tags, ['Side project'], 'hiding a tag must leave the plant as it is');
    // The hidden tag put on another plant takes that one out of sight at once too.
    const otherId = allShown.board.find((id) => id !== plantId);
    await page.click(`${column(otherId)} .seed-content`);
    await page.click(`${column(otherId)} .seed-tag-add`);
    assert.deepEqual(await page.$eval(`${column(otherId)} .seed-tag-field`, (el) => [...el.list.options].map((o) => o.value)), ['Side project'],
        'the tag field suggests the garden\'s other tags');
    await page.fill(`${column(otherId)} .seed-tag-field`, 'Side project');
    await page.keyboard.press('Enter');
    await hiddenPlant(true, otherId);
    assert.deepEqual(await plantsShown(), { garden: [], board: [], note: '2 plants hidden' }, 'a plant given a hidden tag leaves the garden and the board');
    assert.deepEqual((await storedMeta(otherId)).tags, ['Side project']);
    await page.click('.kanban-hidden-note');
    await page.click('.garden-context-menu .garden-menu-item:has(.garden-menu-label:text-is("Side project"))');
    await hiddenPlant(false);
    await settled();
    assert.deepEqual(await plantsShown(), allShown, 'showing the tag again brings both plants back');
    // The chip's menu takes the tag off its plant too.
    await page.click(`${column(otherId)} .seed-tag[data-tag="Side project"] .seed-tag-label`);
    await page.click(tagMenuRow('Remove from this plant'));
    await metaStored({ description: null, tags: null }, otherId);
    assert.deepEqual((await seedMeta(otherId)).tags, [], 'the tag is gone from the chips');
    await pressOutside();
    // In a build with accounts, the pill menu's Tags hides and shows them too.
    if (await page.$('.auth-pill')) {
        const pillTags = '.garden-context-menu > .garden-menu-item:has(.garden-menu-label:text-is("Tags"))';
        await page.click('.auth-pill');
        await page.click(pillTags);
        await page.click('.garden-menu-panel.is-open [data-tag="Side project"]');
        await hiddenPlant(true);
        assert.equal(await page.$eval(`${pillTags} .garden-menu-sub`, (el) => el.textContent), '1 hidden');
        await page.click('.garden-menu-panel.is-open [data-tag="Side project"]');
        await hiddenPlant(false);
        await page.keyboard.press('Escape');
    }
    await settled();
    assert.deepEqual(await plantsShown(), allShown, 'showing the tag again should put the garden back as it was');

    // Pan + zoom on the canvas
    const viewport = await page.$('.garden-canvas-viewport');
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(1300); // let the debounced view-state save fire
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')));
    // The camera is per surface and stays on the device (not in the synced blob).
    const viewState = await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/view/web') || 'null'));
    console.log('saved projects:', saved.projects.length, 'viewState:', viewState && Object.keys(viewState));
    const highlighted = saved.projects
        .flatMap((p) => [...p.flowers, ...p.stem, ...p.roots, ...p.minerals])
        .filter((i) => i.highlighted)
        .map((i) => i.content);
    console.log('highlighted:', highlighted);
    assert(saved.projects.length === 2, `expected 2 saved projects, got ${saved.projects.length}`);
    assert(viewState && typeof viewState.zoom === 'number', 'view state was not saved');
    assert(!saved.settings.viewState, 'view state must not be written into the synced garden');
    assert(highlighted.length === 1, `expected 1 highlighted cell, got ${highlighted.length}`);
    await shot(page, '03-two-plants.png');

    // Reload -> persisted
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.project-column');
    const columns = await page.$$eval('.seed-content', (els) => els.map((e) => e.textContent));
    console.log('after reload columns:', columns);
    console.log('after reload items:', (await page.$$('.garden-item')).length);
    assert(columns.length === 2, `expected 2 columns after reload, got ${columns.length}`);
    // The description and the tag came back with the plant, and the cell is not active.
    const reloadedMeta = await seedMeta();
    assert(reloadedMeta.description === 'Port the garden, step by step' && reloadedMeta.tags.join() === 'Side project' && !reloadedMeta.active,
        `the description and tags should survive a reload: ${JSON.stringify(reloadedMeta)}`);

    // With the board shown, the part lit under the mouse is the part a click
    // there means: one drawn under another part's see-through box is found by
    // its own pixels, for the hover and the click alike. Its cell flashes, a
    // tint inside its own box.
    await gardenSettled(page);
    const deskCovered = await partSpot(page, '.garden-part[data-item-id]', { covered: true });
    const deskFocus = deskCovered ?? await partSpot(page, '.garden-stem-part');
    assert(deskFocus, 'no plant part to point at on the desktop');
    await page.mouse.move(deskFocus.x, deskFocus.y);
    await page.waitForTimeout(100);
    const lit = await page.evaluate(() => ({
        parts: [...document.querySelectorAll('.garden-part.is-hovered')].map((p) => p.dataset.itemId),
        cells: [...document.querySelectorAll('.kanban-scroll-container .is-hover-highlighted')].map((c) => c.dataset.id),
    }));
    console.log('desktop hover:', deskFocus, lit);
    assert.deepEqual(lit, { parts: [deskFocus.itemId], cells: [deskFocus.itemId] }, `the mouse should light the part drawn under it, and its cell: ${JSON.stringify({ deskFocus, lit })}`);
    await watchFlash(page, deskFocus.itemId);
    await page.mouse.click(deskFocus.x, deskFocus.y);
    await page.waitForTimeout(100);
    const deskFocused = await page.evaluate(() => [...document.querySelectorAll('.is-focus-highlighted')].map((c) => c.dataset.id));
    assert.deepEqual(deskFocused, [deskFocus.itemId], `a click should focus the cell of the part lit under the mouse: ${JSON.stringify({ deskFocus, deskFocused })}`);
    await checkFlash(page, 'desktop');

    // Board cells have no floating preview. Their notes share the side column.
    const boardItems = page.locator('.kanban-scroll-container .garden-item[data-id]');
    for (const index of [0, 1]) {
        await boardItems.nth(index).click({ button: 'right' });
        await page.getByText('Pin to garden', { exact: true }).click();
    }
    const tabs = page.locator('.garden-pin-stack .garden-pin');
    assert.equal(await tabs.count(), 2);
    await tabs.first().locator('.garden-pin-title').click();
    assert.equal(await tabs.first().locator('.garden-pin-body').isVisible(), false);
    assert.equal(await tabs.last().locator('.garden-pin-body').isVisible(), true);
    const [upper, lower] = await tabs.evaluateAll(cards => cards.map(c => c.getBoundingClientRect().toJSON()));
    assert(upper.left === lower.left && upper.bottom <= lower.top, 'the side tabs should stack without overlapping');
    const stack = '.garden-pin-stack';
    const stackAnchor = await canvasPoint(page, stack);
    const stackSize = await canvasSize(page, stack);
    const zoomStack = deltaY => page.locator('.garden-canvas-viewport').evaluate((viewport, deltaY) => {
        const { left, top } = document.querySelector('.garden-pin-stack').getBoundingClientRect();
        viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY, clientX: left, clientY: top, cancelable: true }));
    }, deltaY);
    await zoomStack(-20);
    assert((await pinFrame(page, stack))[2] > upper.width, 'the stack grows with the garden');
    samePoint(await canvasSize(page, stack), stackSize, 'stack size in the garden stays fixed');
    samePoint(await canvasPoint(page, stack), stackAnchor, 'the stack always scales from its anchor');
    await zoomStack(20);
    const free = await emptySpot(page);
    await page.mouse.move(free.x, free.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(free.x + 65, free.y + 24, { steps: 4 });
    assert(Math.abs((await pinFrame(page, stack))[0] - upper.left) > 10, 'panning moves the column');
    samePoint(await canvasPoint(page, stack), stackAnchor, 'the whole stack tracks the canvas');
    await page.mouse.move(free.x, free.y);
    await page.mouse.up({ button: 'middle' });
    const grip = await tabs.first().locator('.garden-pin-remove').boundingBox();
    const dragFrom = await tabs.first().boundingBox();
    const untouched = await tabs.last().boundingBox();
    await page.mouse.move(grip.x + 10, grip.y + 10);
    await page.mouse.down();
    await page.mouse.move(grip.x + 250, grip.y + 50, { steps: 6 });
    await page.mouse.up();
    assert.equal(await tabs.count(), 2, 'releasing a drag must not unpin');
    assert.deepEqual(await tabs.first().boundingBox(), { ...dragFrom, x: dragFrom.x + 240, y: dragFrom.y + 40 });
    assert.deepEqual(await tabs.last().boundingBox(), untouched, 'dragging one tab leaves the other at its own position');
    await tabs.first().locator('.garden-pin-remove').click();
    await tabs.first().locator('.garden-pin-remove').click();
    await gardenSettled(page);

    // With the board hidden the garden speaks for itself one part at a time:
    // hovering a flower rings that flower and shows its one cell beside it.
    await page.click('.garden-board-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.board === 'hidden');
    await gardenSettled(page);
    await page.waitForTimeout(300); // the camera follows the pane growing
    const deskFlower = await partSpot(page, '.garden-flower-part');
    assert(deskFlower, 'no flower to hover with the board hidden');
    const deskEmpty = await emptySpot(page);
    assert(deskEmpty, 'no empty garden to point at');
    await page.mouse.move(deskEmpty.x, deskEmpty.y);
    await page.mouse.move(deskFlower.x, deskFlower.y);
    await page.waitForTimeout(100);
    assert((await chipState(page)).count === 0, 'the chip should wait a beat before it appears (hover intent)');
    await page.waitForSelector('.garden-peek-chip.is-visible');
    const hoverChip = await chipState(page);
    console.log('hover chip:', hoverChip);
    assert(hoverChip.count === 1 && hoverChip.text === 'Runs in browser' && hoverChip.id === deskFlower.itemId, `hovering a flower should show that flower's cell alone: ${JSON.stringify(hoverChip)}`);
    assert(!hoverChip.column && !hoverChip.pinned, `the chip should be one cell, not a card: ${JSON.stringify(hoverChip)}`);
    assert(hoverChip.marked === 1 && hoverChip.markedId === deskFlower.itemId && hoverChip.rings === 1 && hoverChip.ringOnPlant, `the flower should be ringed: ${JSON.stringify(hoverChip)}`);
    assert(hoverChip.inView && !hoverChip.overlapsPart, `the chip should sit beside the flower's own pixels, on screen: ${JSON.stringify(hoverChip)}`);
    await shot(page, '03b-peek-hover.png');

    // Already showing, the chip follows the mouse to the next part at once.
    const deskStem = await partSpot(page, '.garden-stem-part');
    assert(deskStem, 'no stem to move to');
    await page.mouse.move(deskStem.x, deskStem.y);
    await page.waitForTimeout(60);
    const movedChip = await chipState(page);
    assert(movedChip.count === 1 && movedChip.id === deskStem.itemId && movedChip.markedId === deskStem.itemId && movedChip.text === 'Scaffold + shim'
        && movedChip.rings === 1 && !movedChip.overlapsPart, `the chip should move with the mouse to the stem: ${JSON.stringify(movedChip)}`);
    await page.mouse.move(deskEmpty.x, deskEmpty.y);
    await peekGone(page, 'pointer off the plant');

    // A click pins it: it stays when the pointer leaves, and through a redraw.
    await page.mouse.click(deskFlower.x, deskFlower.y);
    await page.mouse.move(deskEmpty.x, deskEmpty.y);
    await page.waitForTimeout(400);
    assert((await chipState(page)).pinned, 'a click on a part should pin its chip');
    await page.evaluate(() => window.garden.view.onOpen());
    await page.waitForFunction((id) => document.querySelector('.garden-peek-chip.is-visible')?.dataset.id === id
        && document.querySelector('.garden-part-peeked')?.dataset.itemId === id
        && document.querySelectorAll('.garden-peek-ring').length === 1, deskFlower.itemId);

    // Pinned, a double-click writes in it through the board's own path.
    await page.dblclick('.garden-peek-chip.is-visible');
    await page.waitForSelector('.garden-peek-chip.is-editing');
    await page.keyboard.press('End');
    await page.keyboard.type(' fast');
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects
        .flatMap((p) => p.flowers).find((f) => f.id === id)?.content === 'Runs in browser fast', deskFlower.itemId);
    const written = await page.evaluate((id) => ({
        chip: document.querySelector('.garden-peek-chip.is-visible')?.textContent,
        board: [...document.querySelectorAll('.kanban-scroll-container .garden-item')].find((el) => el.dataset.id === id)?.textContent,
    }), deskFlower.itemId);
    assert(written.chip === 'Runs in browser fast' && written.board === 'Runs in browser fast', `the chip's edit should show in the chip and on the board: ${JSON.stringify(written)}`);

    // A right-click opens the cell's own menu. Escape closes the menu alone;
    // a second Escape lets the chip go.
    await page.click('.garden-peek-chip.is-visible', { button: 'right' });
    await page.waitForSelector('.garden-context-menu');
    const chipMenu = await page.$$eval('.garden-context-menu > .garden-menu-item > .garden-menu-label', (els) => els.map((e) => e.textContent));
    // The flower was highlighted from its menu on the board, earlier.
    assert.deepEqual(chipMenu, await cellMenu(page, 'Remove highlight', 'flower'), 'the chip should open its cell\'s menu');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.garden-context-menu'));
    const afterMenu = await chipState(page);
    assert(afterMenu.count === 1 && afterMenu.pinned && afterMenu.id === deskFlower.itemId, `Escape should close the menu and keep the chip: ${JSON.stringify(afterMenu)}`);
    await page.keyboard.press('Escape');
    await peekGone(page, 'a second Escape');

    // Two previews become independent notes, even via the context menu.
    const preview = '.garden-peek-chip.is-visible.is-selected';
    await page.mouse.click(deskFlower.x, deskFlower.y);
    const firstFrame = await pinnedTitle(page, preview);
    await page.click('.garden-peek-pin');
    assert.deepEqual(await pinFrame(page), firstFrame, 'the first note opens in place');
    await page.click('.garden-pin-title');
    await page.mouse.click(deskStem.x, deskStem.y);
    const secondFrame = await pinnedTitle(page, preview);
    await page.click(preview, { button: 'right' });
    await page.getByText('Pin to garden', { exact: true }).click();
    const flowerPin = `.garden-pin[data-id="${deskFlower.itemId}"]`;
    const stemPin = `.garden-pin[data-id="${deskStem.itemId}"]`;
    assert.deepEqual(await pinFrame(page, stemPin), secondFrame, 'the menu also pins at the preview');
    assert.deepEqual(await pinFrame(page, flowerPin), firstFrame, 'a second pin leaves the first in place');
    await page.evaluate(() => window.garden.view.onOpen());
    assert.deepEqual(await pinFrame(page, stemPin), secondFrame, 'a redraw preserves the second pin');
    await page.click(stemPin + ' .garden-pin-remove');
    assert.deepEqual(await pinFrame(page), firstFrame, 'unpinning leaves the first in place');
    await page.click('.garden-pin-remove');
    await gardenSettled(page);

    // A click on the empty garden lets it go, and so does a drag of the garden.
    await page.mouse.click(deskFlower.x, deskFlower.y);
    await page.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    await page.mouse.click(deskEmpty.x, deskEmpty.y);
    await peekGone(page, 'click on the empty garden');
    await page.mouse.click(deskFlower.x, deskFlower.y);
    await page.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    await page.mouse.move(deskEmpty.x, deskEmpty.y);
    await page.mouse.down();
    await page.mouse.move(deskEmpty.x + 60, deskEmpty.y - 20, { steps: 4 });
    await page.mouse.up();
    await peekGone(page, 'a drag of the garden');
    await page.waitForTimeout(500); // the camera settles

    // The seed's chip is its plant's name.
    const deskSeed = await partSpot(page, '.garden-seed-part');
    assert(deskSeed, 'no seed to click');
    await page.mouse.click(deskSeed.x, deskSeed.y);
    await page.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    const seedChip = await chipState(page);
    const seedName = await page.evaluate((id) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === id)?.seed, deskSeed.itemId);
    assert(seedChip.id === deskSeed.itemId && seedChip.text === seedName && seedChip.markedId === deskSeed.itemId && !seedChip.overlapsPart,
        `the seed's chip should show its plant's name: ${JSON.stringify({ seedChip, seedName })}`);

    // A sync from another tab or device draws the garden again: the pinned
    // chip comes back on its part, on whichever plant the cell is on now, and
    // goes once the cell is gone.
    const syncFlower = (how, id) => page.evaluate(({ how, id }) => {
        const garden = JSON.parse(localStorage.getItem('cells.garden/v1'));
        const from = garden.projects.find((p) => p.flowers.some((f) => f.id === id));
        const flower = from.flowers.find((f) => f.id === id);
        if (how === 'edit') flower.content = 'Runs everywhere';
        if (how !== 'edit') from.flowers = from.flowers.filter((f) => f !== flower);
        if (how === 'move') garden.projects.find((p) => p !== from).flowers.push(flower);
        garden.updatedAt = new Date(Date.now() + 1000).toISOString();
        const value = JSON.stringify(garden);
        // What another tab's save looks like here.
        localStorage.setItem('cells.garden/v1', value);
        window.dispatchEvent(new StorageEvent('storage', { key: 'cells.garden/v1', newValue: value }));
        return garden.projects.find((p) => p.flowers.some((f) => f.id === id))?.id ?? null;
    }, { how, id });
    const syncedFlower = await partSpot(page, '.garden-flower-part');
    assert(syncedFlower, 'no flower to pin before a sync');
    await page.mouse.click(syncedFlower.x, syncedFlower.y);
    await page.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    const syncWait = (id, text, plant) => page.waitForFunction(({ id, text, plant }) => {
        const chip = document.querySelector('.garden-peek-chip.is-visible.is-selected');
        const part = document.querySelector('.garden-part-peeked');
        return chip?.dataset.id === id && chip.textContent.trim() === text && part?.dataset.itemId === id
            && part.closest('.garden-plant-wrapper')?.dataset.projectId === plant && document.querySelectorAll('.garden-peek-ring').length === 1;
    }, { id, text, plant }, { timeout: 5000 });
    let plantOfFlower = await syncFlower('edit', syncedFlower.itemId);
    await syncWait(syncedFlower.itemId, 'Runs everywhere', plantOfFlower);
    plantOfFlower = await syncFlower('move', syncedFlower.itemId);
    await syncWait(syncedFlower.itemId, 'Runs everywhere', plantOfFlower);
    console.log('pinned chip after a sync moved its cell:', await chipState(page));
    await syncFlower('delete', syncedFlower.itemId);
    await peekGone(page, 'a sync that deletes the cell');

    // With the board hidden a part's menu grows another of its kind right
    // there: the new part's chip opens, empty, to be written in, and Enter
    // keeps it. Escape takes a new one away again, as an empty draft on the
    // board goes.
    await gardenSettled(page);
    const rootSpot = async () => await partSpot(page, '.garden-root-part') ?? await partSpot(page, '.garden-root-part', { covered: true });
    const growFrom = await rootSpot();
    assert(growFrom, 'no root to grow another from');
    const growPlant = await page.evaluate((id) => document.querySelector(`.garden-plants-layer [data-item-id="${id}"]`).closest('.garden-plant-wrapper').dataset.projectId, growFrom.itemId);
    const rootsOf = () => page.evaluate((pid) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === pid).roots.map((s) => s.content), growPlant);
    const rootsBefore = await rootsOf();
    const newRoot = async (at) => {
        await page.mouse.click(at.x, at.y, { button: 'right' });
        await page.waitForSelector('.garden-context-menu');
        await page.click('.garden-context-menu .garden-menu-item:has(.garden-menu-label:text-is("New root"))');
        await page.waitForSelector('.garden-peek-chip.is-visible.is-editing', { timeout: 5000 });
        return chipState(page);
    };
    const grown = await newRoot(growFrom);
    assert(grown.pinned && grown.editing && grown.text === '' && grown.id !== growFrom.itemId && grown.markedId === grown.id,
        `a new root should open its own chip, empty, on its own part: ${JSON.stringify(grown)}`);
    await page.keyboard.type('Grown in the garden');
    await page.keyboard.press('Enter');
    await page.waitForFunction((pid) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === pid).roots[0]?.content === 'Grown in the garden', growPlant);
    assert.deepEqual(await rootsOf(), ['Grown in the garden', ...rootsBefore], 'Enter should keep the new root, on top');
    await page.keyboard.press('Escape');
    await peekGone(page, 'Escape after growing a root');
    await gardenSettled(page);
    const dropped = await newRoot(await rootSpot());
    await page.keyboard.press('Escape');
    await peekGone(page, 'Escape on a new root');
    await page.waitForFunction(({ pid, id }) => !JSON.parse(localStorage.getItem('cells.garden/v1')).projects.find((p) => p.id === pid).roots.some((s) => s.id === id), { pid: growPlant, id: dropped.id });
    assert.deepEqual(await rootsOf(), ['Grown in the garden', ...rootsBefore], 'Escape should take the new root away');

    // Zooming the garden lets a pinned chip go.
    await gardenSettled(page);
    const zoomStem = await partSpot(page, '.garden-stem-part');
    assert(zoomStem, 'no stem to pin before a zoom');
    await page.mouse.click(zoomStem.x, zoomStem.y);
    await page.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await peekGone(page, 'a zoom of the garden');
    await page.click('.garden-board-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.board === 'shown');

    // The tools temporarily occupy the account frame, including across redraws.
    await gardenSettled(page);
    const corner = page.locator('.auth-pill, .garden-files-button').first();
    const frame = await corner.boundingBox();
    await page.$eval('.garden-worm-hitbox', (el) => el.click());
    await checkDrawingFrame(page, frame);
    // A stroke across the edge between two of the trail's tiles (trail.ts, 254
    // world pixels a side), in the middle of the ground on screen. Each tile
    // gets its side of it, and the edge it shares with the other.
    const stroke = await page.evaluate(() => {
        const layer = document.querySelector('.garden-worm-trail-layer');
        const r = layer.getBoundingClientRect(), v = document.querySelector('.garden-canvas-viewport').getBoundingClientRect();
        const s = r.width / layer.offsetWidth;
        const left = (Math.max(r.left, v.left) - r.left) / s, right = (Math.min(r.right, v.right) - r.left) / s;
        const edge = Math.ceil((left + right) / 2 / 254) * 254;
        const y = Math.round(((Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2 - r.top) / s);
        const at = (x) => ({ x: r.left + x * s, y: r.top + y * s });
        return { edge, y, from: at(edge - 12), to: at(edge + 12), onScreen: edge + 12 < right };
    });
    assert(stroke.onScreen, `a tile edge on screen to draw across: ${JSON.stringify(stroke)}`);
    const trailAt = (spots) => page.evaluate((spots) => spots.map(([x, y]) => {
        const tiles = [...document.querySelectorAll('.garden-worm-trail-layer canvas')].filter((c) => {
            const l = parseFloat(c.style.left), t = parseFloat(c.style.top);
            return x >= l && x < l + c.width && y >= t && y < t + c.height;
        });
        return tiles.filter((c) => c.getContext('2d').getImageData(x - parseFloat(c.style.left), y - parseFloat(c.style.top), 1, 1).data[3] === 255).length;
    }), spots);
    // Either side of the edge, and on it: one tile each side, both on the edge.
    const spots = [[stroke.edge - 6, stroke.y], [stroke.edge, stroke.y], [stroke.edge + 6, stroke.y]];
    await page.mouse.move(stroke.from.x, stroke.from.y);
    await page.mouse.down();
    await page.mouse.move(stroke.to.x, stroke.to.y, { steps: 6 });
    await page.mouse.up();
    assert.deepEqual(await trailAt(spots), [1, 2, 1], 'a stroke across two tiles of the trail is drawn on both, and on the edge they share');
    await page.evaluate(() => {
        const garden = JSON.parse(localStorage.getItem('cells.garden/v1'));
        garden.projects[0].seed = garden.projects[0].name = 'Drawn over';
        garden.updatedAt = new Date(Date.now() + 1000).toISOString();
        const value = JSON.stringify(garden);
        localStorage.setItem('cells.garden/v1', value);
        window.dispatchEvent(new StorageEvent('storage', { key: 'cells.garden/v1', newValue: value }));
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.seed-content')].some((el) => el.textContent === 'Drawn over'));
    await gardenSettled(page);
    await checkDrawingFrame(page, frame);
    assert.deepEqual(await trailAt(spots), [1, 2, 1], 'what was drawn on the ground is still there when the garden is drawn again');
    await page.click('.drawing-toolbar-btn:has-text("⌫")');
    assert.deepEqual(await trailAt(spots), [0, 0, 0], 'clearing the drawing rubs it all out');
    await page.click('.drawing-toolbar-btn:has-text("✕")');
    assert.equal(await page.locator('.drawing-toolbar').count(), 0);
    assert(await corner.isVisible());
    assert.deepEqual(await corner.boundingBox(), frame, 'the account returns in its original place');

    // Experimental pet switches and unavailable items stay in storage.
    const held = await page.evaluate(() => {
        const garden = JSON.parse(localStorage.getItem('cells.garden/v1'));
        garden.settings.petCrow = true;
        garden.settings.items = [{ id: 'gnome_test', kind: 'gnome', x: 0.5 }, { id: 'lamp_test', kind: 'lamp', x: 1 }];
        localStorage.setItem('cells.garden/v1', JSON.stringify(garden));
        return garden.settings.items;
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.project-column');
    await page.waitForTimeout(400);
    const extras = await page.$$eval('.garden-items-layer, .garden-pets-layer, .garden-scene-item, .garden-pet', (els) => els.map((e) => e.className));
    assert(extras.length === 0, `items or pets drawn in a build without them: ${JSON.stringify(extras)}`);
    // Tags stay while plants have them, so hidden ones can come back.
    if (await page.$('.auth-pill')) {
        await page.click('.auth-pill');
        await page.waitForSelector('.garden-context-menu');
        const tagged = await page.evaluate(() => window.garden.gardenData.some((p) => p.tags?.length));
        const pill = await pillMenu(page);
        assert.deepEqual(pill, ['Sign in', 'Tutorial garden', 'Appearance', 'Settings', 'About', ...(tagged ? ['Tags'] : [])], `the signed-out pill menu: ${JSON.stringify(pill)}`);
        await page.keyboard.press('Escape');
    }
    await page.evaluate(() => window.garden.saveGardenData());
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')).settings);
    assert.deepEqual(kept.items, held, 'a build without items must keep the ones a garden holds');
    assert(kept.petCrow === true, 'a build without pets must keep their switches');

    // --- PWA: manifest and service worker are served ---------------------------
    const manifestRes = await fetch(new URL('manifest.webmanifest', BASE));
    assert(manifestRes.ok, `manifest.webmanifest: HTTP ${manifestRes.status}`);
    const manifestType = manifestRes.headers.get('content-type') ?? '';
    assert(/json/.test(manifestType), `manifest.webmanifest content-type: ${manifestType}`);
    const manifest = await manifestRes.json();
    const iconSrcs = (manifest.icons ?? []).map((icon) => String(icon.src).replace(/^\.?\//, ''));
    for (const icon of ICONS) assert(iconSrcs.includes(icon), `manifest icons missing ${icon}: ${iconSrcs.join(', ')}`);
    assert(manifest.name === 'cells.garden', `manifest name: ${manifest.name}`);
    assert(manifest.display === 'standalone', `manifest display: ${manifest.display}`);
    for (const icon of ICONS) {
        const res = await fetch(new URL(icon, BASE));
        assert(res.ok, `${icon}: HTTP ${res.status}`);
    }
    console.log('manifest icons:', iconSrcs);

    const swRes = await fetch(new URL('sw.js', BASE));
    assert(swRes.ok, `sw.js: HTTP ${swRes.status}`);
    const swType = swRes.headers.get('content-type') ?? '';
    assert(/javascript/.test(swType), `sw.js content-type: ${swType}`);
    const swSource = await swRes.text();
    assert(swSource.includes('index.html'), 'sw.js does not precache index.html');
    // Every file the build emits is precached, whatever the date. An image too big
    // to inline (assetsInlineLimit) is emitted as a file of its own, and the day the
    // garden first asks for it (a seasonal one only in season) it fails offline.
    const notPrecached = readdirSync(join(ROOT, 'dist', 'assets')).filter((file) => !swSource.includes(`"assets/${file}"`));
    assert.deepEqual(notPrecached, [], `built assets missing from the sw.js precache (globPatterns in vite.config.ts): ${notPrecached.join(', ')}`);
    console.log('sw.js bytes:', swSource.length);

    // The built page links the manifest exactly once (injected by vite-plugin-pwa).
    const manifestLinks = await page.$$eval('link[rel="manifest"]', (els) => els.map((e) => e.getAttribute('href')));
    assert(manifestLinks.length === 1, `expected one <link rel="manifest">, got ${JSON.stringify(manifestLinks)}`);

    // --- PWA: the service worker controls the page ------------------------------
    const swState = () => page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return null;
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('serviceWorker.ready timed out')), 15000));
        const reg = await Promise.race([navigator.serviceWorker.ready, timeout]);
        return { scope: reg.scope, controller: navigator.serviceWorker.controller?.scriptURL ?? null };
    });
    let sw = await swState();
    assert(sw, 'navigator.serviceWorker is not available');
    if (!sw.controller) {
        // clientsClaim normally takes over the first visit; a reload is the fallback.
        await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 5000 }).catch(() => {});
        sw = await swState();
        if (!sw.controller) {
            await page.reload({ waitUntil: 'load' });
            sw = await swState();
        }
    }
    assert(sw.controller && sw.controller.endsWith('/sw.js'), `page is not controlled by sw.js: ${JSON.stringify(sw)}`);
    console.log('service worker:', sw);

    // --- PWA: the garden opens offline ------------------------------------------
    // Any same-origin request that fails while offline is a file missing from
    // the precache (see globPatterns in vite.config.ts).
    const offlineMisses = [];
    page.on('requestfailed', (req) => {
        if (req.url().startsWith(BASE)) offlineMisses.push(`${req.url()} (${req.failure()?.errorText})`);
    });
    await ctx.setOffline(true);
    const offlineRes = await page.reload({ waitUntil: 'load' });
    assert(offlineRes && offlineRes.ok(), `offline reload: HTTP ${offlineRes?.status()}`);
    assert(offlineRes.fromServiceWorker(), 'offline document was not served by the service worker');
    await page.waitForSelector('.garden-canvas-viewport');
    await page.waitForSelector('.project-column');
    await page.waitForTimeout(600); // let the plants render, so sprite requests (if any) happen
    const offlineColumns = await page.$$eval('.seed-content', (els) => els.map((e) => e.textContent));
    console.log('offline columns:', offlineColumns, 'items:', (await page.$$('.garden-item')).length);
    assert(offlineColumns.length === 2, `expected 2 columns offline, got ${offlineColumns.length}`);
    assert(offlineMisses.length === 0, `same-origin requests failed offline (not precached?):\n - ${offlineMisses.join('\n - ')}`);
    await shot(page, '05-offline.png');
    await ctx.setOffline(false);
    await ctx.close();

    // Invite link, signed out: the token leaves the address, waits in storage, and
    // sign-in is asked for with a note. (Only when the build carries Supabase config.)
    {
        const ictx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const ipage = await ictx.newPage();
        watchErrors(ipage, 'invite', errors);
        const token = '3f2c9a1e-5b7d-4c8e-9f10-2a3b4c5d6e7f';
        await ipage.goto(`${BASE}#join=${token}`, { waitUntil: 'networkidle' });
        await ipage.waitForSelector('.garden-canvas-viewport');
        const hasPill = (await ipage.$('.auth-pill')) !== null;
        assert(!ipage.url().includes('#join='), `the invite token must leave the address bar: ${ipage.url()}`);
        const pending = await ipage.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1/pendingJoin') || 'null'));
        if (hasPill) {
            assert(pending && pending.token === token, `the invite should wait for sign-in: ${JSON.stringify(pending)}`);
            await ipage.waitForSelector('.modal .auth-note', { timeout: 5000 });
            console.log('invite note:', await ipage.textContent('.modal .auth-note'));
        } else {
            assert(pending === null, 'without Supabase config the invite is dropped');
        }
        // A plant link waits the same way, marked as a plant.
        await ipage.evaluate(() => localStorage.removeItem('cells.garden/v1/pendingJoin'));
        await ipage.goto('about:blank');
        await ipage.goto(`${BASE}#plant=${token}`, { waitUntil: 'networkidle' });
        assert(!ipage.url().includes('#plant='), `the plant token must leave the address bar: ${ipage.url()}`);
        const pendingPlant = await ipage.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1/pendingJoin') || 'null'));
        if (hasPill) {
            assert(pendingPlant && pendingPlant.token === token && pendingPlant.kind === 'plant', `the plant invite should wait for sign-in: ${JSON.stringify(pendingPlant)}`);
            await ipage.waitForSelector('.modal .auth-note', { timeout: 5000 });
        }
        // A malformed token is ignored and stays in the address.
        await ipage.goto(`${BASE}#join=nope`, { waitUntil: 'networkidle' });
        assert(ipage.url().endsWith('#join=nope'), 'a malformed token must be left alone');
        await ictx.close();
    }

    // A saved phone camera from an older build can rest past the top and right edges.
    {
        const phone = await browser.newPage({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
        await phone.addInitScript(() => localStorage.setItem('cells.garden/view/web', JSON.stringify({
            zoom: 0.34, translateX: -192, translateY: 65, groundRatio: 0.8,
        })));
        await phone.goto(BASE, { waitUntil: 'networkidle' });
        await phone.waitForFunction(() => {
            const view = document.querySelector('.garden-canvas-viewport')?.getBoundingClientRect();
            const world = document.querySelector('.garden-world')?.getBoundingClientRect();
            return window.garden && view && world && world.top <= view.top + 1 && world.right >= view.right - 1
                && world.left <= view.left + 1 && world.bottom >= view.bottom - 1;
        });
        await phone.close();
    }

    // iPhone: real touch input through the browser protocol.
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, colorScheme: 'dark' });
    const mpage = await mctx.newPage();
    watchErrors(mpage, 'mobile', errors);
    await mpage.goto(BASE, { waitUntil: 'networkidle' });
    await mpage.waitForSelector('.garden-canvas-viewport');
    await checkAndRecycleTutorial(mpage);
    const cdp = await mctx.newCDPSession(mpage);
    const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    // A re-render swaps the garden in whole, so an element found a moment ago can be
    // gone by the time it is measured: look again until it holds still.
    // `down` is how far down the element to touch it, 0.5 its middle.
    const center = async (sel, down = 0.5) => {
        for (let attempt = 0; attempt < 40; attempt++) {
            const el = await mpage.$(sel);
            const b = el ? await el.boundingBox() : null;
            if (b) return [b.x + b.width / 2, b.y + b.height * down];
            await mpage.waitForTimeout(50);
        }
        throw new Error(`${sel} never settled on screen`);
    };
    const tapAt = async (sel, down = 0.5) => {
        const [x, y] = await center(sel, down);
        await touch('touchStart', x, y);
        await touch('touchEnd', x, y);
        await mpage.waitForTimeout(120);
    };
    const holdAt = async (sel, ms = 600) => {
        const [x, y] = await center(sel);
        await touch('touchStart', x, y);
        await mpage.waitForTimeout(ms);
        await touch('touchEnd', x, y);
        await mpage.waitForTimeout(150);
    };

    // The page never scrolls sideways; controls sit inside the screen.
    const shell = await mpage.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        files: document.querySelector('.garden-board-toggle').getBoundingClientRect().toJSON(),
        touchIcon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
        viewport: document.querySelector('meta[name="viewport"]').content,
    }));
    console.log('mobile shell:', shell);
    assert(shell.scrollW <= 390, `the page scrolls sideways on a phone: ${shell.scrollW}`);
    assert(shell.files.right <= 390 && shell.files.top >= 0, 'the board toggle is off screen');
    assert(/icon-180\.png$/.test(shell.touchIcon), `iOS needs a PNG touch icon: ${shell.touchIcon}`);
    assert(/viewport-fit=cover/.test(shell.viewport), 'viewport-fit=cover is missing');
    assert((await fetch(new URL('icon-180.png', BASE))).ok, 'icon-180.png is not served');

    // Plant a seed and two stem cells through Max's modals.
    await tapAt('.add-column-btn-inner >> nth=1');
    await mpage.waitForSelector('.modal textarea');
    const modalFont = await mpage.$eval('.modal textarea', (el) => parseFloat(getComputedStyle(el).fontSize));
    assert(modalFont >= 16, `iOS zooms into a field under 16px; the seed field is ${modalFont}px`);
    await mpage.fill('.modal textarea', 'Phone plant');
    await mpage.keyboard.press('Enter');
    await mpage.waitForSelector('.project-column');
    await mpage.waitForFunction(() => document.querySelector('.garden-plant-wrapper')?.getBoundingClientRect().height >= 0);
    const mobileGround = await mpage.evaluate(() => {
        const viewport = document.querySelector('.garden-canvas-viewport').getBoundingClientRect();
        const plant = document.querySelector('.garden-plant-wrapper').getBoundingClientRect();
        return (plant.top - viewport.top) / viewport.height;
    });
    assert(mobileGround > 0.45 && mobileGround < 0.84,
        `mobile garden opened with the horizon misplaced: ${mobileGround}`);

    for (const text of ['First stem', 'Second stem']) {
        // The previous edit redraws the board, replacing the add button.
        await gardenSettled(mpage);
        await tapAt('.stem-zone .zone-add-btn');
        await mpage.waitForSelector('.garden-item.is-draft');
        await mpage.fill('.garden-item.is-draft', text);
        await mpage.keyboard.press('Enter');
        await mpage.waitForFunction((t) => [...document.querySelectorAll('.garden-item')].some((el) => el.textContent === t), text);
    }
    // The last cell's redraw would swap the board out from under the icons being measured.
    await gardenSettled(mpage);
    await checkZoneIcons(mpage, 'mobile');

    // A card per plant on the board, a line between plants.
    const surface = await mpage.evaluate(() => {
        const bg = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
        const col = getComputedStyle(document.querySelector('.project-column'));
        return { card: bg('.flowers-zone'), seed: bg('.seed-cell'), colBorder: col.borderRightWidth, board: bg('.kanban-scroll-container') };
    });
    console.log('board surface:', surface);
    assert(surface.card !== surface.board, `the plants should be cards on the board: ${JSON.stringify(surface)}`);
    assert(surface.colBorder === '1px', 'a line should run between plants');

    const mobileBoardLayout = await mpage.evaluate(() => {
        const board = document.querySelector('.kanban-scroll-container');
        const column = document.querySelector('.project-column');
        const app = document.querySelector('#app');
        const boardStyle = getComputedStyle(board);
        return {
            columnDisplay: getComputedStyle(column).display,
            boardPaddingBottom: parseFloat(boardStyle.paddingBottom),
            appPaddingBottom: parseFloat(getComputedStyle(app).paddingBottom),
            boardBottom: board.getBoundingClientRect().bottom,
            viewportHeight: window.innerHeight,
        };
    });
    console.log('mobile board layout:', mobileBoardLayout);
    assert(mobileBoardLayout.columnDisplay === 'flex', 'plant cards should use the compact stacked kanban layout');
    assert(mobileBoardLayout.boardPaddingBottom >= 16, `the board needs bottom scroll clearance: ${JSON.stringify(mobileBoardLayout)}`);
    assert(mobileBoardLayout.appPaddingBottom === 0, `the PWA shell must not clip itself above the home indicator: ${JSON.stringify(mobileBoardLayout)}`);
    assert(mobileBoardLayout.boardBottom <= mobileBoardLayout.viewportHeight + 1, `the board is cut off below the mobile viewport: ${JSON.stringify(mobileBoardLayout)}`);

    // Tapping a rendered plant part on iPhone must focus its exact board cell.
    // The canvas prevents the native touch default, so this specifically guards the
    // direct touch-end path rather than a synthetic click. The stem just added is
    // still being drawn: wait for the garden to hold still, then tap one of the
    // part's own pixels, so the part meant is not a guess from its box.
    await gardenSettled(mpage);
    const plantPartTap = await partSpot(mpage, '.garden-stem-part');
    assert(plantPartTap, 'no tappable plant part was found on mobile');
    await watchFlash(mpage, plantPartTap.itemId);
    await touch('touchStart', plantPartTap.x, plantPartTap.y);
    await touch('touchEnd', plantPartTap.x, plantPartTap.y);
    await mpage.waitForTimeout(180);
    const focusedPartCell = await mpage.evaluate((itemId) => {
        const cell = [...document.querySelectorAll('.kanban-scroll-container .garden-item, .kanban-scroll-container .seed-content')]
            .find((el) => el.dataset.id === itemId);
        if (!cell) return null;
        const rect = cell.getBoundingClientRect();
        const board = document.querySelector('.kanban-scroll-container').getBoundingClientRect();
        return {
            focused: cell.classList.contains('is-focus-highlighted'),
            flashed: cell.classList.contains('is-click-flash'),
            visible: rect.bottom > board.top && rect.top < board.bottom && rect.right > board.left && rect.left < board.right,
        };
    }, plantPartTap.itemId);
    console.log('mobile plant-part focus:', plantPartTap.itemId, focusedPartCell);
    assert(focusedPartCell?.focused && focusedPartCell?.flashed, `tapping a plant part did not highlight its board cell: ${JSON.stringify(focusedPartCell)}`);
    assert(focusedPartCell.visible, 'tapping a plant part did not bring its board cell into view');
    // The flash stays in the cell: a tint, no growing past the card.
    await checkFlash(mpage, 'mobile');

    // Tap selects, a second tap edits, at 16px so iOS does not zoom.
    await tapAt('.garden-item >> nth=0');
    await mpage.waitForSelector('.garden-item.is-selected');
    await tapAt('.garden-item.is-selected');
    await mpage.waitForSelector('.garden-item.is-editing');
    const editFont = await mpage.$eval('.garden-item.is-editing', (el) => parseFloat(getComputedStyle(el).fontSize));
    assert(editFont >= 16, `the cell being edited is ${editFont}px; iOS would zoom`);
    await mpage.keyboard.press('End');
    await mpage.keyboard.type(' edited');
    await mpage.keyboard.press('Enter');
    await mpage.waitForFunction(() => [...document.querySelectorAll('.garden-item')].some((el) => el.textContent.endsWith(' edited')));

    // Hold and let go: Max's cell menu.
    await holdAt('.garden-item >> nth=1');
    await mpage.waitForSelector('.garden-context-menu', { timeout: 3000 });
    const menu = await mpage.$$eval('.garden-context-menu button', (els) => els.map((e) => e.textContent));
    console.log('long-press menu:', menu);
    assert(menu.some((t) => /highlight/i.test(t)), 'holding a cell should open its menu');
    await mpage.evaluate(() => document.querySelector('.garden-context-menu')?.remove());

    // Hold the seed: the plant's menu. Its lists open by tap, one at a time, and stay on the phone's screen.
    await holdAt('.seed-content');
    await mpage.waitForSelector('.garden-context-menu', { timeout: 3000 });
    const seedMenu = await mpage.$$eval('.garden-context-menu > .garden-menu-item', (els) => els.map((e) => e.textContent));
    assert(seedMenu.some((t) => /standby|wake/i.test(t)), `holding the seed should open the seed menu: ${JSON.stringify(seedMenu)}`);
    const phonePanel = () => mpage.evaluate(() => {
        const menu = document.querySelector('.garden-context-menu');
        const rect = menu.getBoundingClientRect();
        const open = [...menu.querySelectorAll('.garden-menu-panel.is-open')];
        return {
            open: open.map((p) => menu.querySelector(`[aria-controls="${p.id}"] .garden-menu-label`).textContent),
            expanded: [...menu.querySelectorAll('[aria-expanded="true"] .garden-menu-label')].map((l) => l.textContent),
            rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
            inView: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
            scrolls: open[0] ? open[0].scrollHeight > open[0].clientHeight : false,
            fieldFont: parseFloat(getComputedStyle(menu.querySelector('.garden-menu-hue-field')).fontSize),
        };
    });
    for (const label of ['Plant type', 'Seed', 'Plant hue']) {
        await tapAt(`.garden-context-menu > .garden-menu-item:has-text("${label}")`);
        const state = await phonePanel();
        console.log('phone panel:', label, state);
        assert(state.open.length === 1 && state.open[0] === label && state.expanded.join() === label, `tapping ${label} should open its list alone: ${JSON.stringify(state)}`);
        assert(state.inView, `the menu with ${label} open leaves the phone's screen: ${JSON.stringify(state)}`);
        if (label === 'Seed') assert(state.scrolls, 'the seed list should scroll inside the menu');
    }
    assert((await phonePanel()).fieldFont >= 16, 'iOS zooms into a hue field under 16px');
    await tapAt('.garden-context-menu > .garden-menu-item:has-text("Plant hue")');
    assert((await phonePanel()).open.length === 0, 'tapping the open row closes its list');
    // A seed chosen by tap, from the part of the list on screen.
    await tapAt('.garden-context-menu > .garden-menu-item:has-text("Seed")');
    const phoneSeed = await mpage.evaluate(() => {
        const list = document.querySelector('.garden-menu-panel.is-open');
        const box = list.getBoundingClientRect();
        const row = [...list.querySelectorAll('.garden-menu-item')].find((el) => {
            const r = el.getBoundingClientRect();
            return !el.classList.contains('is-active') && r.top >= box.top && r.bottom <= box.bottom;
        });
        const r = row.getBoundingClientRect();
        return { path: row.dataset.seed, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await touch('touchStart', phoneSeed.x, phoneSeed.y);
    await touch('touchEnd', phoneSeed.x, phoneSeed.y);
    await mpage.waitForFunction((path) => JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].seedImagePath === path, phoneSeed.path);
    assert(await mpage.$('.garden-context-menu') === null, 'choosing a seed by tap should close the menu');

    // Under the name, by touch: a tap on the name offers "Add a description"
    // and "+ tag", each 44px to press, with fields iOS does not zoom into.
    const phoneMeta = () => mpage.evaluate(seedMetaOf, '.kanban-scroll-container .seed-cell');
    const phoneStored = () => mpage.evaluate(() => {
        const p = JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0];
        return { description: 'description' in p ? p.description : null, tags: 'tags' in p ? p.tags : null };
    });
    const phoneWaitStored = (expected) => mpage.waitForFunction((expected) => {
        const p = JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0];
        return JSON.stringify({ description: 'description' in p ? p.description : null, tags: 'tags' in p ? p.tags : null }) === JSON.stringify(expected);
    }, expected, { timeout: 5000 });
    const rectOf = (sel) => mpage.$eval(sel, (el) => el.getBoundingClientRect().toJSON());
    assert(!(await phoneMeta()).meta, 'a plain plant shows nothing under its name on a phone');
    await tapAt('.seed-content');
    await mpage.waitForSelector('.seed-cell.is-active');
    const phoneAdds = await mpage.evaluate(() => ['.seed-description-add', '.seed-tag-add'].map((s) => document.querySelector(s).getBoundingClientRect().height));
    assert(phoneAdds.every((h) => h >= 44), `"Add a description" and "+ tag" should be 44px to press: ${phoneAdds}`);
    const addTagBefore = await rectOf('.seed-tag-add');
    await tapAt('.seed-description-add');
    await mpage.waitForSelector('.seed-description-field');
    assert.deepEqual(await mpage.$eval('.seed-description-field', (el) => [el === document.activeElement, parseFloat(getComputedStyle(el).fontSize) >= 16]), [true, true],
        'tapping "Add a description" opens its field, at 16px so iOS does not zoom');
    assert.equal((await rectOf('.seed-tag-add')).top, addTagBefore.top, 'the description field stands where "Add a description" stood, and "+ tag" stays put');
    const phoneLong = 'Grows on the windowsill by the basil and the mint, where the light comes in early';
    const phoneCut = phoneLong.slice(0, 75).trim();
    await mpage.keyboard.type(phoneLong);
    // Without Done: a tap on "+ tag", low on it, keeps the description and opens the tag field.
    await tapAt('.seed-tag-add', 0.9);
    await phoneWaitStored({ description: phoneCut, tags: null });
    await mpage.waitForSelector('.seed-tag-field');
    assert.deepEqual(await mpage.$eval('.seed-tag-field', (el) => [el === document.activeElement, parseFloat(getComputedStyle(el).fontSize) >= 16]), [true, true],
        'a tap low on "+ tag" with the description open opens the tag field, at 16px');
    assert.equal((await phoneMeta()).description, phoneCut, 'the description shows in place of its field');
    await mpage.keyboard.type('Indoor');
    await mpage.keyboard.press('Enter');
    await mpage.keyboard.type('Herbs,');
    await phoneWaitStored({ description: phoneCut, tags: ['Indoor', 'Herbs'] });
    await mpage.keyboard.press('Escape');
    let phoneCell = await phoneMeta();
    console.log('phone seed cell:', phoneCell);
    assert(phoneCell.active && phoneCell.description === phoneCut && phoneCell.tags.join() === 'Indoor,Herbs' && phoneCell.removable.length === 2 && phoneCell.field === null,
        `the description and both tags should show under the name: ${JSON.stringify(phoneCell)}`);
    // Every control 44px tall to press, and a × well apart from "+ tag" and from the next tag.
    const phoneTargets = await mpage.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const [indoor, herbs] = ['Indoor', 'Herbs'].map((tag) => ({
            label: r(`.seed-tag[data-tag="${tag}"] .seed-tag-label`),
            remove: r(`.seed-tag[data-tag="${tag}"] .seed-tag-remove`),
        }));
        const plus = r('.seed-tag-add');
        return {
            heights: [indoor.label.height, indoor.remove.height, herbs.remove.height, plus.height, r('.seed-cell.is-active .seed-description').height],
            removeWidth: indoor.remove.width,
            toPlus: plus.left - herbs.remove.right,
            toNextTag: herbs.label.left - indoor.remove.right,
        };
    });
    console.log('phone tap targets:', phoneTargets);
    assert(phoneTargets.heights.every((h) => h >= 44) && phoneTargets.removeWidth >= 36 && phoneTargets.toPlus >= 12 && phoneTargets.toNextTag >= 12,
        `every control under the name should be 44px to press, a × 12px from anything else: ${JSON.stringify(phoneTargets)}`);
    await shot(mpage, '04a-mobile-seed-tags.png');
    await tapAt('.seed-tag[data-tag="Indoor"] .seed-tag-remove');
    await phoneWaitStored({ description: phoneCut, tags: ['Herbs'] });
    // A tap just under the active cell lands on what it was aimed at: the cell,
    // taller while active, shrinks back only once the tap has clicked, so the
    // Roots "+" right below it opens a cell in Roots.
    await tapAt('.roots-zone .zone-add-btn');
    await mpage.waitForSelector('.garden-item.is-draft');
    assert.deepEqual(await mpage.$$eval('.garden-item.is-draft', (els) => els.map((el) => el.closest('.garden-zone').classList[1])), ['roots-zone'],
        'a tap on the Roots "+" under an active seed cell opens a cell in Roots');
    await mpage.keyboard.press('Escape');
    await mpage.waitForFunction(() => !document.querySelector('.garden-item.is-draft'));
    phoneCell = await phoneMeta();
    assert(!phoneCell.active && phoneCell.description === phoneCut && phoneCell.tags.join() === 'Herbs' && phoneCell.removable.length === 0 && !phoneCell.addTag && phoneCell.field === null,
        `a tap outside should end the seed cell: ${JSON.stringify(phoneCell)}`);
    // A tag's chip opens its menu by touch: hiding the tag hides the plant, and the board's note shows it again.
    const phoneHidden = (hidden) => mpage.waitForFunction((hidden) => !document.querySelector('.garden-render-stage')
        && !!document.querySelector('.kanban-scroll-container > .project-column') !== hidden
        && !!document.querySelector('.kanban-hidden-note') === hidden, hidden, { timeout: 5000 });
    await tapAt('.seed-tag[data-tag="Herbs"] .seed-tag-label');
    await tapAt('.garden-context-menu > .garden-menu-item:has(.garden-menu-label:text-is("Hide in the garden"))');
    await phoneHidden(true);
    assert.equal(await mpage.textContent('.kanban-hidden-note'), '1 plant hidden');
    await tapAt('.kanban-hidden-note');
    await tapAt('.garden-context-menu > .garden-menu-item:has(.garden-menu-label:text-is("Herbs"))');
    await phoneHidden(false);
    // In a build with accounts, the pill menu's Tags hides it by touch, and shows it again.
    if (await mpage.$('.auth-pill')) {
        await tapAt('.auth-pill');
        await tapAt('.garden-context-menu > .garden-menu-item:has(.garden-menu-label:text-is("Tags"))');
        await tapAt('.garden-menu-panel.is-open [data-tag="Herbs"]');
        await phoneHidden(true);
        assert.equal(await mpage.textContent('.kanban-hidden-note'), '1 plant hidden');
        await tapAt('.garden-menu-panel.is-open [data-tag="Herbs"]');
        await phoneHidden(false);
        await mpage.keyboard.press('Escape');
    }
    assert.deepEqual(await phoneStored(), { description: phoneCut, tags: ['Herbs'] }, 'hiding a tag by touch leaves the plant as it is');

    // Drag the divider with a finger.
    const before = await mpage.$eval('.garden-canvas-area', (el) => el.getBoundingClientRect().height);
    const [rx, ry] = await center('.garden-resizer');
    await touch('touchStart', rx, ry);
    await mpage.evaluate(() => window.garden.view.scheduleRender());
    await mpage.waitForTimeout(120);
    assert(await mpage.locator('.garden-resizer.is-dragging').count(), 'a queued redraw must not replace the held divider');
    for (let i = 1; i <= 6; i++) await touch('touchMove', rx, ry + i * 20);
    await touch('touchEnd', rx, ry + 120);
    await mpage.waitForTimeout(150);
    const after = await mpage.$eval('.garden-canvas-area', (el) => el.getBoundingClientRect().height);
    console.log('divider drag:', Math.round(before), '->', Math.round(after));
    assert(after > before + 60, `dragging the divider did not resize the canvas: ${before} -> ${after}`);

    await gardenSettled(mpage);
    const [cx, cy] = await center('.garden-resizer');
    await touch('touchStart', cx, cy);
    await touch('touchMove', cx, cy - 20);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    assert.equal(await mpage.locator('.garden-resizer.is-dragging').count(), 0, 'touch cancellation releases the divider');
    assert.notEqual(await mpage.evaluate(() => document.body.style.cursor), 'row-resize');

    // Ordinary dragging stays available with the board hidden.
    await gardenSettled(mpage);
    await checkBoardToggle(mpage);
    const camera = () => mpage.evaluate(() => {
        const viewport = document.querySelector('.garden-canvas-viewport');
        const m = new DOMMatrix(getComputedStyle(document.querySelector('.garden-world')).transform);
        const vr = viewport.getBoundingClientRect();
        const plant = document.querySelector('.garden-plant-wrapper').getBoundingClientRect();
        return {
            x: m.m41,
            zoom: m.a,
            // The world x in the middle of the pane: what a sideways pan moves.
            centre: (vr.width / 2 - m.m41) / m.a,
            ground: (plant.top - vr.top) / vr.height,
            height: vr.height,
        };
    });
    await tapAt('.garden-board-toggle');
    const openPan = await camera();
    await touch('touchStart', 300, 420);
    for (let i = 1; i <= 8; i++) await touch('touchMove', 300 - i * 20, 420);
    const draggedPan = await camera();
    await touch('touchEnd', 140, 420);
    await mpage.waitForTimeout(400);
    const scroll = await mpage.evaluate(() => [scrollX, scrollY, document.scrollingElement.scrollLeft, document.scrollingElement.scrollTop]);
    assert(draggedPan.x < openPan.x - 100, 'a one-finger drag pans the garden');
    assert.deepEqual(scroll, [0, 0, 0, 0], 'dragging the garden leaves the page in place');
    await checkBoardToggle(mpage);
    const panned = await camera();
    await tapAt('.garden-board-toggle');
    assert.equal((await camera()).x, panned.x, 'the open board keeps the horizontal pan');
    await mpage.waitForTimeout(1300);
    const panSaved = await mpage.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/view/web')));
    assert(Math.abs(panSaved.translateX - panned.x) < 1 && Math.abs(panSaved.zoom - panned.zoom) < 0.001,
        'the device saves the panned camera');
    // Keep the new flower in reach for the touch tests below.
    await touch('touchStart', 110, 150);
    await touch('touchMove', 110 + openPan.x - panned.x, 150);
    await touch('touchEnd', 110 + openPan.x - panned.x, 150);
    await mpage.waitForTimeout(320);

    // The board hidden on a phone: a tap on a flower shows that flower's one
    // cell beside it, a second tap writes in it, a hold opens its menu, and a
    // tap on the empty garden lets it go.
    await tapAt('.flowers-zone .zone-add-btn');
    await mpage.waitForSelector('.garden-item.is-draft');
    await mpage.fill('.garden-item.is-draft', 'Phone flower');
    await mpage.keyboard.press('Enter');
    await gardenSettled(mpage);
    await tapAt('.garden-board-toggle');
    await mpage.waitForFunction(() => document.documentElement.dataset.board === 'hidden');
    await gardenSettled(mpage);
    const phoneFlower = await partSpot(mpage, '.garden-flower-part');
    assert(phoneFlower, 'no flower to tap with the board hidden');
    await touch('touchStart', phoneFlower.x, phoneFlower.y);
    await touch('touchEnd', phoneFlower.x, phoneFlower.y);
    await mpage.waitForTimeout(200);
    const phoneChip = await chipState(mpage);
    console.log('phone chip:', phoneChip);
    assert(phoneChip.count === 1 && phoneChip.text === 'Phone flower' && phoneChip.id === phoneFlower.itemId && phoneChip.pinned,
        `tapping a flower should pin that flower's cell alone: ${JSON.stringify(phoneChip)}`);
    assert(!phoneChip.column && phoneChip.marked === 1 && phoneChip.markedId === phoneFlower.itemId && phoneChip.rings === 1 && phoneChip.ringOnPlant,
        `one cell, its flower ringed: ${JSON.stringify(phoneChip)}`);
    assert(phoneChip.inView && !phoneChip.overlapsPart, `the chip should sit beside the flower's own pixels, on screen: ${JSON.stringify(phoneChip)}`);
    await shot(mpage, '04b-mobile-peek.png');

    await tapAt('.garden-peek-chip.is-visible');
    await mpage.waitForSelector('.garden-peek-chip.is-editing');
    const chipFont = await mpage.$eval('.garden-peek-chip.is-editing', (el) => parseFloat(getComputedStyle(el).fontSize));
    assert(chipFont >= 16, `the chip being written in is ${chipFont}px; iOS would zoom`);
    await mpage.keyboard.press('End');
    await mpage.keyboard.type(' grown');
    await mpage.keyboard.press('Enter');
    await mpage.waitForFunction(() => JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].flowers[0]?.content === 'Phone flower grown');
    assert((await chipState(mpage)).text === 'Phone flower grown', 'the chip should show what was written');

    await holdAt('.garden-peek-chip.is-visible');
    await mpage.waitForSelector('.garden-context-menu', { timeout: 3000 });
    const phoneChipMenu = await mpage.$$eval('.garden-context-menu > .garden-menu-item > .garden-menu-label', (els) => els.map((e) => e.textContent));
    assert.deepEqual(phoneChipMenu, await cellMenu(mpage, 'Highlight', 'flower'), 'holding the chip should open its cell\'s menu');
    const phoneEmpty = await emptySpot(mpage);
    assert(phoneEmpty, 'no empty garden to tap');
    await touch('touchStart', phoneEmpty.x, phoneEmpty.y);
    await touch('touchEnd', phoneEmpty.x, phoneEmpty.y);
    await peekGone(mpage, 'a tap on the empty garden');

    // A hold on the part itself: its chip and its cell's menu at once.
    await touch('touchStart', phoneFlower.x, phoneFlower.y);
    await mpage.waitForTimeout(600);
    await touch('touchEnd', phoneFlower.x, phoneFlower.y);
    await mpage.waitForSelector('.garden-context-menu', { timeout: 3000 });
    const heldChip = await chipState(mpage);
    const heldMenu = await mpage.$$eval('.garden-context-menu > .garden-menu-item > .garden-menu-label', (els) => els.map((e) => e.textContent));
    assert(heldChip.count === 1 && heldChip.pinned && heldChip.id === phoneFlower.itemId, `holding a part should pin its chip: ${JSON.stringify(heldChip)}`);
    assert.deepEqual(heldMenu, await cellMenu(mpage, 'Highlight', 'flower'), 'holding a part should open its cell\'s menu');
    await touch('touchStart', phoneEmpty.x, phoneEmpty.y);
    await touch('touchEnd', phoneEmpty.x, phoneEmpty.y);
    await peekGone(mpage, 'a tap on the empty garden after a hold');

    // A part under the see-through box of the part above it: the tap means the part drawn there.
    const coveredPart = await partSpot(mpage, '.garden-part[data-item-id]', { covered: true });
    if (coveredPart) {
        await touch('touchStart', coveredPart.x, coveredPart.y);
        await touch('touchEnd', coveredPart.x, coveredPart.y);
        await mpage.waitForTimeout(200);
        const under = await chipState(mpage);
        assert(under.id === coveredPart.itemId && under.markedId === coveredPart.itemId, `a tap should mean the part drawn under the finger, not the box on top: ${JSON.stringify({ coveredPart, under })}`);
        await touch('touchStart', phoneEmpty.x, phoneEmpty.y);
        await touch('touchEnd', phoneEmpty.x, phoneEmpty.y);
        await mpage.waitForFunction(() => !document.querySelector('.garden-peek-chip.is-visible'));
    } else {
        console.log('no part drawn under another part\'s box on this phone garden; skipped the pixel-true tap');
    }

    // A finger panning the garden, or two pinching it, lets a pinned chip go.
    const pinChip = async () => {
        const spot = await partSpot(mpage, '.garden-flower-part');
        assert(spot, 'no flower to pin');
        await touch('touchStart', spot.x, spot.y);
        await touch('touchEnd', spot.x, spot.y);
        await mpage.waitForSelector('.garden-peek-chip.is-visible.is-selected');
    };
    await pinChip();
    await touch('touchStart', phoneEmpty.x, phoneEmpty.y);
    await touch('touchMove', phoneEmpty.x + 10, phoneEmpty.y + 20);
    await touch('touchMove', phoneEmpty.x + 20, phoneEmpty.y + 40);
    await touch('touchEnd', phoneEmpty.x + 20, phoneEmpty.y + 40);
    await peekGone(mpage, 'a finger panning the garden');
    await mpage.waitForTimeout(500); // the camera settles
    await pinChip();
    const [chipX, chipY] = await center('.garden-peek-chip.is-visible');
    const pinch = (spread, x = 195, y = 90) => [{ x: x - spread, y, id: 0 }, { x: x + spread, y, id: 1 }];
    const beforePinch = await camera();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pinch(30, chipX, chipY) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinch(45, chipX, chipY) });
    assert((await camera()).zoom > beforePinch.zoom, 'two fingers on a preview can zoom the garden');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinch(30, chipX, chipY) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await peekGone(mpage, 'two fingers pinching the garden');
    await mpage.waitForTimeout(500);

    await pinChip();
    const pinnedId = (await chipState(mpage)).id;
    await shot(mpage, '04c-mobile-peek.png');
    const phoneFrame = await pinnedTitle(mpage, '.garden-peek-chip.is-visible');
    await tapAt('.garden-peek-pin');
    await mpage.waitForSelector('.garden-pin');
    assert.deepEqual(await pinFrame(mpage), phoneFrame, 'a tap keeps the header on the preview and leaves space for paper');
    const anchor = await canvasPoint(mpage);
    const noteAnchor = await canvasPoint(mpage, '.garden-pin-body');
    await touch('touchStart', 340, 140);
    await touch('touchMove', 180, 260);
    const movedFrame = await pinFrame(mpage);
    assert(movedFrame[0] < phoneFrame[0] - 25, 'dragging the garden moves the pinned panel');
    samePoint(await canvasPoint(mpage), anchor, 'the title moves with the garden');
    samePoint(await canvasPoint(mpage, '.garden-pin-body'), noteAnchor, 'the open note follows the title');
    await touch('touchMove', 340, 140);
    await touch('touchEnd', 340, 140);
    await mpage.waitForTimeout(300);
    samePoint(await canvasPoint(mpage), anchor, 'the panel stays attached through camera settling');
    const beforeZoom = await camera();
    const sizes = new Map();
    for (const selector of ['.garden-pin', '.garden-pin-body', '.garden-pin-title', '.garden-pin-remove']) {
        sizes.set(selector, await canvasSize(mpage, selector));
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pinch(30) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinch(45) });
    assert.notEqual((await camera()).zoom, beforeZoom.zoom, 'the garden still zooms with a pinned note');
    samePoint(await canvasPoint(mpage), anchor, 'the title stays at its garden location when zooming');
    samePoint(await canvasPoint(mpage, '.garden-pin-body'), noteAnchor, 'the note body scales from its title');
    for (const [selector, size] of sizes) {
        samePoint(await canvasSize(mpage, selector), size, selector + ' scales with the canvas');
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinch(30) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await tapAt('.garden-pin-edit');
    await mpage.fill('.garden-pin textarea', 'Discard this draft');
    await mpage.keyboard.press('Escape');
    assert(await mpage.isVisible('.garden-pin-edit'), 'Escape cancels the draft and keeps the note open');
    await tapAt('.garden-pin-edit');
    assert.equal(await mpage.inputValue('.garden-pin textarea'), '');
    await mpage.fill('.garden-pin textarea', 'Before the weekend\n- [ ] Water the plants\n- Bring compost');
    await mpage.keyboard.press('Control+Enter');
    await tapAt('.garden-pin input[type=checkbox]');
    await mpage.waitForFunction(() => JSON.parse(localStorage.getItem('cells.garden/v1')).projects[0].flowers[0].note.includes('[x] Water'));
    await shot(mpage, '04d-mobile-pinned-note.png');
    const beforeFold = await pinFrame(mpage);
    await tapAt('.garden-pin-title');
    assert.equal(await mpage.isVisible('.garden-pin-body'), false, 'tap the title to fold the pinned note');
    assert.deepEqual(await pinFrame(mpage), beforeFold, 'folding does not move the note');
    await checkBoardToggle(mpage);
    samePoint(await canvasPoint(mpage), anchor, 'the board preserves the canvas anchor');
    await tapAt('.garden-pin-jump');
    await mpage.waitForFunction(() => document.documentElement.dataset.board === 'shown');
    await mpage.waitForSelector(`.garden-item.is-selected[data-id="${pinnedId}"]`);
    await peekGone(mpage, 'jump to board from a pinned note');

    // Everything was saved.
    await mpage.waitForTimeout(300);
    const phoneSaved = await mpage.evaluate(() => JSON.parse(localStorage.getItem('cells.garden/v1')));
    const stems = phoneSaved.projects[0].stem.map((s) => s.content);
    console.log('phone stems:', stems);
    assert(stems.length === 2 && stems.some((s) => s.endsWith(' edited')), `phone edits were not saved: ${JSON.stringify(stems)}`);
    assert.deepEqual({ description: phoneSaved.projects[0].description, tags: phoneSaved.projects[0].tags }, { description: phoneCut, tags: ['Herbs'] },
        'the description and tags written by touch were saved');
    await shot(mpage, '04-mobile-dark.png');
    await mpage.reload({ waitUntil: 'networkidle' });
    await mpage.waitForSelector('.seed-content');
    const reloadedPhoneSeed = await phoneMeta();
    assert(reloadedPhoneSeed.description === phoneCut && reloadedPhoneSeed.tags.join() === 'Herbs' && !reloadedPhoneSeed.active,
        `the description and tags should survive a reload on the phone: ${JSON.stringify(reloadedPhoneSeed)}`);
    assert.equal(await mpage.getAttribute('.garden-pin-title', 'aria-expanded'), 'false', 'folding survives a reload');
    await tapAt('.garden-pin-title');
    assert(await mpage.isChecked('.garden-pin input[type=checkbox]'), 'checked tasks survive a reload');
    await tapAt('.garden-pin-edit');
    await mpage.fill('.garden-pin textarea.is-editing', 'Save through reload');
    await mpage.reload({ waitUntil: 'networkidle' });
    await mpage.locator('.garden-pin-body').getByText('Save through reload', { exact: true }).waitFor();
    await tapAt('.garden-board-toggle');
    await mpage.waitForSelector('.garden-pin');
    samePoint(await canvasPoint(mpage), anchor, 'the canvas anchor survives reload and a shorter pane');
    samePoint(await canvasSize(mpage, '.garden-pin'), sizes.get('.garden-pin'), 'the scale survives a reload');
    await tapAt('.garden-pin-remove');
    await mpage.waitForSelector('.garden-pin', { state: 'detached' });
    assert.equal(await mpage.locator(`.garden-item[data-id="${pinnedId}"]`).count(), 1, 'unpinning keeps the task');

    // Reproduce a preview touching the lower edge. Lift the entire sheet
    // once, then keep the title above the paper during every interaction.
    await pinChip();
    const bottomFrame = '.garden-peek-chip.is-visible.is-selected';
    await mpage.locator(bottomFrame).evaluate(chip => {
        chip.style.top = (chip.parentElement.clientHeight - chip.offsetHeight - 8) + 'px';
    });
    const beforePin = await pinnedTitle(mpage, bottomFrame);
    await tapAt('.garden-peek-pin');
    assert.deepEqual(await pinFrame(mpage), beforePin, 'the entire pin fits at the bottom');
    const paperFrame = await pinFrame(mpage, '.garden-pin-body');
    assert.equal(paperFrame[1], beforePin[1] + beforePin[3], 'paper starts below its title');
    assert(paperFrame[1] + paperFrame[3] <= mpage.viewportSize().height, 'paper fits the screen');
    assert.equal(await mpage.locator('.garden-pin-edit').innerText(), '');
    await shot(mpage, '04f-bottom-pin.png');
    const [gx, gy] = await center('.garden-pin-remove');
    const still = await camera();
    const followsFinger = async (dx, dy) => {
        const head = await pinFrame(mpage, '.is-dragging .garden-pin-head');
        const note = await pinFrame(mpage, '.is-dragging .garden-pin-body');
        samePoint(head, [beforePin[0] + dx, beforePin[1] + dy, beforePin[2], beforePin[3]], 'the actual title follows the finger before release');
        samePoint(note, [paperFrame[0] + dx, paperFrame[1] + dy, paperFrame[2], paperFrame[3]], 'the open note follows the title during a drag');
        assert(await mpage.locator('.is-dragging .garden-pin').evaluate(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
            'the dragged card stays visible while the source holds the pointer');
    };
    await touch('touchStart', gx, gy);
    await touch('touchMove', gx + 12, gy - 60);
    await followsFinger(12, -60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    const dragging = mpage.locator('.garden-pin-stack.is-dragging');
    await dragging.waitFor({ state: 'detached' });
    assert.deepEqual(await pinFrame(mpage), beforePin, 'canceling a drag restores its original position');
    await touch('touchStart', gx, gy);
    await touch('touchMove', gx + 20, gy - 80);
    await followsFinger(20, -80);
    const heldWorld = await mpage.locator('.garden-world').elementHandle();
    await mpage.evaluate(() => window.garden.view.scheduleRender());
    await mpage.waitForTimeout(140);
    await followsFinger(20, -80);
    await shot(mpage, '04g-mobile-drag.png');
    await touch('touchEnd', gx + 20, gy - 80);
    // The queued render replaces the pin after release. Measuring a detached
    // node between locator resolution and evaluation returns a zero rectangle.
    await dragging.waitFor({ state: 'detached' });
    await mpage.waitForFunction(world => !world.isConnected, heldWorld);
    await heldWorld.dispose();
    await gardenSettled(mpage);
    const droppedFrame = await pinFrame(mpage);
    samePoint(droppedFrame.slice(0, 2), [beforePin[0] + 20, beforePin[1] - 80], 'the rounded grip moves the panel');
    assert.deepEqual(await camera(), still, 'dragging a note leaves the garden in place');
    const droppedAnchor = await canvasPoint(mpage);
    await mpage.reload({ waitUntil: 'networkidle' });
    await gardenSettled(mpage);
    samePoint(await canvasPoint(mpage), droppedAnchor, 'the new canvas position survives a reload');
    await mctx.close();
}

// ---------------------------------------------------------------------------
// Signed in, against a stand-in for Supabase
// ---------------------------------------------------------------------------
// Every request to the Supabase host is answered here and never goes out: a
// session in storage, a garden whose cells have people on them, the people,
// two notifications and the notify function's door. Realtime is a socket that
// never answers. Then: the pictures on the board and on the chip, the Assign
// panel and what it saves and sends, the bell, the Notifications list and where a tap on
// one leads, a cell's address, and the Notifications row in Settings on a
// desktop and on an iPhone that has not added the app to its Home Screen.

const ME = '0b9c3a52-6f1e-4c7a-9d10-000000000001';
const ANA = '0b9c3a52-6f1e-4c7a-9d10-00000000000a';
const BO = '0b9c3a52-6f1e-4c7a-9d10-00000000000b';
const CY = '0b9c3a52-6f1e-4c7a-9d10-00000000000c';
const DEE = '0b9c3a52-6f1e-4c7a-9d10-00000000000d';
/** Someone who left: nobody knows them any more. */
const GONE = '0b9c3a52-6f1e-4c7a-9d10-0000000000ff';
const OWN_GARDEN = '5d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
const SHARED_GARDEN = '5d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5c';
/** The garden space the account scenario makes with the + in the pill's menu. */
const SPACE = '5d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5d';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function supabaseUrl() {
    return publicConfig('production', ROOT).url;
}

function accountGarden() {
    const cell = (id, content, assignees) => ({ id, content, isComplete: false, ...(assignees ? { assignees } : {}) });
    const plant = (id, seed, order, zones) => ({ id, name: seed, seed, standby: false, hue: 0, order, plantType: 'plant_1', flowers: [], stem: [], roots: [], minerals: [], ...zones });
    return {
        version: 1,
        updatedAt: '2026-09-23T10:00:00.000Z',
        settings: {},
        projects: [
            plant('proj_a', 'Tomatoes', 0, {
                flowers: [cell('f_one', 'Water the tomatoes', [ANA])],
                stem: [
                    cell('s_four', 'Build the trellis', [ANA, BO, CY, DEE]),
                    cell('s_plain', 'Build the trellis'),
                    cell('s_long', 'Tie the vines to the trellis along the south fence before the rain comes', [BO, CY]),
                ],
                roots: [cell('r_gone', 'Ask about the soil', [GONE])],
                minerals: [cell('m_me', 'Buy stakes', [ME])],
            }),
            plant('proj_b', 'Beans', 1, { stem: [cell('s_free', 'Plant the beans')] }),
        ],
    };
}

/** A token shaped like Supabase's; nothing checks its signature here. */
function fakeJwt(claims) {
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}.stand-in`;
}

async function standInSupabase(ctx, withShared = false) {
    const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
    const session = {
        access_token: fakeJwt({ sub: ME, role: 'authenticated', aud: 'authenticated', exp, email: 'iver@example.com' }),
        token_type: 'bearer',
        expires_in: 30 * 24 * 3600,
        expires_at: exp,
        refresh_token: 'stand-in',
        user: { id: ME, aud: 'authenticated', role: 'authenticated', email: 'iver@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    };
    const profiles = {
        [ME]: { id: ME, display_name: 'Iver', avatar_seed: 'iver-seed', avatar_drawing: null, bio: null, website: null },
        [ANA]: { id: ANA, display_name: 'Ana', avatar_seed: 'ana-seed', avatar_drawing: null, bio: 'I grow lemons.', website: null },
        [BO]: { id: BO, display_name: 'Bo', avatar_seed: 'bo-seed', avatar_drawing: 'd1:e' + '0000000' + '0055500' + '0555550' + '0505050' + '0555550' + '0055500' + '0000000' },
        [CY]: { id: CY, display_name: 'Cy', avatar_seed: 'cy-seed', avatar_drawing: null },
        [DEE]: { id: DEE, display_name: 'Dee', avatar_seed: 'dee-seed', avatar_drawing: null },
    };
    const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
    const state = {
        garden: accountGarden(),
        sharedGarden: { ...accountGarden(), projects: [{ ...accountGarden().projects[0], seed: 'Shared bed' }] },
        name: 'My garden',
        rev: 1,
        saves: 0,
        /** Garden spaces the user made with the + in the pill's menu: { id, name, data, rev }. */
        spaces: [],
        /** Gardens the user left from the pill's menu. */
        left: [],
        notified: [],
        marked: [],
        unknown: [],
        notifications: [
            { id: 'aaaaaaaa-0000-4000-8000-000000000001', actor_id: ANA, garden_id: OWN_GARDEN, plant_id: null, project_id: 'proj_b', item_id: 's_free',
                title: 'Ana assigned you', body: 'Plant the beans · Beans', created_at: ago(5), read_at: null },
            { id: 'aaaaaaaa-0000-4000-8000-000000000002', actor_id: BO, garden_id: OWN_GARDEN, plant_id: null, project_id: 'proj_a', item_id: 'f_one',
                title: 'Bo assigned you', body: 'Water the tomatoes · Tomatoes', created_at: ago(180), read_at: ago(120) },
        ],
    };
    const host = new URL(supabaseUrl()).host;
    const storageKey = `cells.garden/auth/sb-${host.split('.')[0]}-auth-token`;
    await ctx.addInitScript(({ key, value }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, value);
        localStorage.setItem('cells.garden/board', localStorage.getItem('cells.garden/board') ?? 'shown');
    }, { key: storageKey, value: JSON.stringify(session) });

    // Realtime: a socket that opens and never answers.
    await ctx.routeWebSocket((url) => url.host === host, () => {});
    await ctx.route((url) => url.host === host, async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const origin = req.headers().origin ?? '*';
        const headers = {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
            'Access-Control-Expose-Headers': 'Content-Range',
            'Content-Type': 'application/json',
        };
        const json = (body, status = 200) => route.fulfill({ status, headers, body: JSON.stringify(body) });
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const path = url.pathname;
        const select = url.searchParams.get('select') ?? '';
        const eq = (name) => url.searchParams.get(name)?.replace(/^eq\./, '') ?? null;

        if (path === '/functions/v1/notify') {
            if (JSON.parse(req.postData() ?? '{}').action === 'public-key') {
                return json({ publicKey: 'BPCHb90qxxx3fUtzDyS4oiBZC7JYm0GxaRR2eeveuT81Ibi1xvg9rnw_P0jfrqIeS43alrHAQ2rVH0Mce7_Fgag' });
            }
            state.notified.push(JSON.parse(req.postData() ?? '{}'));
            return json({ notified: 1, pushed: 0 });
        }
        if (path === '/auth/v1/token') return json(session);
        if (withShared && path === '/rest/v1/rpc/join_garden') return json([{ garden_id: SHARED_GARDEN, name: 'Shared bed' }]);
        if (path === '/rest/v1/rpc/save_push_subscription') return json(null);
        if (path === '/rest/v1/push_subscriptions' && req.method() === 'DELETE') return json(null);
        if (path === '/rest/v1/gardens') {
            const space = state.spaces.find((s) => s.id === eq('id'));
            if (req.method() === 'POST') {
                // A new garden space (createSpace): nobody's own garden, owned by the user.
                const row = JSON.parse(req.postData() ?? '{}');
                if (row.owner_id !== ME || row.user_id !== null) return json({ message: 'not a space' }, 400);
                const made = { id: SPACE, name: row.name, data: row.data, rev: 1 };
                state.spaces.push(made);
                return json([{ id: made.id, name: made.name }], 201);
            }
            if (req.method() === 'DELETE') {
                // deleteSpace: only ever a space, never a row with a user_id.
                if (space && url.searchParams.get('user_id') === 'is.null') state.spaces = state.spaces.filter((s) => s !== space);
                else state.unknown.push(`DELETE ${path}${url.search}`);
                return route.fulfill({ status: 204, headers });
            }
            if (req.method() === 'PATCH') {
                const patch = JSON.parse(req.postData() ?? '{}');
                if (space) {
                    if ('name' in patch) space.name = patch.name;
                    else { space.data = patch.data; space.rev += 1; }
                    return json('name' in patch ? [{ id: space.id }] : [{ rev: space.rev }]);
                }
                if ('name' in patch) { state.name = patch.name; return json([{ id: OWN_GARDEN }]); }
                state.garden = patch.data;
                state.rev += 1;
                state.saves += 1;
                return json([{ rev: state.rev }]);
            }
            if (select === 'id,data,updated_at,rev') {
                if (space) return json([{ id: space.id, data: space.data, updated_at: space.data.updatedAt, rev: space.rev }]);
                const shared = withShared && eq('id') === SHARED_GARDEN;
                if (eq('id') && eq('id') !== OWN_GARDEN && !shared) return json([]);
                const data = shared ? state.sharedGarden : state.garden;
                return json([{ id: shared ? SHARED_GARDEN : OWN_GARDEN, data, updated_at: data.updatedAt, rev: state.rev }]);
            }
            if (select === 'id,name') {
                if (eq('owner_id') === ME) return json(state.spaces.map((s) => ({ id: s.id, name: s.name })));
                return json(eq('user_id') === ME ? [{ id: OWN_GARDEN, name: state.name }] : []);
            }
            if (select === 'user_id,owner_id') {
                if (space) return json([{ user_id: null, owner_id: ME }]);
                return json(eq('id') === OWN_GARDEN ? [{ user_id: ME, owner_id: null }] : []);
            }
        }
        // A garden's link, asked by Share garden: none made yet.
        if (path === '/rest/v1/garden_invites' && req.method() === 'GET') return json([]);
        if (path === '/rest/v1/garden_members') {
            if (req.method() === 'DELETE') {
                // Leave garden: the user takes themself out of it.
                if (eq('user_id') === ME && eq('garden_id') === SHARED_GARDEN) state.left.push(SHARED_GARDEN);
                else state.unknown.push(`DELETE ${path}${url.search}`);
                return route.fulfill({ status: 204, headers });
            }
            if (withShared && !state.left.includes(SHARED_GARDEN) && select.startsWith('garden_id,gardens')) return json([{
                garden_id: SHARED_GARDEN, gardens: { id: SHARED_GARDEN, name: 'Shared bed', user_id: ANA, owner_id: null },
            }]);
            if (select.startsWith('user_id,created_at,profiles')) {
                return json(eq('garden_id') === OWN_GARDEN ? [ANA, BO, CY, DEE].map((id, i) => ({ user_id: id, created_at: ago(1000 - i), profiles: profiles[id] })) : []);
            }
            return json([]);
        }
        if (path === '/rest/v1/profiles') {
            if (req.method() === 'PATCH') {
                if (eq('id') !== ME) return json([], 403);
                Object.assign(profiles[ME], req.postDataJSON());
                return json([{ id: ME }]);
            }
            return json(profiles[eq('id')] ? [profiles[eq('id')]] : []);
        }
        if (path === '/rest/v1/rpc/friends') {
            return json([ANA, BO, CY, DEE].map((id) => ({ user_id: id, display_name: profiles[id].display_name, avatar_seed: profiles[id].avatar_drawing ?? profiles[id].avatar_seed, gardens: 1, plants: 0 })));
        }
        if (path === '/rest/v1/notifications') {
            if (req.method() === 'PATCH') {
                const ids = /^in\.\((.*)\)$/.exec(url.searchParams.get('id') ?? '')?.[1]?.split(',') ?? [];
                const { read_at, dismissed_at } = req.postDataJSON();
                if (eq('user_id') !== ME || eq('dismissed_at') !== 'is.null') return json([], 403);
                const through = url.searchParams.get('created_at')?.replace(/^lte\./, '');
                if (dismissed_at) {
                    for (const n of state.notifications) {
                        if (!n.dismissed_at && (n.id === eq('id') || n.created_at <= through)) Object.assign(n, { read_at, dismissed_at });
                    }
                    return route.fulfill({ status: 204, headers });
                }
                if (eq('read_at') !== 'is.null') return json([], 403);
                for (const n of state.notifications) {
                    if (n.read_at || n.dismissed_at || !(ids.includes(n.id) || n.created_at <= through)) continue;
                    state.marked.push(n.id);
                    n.read_at = read_at;
                }
                return route.fulfill({ status: 204, headers });
            }
            return json(state.notifications.filter(n => !n.dismissed_at || eq('dismissed_at') !== 'is.null'));
        }
        if (req.method() === 'GET' || path.startsWith('/rest/v1/rpc/')) {
            if (!/^\/rest\/v1\/(push_subscriptions|plant_offers|rpc\/plant_offers_for_me)/.test(path)) state.unknown.push(`${req.method()} ${path}?${url.search}`);
            return json([]);
        }
        state.unknown.push(`${req.method()} ${path}`);
        return json({});
    });
    return state;
}

/** Where a cell's text ends and its pictures begin, and what the pictures say. */
function assigneeGeometry(page, ids) {
    return page.evaluate((ids) => Object.fromEntries(ids.map((id) => {
        const el = [...document.querySelectorAll('.kanban-scroll-container .garden-item')].find((c) => c.dataset.id === id);
        if (!el) return [id, null];
        const stack = el.querySelector(':scope > .garden-assignees');
        const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        const textRight = text ? Math.max(...[...range.getClientRects()].map((r) => r.right)) : 0;
        const box = el.getBoundingClientRect();
        const s = stack?.getBoundingClientRect();
        return [id, {
            height: Math.round(box.height),
            pictures: stack ? stack.querySelectorAll('svg').length : 0,
            more: stack?.querySelector('.garden-assignees-more')?.dataset.more ?? null,
            label: stack?.getAttribute('aria-label') ?? null,
            text: el.textContent,
            textRight,
            stack: s ? { left: s.left, right: s.right, top: s.top, bottom: s.bottom, width: s.width } : null,
            cell: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        }];
    })), ids);
}

function checkAssignees(geometry, label) {
    const { f_one: one, s_four: four, s_plain: plain, s_long: long, r_gone: gone, m_me: me } = geometry;
    assert(one && four && plain && long && gone && me, `${label}: cells missing ${JSON.stringify(geometry)}`);
    assert(one.pictures === 1 && one.label === 'Assigned to Ana', `${label}: one person: ${JSON.stringify(one)}`);
    assert(four.pictures === 3 && four.more === '+1' && four.label === 'Assigned to Ana, Bo, Cy and Dee', `${label}: four people: ${JSON.stringify(four)}`);
    assert(gone.pictures === 1 && gone.label === 'Assigned to someone', `${label}: someone who left: ${JSON.stringify(gone)}`);
    assert(me.label === 'Assigned to you', `${label}: yourself: ${JSON.stringify(me)}`);
    assert(plain.pictures === 0 && plain.stack === null, `${label}: a cell with nobody has no pictures`);
    assert(four.height === plain.height, `${label}: pictures must not make a cell taller: ${four.height} vs ${plain.height}`);
    assert(four.text === 'Build the trellis', `${label}: the count must not be part of the cell's text: ${JSON.stringify(four.text)}`);
    for (const [id, g] of Object.entries(geometry)) {
        if (!g.stack) continue;
        assert(g.textRight <= g.stack.left + 0.5, `${label}: ${id}'s text runs under its pictures: ${JSON.stringify(g)}`);
        assert(g.stack.right <= g.cell.right && g.stack.top >= g.cell.top && g.stack.bottom <= g.cell.bottom, `${label}: ${id}'s pictures leave the cell: ${JSON.stringify(g)}`);
    }
}

const rowOf = (label) => `.garden-context-menu .garden-menu-item:has(.garden-menu-label:text-is("${label}"))`;
/** A garden row's ⋯ in the pill's menu. */
const moreFor = (name) => `.garden-context-menu .garden-menu-more[aria-label="More for ${name}"]`;
/** An action in the garden actions open under a ⋯, never the same action of another garden's closed ones. */
const actionOf = (label) => `.garden-context-menu .garden-menu-actions.is-open > .garden-menu-item:has(.garden-menu-label:text-is("${label}"))`;

/**
 * The pill's menu as it reads from the top, a line for each row: a heading as
 * "# Gardens", with its button as "# Gardens [New garden space]"; a row with
 * actions behind a ⋯ as "My garden ⋯"; any other row by its label.
 */
function pillMenu(page, root = '.garden-context-menu') {
    return page.$$eval(root + ' > :not(.garden-menu-panel)', (els) => els.map((el) => {
        if (el.classList.contains('garden-menu-heading')) {
            const button = el.querySelector('.garden-menu-heading-button');
            const text = el.querySelector('.garden-menu-heading-text')?.textContent ?? el.textContent;
            return `# ${text}${button ? ` [${button.getAttribute('aria-label')}]` : ''}`;
        }
        const label = el.querySelector('.garden-menu-label')?.textContent;
        return el.classList.contains('garden-menu-split') ? `${label} ⋯` : label;
    }));
}

/** What a garden's ⋯ says and holds: its actions, danger marked, and whether they are open under its row. */
function actionsOf(page, name) {
    return page.$eval(moreFor(name), (more) => {
        const panel = document.getElementById(more.getAttribute('aria-controls'));
        return {
            expanded: more.getAttribute('aria-expanded'),
            open: panel.classList.contains('is-open'),
            openPanels: document.querySelectorAll('.garden-context-menu .garden-menu-actions.is-open').length,
            // The ⋯ is a button beside the row's button, never inside it, and its actions follow the row.
            beside: more.parentElement.classList.contains('garden-menu-split') && !more.closest('.garden-menu-item')
                && more.previousElementSibling?.classList.contains('garden-menu-item'),
            underRow: more.parentElement.nextElementSibling === panel,
            actions: [...panel.querySelectorAll('.garden-menu-item')].map((b) => b.querySelector('.garden-menu-label').textContent
                + (b.classList.contains('is-danger') ? ' (danger)' : '')),
        };
    });
}

async function accountRouteScenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const state = await standInSupabase(ctx, true);
    const page = await ctx.newPage();
    watchErrors(page, 'account routes', errors);
    await page.goto(`${BASE}garden/${SHARED_GARDEN}`, { waitUntil: 'load' });
    await page.getByText('Shared bed', { exact: true }).last().waitFor();
    assert.equal(new URL(page.url()).pathname, `/garden/${SHARED_GARDEN}`);
    await page.locator('.auth-pill').click();
    await page.click(rowOf('Gardens'));
    await page.getByRole('button', { name: 'My garden', exact: true }).click();
    await page.waitForURL(`**/garden/${OWN_GARDEN}`);
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    await page.goBack();
    await page.getByText('Shared bed', { exact: true }).last().waitFor();
    await page.goForward();
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    await page.reload({ waitUntil: 'load' });
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, `/garden/${OWN_GARDEN}`);
    assert.equal(state.garden.projects.length, 2, 'opening deep links does not insert a tutorial into an existing account');
    await page.goto(`${BASE}garden/${GONE}`, { waitUntil: 'load' });
    await page.getByText('That garden is unavailable or has not been shared with you.', { exact: true }).waitFor();
    await page.waitForURL(`**/garden/${OWN_GARDEN}`);
    await page.goto(`${BASE}user/${ME}`, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'Iver', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit profile' }).click();
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor();
    await page.getByLabel('Bio', { exact: true }).fill('Growing herbs on the balcony.');
    await page.getByLabel('Website', { exact: true }).fill('example.org/herbs');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.locator('.profile-bio').waitFor();
    await page.reload({ waitUntil: 'load' });
    assert.equal(await page.textContent('.profile-bio'), 'Growing herbs on the balcony.');
    assert.equal(await page.getAttribute('.profile-website', 'href'), 'https://example.org/herbs');
    await shot(page, '24-profile.png');
    await page.getByRole('button', { name: 'Edit profile' }).click();
    const bio = page.getByLabel('Bio', { exact: true });
    assert.equal(await bio.inputValue(), 'Growing herbs on the balcony.');
    assert.equal(await bio.getAttribute('maxlength'), '500');
    const story = 'I grow mint.\n<Spring> is my favourite season.';
    await bio.fill(story);
    await page.getByLabel('Website', { exact: true }).fill('javascript:void(0)');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.locator('.profile-editor [role=status]').filter({ hasText: 'Enter a website' }).waitFor();
    assert.equal(await bio.inputValue(), story, 'a validation error keeps the edited bio');
    await page.getByLabel('Website', { exact: true }).fill('');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.locator('.profile-editor').waitFor({ state: 'detached' });
    assert.equal(await page.textContent('.profile-bio'), story);
    assert.equal(await page.locator('.profile-website').count(), 0);
    await page.getByRole('button', { name: 'Edit profile' }).click();
    await bio.fill('');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.locator('.profile-editor').waitFor({ state: 'detached' });
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: 'Edit profile' }).waitFor();
    assert.equal(await page.locator('.profile-bio, .profile-website').count(), 0, 'clearing both fields survives a reload');
    await page.goto(`${BASE}user/${ANA}`, { waitUntil: 'load' });
    await page.getByRole('heading', { name: 'Ana', exact: true }).waitFor();
    assert.equal(await page.textContent('.profile-bio'), 'I grow lemons.');
    assert.equal(await page.getByRole('button', { name: 'Edit profile' }).count(), 0, 'a peer cannot edit this profile');
    await page.goto(`${BASE}user/${GONE}`, { waitUntil: 'load' });
    await page.getByText('This profile is unavailable.', { exact: false }).waitFor();
    await page.goto(`${BASE}invite/3f2c9a1e-5b7d-4c8e-9f10-2a3b4c5d6e7f`, { waitUntil: 'load' });
    await page.waitForURL(`**/garden/${SHARED_GARDEN}`);
    await page.getByText('Shared bed', { exact: true }).last().waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('cells.garden/v1/pendingJoin')), null);
    // A garden someone shared has one action behind its ⋯: leaving it. Left
    // while it is on screen, your own garden takes its place.
    await page.locator('.auth-pill').click();
    await page.click(rowOf('Gardens'));
    await page.click(moreFor('Shared bed'));
    assert.deepEqual(await actionsOf(page, 'Shared bed'), {
        expanded: 'true', open: true, openPanels: 1, beside: true, underRow: true, actions: ['Leave garden (danger)'],
    }, 'the ⋯ on a shared garden');
    assert.deepEqual((await actionsOf(page, 'My garden')).actions, ['Rename garden', 'Share garden'], 'My garden\'s actions, from another garden');
    await page.click(actionOf('Leave garden'));
    await page.getByRole('heading', { name: 'Leave Shared bed?', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await page.getByText('Left Shared bed.', { exact: true }).waitFor();
    await page.waitForURL(`**/garden/${OWN_GARDEN}`);
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    assert.deepEqual(state.left, [SHARED_GARDEN], 'leaving takes the user out of that garden');
    await page.locator('.auth-pill').click();
    await page.click(rowOf('Gardens'));
    await page.waitForSelector(moreFor('My garden'));
    const afterLeaving = await pillMenu(page, '.garden-context-menu > .garden-menu-panel.is-open');
    assert(afterLeaving.includes('My garden ⋯') && !afterLeaving.includes('Shared bed ⋯'), `a garden left is gone from the menu: ${JSON.stringify(afterLeaving)}`);
    await page.keyboard.press('Escape');
    assert.deepEqual(state.unknown, []);
    await ctx.close();
    console.log('Account routes: own/shared gardens, history, refresh, denied access, profiles, invite acceptance and leaving passed');
}

async function mentionScenario(browser, errors) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const state = await standInSupabase(ctx);
    const page = await ctx.newPage();
    watchErrors(page, 'mentions', errors);
    await page.goto(BASE, { waitUntil: 'load' });
    const cell = page.locator('.kanban-scroll-container .garden-item[data-id="s_free"]');
    await cell.dblclick();
    await page.keyboard.press('End');
    await page.keyboard.type(' ana@');
    assert.equal(await page.locator('.garden-mentions').count(), 0, 'email addresses do not trigger mentions');
    await page.keyboard.type('example.com @An');
    await page.locator(`.garden-mentions .garden-assign-person[data-user-id="${ANA}"]`).waitFor();
    await page.keyboard.press('Enter');
    assert(await cell.evaluate(el => document.activeElement === el && el.isContentEditable), 'selecting a person keeps the editor open');
    await page.keyboard.type(' next @An');
    await page.locator('.garden-mentions').waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await cell.locator('.garden-assignees').waitFor();
    assert.equal((await cell.textContent()).replaceAll('\u00a0', ' '), 'Plant the beans ana@example.com @Ana next @Ana');
    await page.locator('.project-column[data-project-id="proj_b"] .minerals-zone .zone-add-btn').click();
    await page.keyboard.type('Carry @Bo');
    await page.locator(`.garden-mentions .garden-assign-person[data-user-id="${BO}"]`).click();
    await page.keyboard.type(' hoe');
    await page.keyboard.press('Enter');
    await page.locator('.garden-item').filter({ hasText: 'Carry @Bo hoe' }).locator('.garden-assignees').waitFor();
    for (let i = 0; i < 50 && state.notified.length < 2; i++) await page.waitForTimeout(100);
    assert.deepEqual(state.notified.map(n => n.recipients), [[ANA], [BO]], 'each new assignment is announced once');
    assert.deepEqual(state.garden.projects[1].stem[0].assignees, [ANA]);
    assert.deepEqual(state.garden.projects[1].minerals[0].assignees, [BO]);
    await ctx.close();
}

async function accountScenario(browser, errors) {
    // --- Desktop ------------------------------------------------------------------
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
    const state = await standInSupabase(ctx);
    state.notifications.push({
        ...state.notifications[1], id: 'aaaaaaaa-0000-4000-8000-000000000003', actor_id: CY, item_id: 's_four',
        title: 'Cy assigned you', body: 'Build the trellis · Tomatoes', created_at: new Date(Date.now() - 86400_000).toISOString(), read_at: null,
    });
    const page = await ctx.newPage();
    watchErrors(page, 'account', errors);
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('.kanban-scroll-container .garden-item[data-id="s_four"] .garden-assignees');
    // The directory arrives a moment after the garden: the names, then the pictures.
    await page.waitForFunction(() => document.querySelector('.garden-item[data-id="s_four"] .garden-assignees')?.getAttribute('aria-label') === 'Assigned to Ana, Bo, Cy and Dee');
    const desk = await assigneeGeometry(page, ['f_one', 's_four', 's_plain', 's_long', 'r_gone', 'm_me', 's_free']);
    console.log('assignees on the board:', JSON.stringify(Object.fromEntries(Object.entries(desk).map(([id, g]) => [id, g && { pictures: g.pictures, more: g.more, height: g.height }]))));
    checkAssignees(desk, 'desktop');
    // Each picture is cut to its own circle: with one id for all, hiding the first hid them all.
    const clipIds = await page.$$eval('clipPath', (els) => els.map((e) => e.id));
    assert(clipIds.length > 5 && new Set(clipIds).size === clipIds.length, `pictures share a clip id: ${JSON.stringify(clipIds)}`);
    await shot(page, '10-assignees-desktop.png');

    // The bell, between the board toggle and the corner's left, counts the unread notification.
    await page.waitForSelector('.garden-bell-toggle .garden-bell-badge');
    assert.equal(await page.textContent('.garden-bell-toggle .garden-bell-badge'), '2', 'two unread notifications on the bell');
    assert.equal(await page.locator('.auth-pill .garden-bell-badge, .auth-pill-badge').count(), 0, 'the pill no longer counts them');
    const [bellBox, boardBox] = await Promise.all(['.garden-bell-toggle', '.garden-board-toggle'].map((sel) => page.$eval(sel, (el) => el.getBoundingClientRect().toJSON())));
    assert(bellBox.right <= boardBox.left && boardBox.left - bellBox.right < 16 && Math.abs(bellBox.top - boardBox.top) < 8, `the bell sits just left of the board toggle: ${JSON.stringify([bellBox, boardBox])}`);

    // Assign: everyone who can see the cell, you first.
    await page.click('.kanban-scroll-container .garden-item[data-id="s_free"]', { button: 'right' });
    await page.waitForSelector(rowOf('Assign'));
    assert(await page.isEnabled(rowOf('Assign')), 'Assign is open in a shared garden');
    await page.click(rowOf('Assign'));
    await page.waitForSelector('.garden-assign-panel.is-open .garden-assign-person');
    const people = await page.$$eval('.garden-assign-panel .garden-assign-person', (els) => els.map((e) => [
        e.querySelector('.garden-menu-label').textContent, e.querySelector('.garden-menu-sub')?.textContent ?? '', e.classList.contains('is-active'), !!e.querySelector('svg'),
    ]));
    assert.deepEqual(people, [['Iver', 'you', false, true], ['Ana', '', false, true], ['Bo', '', false, true], ['Cy', '', false, true], ['Dee', '', false, true]],
        'the Assign panel lists everyone who can see the cell');
    await shot(page, '11-assign-panel.png');
    const savesBefore = state.saves;
    await page.click(`.garden-assign-person[data-user-id="${ANA}"]`);
    await page.waitForFunction(() => document.querySelector('.kanban-scroll-container .garden-item[data-id="s_free"] .garden-assignees')?.getAttribute('aria-label') === 'Assigned to Ana');
    assert(await page.$eval(`.garden-assign-person[data-user-id="${ANA}"]`, (e) => e.classList.contains('is-active') && e.textContent.includes('✓')), 'Ana is checked');
    for (let i = 0; i < 50 && state.notified.length === 0; i++) await page.waitForTimeout(100);
    assert.deepEqual(state.notified, [{ recipients: [ANA], gardenId: OWN_GARDEN, projectId: 'proj_b', itemId: 's_free', text: 'Plant the beans', where: 'Beans' }],
        'assigning Ana tells her, once');
    assert(state.saves > savesBefore && state.garden.projects[1].stem[0].assignees?.[0] === ANA, 'the assignment is saved at once');
    // Yourself: saved, nobody told.
    await page.click(`.garden-assign-person[data-user-id="${ME}"]`);
    await page.waitForFunction(() => document.querySelector('.kanban-scroll-container .garden-item[data-id="s_free"] .garden-assignees')?.getAttribute('aria-label') === 'Assigned to Ana and you');
    await page.waitForTimeout(600);
    assert.equal(state.notified.length, 1, 'assigning yourself tells nobody');
    // Ana again: taken off, nobody told.
    await page.click(`.garden-assign-person[data-user-id="${ANA}"]`);
    await page.waitForFunction(() => document.querySelector('.kanban-scroll-container .garden-item[data-id="s_free"] .garden-assignees')?.getAttribute('aria-label') === 'Assigned to you');
    await page.waitForTimeout(400);
    assert.equal(state.notified.length, 1, 'taking someone off tells nobody');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.garden-context-menu'));

    // Notifications: the bell opens the list, and a tap opens the cell.
    await page.click('.garden-bell-toggle');
    await page.waitForSelector('.garden-notifications-panel .garden-notification');
    assert.equal(await page.locator('.modal-container').count(), 0, 'the bell does not dim the garden');
    const list = await page.$$eval('.garden-notifications-panel .garden-notification', (els) => els.map((e) => [
        e.querySelector('.garden-notification-title').textContent, e.querySelector('.garden-notification-body').textContent, e.classList.contains('is-unread'),
        e.querySelector('.garden-notification-time').textContent,
    ]));
    assert.deepEqual(list, [
        ['Ana assigned you', 'Plant the beans · Beans', true, '5m'],
        ['Bo assigned you', 'Water the tomatoes · Tomatoes', false, '3h'],
        ['Cy assigned you', 'Build the trellis · Tomatoes', true, '1d'],
    ]);
    assert.deepEqual(state.marked, [], 'looking at the list leaves unread assignments alone');
    assert.equal(await page.locator('.garden-notification-read').count(), 2, 'only unread rows offer Mark as read');
    await shot(page, '12-notifications.png');
    await page.locator('.garden-notifications-panel .garden-notification.is-unread').first().click();
    await page.waitForFunction(() => !document.querySelector('.garden-notifications-panel'));
    await page.waitForSelector('.kanban-scroll-container .garden-item[data-id="s_free"].is-selected');
    await page.waitForFunction(() => document.querySelector('.garden-bell-badge')?.textContent === '1');
    assert.deepEqual(state.marked, ['aaaaaaaa-0000-4000-8000-000000000001'], 'the tapped notification is marked read');
    await page.click('.garden-bell-toggle');
    await page.getByRole('button', { name: 'Mark all read', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.garden-bell-toggle .garden-bell-badge'));
    assert.equal(await page.locator('.garden-notification').count(), 3, 'marking all read keeps the list open and intact');
    assert(state.notifications.every(n => n.read_at && !n.dismissed_at), 'all three rows are saved as read');
    await page.locator('.garden-notification-dismiss').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.garden-notification').length === 2);
    await page.click('.garden-notifications-clear');
    await page.waitForFunction(() => !document.querySelector('.garden-notification'));
    assert(state.notifications.every(n => n.dismissed_at), 'clearing persists for every row in the inbox');
    await page.keyboard.press('Escape');

    // A cell's address, followed with the app open, and at a cold start.
    await page.evaluate(() => { location.hash = '#cell=m_me&project=proj_a'; });
    await page.waitForSelector('.kanban-scroll-container .garden-item[data-id="m_me"].is-selected');
    assert.equal(new URL(page.url()).hash, '', 'the cell leaves the address');
    const cold = await ctx.newPage();
    watchErrors(cold, 'account cold start', errors);
    await cold.goto(`${BASE}#cell=r_gone&project=proj_a`, { waitUntil: 'load' });
    await cold.waitForSelector('.kanban-scroll-container .garden-item[data-id="r_gone"].is-selected', { timeout: 10000 });
    assert.equal(new URL(cold.url()).hash, '', 'the cell leaves the address at a cold start too');
    await cold.close();

    // With the board hidden, the cell's chip over the garden wears the same pictures.
    await page.click('.garden-board-toggle');
    await page.waitForFunction(() => document.documentElement.dataset.board === 'hidden');
    await page.evaluate(() => { location.hash = '#cell=s_four&project=proj_a'; });
    await page.waitForSelector('.garden-peek-chip.is-visible .garden-assignees');
    const chip = await page.$eval('.garden-peek-chip.is-visible', (el) => ({
        pictures: el.querySelectorAll('.garden-assignees svg').length,
        more: el.querySelector('.garden-assignees-more')?.dataset.more,
        text: el.querySelector('.garden-peek-text')?.textContent,
        whole: el.textContent,
    }));
    assert.deepEqual(chip, { pictures: 3, more: '+1', text: 'Build the trellis', whole: 'Build the trellis' }, 'the chip shows the cell\'s people');
    await shot(page, '13-chip-assignees.png');
    await page.keyboard.press('Escape');
    await page.click('.garden-board-toggle');

    // A push, as a push service delivers it: the worker shows it with the cell's address.
    const cdp = await ctx.newCDPSession(page);
    const registrations = [];
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => registrations.push(...e.registrations));
    await cdp.send('ServiceWorker.enable');
    await page.evaluate(() => navigator.serviceWorker.ready);
    for (let i = 0; i < 50 && !registrations.some((r) => !r.isDeleted); i++) await page.waitForTimeout(100);
    const registration = registrations.find((r) => !r.isDeleted);
    assert(registration, 'no service worker registration to push to');
    await cdp.send('ServiceWorker.deliverPushMessage', {
        origin: new URL(BASE).origin,
        registrationId: registration.registrationId,
        data: JSON.stringify({ title: 'Ana assigned you', body: 'Plant the beans · Beans', url: './#cell=s_free&project=proj_b', tag: 'cell:s_free', badge: 2 }),
    });
    let shown = [];
    for (let i = 0; i < 50 && shown.length === 0; i++) {
        await page.waitForTimeout(100);
        shown = await page.evaluate(async () => {
            const reg = await navigator.serviceWorker.ready;
            return (await reg.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, url: n.data?.url, icon: n.icon }));
        });
    }
    assert.equal(shown.length, 1, 'the worker shows every push');
    assert.equal(shown[0].title, 'Ana assigned you');
    assert.equal(shown[0].body, 'Plant the beans · Beans');
    assert.equal(shown[0].tag, 'cell:s_free');
    assert.equal(shown[0].url, `${BASE}#cell=s_free&project=proj_b`, 'the push opens the cell, on this origin');
    console.log('push shown by the worker:', shown[0]);
    // The worker's message when that notification is tapped with the app open.
    await page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'cells-garden:open', url } })), shown[0].url);
    await page.waitForSelector('.kanban-scroll-container .garden-item[data-id="s_free"].is-selected');

    // Settings: notifications can be turned on here.
    await page.click('.auth-pill');
    await page.click(rowOf('Settings'));
    await page.waitForSelector('.garden-push-setting[data-state]');
    const deskPush = await page.$eval('.garden-push-setting', (el) => ({ state: el.dataset.state, desc: el.querySelector('.setting-item-description')?.textContent, button: el.querySelector('button')?.textContent }));
    assert.deepEqual(deskPush, { state: 'off', desc: 'When someone assigns you a cell.', button: 'Turn on' }, 'desktop: notifications can be turned on');
    await page.$eval('.garden-push-setting', (el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, '14-settings-desktop.png');
    // The permission-sensitive call must happen during the click, after key
    // discovery. Stand in for the external push service, not for the UI.
    await page.evaluate(() => {
        window.__pushTest = { subscription: null, gestures: [], removed: 0 };
        PushManager.prototype.getSubscription = async function () { return window.__pushTest.subscription; };
        PushManager.prototype.subscribe = function (options) {
            window.__pushTest.gestures.push(navigator.userActivation.isActive);
            const sub = {
                endpoint: 'https://web.push.apple.com/test-device', options,
                toJSON: () => ({ keys: { p256dh: 'test-device-key', auth: 'test-auth' } }),
                unsubscribe: async () => {
                    window.__pushTest.removed++;
                    window.__pushTest.subscription = null;
                    return true;
                },
            };
            window.__pushTest.subscription = sub;
            return Promise.resolve(sub);
        };
    });
    await page.click('.garden-push-setting button');
    await page.waitForSelector('.garden-push-setting[data-state="on"]');
    assert.deepEqual(await page.evaluate(() => window.__pushTest.gestures), [true], 'subscription retains the tap activation');
    await page.click('.garden-push-setting button');
    await page.waitForSelector('.garden-push-setting[data-state="off"]');
    assert.equal(await page.evaluate(() => window.__pushTest.removed), 1, 'turning off revokes the browser subscription');
    await page.keyboard.press('Escape');

    // The compact menu keeps gardens and profile actions closed until needed.
    await page.click('.auth-pill');
    await page.waitForSelector(rowOf('Gardens'));
    const topRows = ['Gardens', 'Profile', 'Settings', 'Help', 'Sign out'];
    assert.deepEqual(await pillMenu(page), topRows);
    assert.equal(await page.textContent(`${rowOf('Sign out')} .garden-menu-sub`), 'iver@example.com');
    assert.equal(await page.isVisible(moreFor('My garden')), false);
    await shot(page, '21-pill-menu-desktop.png');
    const expanded = '.garden-context-menu > .garden-menu-panel.is-open';
    await page.click(rowOf('Profile'));
    assert.deepEqual(await pillMenu(page, expanded), ['My profile', 'Export or import', 'Friends']);
    await page.click(rowOf('Gardens'));
    assert.equal(await page.getAttribute(rowOf('Profile'), 'aria-expanded'), 'false');
    assert.deepEqual(await pillMenu(page, expanded), ['My garden ⋯', 'New garden space']);
    await page.click(rowOf('Gardens'));
    assert.equal(await page.isVisible(moreFor('My garden')), false, 'Gardens folds away again');
    await page.click(rowOf('Gardens'));
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.querySelector('.garden-menu-label')?.textContent);
    await page.focus(rowOf('My garden'));
    await page.keyboard.press('ArrowUp');
    assert.equal(await focused(), 'Gardens');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(), 'More for My garden');
    await page.keyboard.press('Enter');
    assert.deepEqual(await actionsOf(page, 'My garden'), {
        expanded: 'true', open: true, openPanels: 1, beside: true, underRow: true, actions: ['Rename garden', 'Share garden'],
    }, 'the ⋯ on My garden');
    assert.equal(await focused(), 'Rename garden');
    await shot(page, '22-pill-menu-garden-actions.png');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(), 'Share garden');
    await page.keyboard.press('ArrowUp');
    // Garden names are saved separately from the task data and survive reload.
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Garden name' }).fill('Kitchen garden');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.auth-pill')?.textContent.includes('Kitchen garden'));
    assert.equal(state.name, 'Kitchen garden');
    assert(state.garden.projects.length > 0, 'renaming preserves the garden data');

    assert.equal(await page.locator('.garden-pet, .garden-pets-layer').count(), 0);

    // New garden space stays in the Gardens group.
    await page.click('.auth-pill');
    await page.click(rowOf('Gardens'));
    await page.getByRole('button', { name: 'New garden space', exact: true }).click();
    await page.getByRole('heading', { name: 'New garden space', exact: true }).waitFor();
    await page.locator('.modal input').fill('Herb spiral');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.waitForURL(`**/garden/${SPACE}`);
    await page.waitForFunction(() => document.querySelector('.auth-pill')?.textContent.includes('Herb spiral'));
    await page.getByText('Tutorial plant', { exact: true }).first().waitFor();
    assert.deepEqual(state.spaces.map((s) => s.name), ['Herb spiral'], 'the action makes one space');
    // Its ⋯ renames, shares or deletes it; renamed while on screen, the pill follows.
    await page.click('.auth-pill');
    await page.click(rowOf('Gardens'));
    await page.waitForSelector(moreFor('Herb spiral'));
    assert.deepEqual(await pillMenu(page), topRows);
    assert.deepEqual(await pillMenu(page, expanded), ['My garden ⋯', 'Herb spiral ⋯', 'New garden space']);
    await page.click(moreFor('Herb spiral'));
    assert.deepEqual(await actionsOf(page, 'Herb spiral'), {
        expanded: 'true', open: true, openPanels: 1, beside: true, underRow: true,
        actions: ['Rename garden', 'Share garden', 'Delete garden space (danger)'],
    }, 'the ⋯ on a garden space');
    // One open at a time: My garden's ⋯ closes the space's.
    await page.click(moreFor('My garden'));
    assert.deepEqual([(await actionsOf(page, 'Herb spiral')).expanded, (await actionsOf(page, 'My garden')).openPanels], ['false', 1]);
    await page.click(moreFor('Herb spiral'));
    await page.click(actionOf('Rename garden'));
    const spaceName = page.getByRole('textbox', { name: 'Garden name' });
    assert.equal(await spaceName.inputValue(), 'Herb spiral', 'renaming starts from the space\'s name');
    await spaceName.fill('Herb bed');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.auth-pill')?.textContent.includes('Herb bed'));
    assert.equal(state.spaces[0].name, 'Herb bed');
    assert.equal(state.name, 'Kitchen garden', 'renaming the space leaves My garden\'s name alone');
    // A garden's ⋯ acts on that garden, not on the one on screen: My garden's
    // Share garden, from inside the space, shares My garden and its people.
    await page.click('.auth-pill');
    await page.click(rowOf('Gardens'));
    await page.click(moreFor('My garden'));
    await page.click(actionOf('Share garden'));
    await page.getByRole('heading', { name: 'Share garden', exact: true }).waitFor();
    await page.locator('.modal .share-people').getByText('Ana', { exact: true }).waitFor();
    assert.equal(await page.locator('.modal input').first().inputValue(), 'Kitchen garden', 'Share garden from My garden\'s ⋯ shares My garden');
    await page.keyboard.press('Escape');
    // Deleting the space on screen leaves it for your own garden first.
    await page.click('.auth-pill');
    await page.click(rowOf('Gardens'));
    await page.click(moreFor('Herb bed'));
    await page.click(actionOf('Delete garden space'));
    await page.getByRole('heading', { name: 'Delete Herb bed?', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('Deleted Herb bed.', { exact: true }).waitFor();
    await page.waitForURL(`**/garden/${OWN_GARDEN}`);
    await page.waitForFunction(() => document.querySelector('.auth-pill')?.textContent.includes('Kitchen garden'));
    await page.waitForSelector('.kanban-scroll-container .garden-item[data-id="m_me"]');
    assert.deepEqual(state.spaces, [], 'the space is deleted');
    assert(state.garden.projects.length === 2, 'the space never wrote into My garden');

    // Moving a cell changes its layer and completion status together.
    await page.click('.kanban-scroll-container .garden-item[data-id="m_me"]', { button: 'right' });
    await page.click(rowOf('Move to'));
    await page.click(rowOf('Flowers'));
    await page.waitForSelector('.kanban-list[data-array="flowers"] .garden-item[data-id="m_me"]');
    assert(state.garden.projects[0].flowers.some(item => item.id === 'm_me' && item.isComplete));
    await page.click('.kanban-scroll-container .garden-item[data-id="m_me"]', { button: 'right' });
    await page.click(rowOf('Move to'));
    await page.click(rowOf('Minerals'));
    await page.waitForSelector('.kanban-list[data-array="minerals"] .garden-item[data-id="m_me"]');
    assert(state.garden.projects[0].minerals.some(item => item.id === 'm_me' && !item.isComplete));

    // Refresh a Notion source after changing its plant type in the garden.
    const snapshot = JSON.parse(readFileSync(join(ROOT, 'notion/fixtures/tasks.notion.json'), 'utf8'));
    const sourcePlant = 'notion_' + snapshot.source.id;
    const importTasks = async (preview, result) => {
        await page.click('.auth-pill');
        await page.click(rowOf('Profile'));
        await page.click(rowOf('Export or import'));
        const modal = page.locator('.garden-files-modal');
        await modal.locator('input[type="file"][multiple]').setInputFiles({
            name: 'tasks.notion.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snapshot)),
        });
        await modal.getByText(preview, { exact: false }).waitFor();
        const confirm = modal.getByRole('button', { name: 'Import Notion tasks' });
        if (result) {
            await confirm.click();
            await modal.getByText(result, { exact: true }).waitFor();
        } else {
            assert.equal(await confirm.count(), 0, 'unchanged snapshots cannot be imported twice');
        }
        await page.keyboard.press('Escape');
    };
    await importTasks('Add 4 and update 0.', 'Added 4 and updated 0.');
    await page.click('.seed-content[data-id="' + sourcePlant + '"]', { button: 'right' });
    await page.click(rowOf('Plant type'));
    await page.click('.garden-menu-panel.is-open [data-plant-type="plant_5"]');
    await page.waitForFunction(id => window.garden.gardenData.find(p => p.id === id)?.plantType === 'plant_5', sourcePlant);
    snapshot.tasks[0].layer = 'stem';
    snapshot.tasks.push({ ...snapshot.tasks[3], id: '99999999-0000-4000-8000-000000000005', title: 'Second harvest' });
    await importTasks('Add 1 and update 1.', 'Added 1 and updated 1.');
    await importTasks('No changes to import.');
    const imported = state.garden.projects.find(p => p.id === sourcePlant);
    assert.equal(imported.minerals.length, 0);
    assert.equal(imported.stem.length, 2);
    assert.equal(imported.flowers.length, 2);
    assert([...imported.stem, ...imported.flowers].every(item => item.imagePath.startsWith('plant_5/')),
        'new and moved Notion tasks use the chosen artwork');

    await checkDisplaySettings(page);
    assert(!Object.hasOwn(state.garden.settings, 'wallpaper'), 'wallpaper stays out of the synced garden');
    await page.click('.auth-pill');
    await page.click(rowOf('Help'));
    const helpPanel = page.locator('.garden-menu-panel.is-open');
    assert.equal(await helpPanel.getByRole('button', { name: 'Open a GitHub issue', exact: true }).count(), 1);
    assert.equal(await helpPanel.getByRole('button', { name: 'cells.garden@proton.me', exact: true }).count(), 1);
    assert((await helpPanel.innerText()).includes('cells.garden@proton.me'));
    await page.click(rowOf('About cells.garden'));
    await page.getByRole('heading', { name: 'Give your projects a place to grow' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/about/');
    assert.equal(await page.getByRole('link', { name: 'Support cells.garden on Buy Me a Coffee' }).getAttribute('href'), 'https://buymeacoffee.com/cells.garden');
    assert.deepEqual(state.unknown, [], 'requests the stand-in did not expect');
    await ctx.close();

    // --- iPhone in Safari, not added to the Home Screen -------------------------------
    const ictx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: IPHONE_UA, colorScheme: 'dark' });
    const phoneState = await standInSupabase(ictx);
    phoneState.notifications[1].read_at = null;
    const phone = await ictx.newPage();
    watchErrors(phone, 'account iphone', errors);
    await phone.goto(BASE, { waitUntil: 'load' });
    await phone.waitForFunction(() => document.querySelector('.garden-item[data-id="s_four"] .garden-assignees')?.getAttribute('aria-label') === 'Assigned to Ana, Bo, Cy and Dee');
    const problem = phone.locator('.garden-problem');
    await phone.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' })));
    assert.equal(await problem.count(), 0, 'a browser-redacted script error should leave the garden usable');
    await phone.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'Garden view failed' })));
    assert.match(await problem.textContent(), /Garden view failed/);
    await problem.tap();
    assert.equal(await problem.count(), 0);
    await checkBoardToggle(phone);
    if (await phone.getAttribute('.garden-board-toggle', 'aria-expanded') === 'false') await phone.tap('.garden-board-toggle');
    const accountButton = phone.locator('.auth-pill');
    const accountFrame = await accountButton.boundingBox();
    await phone.locator('.garden-worm-hitbox').evaluate(el => el.click());
    await checkDrawingFrame(phone, accountFrame);
    assert(await phone.locator('.garden-bell-toggle').isVisible(), 'the inbox stays accessible while drawing');
    await shot(phone, '15-drawing-tools.png');
    await phone.keyboard.press('Escape');
    assert(await accountButton.isVisible());
    assert.deepEqual(await accountButton.boundingBox(), accountFrame);
    await phone.$eval('.kanban-scroll-container .garden-item[data-id="s_long"]', (el) => el.scrollIntoView({ block: 'center' }));
    await phone.waitForTimeout(300);
    const iphone = await assigneeGeometry(phone, ['f_one', 's_four', 's_plain', 's_long', 'r_gone', 'm_me']);
    checkAssignees(iphone, 'iPhone');
    await shot(phone, '15-assignees-iphone.png');

    // The same bell works with the board hidden.
    const inbox = phone.locator('.garden-notifications-panel');
    await phone.tap('.garden-board-toggle');
    const mobileBell = phone.locator('.garden-bell-toggle');
    await mobileBell.tap();
    const bellBounds = await mobileBell.boundingBox();
    const inboxBounds = await inbox.boundingBox();
    assert(inboxBounds.y >= bellBounds.y + bellBounds.height && inboxBounds.height <= phone.viewportSize().height * 0.55);
    assert.equal(await mobileBell.locator('.garden-bell-badge').textContent(), '2');
    await inbox.getByRole('button', { name: /Mark as read.*Bo assigned you/ }).tap();
    await phone.waitForFunction(() => document.querySelector('.garden-bell-badge')?.textContent === '1');
    assert.deepEqual(phoneState.marked, [phoneState.notifications[1].id]);
    assert.equal(await inbox.locator('.garden-notification').count(), 2);
    assert.equal(await inbox.locator('.garden-notification.is-unread .garden-notification-title').textContent(), 'Ana assigned you');
    await mobileBell.tap();
    await inbox.waitFor({ state: 'detached' });
    await phone.tap('.garden-board-toggle');

    // A real finger drag on the unread row must never open the assigned cell.
    await phone.tap('#app .garden-bell-toggle');
    const unread = await inbox.locator('.garden-notification.is-unread').boundingBox();
    const panelBox = await inbox.boundingBox();
    assert(panelBox.height <= phone.viewportSize().height * 0.55, 'the phone inbox leaves the garden visible');
    await shot(phone, '15-notifications-iphone.png');
    const phoneSession = await ictx.newCDPSession(phone);
    const swipeLeft = async distance => {
        const x = unread.x + unread.width * 0.8;
        const y = unread.y + unread.height / 2;
        for (let step = 0; step <= 8; step++) {
            await phoneSession.send('Input.dispatchTouchEvent', {
                type: step ? 'touchMove' : 'touchStart', touchPoints: [{ x: x - distance * step / 8, y }],
            });
        }
        await phoneSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await swipeLeft(35);
    assert.equal(await inbox.locator('.garden-notification').count(), 2, 'a short drag keeps both notifications');
    await swipeLeft(150);
    await phoneSession.detach();
    await phone.waitForFunction(() => document.querySelectorAll('.garden-notification').length === 1);
    assert.equal(await inbox.locator('.garden-notification-title').textContent(), 'Bo assigned you');
    assert.equal(await phone.locator('.garden-bell-badge').count(), 0, 'dismissing the unread row clears the count');
    await phone.touchscreen.tap(6, 250);
    await inbox.waitFor({ state: 'detached' });
    await phone.tap('.garden-bell-toggle');
    await inbox.waitFor();
    await phone.tap('.garden-bell-toggle');
    await inbox.waitFor({ state: 'detached' });

    // Both actions have 44px touch targets. A tap on a ⋯ opens its
    // garden's actions without moving the focus into them, and without
    // moving the row it belongs to.
    await phone.click('.auth-pill');
    await phone.tap(rowOf('Gardens'));
    await phone.waitForSelector(moreFor('My garden'));
    const fingerTargets = await phone.$$eval('.garden-context-menu .garden-menu-more, .garden-context-menu > .garden-menu-panel.is-open > .garden-menu-item', (els) => els.map((e) => {
        const r = e.getBoundingClientRect();
        return { name: e.getAttribute('aria-label'), width: Math.round(r.width), height: Math.round(r.height) };
    }));
    assert(fingerTargets.length === 2 && fingerTargets.every((t) => t.width >= 44 && t.height >= 44), `the new garden action and the ⋯ need 44px for a finger: ${JSON.stringify(fingerTargets)}`);
    const rowBox = () => phone.$eval(rowOf('My garden'), (el) => { const r = el.getBoundingClientRect(); return { left: r.left, width: r.width }; });
    const rowBefore = await rowBox();
    await phone.tap(moreFor('My garden'));
    const fingerActions = await actionsOf(phone, 'My garden');
    assert(fingerActions.open && fingerActions.expanded === 'true' && fingerActions.actions.join() === 'Rename garden,Share garden', `a tap on the ⋯ opens the actions: ${JSON.stringify(fingerActions)}`);
    assert.equal(await phone.evaluate(() => !!document.activeElement?.closest('.garden-menu-actions')), false, 'a tap leaves the focus out of the actions');
    assert.deepEqual(await rowBox(), rowBefore, 'the row stays put as its actions open');
    await shot(phone, '23-pill-menu-iphone.png');
    await phone.keyboard.press('Escape');
    await phone.waitForFunction(() => !document.querySelector('.garden-context-menu'));
    await phone.click('.auth-pill');
    await phone.click(rowOf('Settings'));
    await phone.waitForSelector('.garden-push-setting[data-state]');
    const phonePush = await phone.$eval('.garden-push-setting', (el) => ({ state: el.dataset.state, desc: el.querySelector('.setting-item-description')?.textContent, buttons: el.querySelectorAll('button').length }));
    assert.equal(phonePush.state, 'install', `iPhone in Safari: add to the Home Screen first: ${JSON.stringify(phonePush)}`);
    assert(/Home Screen/.test(phonePush.desc) && phonePush.buttons === 0, `iPhone in Safari: says how, offers no button: ${JSON.stringify(phonePush)}`);
    await phone.$eval('.garden-push-setting', (el) => el.scrollIntoView({ block: 'center' }));
    await shot(phone, '16-settings-iphone.png');
    const mobileFireflies = phone.locator('.setting-item').filter({ hasText: 'Fireflies on mobile' }).locator('input');
    assert.equal(await mobileFireflies.inputValue(), '4');
    await mobileFireflies.fill('2');
    await mobileFireflies.press('Tab');
    await phone.keyboard.press('Escape');
    await phone.waitForFunction(() => window.garden.settings.mobileFireflies === 2);
    await phone.waitForFunction(() => document.querySelectorAll('.garden-firefly').length ===
        (document.querySelector('.garden-world.is-frosty') ? 0 : 2));

    await ictx.close();
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const errors = [];
let preview = null;
let browser = null;
let exitCode = 0;

process.on('SIGINT', () => { stopPreview(preview).then(() => process.exit(130)); });

try {
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
    ensureBuild();
    preview = await startPreview();
    browser = await chromium.launch();
    await checkEmail(browser, BASE, shot);
    const unmarkedContext = changelogSeenByDefault(browser);
    await legacyTutorialScenario(browser, errors);
    await plantTypeScenario(browser, errors);
    await boldScenario(browser, errors);
    await skyScenario(browser, errors);
    await smallBoardScenario(browser, errors);
    await routeScenario(browser, errors);
    await scenario(browser, errors);
    const pins = await browser.newContext({ viewport: { width: 960, height: 980 }, hasTouch: true });
    const pinPage = await pins.newPage();
    watchErrors(pinPage, 'pinned tabs', errors);
    await pinPage.goto(BASE, { waitUntil: 'networkidle' });
    await checkPinTitles(pinPage, shot);
    await checkPinStacks(pinPage, shot);
    await pins.close();
    const appearance = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const appearancePage = await appearance.newPage();
    watchErrors(appearancePage, 'appearance', errors);
    await appearancePage.goto(BASE, { waitUntil: 'networkidle' });
    await checkAppearance(appearancePage, shot);
    await appearance.close();
    await changelogScenario(unmarkedContext, errors);
    await snowScenario(browser, errors);
    await largeGardenScenario(browser, errors);
    if (supabaseUrl()) {
        // The full Chromium in headless mode: the lighter headless shell has no notifications to show a push with.
        const full = await chromium.launch({ channel: 'chromium' });
        changelogSeenByDefault(full);
        try {
            await legacyTutorialScenario(full, errors, true);
            await accountRouteScenario(full, errors);
            await mentionScenario(full, errors);
            await accountScenario(full, errors);
        } finally {
            await full.close().catch(() => {});
        }
    }
    if (errors.length) throw new Error(`unexpected page/console errors:\n - ${errors.join('\n - ')}`);
    console.log('test:web passed');
} catch (e) {
    console.error('test:web FAILED:', e);
    exitCode = 1;
} finally {
    if (browser) await browser.close().catch(() => {});
    await stopPreview(preview);
}
process.exit(exitCode);
