/**
 * cells.garden inside Obsidian.
 *
 * The same app as the web, the PWA and the extension, in an Obsidian tab: sign
 * in with the same account and the garden syncs live with every other device.
 * Max's original plugin (the `original` branch) keeps the garden in vault files; the
 * "Import this vault's garden" command brings that garden into the synced one.
 */
import { ItemView, Notice, Platform, Plugin, TFile, TFolder, Vault } from 'obsidian';

import '../src/core/shim';
import '../src/core/styles.css';
import '../src/core/chrome.css';
import './plugin.css';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { GardenApp } from '../src/core/app';
import { bootGarden } from '../src/core/boot';
import { local, setLocalBackend } from '../src/core/local';
import { PLANT_FOLDER } from '../src/core/markdown';
import { LOCAL_KEY } from '../src/core/store';
import { mergeGarden, SETTINGS_FILE, vaultFilesToGarden, type VaultFile } from '../src/core/vault';
import { GardenWelcome, openPractice } from './tutorial';

const VIEW_TYPE = 'cells-garden';
/** Supabase is always allowed to return to the website; that page deep-links the code back here. */
const RETURN_URL = 'https://cells.garden/privacy/oauth-return.html?target=obsidian';
function protocolValue(value: string | undefined, max: number): string | null {
    if (!value || value.length > max) return null;
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code < 0x20 || code === 0x7f) return null;
    }
    return value;
}
type Mode = 'garden' | 'practice' | 'closed';

class GardenTabView extends ItemView {
    garden: GardenApp | null = null;
    client: SupabaseClient | null = null;
    sync: (() => Promise<void>) | null = null;
    private lifetime: AbortController | null = null;
    private mode: Mode = 'closed';
    private changing = Promise.resolve();
    private welcome: GardenWelcome | null = null;

    getViewType() {
        return VIEW_TYPE;
    }

    getDisplayText() {
        return 'Cells.garden';
    }

    getIcon() {
        return 'sprout';
    }

    async onOpen() {
        this.contentEl.addClass('cells-garden-tab');
        await this.show('garden');
    }

    async onClose() {
        await this.show('closed');
    }

    /** One active view, including when a command arrives during startup or sign-in. */
    show(mode: Mode): Promise<void> {
        const change = this.changing.then(async () => {
            if (mode === this.mode) return;
            this.welcome?.close();
            this.welcome = null;
            this.lifetime?.abort();
            this.lifetime = null;
            await this.garden?.unmount();
            await this.garden?.finishSaves();
            await this.client?.auth.dispose();
            this.client = null;
            this.sync = null;
            this.garden = null;
            this.contentEl.empty();
            this.mode = 'closed';
            if (mode === 'closed') return;

            // A fresh host leaves the previous view's touch handlers behind.
            const host = this.contentEl.createDiv('view-content cells-garden-host');
            if (mode === 'practice') {
                this.garden = await openPractice(host, () => void this.show('garden'));
            } else {
                const fresh = local.get(LOCAL_KEY) === null;
                const practice = () => void this.show('practice');
                const lifetime = this.lifetime = new AbortController();
                this.garden = await bootGarden(host, {
                    redirectTo: RETURN_URL,
                    openOAuth: (url) => { window.open(url, '_blank', 'noopener,noreferrer'); },
                    onClient: client => { this.client = client; },
                    embedded: {
                        signal: lifetime.signal,
                        tutorial: practice,
                        onSyncReady: sync => { this.sync = sync; },
                    },
                });
                if (fresh) {
                    this.welcome = new GardenWelcome(practice, this.sync);
                    this.welcome.open();
                }
            }
            this.mode = mode;
        });
        this.changing = change.catch(error => {
            console.error('Could not open the garden', error);
            new Notice('Could not open the garden. Use the sprout in the ribbon to try again.');
        });
        return this.changing;
    }

    dismissWelcome() {
        this.welcome?.close();
    }
}

interface CellsGardenPluginData {
    local?: Record<string, string>;
}

export default class CellsGardenPlugin extends Plugin {
    private pluginData: CellsGardenPluginData = {};
    private localValues: Record<string, string> = {};
    private saving: Promise<void> | null = null;
    private dirty = false;
    private warned = false;

    async onload() {
        // On an iPhone or iPad the garden starts light (styles.css, data-lite): the
        // moving and blurred layers cost a phone's small web view the most memory.
        if (Platform.isIosApp) document.documentElement.dataset.lite = 'true';
        await this.usePluginStorage();
        this.registerView(VIEW_TYPE, (leaf) => new GardenTabView(leaf));
        this.registerObsidianProtocolHandler('cells-garden', (params) => void this.finishSignIn(params));
        this.addRibbonIcon('sprout', 'Open cells.garden', () => void this.openGarden());
        this.addCommand({ id: 'open', name: 'Open garden', callback: () => void this.openGarden() });
        this.addCommand({ id: 'tutorial', name: 'Open tutorial garden', callback: () => void this.openGarden('practice') });
        this.addCommand({ id: 'sync', name: 'Sync garden', callback: () => void this.syncGarden() });
        this.addCommand({
            id: 'import-vault-garden',
            name: `Import this vault's garden (${PLANT_FOLDER}/)`,
            callback: () => void this.importVaultGarden(),
        });
        // Max's original plugin styles the same class names globally; with both on, the scene breaks.
        this.app.workspace.onLayoutReady(() => {
            const plugins = (this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins;
            if (plugins?.enabledPlugins?.has('garden-cells')) {
                new Notice('The original plugin is on too. Its styles clash with cells.garden: turn it off under community plugins.', 12000);
            }
        });
    }


    /**
     * Keep all device state in Obsidian's plugin data file. The core expects a
     * synchronous key/value backend, so reads and writes hit an in-memory mirror
     * and a burst of edits shares one pending write.
     */
    private async usePluginStorage() {
        const loaded = await this.loadData() as CellsGardenPluginData | null;
        this.pluginData = loaded && typeof loaded === 'object' ? loaded : {};

        const values: Record<string, string> = {};
        if (this.pluginData.local && typeof this.pluginData.local === 'object') {
            for (const [key, value] of Object.entries(this.pluginData.local)) {
                if (typeof value === 'string') values[key] = value;
            }
        }
        this.localValues = values;
        delete this.pluginData.local; // Retain unrelated settings without holding a second copy of the old garden.

        setLocalBackend({
            get: (key) => this.localValues[key] ?? null,
            set: (key, value) => {
                if (this.localValues[key] === value) return;
                this.localValues[key] = value;
                this.persist();
            },
            remove: (key) => {
                if (!(key in this.localValues)) return;
                delete this.localValues[key];
                this.persist();
            },
        });
    }

    /** Never queue an unbounded series of full vault snapshots behind a slow disk. */
    private persist() {
        this.dirty = true;
        if (this.saving) return;
        this.saving = Promise.resolve().then(async () => {
            try {
                while (this.dirty) {
                    this.dirty = false;
                    await this.saveData({ ...this.pluginData, local: { ...this.localValues } });
                    this.warned = false;
                }
            } catch (error) {
                this.dirty = true;
                console.error('Could not save plugin data', error);
                if (!this.warned) new Notice('Could not save this garden in your vault. Check storage and retry from the sync command.');
                this.warned = true;
            } finally {
                this.saving = null;
            }
        });
    }

    private async syncGarden() {
        if (this.dirty) this.persist();
        const view = await this.openGarden();
        view?.dismissWelcome();
        if (view?.sync) await view.sync();
        else new Notice('Account sync is unavailable in this build.');
    }

    /** The browser is back from Google with a code (or an error): trade it for a session. */
    private async finishSignIn(params: Record<string, string>) {
        const code = protocolValue(params.code, 4096);
        const protocolError = protocolValue(params.error, 256);
        const errorDescription = protocolValue(params.error_description, 1024);
        if ((code && protocolError) || (params.code && !code) || (params.error && !protocolError)) {
            new Notice('Could not finish sign-in. The return data was invalid.');
            return;
        }
        if (protocolError) {
            new Notice(`Google sign-in did not finish: ${errorDescription ?? protocolError}`);
            return;
        }
        if (!code) return;

        // The original tab may have closed. Only its replacement has live subscriptions.
        const view = await this.openGarden();
        view?.dismissWelcome();
        const auth = view?.client;
        if (!auth) {
            new Notice('Could not finish sign-in. Open cells.garden and try again.');
            return;
        }
        const { error } = await auth.auth.exchangeCodeForSession(code);
        new Notice(error ? `Could not sign in: ${error.message}` : 'Signed in.');
    }

    private async openGarden(mode: Mode = 'garden'): Promise<GardenTabView | null> {
        let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        if (!leaf) {
            leaf = this.app.workspace.getLeaf('tab');
            await leaf.setViewState({ type: VIEW_TYPE, active: true });
        }
        await this.app.workspace.revealLeaf(leaf);
        if (!(leaf.view instanceof GardenTabView)) return null;
        await leaf.view.show(mode);
        return leaf.view;
    }

    /** Fold the plants Max's plugin keeps as markdown files into the synced garden. */
    private async importVaultGarden() {
        const folder = this.app.vault.getAbstractFileByPath(PLANT_FOLDER);
        const files: TFile[] = [];
        if (folder instanceof TFolder) {
            Vault.recurseChildren(folder, (file) => {
                if (file instanceof TFile && (/\.md$/i.test(file.path) || file.path.endsWith('/' + SETTINGS_FILE))) files.push(file);
            });
        }
        if (files.length === 0) {
            new Notice(`No garden files found in ${PLANT_FOLDER}/.`);
            return;
        }
        const view = await this.openGarden();
        view?.dismissWelcome();
        const garden = view?.garden;
        if (!garden) {
            new Notice('Open the garden first.');
            return;
        }
        const vaultFiles: VaultFile[] = [];
        for (const file of files) {
            vaultFiles.push({ path: file.path, bytes: new Uint8Array(await this.app.vault.readBinary(file)) });
        }
        const result = vaultFilesToGarden(vaultFiles);
        const { garden: merged, summary } = mergeGarden(garden.toGarden(), result, 'merge');
        await garden.replaceGarden(merged);
        new Notice(`Imported: ${summary.added} new, ${summary.updated} updated.`);
    }
}
