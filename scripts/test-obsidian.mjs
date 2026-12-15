#!/usr/bin/env node
// Smoke test of the Obsidian plugin build in obsidian-plugin/. Obsidian itself
// cannot run here, so the built main.js is loaded into Chromium behind a small
// stand-in for the parts of Obsidian's API the plugin uses (Plugin, ItemView,
// Notice, the workspace and the vault). It checks that the plugin
// loads, the Open garden command puts the garden in a tab with the sign-in pill, the vault
// import command brings a Garden-Cells/ plant in, the garden keeps its device
// storage in the vault, practice is isolated, sync uses a simulated account, a plant's
// menu changes its hue, toggling the board leaves the scene in place, and
// Obsidian closing the tab tears the garden down without errors. Run with
// "npm run test:obsidian".

import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { checkAndRecycleTutorial } from './test-tutorial.mjs';
import { checkDisplaySettings } from './test-display.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'obsidian-plugin');

if (process.env.OBSIDIAN_TEST_FORCE_BUILD || !existsSync(join(DIST, 'main.js'))) {
    execSync('npm run build:obsidian', { cwd: ROOT, stdio: 'inherit' });
}

const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'));
assert.deepEqual(manifest, JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')), 'ship the manifest advertised by the directory');
const versions = JSON.parse(readFileSync(join(ROOT, 'versions.json'), 'utf8'));
assert.equal(versions[manifest.version], manifest.minAppVersion, 'list the advertised version and its required app version');
assert(manifest.id === 'cells-garden', `unexpected plugin id ${manifest.id}`);
assert(manifest.id !== 'garden-cells', "must not clash with Max's plugin id");
const mainJs = readFileSync(join(DIST, 'main.js'), 'utf8');
const css = readFileSync(join(DIST, 'styles.css'), 'utf8');
assert(!/import\.meta\.glob/.test(mainJs), 'main.js still contains an unresolved import.meta.glob');
assert(/require\(["']obsidian["']\)/.test(mainJs), 'main.js should require obsidian at runtime');
assert(!/navigator\.clipboard|\.clipboardData\b/.test(mainJs), 'Obsidian build must not access the system clipboard');
assert(!/loadLocalStorage|saveLocalStorage/.test(mainJs), 'Obsidian build must use Plugin.loadData/saveData instead of legacy local storage APIs');
assert(!/\blocalStorage\b/.test(mainJs), 'Obsidian build, including dependencies, must not access localStorage');
assert(/privacy\/oauth-return\.html\?target=obsidian/.test(mainJs), 'Obsidian Google sign-in must return through the website bridge');
assert(
    /\.kanban-scroll-container\s+\.project-column\s*\{[^}]*display:\s*flex/s.test(css),
    'Obsidian must ship the compact per-plant kanban layout'
);
assert(
    !/\.kanban-scroll-container\s+\.project-column\s*\{[^}]*grid-template-rows:\s*subgrid/s.test(css),
    'Obsidian still ships the shared-row kanban spacing'
);
console.log(`test-obsidian: manifest ok, main.js ${Math.round(mainJs.length / 1024)} kB, styles.css ${Math.round(css.length / 1024)} kB`);

const PLANT_MD = `---
id: proj_vault_1
type: garden-cell
seed: "From the vault"
hue: 40
order: 0
plantType: plant_1
images:
  flowers: []
  stem: []
  roots: []
  minerals: []
---
`;

// The parts of Obsidian's API the plugin touches.
const STUB = `
window.__notices = [];
const migrations = new Map();
HTMLElement.prototype.onWindowMigrated = function (callback) {
    migrations.set(callback, this);
    return () => migrations.delete(callback);
};
window.__moveView = (tab, doc) => {
    doc.body.appendChild(tab);
    for (const [callback, host] of migrations) {
        if (tab.contains(host)) callback(doc.defaultView);
    }
};
window.__migrationCount = () => migrations.size;
window.__commands = [];
window.__writes = 0;
window.open = (url) => { window.__external = url; };
const views = {};
class Plugin {
    constructor(app, manifest) { this.app = app; this.manifest = manifest; }
    async loadData() { return structuredClone(window.__pluginData ?? {}); }
    async saveData(data) {
        window.__writes++;
        window.__pluginData = structuredClone(data);
    }
    registerView(type, factory) { views[type] = factory; }
    addRibbonIcon() { return document.createElement('div'); }
    addCommand(cmd) { window.__commands.push(cmd); }
    registerObsidianProtocolHandler(action, handler) { window.__protocol = { action, handler }; }
}
class ItemView {
    constructor(leaf) {
        this.leaf = leaf;
        this.app = leaf.app;
        this.containerEl = document.createElement('div');
        this.containerEl.className = 'workspace-leaf-content';
        this.containerEl.style.cssText = 'position: absolute; inset: 0;';
        document.body.appendChild(this.containerEl);
        this.contentEl = document.createElement('div');
        this.contentEl.className = 'view-content';
        this.contentEl.style.cssText = 'width: 100%; height: 100%;';
        this.containerEl.appendChild(this.contentEl);
    }
}
class Notice { constructor(message) { window.__notices.push(message); } }
class TFile { constructor(path) { this.path = path; } }
class TFolder { constructor(path, children) { this.path = path; this.children = children; } }
class Vault {
    static recurseChildren(root, cb) {
        cb(root);
        for (const child of root.children ?? []) Vault.recurseChildren(child, cb);
    }
}
const obsidian = { Plugin, ItemView, Notice, TFile, TFolder, Vault, Platform: { isIosApp: false } };
const folders = {
    'Garden-Cells': new TFolder('Garden-Cells', [new TFile('Garden-Cells/From the vault.md'), new TFile('Garden-Cells/video.mp4')]),
    Notes: new TFolder('Notes', [new TFile('Notes/unrelated.md')]),
};
const leaves = [];
window.__app = {
    // Max's plugin is on in this stand-in, so the clash warning must show.
    plugins: { enabledPlugins: new Set(['garden-cells']) },
    workspace: {
        getLeavesOfType: (type) => leaves.filter((l) => l.type === type),
        getLeaf: () => {
            const leaf = {
                app: window.__app, type: null, view: null,
                async setViewState(state) {
                    this.type = state.type;
                    this.view = views[state.type](this);
                    leaves.push(this);
                    await this.view.onOpen();
                },
            };
            return leaf;
        },
        revealLeaf: async () => {},
        onLayoutReady: (callback) => callback(),
        detachLeavesOfType: async (type) => {
            for (const leaf of leaves.filter((l) => l.type === type)) {
                await leaf.view.onClose();
                leaf.view.containerEl.remove();
                leaves.splice(leaves.indexOf(leaf), 1);
            }
        },
    },
    vault: {
        getAbstractFileByPath: (path) => folders[path] ?? null,
        readBinary: async (file) => {
            if (!file.path.endsWith('.md')) throw new Error('Unrelated file read');
            return new TextEncoder().encode(window.__plantMd).buffer;
        },
    },
};
window.require = (name) => {
    if (name === 'obsidian') return obsidian;
    throw new Error('unexpected require: ' + name);
};
`;

const errors = [];
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
let failure = null;
try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const command = id => page.evaluate(id => window.__commands.find(c => c.id === id).callback(), id);
    const closeGarden = () => page.evaluate(async () => window.__app.workspace.detachLeavesOfType('cells-garden'));
    // Neither account data nor the browser sign-in leaves this test.
    const user = { id: '00000000-0000-4000-8000-000000000001', email: 'reader@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const access_token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, role: user.role, exp })}.mock`;
    let remote, exchanges = 0, pulls = 0, saves = 0;
    const profile = { id: user.id, display_name: 'Reader', bio: null, website: null };
    let offline = false;
    await page.routeWebSocket(/^wss?:\/\//, () => {});
    await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' };
        const send = (json, status = 200) => route.fulfill({ json, headers, status });
        if (req.method() === 'OPTIONS') return send({});
        if (url.pathname === '/auth/v1/token') {
            exchanges++;
            assert.equal(req.postDataJSON().auth_code, 'sample-code');
            assert(req.postDataJSON().code_verifier, 'PKCE verifier survives tab closure');
            return send({ access_token, refresh_token: 'mock', token_type: 'bearer', expires_in: 3600, expires_at: exp, user });
        }
        if (url.pathname === '/auth/v1/user') return send(user);
        if (url.pathname === '/rest/v1/profiles') {
            if (url.searchParams.get('id') !== 'eq.' + user.id) return send([]);
            if (req.method() === 'PATCH') Object.assign(profile, req.postDataJSON());
            return send([profile]);
        }
        if (url.pathname === '/rest/v1/gardens') {
            if (req.method() === 'PATCH') {
                saves++;
                assert.equal(url.searchParams.get('rev'), 'eq.' + remote.rev);
                Object.assign(remote, req.postDataJSON(), { rev: remote.rev + 1 });
                return send([{ rev: remote.rev }]);
            }
            if (url.searchParams.get('select')?.includes('data')) pulls++;
            if (offline) return send({ message: 'Unavailable' }, 400);
            return send([remote]);
        }
        return send([]);
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const text = m.text();
        if (/Failed to fetch|Failed to load resource|ERR_/.test(text)) return; // offline Supabase is fine
        errors.push(`console: ${text}`);
    });
    // A real origin, with browser storage forbidden: plugin data is the only persistence.
    await page.route('http://obsidian.test/**', (route) => route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"></body></html>',
    }));
    await page.goto('http://obsidian.test/');
    await page.evaluate(() => {
        window.__storageTouches = [];
        for (const key of ['localStorage', 'sessionStorage']) {
            Object.defineProperty(window, key, { get() {
                window.__storageTouches.push(key);
                throw new Error('Browser storage is unavailable in this host');
            } });
        }
    });
    // Obsidian supplies Modal/Setting shell styles; the API stand-in must supply them too.
    // Keep the real pointer hit test: no forced clicks or product CSS overrides.
    await page.addStyleTag({ content: readFileSync(join(ROOT, 'src/core/ui.css'), 'utf8') });
    await page.addStyleTag({ content: css });
    await page.evaluate((md) => { window.__plantMd = md; }, PLANT_MD);
    await page.addScriptTag({ content: STUB });
    await page.addScriptTag({ content: `var module = { exports: {} }; var exports = module.exports;\n${mainJs}\nwindow.__Plugin = module.exports.default || module.exports;` });

    // Plugin data is the only persistence surface for this build.
    await page.evaluate(() => {
        window.__pluginData = { local: { 'cells.garden/scene': 'mountains' } };
    });
    const commands = await page.evaluate(async () => {
        const plugin = new window.__Plugin(window.__app, { id: 'cells-garden' });
        window.__plugin = plugin;
        await plugin.onload();
        return window.__commands.map((c) => c.id);
    });
    console.log('test-obsidian: commands', commands);
    const warned = await page.evaluate(() => window.__notices.some((n) => /original plugin/.test(n)));
    assert(warned, "with Max's plugin on, a notice should say the two clash");
    await page.evaluate(() => { window.__notices.length = 0; });
    const pluginScene = await page.evaluate(() => window.__pluginData?.local?.['cells.garden/scene']);
    assert(pluginScene === 'mountains', `the scene should come from Plugin.loadData: ${pluginScene}`);
    for (const id of ['open', 'import-vault-garden', 'tutorial', 'sync']) assert(commands.includes(id), 'Missing command ' + id);
    const protocolAction = await page.evaluate(() => window.__protocol?.action ?? null);
    assert(protocolAction === 'cells-garden', `Obsidian protocol handler must register cells-garden, got ${protocolAction}`);

    await page.evaluate(async () => { await window.__commands.find((c) => c.id === 'open').callback(); });
    await page.waitForSelector('.cells-garden-host .garden-canvas-viewport', { timeout: 15000 });
    const shell = await page.evaluate(() => {
        const host = document.querySelector('.cells-garden-host');
        const pill = host.querySelector('.auth-pill');
        return {
            pill: pill ? getComputedStyle(pill).position : null,
            pillText: pill?.textContent?.trim() ?? null,
            canvas: host.querySelector('.garden-canvas-viewport').getBoundingClientRect().height,
            parts: host.querySelectorAll('.garden-stem-container').length,
            groundRatio: (() => {
                const viewport = host.querySelector('.garden-canvas-viewport')?.getBoundingClientRect();
                const plant = host.querySelector('.garden-plant-wrapper')?.getBoundingClientRect();
                return viewport && plant ? (plant.top - viewport.top) / viewport.height : null;
            })(),
        };
    });
    console.log('test-obsidian: garden in a tab', shell);
    assert(shell.pill === 'absolute', `the sign-in pill should sit in the tab, got position ${shell.pill}`);
    assert(shell.pillText === 'Sign in', `the pill should offer sign-in: ${shell.pillText}`);
    assert(shell.canvas > 100, 'the canvas has no height');
    if (shell.groundRatio !== null) {
        assert(shell.groundRatio > 0.42 && shell.groundRatio < 0.86,
            `the Obsidian garden horizon is misplaced: ${shell.groundRatio}`);
    }

    const welcome = page.getByRole('dialog', { name: 'Welcome to cells.garden' });
    await welcome.getByRole('button', { name: 'Practice' }).click();
    const practice = page.locator('.seed-content:text-is("Plan a reading list")');
    await practice.waitFor();
    assert.equal(await page.locator('.garden-item').count(), 10);
    assert.equal(await page.locator('.garden-canvas-viewport').count(), 1);
    assert.equal(await page.evaluate(() => JSON.parse(window.__pluginData.local['cells.garden/v1']).projects[0].seed), 'Tutorial plant');
    await page.getByRole('button', { name: 'Back to my garden' }).click();
    await page.locator('.auth-pill-label:text-is("Sign in")').waitFor({ timeout: 5000 });
    assert.equal(await welcome.count(), 0, 'returning from practice skips onboarding');
    const firstBoard = await page.locator('.garden-bottom-half').elementHandle();
    assert(await firstBoard.evaluate(board => !!board.querySelector('.seed-share-btn')),
        'the first board already includes sharing controls');
    // Obsidian moves the same DOM into a new window. The old document must
    // release its keyboard listeners, even after switching out of practice.
    const windows = await page.evaluate(() => {
        const tab = document.querySelector('.workspace-leaf-content');
        const toggle = tab.querySelector('.garden-board-toggle');
        const frame = document.body.appendChild(document.createElement('iframe'));
        const other = frame.contentDocument;
        const key = doc => doc.body.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', {
            key: 'b', bubbles: true, cancelable: true,
        }));
        window.__moveView(tab, other);
        const scene = other.documentElement.dataset.scene;
        const start = other.documentElement.dataset.board;
        key(document);
        const oldWindow = other.documentElement.dataset.board;
        key(other);
        const newWindow = other.documentElement.dataset.board;
        window.__moveView(tab, document);
        const restored = document.documentElement.dataset.board;
        key(other);
        const afterReturn = document.documentElement.dataset.board;
        key(document);
        const final = document.documentElement.dataset.board;
        frame.remove();
        return { scene, start, oldWindow, newWindow, restored, afterReturn, final, expanded: toggle.ariaExpanded };
    });
    assert.deepEqual(windows, {
        scene: 'mountains', start: 'shown', oldWindow: 'shown', newWindow: 'hidden',
        restored: 'hidden', afterReturn: 'hidden', final: 'shown', expanded: 'true',
    }, 'scene and keyboard controls follow a tab into a pop-out and back');
    // A native theme can change at runtime. Only the seed dialog drops the host's shadow.
    const hostTheme = await page.addStyleTag({ content: `
        body.theme-dark { --background-primary: #14211b; --text-normal: #efe6d3; }
        .modal { box-shadow: 0 12px 40px black; }
    ` });
    await page.evaluate(() => document.body.classList.add('theme-dark'));
    assert.equal(await page.locator('.garden-bottom-half').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(20, 33, 27)');
    assert(await firstBoard.evaluate(board => board.isConnected), 'setting up sign-in must not replace the board');
    await page.locator('.add-column-btn-inner').last().click();
    const seedDialog = page.locator('.garden-seed-modal');
    assert.deepEqual(await seedDialog.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.backgroundColor, style.color, style.boxShadow];
    }), ['rgb(20, 33, 27)', 'rgb(239, 230, 211)', 'none']);
    await page.keyboard.press('Escape');
    await seedDialog.waitFor({ state: 'detached' });
    await page.evaluate(() => document.body.classList.remove('theme-dark'));
    await hostTheme.evaluate(el => el.remove());
    // A rapid series of synchronous mutations shares a single plugin-data snapshot.
    const writes = await page.evaluate(async () => {
        const before = window.__writes;
        const button = document.querySelector('.garden-board-toggle');
        for (let i = 0; i < 32; i++) button.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        return window.__writes - before;
    });
    assert.equal(writes, 1, 'coalesce repeated writes in one turn');
    console.log('test-obsidian: 32 board changes saved in', writes, 'write');
    await checkDisplaySettings(page, { plugin: true });
    await checkAndRecycleTutorial(page, { reload: false });
    const afterTutorial = await page.evaluate(() => JSON.parse(window.__pluginData.local['cells.garden/v1']));
    assert.equal(afterTutorial.projects.length, 0, 'recycling the tutorial saves through Plugin.saveData');

    await page.evaluate(async () => { await window.__commands.find((c) => c.id === 'import-vault-garden').callback(); });
    await page.waitForFunction(() => [...document.querySelectorAll('.seed-content')].some((el) => el.textContent === 'From the vault'), null, { timeout: 5000 });
    const notices = await page.evaluate(() => window.__notices);
    console.log('test-obsidian: import notice', notices);
    assert(notices.some((n) => /1 new/.test(n)), `the import should report one new plant: ${JSON.stringify(notices)}`);
    await page.waitForFunction(() => (window.__pluginData?.local?.['cells.garden/v1'] ?? '').includes('From the vault'));
    const stored = await page.evaluate(() => window.__pluginData?.local?.['cells.garden/v1'] ?? '');
    assert(stored.includes('From the vault'), 'the garden should be kept with Plugin.saveData');
    assert(await page.evaluate(() => document.documentElement.dataset.scene) === 'mountains', 'the copied scene should apply');

    // The plant's menu runs in the plugin build too: its hue field writes through to Plugin.saveData.
    const hueRow = '.garden-context-menu > .garden-menu-item:has-text("Plant hue")';
    await page.click('.seed-content:text-is("From the vault")', { button: 'right' });
    await page.waitForSelector('.garden-context-menu');
    await page.click(hueRow);
    assert(await page.getAttribute(hueRow, 'aria-expanded') === 'true', 'the hue row should open its field in the menu');
    await page.fill('.garden-menu-hue-field', '120');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /"hue":120\b/.test(window.__pluginData?.local?.['cells.garden/v1'] ?? ''));
    assert((await page.$('.garden-context-menu')) === null, 'Enter should close the plant menu');
    console.log('test-obsidian: plant hue saved from the menu');

    // Even in a transformed workspace leaf, the garden stays in its own tab.
    await page.locator('.workspace-leaf-content').evaluate(leaf => {
        leaf.style.inset = '60px 0 40px 0';
        leaf.style.transform = 'translateZ(0)';
    });
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.garden-pan-toggle, .garden-pan-layer, .garden-pan-exit').count(), 0);
    const scene = page.locator('.cells-garden-host > .view-content .garden-world');
    const beforeToggle = await scene.boundingBox();
    for (const shown of [false, true]) {
        await page.locator('.garden-board-toggle').click();
        await page.waitForTimeout(100);
        assert.equal(await page.locator('.garden-bottom-half').isVisible(), shown);
        assert.deepEqual(await scene.boundingBox(), beforeToggle, 'showing or hiding the board must not move the garden');
    }

    // The browser can return after the user closed the view. Reopen it with
    // the stored verifier and only one live set of listeners.
    const localGarden = await page.evaluate(() => window.__pluginData.local['cells.garden/v1']);
    const cloud = JSON.parse(localGarden);
    cloud.projects[0].seed = 'Cloud garden';
    remote = { id: '00000000-0000-4000-8000-000000000002', user_id: user.id, name: 'My garden', data: cloud, updated_at: cloud.updatedAt, rev: 1 };
    await command('sync');
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await page.waitForFunction(() => window.__external?.includes('provider=google'));
    await closeGarden();
    assert.equal(await page.evaluate(() => window.__migrationCount()), 0, 'closing the garden releases every window listener');
    assert.equal(await page.locator('.modal-container').count(), 0);
    await page.evaluate(() => window.__protocol.handler({ code: 'sample-code' }));
    await page.locator('.seed-content:text-is("Cloud garden")').waitFor({ timeout: 6000 });
    assert.equal(exchanges, 1);
    assert.equal(await page.locator('.auth-pill').count(), 1);
    assert.equal(await page.evaluate(() => window.__pluginData.local['cells.garden/v1']), localGarden, 'sync keeps the local garden separate');
    assert.equal(saves, 0, 'opening an existing account never overwrites it');
    const base = await page.evaluate(id => JSON.parse(window.__pluginData.local['cells.garden/v1/base/user/' + id]), user.id);
    assert.equal(base.rev, remote.rev, 'a read-only first visit establishes an offline merge base');
    assert.equal(base.garden.projects[0].seed, 'Cloud garden');

    await page.locator('.auth-pill').click();
    await page.getByText('My profile', { exact: true }).click();
    await page.getByLabel('Bio', { exact: true }).fill('Reading one book a week.');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.locator('.profile-editor').waitFor({ state: 'detached' });
    assert.equal(profile.bio, 'Reading one book a week.');
    assert.equal(saves, 0, 'a profile update stays separate from garden data');

    offline = true;
    await command('sync');
    await page.locator('.auth-pill[data-sync="error"]').waitFor({ timeout: 5000 });
    offline = false;
    remote.data.projects[0].seed = 'Edited elsewhere';
    remote.rev++;
    await command('sync');
    await page.locator('.seed-content:text-is("Edited elsewhere")').waitFor({ timeout: 5000 });
    await page.locator('.seed-content').click({ button: 'right' });
    await page.click(hueRow);
    await page.fill('.garden-menu-hue-field', '50');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.auth-pill')?.dataset.sync === 'synced');
    assert.equal(saves, 1);
    assert.equal(remote.data.projects[0].hue, 50, 'local edits reach the remote garden');
    await command('tutorial');
    await practice.waitFor();
    assert.equal(await page.locator('.garden-bell-toggle').count(), 0);
    await command('open');
    await page.locator('.seed-content:text-is("Edited elsewhere")').waitFor({ timeout: 5000 });
    assert.equal(saves, 1, 'practice cannot publish its sample plant to the account');
    console.log('test-obsidian: sign-in, sync retry, pull, upload and practice isolation passed');

    // Close with an active session, reopen while the server is unavailable,
    // then merge an offline edit with a newer change from another device.
    await closeGarden();
    offline = true;
    await command('open');
    await page.locator('.auth-pill-label:text-is("Offline garden")').waitFor({ timeout: 5000 });
    await page.locator('.seed-content:text-is("Edited elsewhere")').waitFor({ timeout: 5000 });
    await page.locator('.auth-pill').click();
    await page.locator('.garden-menu-label:text-is("Sync now")').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.seed-content').click({ button: 'right' });
    await page.click(hueRow);
    await page.fill('.garden-menu-hue-field', '77');
    await page.keyboard.press('Enter');
    const pending = 'cells.garden/v1/user/' + user.id + '/pending';
    await page.waitForFunction(key => !!window.__pluginData.local[key], pending, { timeout: 4000 });
    assert.equal(saves, 1, 'offline edits are local until reconnection');
    await closeGarden();
    await command('open');
    await page.locator('.auth-pill-label:text-is("Offline garden")').waitFor({ timeout: 5000 });
    remote.data.updatedAt = new Date(Date.now() + 1000).toISOString();
    remote.data.projects[0].seed = 'Read on the train';
    remote.rev++;
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.locator('.seed-content:text-is("Read on the train")').waitFor({ timeout: 6000 });
    await page.waitForFunction(key => !window.__pluginData.local[key], pending, { timeout: 4000 });
    assert.equal(remote.data.projects[0].hue, 77);
    assert.equal(remote.data.projects[0].seed, 'Read on the train');
    assert.equal(saves, 2, 'one merged save after reconnect');
    console.log('test-obsidian: offline edits survived reopening and merged after reconnect');

    // Obsidian closes the tab (the plugin must not detach it itself on unload).
    assert(await page.evaluate(() => typeof window.__plugin.onunload !== 'function' || !/detachLeaves/.test(String(window.__plugin.onunload))), 'onunload must not detach leaves');
    await closeGarden();
    assert((await page.$('.cells-garden-host')) === null, 'closing the tab should remove the garden');
    assert.deepEqual(await page.evaluate(() => window.__storageTouches), [], 'plugin and dependencies must never probe browser storage');
    const before = pulls;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(300);
    assert.equal(pulls, before, 'closed tabs release their sync listeners');
} catch (e) {
    failure = e;
} finally {
    await browser.close();
}

if (failure) console.error(`test-obsidian: FAILED: ${failure.stack ?? failure.message}`);
if (errors.length) console.error(`test-obsidian: unexpected errors:\n  ${errors.join('\n  ')}`);
if (failure || errors.length) process.exit(1);
console.log('test-obsidian: ok');
