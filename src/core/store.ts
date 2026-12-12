import type { Garden } from './model';
import { emptyGarden, settingsFrom } from './model';
import { local } from './local';

/**
 * Where the garden lives. The app only ever talks to this interface, so the
 * same UI runs on localStorage and on Supabase.
 */
export interface GardenStore {
    /** Device preferences for this account and garden, separate from shared data. */
    readonly key: string;
    load(): Promise<Garden | null>;
    /**
     * Write the garden. A store that found newer work on the server merges it in
     * and returns what it wrote, so the app can adopt it; otherwise nothing.
     */
    save(garden: Garden): Promise<Garden | void>;
    /**
     * Optional: combine an offline copy with what the server holds now, using the
     * last version this device synced as the common base. Nothing is written.
     */
    mergeOffline?(local: Garden): Promise<Garden>;
    /**
     * Optional: be told when the garden changed somewhere else
     * (another tab, another device). Returns an unsubscribe function.
     */
    subscribe?(listener: (garden: Garden) => void): () => void;
}

/** The anonymous garden of this device (no account). */
export const LOCAL_KEY = 'cells.garden/v1';

/** A JSON value kept on this device; null when missing, unreadable or blocked. */
export function readJson<T>(key: string): T | null {
    try {
        const raw = local.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
    } catch {
        return null;
    }
}

/** Keep a JSON value on this device (null removes it). Blocked or full: it just does not survive a reload. */
export function writeJson(key: string, value: unknown) {
    if (value === null) local.remove(key);
    else local.set(key, JSON.stringify(value));
}

/** A stored or fetched garden with every field filled in. */
export function gardenFrom(data: Partial<Garden>, updatedAt: string): Garden {
    const pressed = Object.fromEntries(Object.entries(data.pressedProjects ?? {}).filter(([id, at]) =>
        id && typeof at === 'string' && Number.isFinite(Date.parse(at))));
    const projects = Array.isArray(data.projects) ? data.projects : [];
    return {
        version: 1,
        projects: projects.filter(p => !Object.hasOwn(pressed, p?.id)),
        ...(Object.keys(pressed).length ? { pressedProjects: pressed } : {}),
        settings: settingsFrom(data.settings),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : updatedAt,
    };
}

/** A deep copy that shares nothing with the live data the view edits in place. */
export function snapshot<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/** The garden is gone for this account: deleted, or the owner removed them. */
export class GardenGoneError extends Error {
    constructor() {
        super('This garden is no longer available.');
        this.name = 'GardenGoneError';
    }
}

export const CLAIM_KEY = `${LOCAL_KEY}/claimedBy`;

/**
 * Which account the anonymous garden was uploaded to. It is only ever offered
 * to a fresh account once, so signing in with a second account on the same
 * device never receives the first account's plants.
 */
export function anonymousGardenClaimedBy(): string | null {
    return local.get(CLAIM_KEY);
}

export function claimAnonymousGarden(userId: string): void {
    local.set(CLAIM_KEY, userId);
}

/** Works without login. One key on this device, the whole garden as JSON. */
export class LocalStore implements GardenStore {
    readonly key: string;
    private readonly initialize?: () => Garden;
    private readonly offline: boolean;

    constructor(key: string = LOCAL_KEY, initialize?: () => Garden, offline = false) {
        this.key = key;
        this.initialize = initialize;
        this.offline = offline;
    }

    async load(): Promise<Garden | null> {
        const raw = local.get(this.key);
        if (raw === null && this.initialize) {
            // Only a genuinely absent garden gets a starter. A saved empty or
            // damaged value must not be replaced by a first-run write.
            const garden = this.initialize();
            // Still open a usable session if private browsing blocks storage.
            await this.save(garden).catch(() => {});
            return garden;
        }
        return raw ? parseGarden(raw) : null;
    }

    async save(garden: Garden): Promise<void> {
        if (!local.set(this.key, JSON.stringify(garden))) throw new Error('Could not save this garden on this device.');
        if (this.offline) writeJson(this.key + '/pending', garden.updatedAt);
    }

    subscribe(listener: (garden: Garden) => void): () => void {
        const onStorage = (e: StorageEvent) => {
            if (e.key !== this.key || !e.newValue) return;
            const garden = parseGarden(e.newValue);
            if (garden) listener(garden);
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }
}

function parseGarden(raw: string): Garden | null {
    try {
        const parsed = JSON.parse(raw) as Partial<Garden>;
        if (!parsed || !Array.isArray(parsed.projects)) return null;
        return gardenFrom(parsed, emptyGarden().updatedAt);
    } catch (e) {
        console.error('Garden Cells: stored garden is not valid JSON', e);
        return null;
    }
}
