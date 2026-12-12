import type { GardenApp } from './app';
import { local } from './local';
import { closeMenu } from './menu';
import { LOCAL_KEY, readJson } from './store';
import { Modal } from './ui';

// SupabaseStore.key includes both account and garden, also when the garden
// belongs to somebody else. The offline store uses the same key. These keys
// never go through Garden, PlantData, realtime, Markdown or the garden backup.
export function privateKey(app: GardenApp, key: string) {
    return app.store.key + '/private/' + key;
}

// Auth changes before the new garden has been loaded. The old store can
// remain mounted if the load fails. Never reopen its journal in that gap.
const accounts = new WeakMap<GardenApp, string | null>();

export function expectPrivateUser(app: GardenApp, userId: string | null) {
    accounts.set(app, userId);
    closePrivate(app);
}

export function privateReady(app: GardenApp) {
    if (!accounts.has(app)) return true;
    const userId = accounts.get(app);
    if (!userId) return app.store.key === LOCAL_KEY;
    const key = LOCAL_KEY + '/user/' + userId;
    return app.store.key === key || app.store.key.startsWith(key + '/garden/');
}

export function readPrivate<T>(app: GardenApp, key: string, fallback: T): T {
    return privateReady(app) ? readJson<T>(privateKey(app, key)) ?? fallback : fallback;
}

export function writePrivate(app: GardenApp, key: string, value: unknown): boolean {
    return privateReady(app) && local.set(privateKey(app, key), JSON.stringify(value));
}

const dialogs = new WeakMap<GardenApp, Set<PrivateModal>>();
export const privateComposer = new WeakMap<GardenApp, { close(): void; dismiss(): void; resume(): void; visible(): boolean }>();

export function closePrivate(app: GardenApp) {
    privateComposer.get(app)?.close();
    closeMenu(document);
    for (const modal of dialogs.get(app) ?? []) modal.close();
}

export class PrivateModal extends Modal {
    private readonly origin: string;

    constructor(private readonly owner: GardenApp) {
        super();
        this.origin = owner.store.key;
        this.modalEl.setAttribute('role', 'dialog');
        this.modalEl.setAttribute('aria-modal', 'true');
        const close = this.modalEl.querySelector<HTMLElement>('.modal-close-button');
        if (close) {
            close.tabIndex = 0;
            close.onkeydown = e => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.close();
                }
            };
        }
    }

    open() {
        if (this.origin !== this.owner.store.key || !privateReady(this.owner)) return;
        privateComposer.get(this.owner)?.dismiss();
        const open = dialogs.get(this.owner) ?? new Set<PrivateModal>();
        open.add(this);
        dialogs.set(this.owner, open);
        super.open();
        this.modalEl.tabIndex = -1;
        if (!this.modalEl.contains(document.activeElement)) this.modalEl.focus({ preventScroll: true });
    }

    close() {
        dialogs.get(this.owner)?.delete(this);
        super.close();
    }
}
