import './shim';
import { AssetManager } from './assets';
import { GardenView } from './garden';
import { mergeGardens } from './merge';
import { stampActivity } from './dates';
import type { Garden, GardenSettings, LayerItem, ProjectData } from './model';
import { defaultSettings, emptyGarden, settingsFrom } from './model';
import type { Person } from './people';
import { GardenGoneError, readJson, snapshot, writeJson, type GardenStore } from './store';
import { tagKey } from './tags';
import { EXTRAS } from './extras';
import { closePrivate, expectPrivateUser, privateKey, readPrivate, writePrivate } from './private-garden';
import { decisionsFrom, visiblePlants, type Decision } from './review-state';
import { linkFlowers, pressedFlowers, recordsFrom } from './logbook-data';
import type { AskPip } from './pip-request';
import type { PipTools } from './pip-controls';
import { upgradeLegacyTutorial } from './tutorial';
import { PipActivity } from './pip-activity';

export type SyncState = 'local' | 'syncing' | 'synced' | 'error';

/**
 * The signed-in account, as the garden needs it to assign people to cells
 * (boot.ts sets it). Null while nobody is signed in.
 */
export interface Account {
    userId: string;
    /** Who someone is, for their picture on a cell; undefined for someone unknown. */
    person(id: string): Person | undefined;
    /** Everyone who can see the cells of `project` in the open garden, you first; null until first asked. */
    peopleFor(project: ProjectData): Person[] | null;
    /** The same, asked of the server when the answer is more than a minute old. */
    loadPeopleFor(project: ProjectData, fresh?: boolean): Promise<Person[]>;
    /** An assignment was saved: tell the people just added. Quiet when that fails. */
    assigned(project: ProjectData, item: LayerItem, added: string[]): void;
}

export interface UseStoreOptions {
    /** When the primary store is remote, every save is mirrored here too (offline copy). */
    mirror?: GardenStore;
    /**
     * A garden to offer to an account that has nothing yet (the device's anonymous
     * garden on first sign-in). Used only when neither the cloud nor the mirror has plants.
     */
    seed?: Garden | null;
    /** Called when `seed` was uploaded, so the caller can mark it as claimed. */
    onSeedUsed?: () => void;
    /**
     * false = just show what the store has, never write during the switch
     * (sign-out: the signed-in garden must not leak into the anonymous store).
     */
    reconcile?: boolean;
}

const FRIEND_PLANTS_KEY = 'cells.garden/friend-plants';
const HIDDEN_TAGS_KEY = 'cells.garden/hidden-tags';

/** The tags hidden on this device, by tagKey. */
function readHiddenTags(): Set<string> {
    const stored = readJson<unknown>(HIDDEN_TAGS_KEY);
    const keys = Array.isArray(stored) ? (stored as unknown[]).filter((t): t is string => typeof t === 'string').map(tagKey) : [];
    return new Set(keys.filter(Boolean));
}

function writeHiddenTags(hidden: ReadonlySet<string>) {
    writeJson(HIDDEN_TAGS_KEY, hidden.size > 0 ? [...hidden] : null);
}

/**
 * The app shell, what `GardenPlugin` was in Obsidian. Owns the data, the
 * settings, the asset manager and the store; mounts the GardenView.
 */
export class GardenApp {
    gardenData: ProjectData[] = [];
    settings: GardenSettings = defaultSettings();
    assetManager = new AssetManager();
    view: GardenView | null = null;
    /** Called when a save starts/finishes; the auth pill shows it. */
    onSyncState: ((state: SyncState) => void) | null = null;
    /** Set when sharing is possible: opens sharing for one plant. */
    onSharePlant: ((projectId: string) => void) | null = null;
    /** Called when the open garden is no longer reachable (a shared garden left or revoked). */
    onGone: (() => void) | null = null;
    /** Called whenever a garden is put on screen: loaded, switched, synced in or merged. */
    onGardenApplied: (() => void) | null = null;
    /** Also told when a garden is applied: open settings panels redraw from it. */
    readonly settingsWatchers = new Set<() => void>();
    /** Called after a save of this device's edits has been handed to the store. */
    onPersisted: (() => void) | null = null;
    /** True when the build can sign in at all, so the cell menu offers Assign. */
    accounts = false;
    /** Set while someone is signed in. */
    account: Account | null = null;
    /** Only the signed-in dev web shell provides an online connection. */
    askPip?: AskPip;
    readonly pipActivity = new PipActivity();
    pipTools?: PipTools;
    requirePlantSignIn?: () => boolean;
    signInForPip?: () => void;

    private mirror: GardenStore | null = null;
    /**
     * The last garden the store is known to hold. An incoming change is merged
     * against it, so edits made here and not saved yet survive the arrival.
     */
    private synced: Garden | null = null;
    private activity: ProjectData[] = [];
    private updatedAt = emptyGarden().updatedAt;
    private _unsubscribe: (() => void) | null = null;
    private _persistQueue: Promise<void> = Promise.resolve();
    private _retryOnline: (() => void) | null = null;
    private closed = false;
    private pending = false;
    private queued: Promise<boolean> | null = null;

    /** Includes edits queued behind a slow write and edits kept offline after a failed one. */
    get hasPendingSave() { return this.pending; }

    /** The offline copy of a pending edit, only when it actually reached device storage. */
    get pendingMirror(): Garden | null {
        if (!this.pending || !this.mirror) return null;
        const garden = readJson<Garden>(this.mirror.key);
        return garden && readJson<string>(this.mirror.key + '/pending') === garden.updatedAt ? garden : null;
    }

    finishSaves(): Promise<void> { return this._persistQueue; }

    constructor(public store: GardenStore) {}

    // Review is personal, even on a shared board. A focused view lasts only in
    // this tab. The saved plant list, order and tag preferences stay intact.
    private decisions = new Map<string, Decision>();
    private pressings = pressedFlowers([]);
    private pressedProjects: Record<string, string> = {};
    focusId: string | null = null;
    focusTask: string | null = null;

    preparePrivateUser(uid: string | null) {
        this.askPip = undefined;
        expectPrivateUser(this, uid);
        this.decisions.clear();
        this.pressings.clear();
        this.setFocus();
    }

    get visibleProjects() {
        return visiblePlants(this.gardenData, this.decisions, this.focusId, this.hiddenTags, this.soloTag);
    }

    decision(project: ProjectData) { return this.decisions.get(project.id); }
    isArchived(project: ProjectData) { return this.decision(project)?.status === 'compost'; }
    isResting(project: ProjectData) { return this.decision(project)?.status === 'rest'; }

    setFocus(project?: ProjectData, task?: LayerItem) {
        this.focusId = project?.id ?? null;
        this.focusTask = task?.id ?? null;
        this.view?.scheduleRender();
    }

    decide(project: ProjectData, status: Decision['status'], note?: string): boolean {
        if (!EXTRAS || !this.gardenData.some(p => p.id === project.id)) return false;
        const next = decisionsFrom(readPrivate(this, 'review', []));
        next.set(project.id, { id: project.id, status, date: new Date().toISOString(), note: note ?? next.get(project.id)?.note });
        if (!writePrivate(this, 'review', [...next.values()])) return false;
        this.decisions = next;
        if (this.focusId === project.id && status !== 'active') this.setFocus();
        else this.view?.scheduleRender();
        return true;
    }

    logbookEntries() {
        const entries = recordsFrom(readPrivate(this, 'logbook', []), 'logbook');
        return linkFlowers(this.assetManager, this.gardenData, entries);
    }

    pressedPage(projectId: string, flowerId: string) {
        return this.pressings.get(projectId)?.get(flowerId);
    }

    canvasFlowers(project: ProjectData) {
        const pressed = this.pressings.get(project.id);
        return pressed ? project.flowers.filter(f => !pressed.has(f.id)) : project.flowers;
    }

    refreshLogbook() {
        this.pressings = pressedFlowers(this.logbookEntries());
        this.view?.scheduleRender();
    }

    async pressProject(project: ProjectData, at: string) {
        return this.removeProjects([project], at);
    }

    async removeProjects(projects: ProjectData[], at: string) {
        if (!projects.length || !projects.every(p => this.gardenData.includes(p))) return false;
        const ids = new Set(projects.map(p => p.id));
        this.pressedProjects = { ...this.pressedProjects, ...Object.fromEntries([...ids].map(id => [id, at])) };
        this.gardenData = this.gardenData.filter(p => !ids.has(p.id));
        for (const id of ids) this.view?.removePressedPlant(id);
        if (this.focusId && ids.has(this.focusId)) this.setFocus();
        this.onGardenApplied?.();
        this.view?.scheduleRender();
        return this.saveGardenData();
    }

    private readonly refreshPrivateView = (event: StorageEvent) => {
        if (event.key === privateKey(this, 'logbook')) return this.refreshLogbook();
        if (event.key !== privateKey(this, 'review') && event.key !== null) return;
        this.loadDecisions();
        if (event.key === null) this.pressings.clear();
        this.view?.scheduleRender();
    };

    private loadDecisions() {
        this.decisions = decisionsFrom(readPrivate(this, 'review', []));
        if (this.focusId && !this.gardenData.some(p => p.id === this.focusId && !this.isArchived(p) && !this.isResting(p))) this.setFocus();
    }

    /**
     * Shared plants someone else owns, by their plants row id. They stand to
     * either side of the user's own plants, so the garden reads as yours in the
     * middle with your friends' plants at its borders. Remembered on the device,
     * so the garden opens already arranged.
     */
    friendPlants = new Set<string>(readJson<string[]>(FRIEND_PLANTS_KEY) ?? []);

    /** The tags whose plants are out of sight on this device (tags.ts), by tagKey. */
    hiddenTags = readHiddenTags();
    /** A temporary view of this garden. Leaving Solo restores the previous hidden list. */
    soloTag = '';

    setSoloTag(tag: string) {
        this.soloTag = tag;
        this.view?.scheduleRender();
    }

    /** Hide or show every plant that carries `tag`, on this device, and draw the garden without or with them. */
    setTagHidden(tag: string, hidden: boolean) {
        if (this.soloTag) this.setSoloTag('');
        const key = tagKey(tag);
        if (!key || this.hiddenTags.has(key) === hidden) return;
        if (hidden) this.hiddenTags.add(key);
        else this.hiddenTags.delete(key);
        writeHiddenTags(this.hiddenTags);
        this.view?.scheduleRender();
    }

    /** Show every plant again. */
    showAllTags() {
        if (this.soloTag) this.setSoloTag('');
        if (this.hiddenTags.size === 0) return;
        this.hiddenTags.clear();
        writeHiddenTags(this.hiddenTags);
        this.view?.scheduleRender();
    }

    isFriendPlant(project: ProjectData): boolean {
        return !!project.sharedPlantId && this.friendPlants.has(project.sharedPlantId);
    }

    /** Which part of the garden a plant stands in. */
    sectionOf(project: ProjectData): 'left' | 'own' | 'right' {
        if (!this.isFriendPlant(project)) return 'own';
        const own = this.gardenData.findIndex(p => !this.isFriendPlant(p));
        const index = this.gardenData.indexOf(project);
        return own === -1 || index < own ? 'left' : 'right';
    }

    setFriendPlants(ids: Iterable<string>) {
        const next = new Set(ids);
        if (next.size === this.friendPlants.size && [...next].every(id => this.friendPlants.has(id))) return;
        this.friendPlants = next;
        writeJson(FRIEND_PLANTS_KEY, [...next]);
        this.arrange();
        this.view?.scheduleRender();
    }

    /** Own plants in the middle in their order; friends' plants alternate left and right of them. */
    private arrange() {
        const own = this.gardenData.filter(p => !this.isFriendPlant(p));
        const friends = this.gardenData.filter(p => this.isFriendPlant(p));
        if (friends.length === 0) return;
        const left = friends.filter((_, i) => i % 2 === 0).reverse();
        const right = friends.filter((_, i) => i % 2 === 1);
        this.gardenData = [...left, ...own, ...right];
    }

    async mount(host: HTMLElement) {
        const stored = (await this.store.load()) ?? emptyGarden();
        if (this.closed) return;
        const garden = this.assetManager.fitGarden(upgradeLegacyTutorial(stored));
        this.applyGarden(garden);
        if (garden !== stored) await this.saveGardenData();
        if (this.closed) return;

        this.view = new GardenView(host, this);
        await this.view.onOpen();
        if (this.closed) return;

        this.subscribeStore();
        window.addEventListener('pagehide', this.flush);
        if (EXTRAS) window.addEventListener('storage', this.refreshPrivateView);
    }

    async unmount() {
        this.closed = true;
        if (EXTRAS) {
            window.removeEventListener('storage', this.refreshPrivateView);
            closePrivate(this);
        }
        this.finishNoteEdit();
        window.removeEventListener('pagehide', this.flush);
        this.clearRetry();
        this._unsubscribe?.();
        this._unsubscribe = null;
        await this.view?.onClose();
        this.view = null;
    }

    /**
     * Switch stores at runtime (sign in / sign out). Single-flighted across
     * same-origin pages, because sign-in is broadcast to every open tab and two
     * pages reconciling at once could both create a garden for a fresh account.
     */
    async useStore(next: GardenStore, options: UseStoreOptions = {}) {
        this.clearRetry();
        const run = () => this.switchStore(next, options);
        if (typeof navigator !== 'undefined' && navigator.locks?.request) {
            await navigator.locks.request('cells.garden/switch-store', run);
        } else {
            await run();
        }
    }

    private async switchStore(next: GardenStore, options: UseStoreOptions) {
        if (this.closed) return;
        this._unsubscribe?.();
        this._unsubscribe = null;

        const seed = options.seed ?? null;
        this.onSyncState?.('syncing');

        let remote: Garden | null;
        try {
            remote = await next.load();
        } catch (e) {
            if (this.closed) return;
            // Keep the current store working (and listening) and try again when the network returns.
            this.subscribeStore();
            this.onSyncState?.('error');
            if (!(e instanceof GardenGoneError)) this.retryWhenOnline(next, options);
            throw e;
        }

        if (this.closed) return;
        const mirror = options.mirror ?? null;
        const adopt = () => {
            this.clearRetry();
            // A second batch can still be waiting behind a slow network write.
            // Preserve it under the previous account before changing the view.
            // Never send that batch using the new account's session.
            if (this.queued && this.mirror) {
                const last = snapshot(this.toGarden());
                writeJson(this.mirror.key + '/pending', last.updatedAt);
                void this.mirror.save(last).catch(() => {});
            }
            if (this.store.key !== next.key) {
                this.soloTag = '';
                if (EXTRAS) {
                    closePrivate(this);
                    this.focusId = this.focusTask = null;
                }
            }
            this.store = next;
            this.mirror = mirror;
            // Compare like with like during sync so a corrected sprite never counts as a local edit.
            this.synced = remote ? snapshot(this.assetManager.fitGarden(remote)) : null;
            this.pending = false;
            this.queued = null;
        };

        if (options.reconcile === false) {
            adopt();
            this.applyGarden(remote ?? emptyGarden());
            this.onSyncState?.(this.mirror ? 'synced' : 'local');
        } else {
            const mine = mirror ? await mirror.load().catch(() => null) : null;
            if (this.closed) return;
            let chosen: Garden;
            let pushToRemote = false;

            // A second device may have edited the cloud copy even later than
            // this device's last offline edit. A time comparison alone loses it.
            const dirty = mirror && mine && readJson<string>(mirror.key + '/pending') === mine.updatedAt;
            if (remote && mine && (dirty || mine.updatedAt > remote.updatedAt)) {
                // This device edited the garden offline. Combine it with what others
                // saved meanwhile, when the store can; otherwise it is the newest copy.
                try {
                    chosen = next.mergeOffline ? await next.mergeOffline(mine) : mine;
                } catch (error) {
                    if (this.closed) return;
                    this.subscribeStore();
                    this.onSyncState?.('error');
                    if (!(error instanceof GardenGoneError)) this.retryWhenOnline(next, options);
                    throw error;
                }
                pushToRemote = true;
            } else if (remote) {
                chosen = remote;
            } else if (mine) {
                chosen = mine;
                pushToRemote = true;
            } else if (seed && seed.projects.length > 0) {
                // Fresh account: it receives the anonymous garden of this device, once.
                chosen = seed;
                pushToRemote = true;
                options.onSeedUsed?.();
            } else {
                chosen = mine ?? emptyGarden();
            }

            if (this.closed) return;
            adopt();
            const upgraded = this.assetManager.fitGarden(upgradeLegacyTutorial(chosen));
            if (upgraded !== chosen) pushToRemote = true;
            this.applyGarden(upgraded);
            if (pushToRemote) {
                await this.saveGardenData();
            } else {
                if (mirror) await mirror.save(chosen).catch(() => {});
                if (this.closed) return;
                this.onSyncState?.(this.mirror ? 'synced' : 'local');
            }
        }

        if (this.closed) return;
        this.subscribeStore();
        this.view?.scheduleRender();
    }

    private retryWhenOnline(next: GardenStore, options: UseStoreOptions) {
        this.clearRetry();
        const retry = () => {
            this._retryOnline = null;
            this.useStore(next, options).catch(() => {});
        };
        this._retryOnline = retry;
        window.addEventListener('online', retry, { once: true });
    }

    private clearRetry() {
        if (this._retryOnline) {
            window.removeEventListener('online', this._retryOnline);
            this._retryOnline = null;
        }
    }

    private subscribeStore() {
        if (this.closed) return;
        this._unsubscribe?.();
        // Another tab / device changed the garden: reload and re-render.
        // (Was the vault `modify` listener in Obsidian.)
        this._unsubscribe = this.store.subscribe?.((arrived) => {
            // Healed before the merge, as the garden here was: a heal is not an edit made here.
            const incoming = this.assetManager.fitGarden(arrived);
            // With nothing unsaved here this is just `incoming`; otherwise both sides' work is kept.
            const garden = this.synced ? mergeGardens(this.synced, this.toGarden(), incoming) : incoming;
            this.synced = snapshot(incoming);
            this.applyGarden(garden);
            if (this.mirror) {
                if (this.pending) writeJson(this.mirror.key + '/pending', garden.updatedAt);
                void this.mirror.save(garden).catch(() => {});
            }
            this.view?.scheduleRender();
        }) ?? null;
    }

    private applyGarden(garden: Garden) {
        // A cell another client moved to a plant of another type wears that type's
        // sprite here (cell-sprites.ts); so does one a merge left on a plant that
        // changed its type meanwhile.
        this.pressedProjects = garden.pressedProjects ?? {};
        this.gardenData = garden.projects
            .filter(p => p && p.stem && p.flowers && p.roots && p.minerals && !Object.hasOwn(this.pressedProjects, p.id))
            .map(p => this.assetManager.fitPlant(p));
        // SORT BY ORDER: Ensure columns appear in the arrangement the user chose!
        this.gardenData.sort((a, b) => (a.order || 0) - (b.order || 0));
        this.arrange();
        this.settings = settingsFrom(garden.settings);
        this.updatedAt = garden.updatedAt;
        if (EXTRAS) {
            this.activity = snapshot(this.gardenData);
            this.loadDecisions();
            this.pressings = pressedFlowers(this.logbookEntries());
        }
        if (this.closed) return;
        this.onGardenApplied?.();
        for (const watch of this.settingsWatchers) watch();
    }

    /**
     * Replace one plant's own fields from elsewhere (a shared plant changed by
     * someone else), keeping where it stands in this garden. The caller saves.
     */
    async patchProject(id: string, data: Omit<ProjectData, 'order' | 'sharedPlantId'>): Promise<void> {
        const index = this.gardenData.findIndex(p => p.id === id);
        if (index === -1) return;
        const current = this.gardenData[index];
        this.gardenData[index] = this.assetManager.fitPlant({ ...data, id: current.id, order: current.order, sharedPlantId: current.sharedPlantId });
        if (EXTRAS) this.activity = this.activity.map(p => p.id === id ? snapshot(this.gardenData[index]) : p);
        this.view?.scheduleRender();
    }

    /** Add a plant at the right end of the row and save. */
    async addProject(project: ProjectData): Promise<void> {
        await this.addProjects([project]);
    }

    /** Prepare the entire batch before touching the board, then render and save once. */
    async addProjects(projects: ProjectData[]): Promise<boolean> {
        const batch = projects.map((project, index) =>
            this.assetManager.fitPlant({ ...project, order: this.gardenData.length + index }));
        if (this.focusId) this.setFocus();
        this.gardenData.push(...batch);
        this.arrange();
        this.view?.scheduleRender();
        return this.saveGardenData();
    }

    toGarden(): Garden {
        return {
            version: 1,
            projects: this.gardenData,
            ...(Object.keys(this.pressedProjects).length ? { pressedProjects: this.pressedProjects } : {}),
            settings: this.settings,
            updatedAt: this.updatedAt,
        };
    }

    /**
     * Swap in a whole garden, which is what importing a vault or a backup does. The
     * result is saved immediately, so it carries a fresh `updatedAt` and wins
     * over whatever the cloud is holding.
     */
    async replaceGarden(garden: Garden): Promise<void> {
        this.applyGarden(garden);
        this.view?.scheduleRender();
        await this.saveGardenData();
    }

    /**
     * Persist projects + settings. Serialised so saves never interleave.
     * Resolves true once the store holds them, false when it could not take them.
     */
    saveGardenData(): Promise<boolean> {
        this.updatedAt = new Date().toISOString();
        this.pending = true;
        // A queued save already reads the latest state. Share that write until
        // it starts, then allow one more batch while the request is in flight.
        if (this.queued) return this.queued;
        const store = this.store;
        const mirror = this.mirror;
        const run = async (): Promise<boolean> => {
            if (store !== this.store) return false;
            this.queued = null;
            // Read the garden when this save runs, not when it was queued: a merge that
            // landed in between is then part of what gets written.
            if (EXTRAS) stampActivity(this.activity, this.gardenData, this.updatedAt, this.account?.userId);
            const garden = snapshot(this.toGarden());
            if (EXTRAS) this.activity = garden.projects;
            if (mirror) {
                writeJson(mirror.key + '/pending', garden.updatedAt);
                await mirror.save(garden).catch(() => {});
            }
            if (store === this.store && !this.closed) this.onSyncState?.(mirror ? 'syncing' : 'local');
            try {
                const written = await store.save(garden);
                if (store !== this.store) return false; // switched gardens while saving
                if (written) {
                    // The store merged in someone else's work. Keep anything edited here since.
                    const fitted = this.assetManager.fitGarden(written);
                    const current = mergeGardens(garden, this.toGarden(), fitted);
                    this.synced = snapshot(fitted);
                    this.applyGarden(current);
                    if (this.mirror) await this.mirror.save(current).catch(() => {});
                    if (store !== this.store) return false;
                    if (!this.closed) this.view?.scheduleRender();
                } else {
                    this.synced = garden;
                }
                if (!this.queued) {
                    this.pending = false;
                    if (mirror && readJson(mirror.key + '/pending') === garden.updatedAt) {
                        writeJson(mirror.key + '/pending', null);
                    }
                    if (!this.closed) this.onSyncState?.(mirror ? 'synced' : 'local');
                }
                if (!this.closed) this.onPersisted?.();
                return true;
            } catch (e) {
                if (store !== this.store || this.closed) return false;
                if (e instanceof GardenGoneError) {
                    this.onSyncState?.('error');
                    this.onGone?.();
                    return false;
                }
                console.error('Garden Cells: save failed', e);
                this.onSyncState?.('error');
                if (mirror && !this._retryOnline) {
                    const retry = () => {
                        this._retryOnline = null;
                        if (!this.closed && store === this.store && this.pending) void this.saveGardenData();
                    };
                    this._retryOnline = retry;
                    window.addEventListener('online', retry, { once: true });
                }
                return false;
            }
        };
        const saved = this._persistQueue.then(run, run);
        this.queued = saved;
        this._persistQueue = saved.then(() => {});
        return saved;
    }

    /** A reload or closing a tab can skip blur. The content follows the garden into pan view. */
    private finishNoteEdit() {
        this.view?.contentEl.querySelector<HTMLTextAreaElement>('.garden-pins textarea')?.blur();
    }

    private flush = () => {
        this.finishNoteEdit();
        // Make sure a pending camera/scroll save lands before the tab goes away.
        this.view?.saveViewStateNow();
    };
}
