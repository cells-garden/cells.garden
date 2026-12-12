/**
 * One entry point for every distribution (web, PWA, extension pages).
 * Mounts the garden on `host`, local-first, and adds sign-in + sync when the
 * build carries Supabase config. With migrations 0005 and 0006 it also opens
 * gardens shared by link (`#join=<token>`) and lets the user switch between
 * their own garden and shared ones from the pill menu.
 */
import './shim';
import { GardenApp, type Account } from './app';
import { assignNotice } from './assign';
import { AboutModal, helpItem } from './support';
import { AuthPill, type AuthOptions } from './auth';
import { menuRow, openMenu, type MenuItem } from './menu';
import { reflectionMenu } from './reflections';
import { installLogbookOrientation } from './logbook-orientation';
import { pipRequest } from './pip-request';
import { preloadKnowledge } from './pip-knowledge';
import { openPip } from './pip';
import { privateReady } from './private-garden';
import { gardenTags, tagKey } from './tags';
import { NotificationCenter, sendAssignNotice } from './notifications';
import { NotificationBell } from './notify-panel';
import { cellTargetFromHash, type CellTarget } from './notify-core';
import { People } from './people';
import { PlantSync } from './plants';
import { GardenQuestionModal, NewSpaceModal, RenameGardenModal, ShareGardenModal } from './share';
import { SharePlantModal } from './share-plant';
import { FriendsModal } from './friends';
import { EXTRAS } from './extras';
import { ItemsModal, offeredItems, shownItems } from './items';
import { PetsModal } from './pets';
import { applyScene } from './scene';
import { SettingsModal, type SettingsAccount } from './settings';
import { gardenPath, parseRoute, userPath } from './routes';
import { practiceGarden, tutorialGarden, tutorialPlant } from './tutorial';
import {
    inviteTokenFromHash,
    joinGarden,
    getProfile,
    joinPlant,
    listPlantOffers,
    type SharedPlantRow,
    createSpace,
    deleteSpace,
    listOwnSpaces,
    listSharedGardens,
    ownGardenId,
    plantTokenFromHash,
    removeMember,
    renameGarden,
    ShareError,
    sharingAvailable,
} from './sharing';
import {
    anonymousGardenClaimedBy,
    claimAnonymousGarden,
    GardenGoneError,
    LOCAL_KEY,
    LocalStore,
    readJson,
    writeJson,
} from './store';
import { createSupabase, SupabaseStore } from './supabase';
import { installTouchAdapter } from './touch';
import { BoardToggleButton, GardenFilesButton, openGardenFiles } from './transfer';
import { forgetDevice, listenForOpenedCells, setAppBadge, syncPush } from './web-push';

declare global {
    /** The mounted app, handy in the console while developing. */
    interface Window { garden: GardenApp | undefined }
}

interface OpenGarden {
    id: string;
    name: string;
}

const PENDING_JOIN_KEY = `${LOCAL_KEY}/pendingJoin`;
/** An invite waits this long for a sign-in before it is dropped. */
const PENDING_JOIN_TTL = 24 * 60 * 60 * 1000;
const activeKey = (uid: string) => `${LOCAL_KEY}/active/${uid}`;

type InviteKind = 'garden' | 'plant';

/**
 * Read `#join=<token>` from the address, keep it until a sign-in can use it, and
 * take it out of the address so it is not bookmarked or passed on by accident.
 * Kept in localStorage because the emailed sign-in link opens a new tab.
 */
function stashInviteFromUrl(routes: boolean) {
    const route = routes ? parseRoute(location.pathname) : null;
    const garden = inviteTokenFromHash(location.hash);
    const plant = plantTokenFromHash(location.hash);
    const token = route?.kind === 'invite' ? route.token : garden ?? plant;
    if (!token) return;
    const kind = route?.kind === 'invite' ? route.target : garden ? 'garden' : 'plant';
    writeJson(PENDING_JOIN_KEY, { token, kind, at: Date.now() });
    history.replaceState(null, '', (route?.kind === 'invite' ? '/' : location.pathname) + location.search);
}

/**
 * A notification's cell from the address (`#cell=`, notify-core.ts), taken
 * out of it at once so a reload does not open it again.
 */
function takeCellFromUrl(): CellTarget | null {
    const target = cellTargetFromHash(location.hash);
    if (target) history.replaceState(null, '', location.pathname + location.search);
    return target;
}

function peekPendingJoin(): { token: string; kind: InviteKind } | null {
    const pending = readJson<{ token?: string; kind?: InviteKind; at?: number }>(PENDING_JOIN_KEY);
    if (!pending?.token || typeof pending.at !== 'number') return null;
    if (Date.now() - pending.at > PENDING_JOIN_TTL) {
        writeJson(PENDING_JOIN_KEY, null);
        return null;
    }
    return { token: pending.token, kind: pending.kind === 'plant' ? 'plant' : 'garden' };
}

/** A one-line notice over the garden that goes away by itself. */
function notify(host: HTMLElement, text: string) {
    host.querySelector('.garden-notice')?.remove();
    const el = host.createDiv({ cls: 'garden-notice', text, attr: { role: 'status' } });
    window.setTimeout(() => el.remove(), 5000);
}

/** `options.redirectTo`: where a magic link should land. Defaults to the current page. */
export interface BootOptions extends AuthOptions {
    /** Only the web shell owns the address bar; embedded hosts keep their own URLs. */
    routes?: boolean;
    /** Web appearance is device-local. Embedded gardens inherit their host's theme. */
    openAppearance?: () => void;
    appearanceAction?: (value: string) => { label: string; apply: () => string } | undefined;
    openTour?: (app: GardenApp) => void;
    openChanges?: () => void;
    /** A desktop host can close its view independently of the rest of the window. */
    embedded?: {
        signal: AbortSignal;
        tutorial: () => void;
        onSyncReady: (sync: () => Promise<void>) => void;
    };
}

export async function bootGarden(host: HTMLElement, options: BootOptions = {}): Promise<GardenApp> {
    applyScene(options.embedded?.signal);
    // Extension pages never receive a link, so only the web app looks.
    const inExtension = !!(window as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id;
    const routes = options.routes === true;
    const embedded = options.embedded;
    const ownsHash = !inExtension && !embedded;
    if (ownsHash) stashInviteFromUrl(routes);
    /** A notification's cell to open once someone is signed in and their garden is on screen. */
    let pendingCell: CellTarget | null = ownsHash ? takeCellFromUrl() : null;

    // Always start local so the garden shows instantly, signed in or not.
    const starter = EXTRAS && routes ? practiceGarden : tutorialGarden;
    const anonymous = new LocalStore(LOCAL_KEY, starter);
    const app = new GardenApp(anonymous);
    const appearanceInSettings = EXTRAS && routes ? options.openAppearance : undefined;
    const settingsItem = (account: SettingsAccount | null): MenuItem => ({
        label: 'Settings',
        onClick: () => new SettingsModal(account, app, appearanceInSettings).open(),
    });
    const practice = { label: 'Tutorial garden', onClick: () => location.assign('/tutorial') };
    const openAbout = () => routes ? location.assign('/about/') : new AboutModal().open();
    const tour = EXTRAS && options.openTour;
    const guides: [string, () => void][] = tour ? [
        ['Garden tour', () => tour(app)], [practice.label, practice.onClick],
    ] : [];
    if (routes) guides.push(['Example gardens', () => location.assign('/examples')]);
    if (options.openChanges) guides.push(["What's new", options.openChanges]);
    const help = helpItem(openAbout, guides);

    try {
        await app.mount(host);
    } catch (e) {
        console.error('GARDEN CELLS CRASH IN MOUNT:', e);
        host.createEl('h2', { text: 'Garden crashed' });
        host.createEl('p', { text: String(e) });
        return app;
    }

    // Fingers: the view speaks mouse; the adapter translates taps, holds and the divider drag.
    installTouchAdapter(host);

    // The corner button shows or hides the board. On the host, not in the view,
    // which rebuilds itself.
    new BoardToggleButton(host);
    if (routes && EXTRAS) installLogbookOrientation(app);
    let people: People | null = null;
    const bell = new NotificationBell(host, id => people?.get(id), target => void openCell(target),
        EXTRAS ? { activity: app.pipActivity, open: () => openPip(app) } : undefined);

    // M1: when the build has Supabase config, offer sign-in and sync.
    const supabase = createSupabase();
    if (!supabase) {
        // No pill menu to hold export and import, so they keep a button.
        if (EXTRAS) {
            const menu = host.createEl('button', { type: 'button', text: 'Garden', cls: 'garden-files-button' });
            menu.onclick = () => openMenu([
                ...(EXTRAS && privateReady(app) ? reflectionMenu(app) : []),
                help,
                ...(appearanceInSettings ? [settingsItem(null)] : []),
                { label: 'Export or import', onClick: () => openGardenFiles(app) },
            ], menu);
        } else new GardenFilesButton(app, host);
        const route = routes ? parseRoute(location.pathname) : null;
        if (route?.kind === 'garden' && route.id !== 'local') notify(host, 'This build cannot open online gardens. Showing the garden on this device.');
        if (peekPendingJoin()) {
            writeJson(PENDING_JOIN_KEY, null);
            notify(host, 'Sharing needs an account. This build has none.');
        }
        return app;
    }

    options.onClient?.(supabase);
    const pill = new AuthPill(supabase, host, options);
    const pipOnline = EXTRAS && routes && location.origin === 'https://dev.cells.garden';
    let notionNotice = pipOnline && new URL(location.href).searchParams.get('pip-notion');
    if (notionNotice) history.replaceState(history.state, '', location.pathname);
    if (pipOnline) app.signInForPip = () => pill.signIn('Sign in to chat with Pip.');
    let offline: LocalStore | null = null;
    app.onSyncState = state => pill.setSyncState(state === 'local' && app.store === offline ? 'error' : state);
    app.accounts = true;

    let currentUser: string | null = null;
    if (EXTRAS && routes) app.requirePlantSignIn = () => {
        if (currentUser && app.account?.userId === currentUser && app.store !== anonymous) return false;
        if (currentUser) notify(host, 'Opening your garden…');
        else pill.signIn('Sign in to plant a seed.');
        return true;
    };
    /** The shared garden on screen, or null for the user's own. */
    let shared: OpenGarden | null = null;
    /** Keeps collaborative plants in step while someone is signed in. */
    let plants: PlantSync | null = null;
    /** The signed-in user's notifications. */
    let center: NotificationCenter | null = null;
    /** The row id of the signed-in user's own garden, once asked; it never changes. */
    let ownId: string | null = null;

    const ownGardenRow = async (uid: string): Promise<string | null> => {
        ownId ??= (await ownGardenId(supabase, uid).catch(() => null))?.id ?? null;
        return ownId;
    };

    /** The row of the garden on screen: the shared one, or the user's own. */
    const openGardenRow = async (uid: string): Promise<string | null> => shared?.id ?? ownGardenRow(uid);

    const makeAccount = (uid: string, directory: People): Account => ({
        userId: uid,
        person: (id) => directory.get(id) ?? (id === uid ? directory.me() : undefined),
        peopleFor: (project) => {
            const gardenId = shared?.id ?? ownId;
            return gardenId ? directory.cached(gardenId, project.sharedPlantId ?? null) : null;
        },
        loadPeopleFor: async (project, fresh) => directory.load(await openGardenRow(uid), project.sharedPlantId ?? null, fresh),
        assigned: (project, item, added) => {
            void openGardenRow(uid).then(async (gardenId) => {
                if (project.sharedPlantId) await plants?.flush(project.sharedPlantId);
                if (currentUser !== uid) return;
                const notice = assignNotice({
                    me: uid,
                    added,
                    gardenId,
                    plantId: project.sharedPlantId,
                    projectId: project.id,
                    itemId: item.id,
                    text: item.content,
                    where: project.seed || project.name,
                });
                if (notice) sendAssignNotice(supabase, notice);
            }).catch(() => {});
        },
    });

    /** Who can see the garden now on screen, asked before the first cell menu needs it. */
    const knowWhoSees = (uid: string) => {
        const directory = people;
        if (!directory) return;
        void openGardenRow(uid).then((gardenId) => (gardenId ? directory.load(gardenId, null) : null)).catch(() => {});
    };

    const showGardenAddress = (id: string, mode: 'push' | 'replace') => {
        if (!routes) return;
        const path = gardenPath(id);
        if (location.pathname !== path) history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', path + location.search + location.hash);
    };

    const openGarden = async (uid: string, target: OpenGarden | null, mode: 'push' | 'replace' = 'push', expectedPath?: string): Promise<void> => {
        if (target) {
            try {
                await app.useStore(new SupabaseStore(supabase, uid, target.id), {
                    mirror: new LocalStore(`${LOCAL_KEY}/garden/${target.id}`),
                });
            } catch (e) {
                if (!(e instanceof GardenGoneError)) throw e;
                notify(host, `You no longer have access to ${target.name}. Showing your garden.`);
                await openGarden(uid, null, 'replace', expectedPath);
                return;
            }
            shared = target;
            writeJson(activeKey(uid), target);
            pill.setLabel(target.name);
            if (!expectedPath || expectedPath === location.pathname) showGardenAddress(target.id, mode);
            knowWhoSees(uid);
            return;
        }
        // The anonymous garden of this device is offered to an account that has
        // nothing yet, and only once, so a second account never inherits it.
        const claimedBy = anonymousGardenClaimedBy();
        const seed = app.store === anonymous && (!claimedBy || claimedBy === uid) ? app.toGarden() : null;
        await app.useStore(new SupabaseStore(supabase, uid), {
            mirror: new LocalStore(`${LOCAL_KEY}/user/${uid}`),
            seed: seed ?? starter(),
            onSeedUsed: () => { if (seed) claimAnonymousGarden(uid); },
        });
        shared = null;
        writeJson(activeKey(uid), null);
        const own = await ownGardenId(supabase, uid).catch(() => null);
        if (currentUser === uid && !shared) pill.setLabel(own?.name || 'My garden');
        if (own && (!expectedPath || expectedPath === location.pathname)) showGardenAddress(own.id, mode);
        knowWhoSees(uid);
    };

    /** Resolve a URL against the gardens this account can actually open. */
    const gardenAtAddress = async (uid: string, pathname = location.pathname): Promise<OpenGarden | null | undefined> => {
        if (!routes) return undefined;
        const route = parseRoute(pathname);
        if (route.kind !== 'garden') return undefined;
        if (route.id === 'local' || route.id === await ownGardenRow(uid)) return null;
        const [gardens, spaces] = await Promise.all([listSharedGardens(supabase, uid), listOwnSpaces(supabase, uid)]);
        const found = [...spaces, ...gardens].find(g => g.id === route.id);
        if (!found) notify(host, 'That garden is unavailable or has not been shared with you.');
        return found ? { id: found.id, name: found.name } : null;
    };

    const fail = (e: unknown) => {
        console.error('Garden Cells: could not switch gardens', e);
        pill.setSyncState('error');
    };

    if (routes) {
        // Serialize history changes, including rapid Back/Forward clicks.
        let navigating = Promise.resolve();
        window.addEventListener('popstate', () => {
            const requestedPath = location.pathname;
            navigating = navigating.then(async () => {
                if (requestedPath !== location.pathname) return;
                const uid = currentUser;
                if (!uid) {
                    const route = parseRoute(location.pathname);
                    if (route.kind === 'garden' && route.id !== 'local') pill.signIn('Sign in to open this garden.');
                    return;
                }
                const target = await gardenAtAddress(uid, requestedPath);
                if (requestedPath !== location.pathname || uid !== currentUser) return;
                await openGarden(uid, target ?? null, 'replace', requestedPath);
            }).catch(fail);
        });
    }

    /** An invite that could not be used: say why when the reason is worded for the user. */
    const linkFailed = (e: unknown, kind: InviteKind) => {
        if (e instanceof ShareError) return notify(host, e.message.replace('garden', kind));
        console.error('Garden Cells: could not use the invite', e);
        notify(host, 'Could not open that link. Try it again.');
    };

    app.onGone = () => {
        const uid = currentUser;
        if (!uid || !shared) return;
        notify(host, `You no longer have access to ${shared.name}. Showing your garden.`);
        openGarden(uid, null).catch(fail);
    };

    /**
     * Open a notification's cell: its garden first, when another one is on
     * screen. A cell on a shared plant alone is in the user's own garden, where
     * everyone who has the plant keeps it.
     */
    const openCell = async (target: CellTarget): Promise<void> => {
        const uid = currentUser;
        if (!uid) {
            pendingCell = target;
            pill.signIn('Sign in to open that cell.');
            return;
        }
        try {
            let want: OpenGarden | null = shared;
            if (!target.gardenId) {
                want = null;
            } else if (target.gardenId !== shared?.id) {
                if ((await ownGardenRow(uid)) === target.gardenId) {
                    want = null;
                } else {
                    const [gardens, spaces] = await Promise.all([listSharedGardens(supabase, uid), listOwnSpaces(supabase, uid)]);
                    const found = [...spaces, ...gardens].find(g => g.id === target.gardenId);
                    if (!found) {
                        notify(host, 'That garden is not shared with you anymore.');
                        return;
                    }
                    want = { id: found.id, name: found.name };
                }
            }
            if ((want?.id ?? null) !== (shared?.id ?? null)) await openGarden(uid, want);
            if (!(await app.view?.revealCell(target))) notify(host, 'That cell is not there anymore.');
        } catch (e) {
            fail(e);
        }
    };
    // A tapped notification while the app is open (web-push.ts), and a cell's link followed in it.
    listenForOpenedCells((target) => void openCell(target));
    if (ownsHash) {
        window.addEventListener('hashchange', () => {
            const target = takeCellFromUrl();
            if (target) void openCell(target);
        });
    }

    /** The count on the bell and on the app's icon. */
    const showUnread = () => {
        const unread = center?.unread ?? 0;
        bell.show(center?.available ? center : null);
        setAppBadge(unread);
    };

    pill.beforeSignOut = async () => {
        if (currentUser) await forgetDevice(supabase, currentUser);
    };

    /** Use a waiting invite, if there is one. Returns the garden it opened. */
    const joinPending = async (uid: string): Promise<OpenGarden | null> => {
        const pending = peekPendingJoin();
        if (!pending || pending.kind !== 'garden') return null;
        const token = pending.token;
        writeJson(PENDING_JOIN_KEY, null);
        try {
            const garden = await joinGarden(supabase, token);
            const own = await ownGardenId(supabase, uid).catch(() => null);
            if (own && own.id === garden.id) {
                notify(host, 'This is your garden.');
                return null;
            }
            notify(host, `Opened ${garden.name}.`);
            return garden;
        } catch (e) {
            linkFailed(e, 'garden');
            return null;
        }
    };

    /**
     * Put a plant someone shared into the user's own garden. Returns false when
     * it is already there. A plant whose id is taken here is given a new one, so
     * two people's gardens never collide over it.
     */
    const plantShared = async (row: SharedPlantRow, sync: PlantSync): Promise<boolean> => {
        if (app.gardenData.some(p => p.sharedPlantId === row.id)) return false;
        const taken = app.gardenData.some(p => p.id === row.data.id);
        sync.adopt(row);
        await app.addProject({
            ...row.data,
            id: taken ? `proj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : row.data.id,
            order: app.gardenData.length,
            sharedPlantId: row.id,
        });
        return true;
    };

    const plantOffered = async (row: SharedPlantRow) => {
        const uid = currentUser;
        if (!uid || !plants) return;
        if (shared) await openGarden(uid, null);
        await plantShared(row, plants);
    };

    // The share icon on a plant's card.
    app.onSharePlant = (projectId: string) => {
        const uid = currentUser;
        if (!uid || !plants) {
            pill.signIn('Sign in to share a plant.');
            return;
        }
        if (shared) {
            notify(host, 'Open your own garden to share its plants.');
            return;
        }
        new SharePlantModal(supabase, uid, app, plants, projectId).open();
    };
    app.view?.scheduleRender();

    /** Use a waiting plant invite: the plant is added to the user's own garden. */
    const joinPendingPlant = async (uid: string, sync: PlantSync) => {
        const pending = peekPendingJoin();
        if (!pending || pending.kind !== 'plant') return;
        writeJson(PENDING_JOIN_KEY, null);
        try {
            if (shared) await openGarden(uid, null);
            const row = await joinPlant(supabase, pending.token);
            const planted = await plantShared(row, sync);
            notify(host, planted ? `Planted ${row.data.seed || row.data.name}.` : 'That plant is already in your garden.');
        } catch (e) {
            linkFailed(e, 'plant');
        }
    };

    // The host's command palette stays usable even if opening a remote garden
    // failed. Retry that initial connection or refresh the current row in place.
    let reconnect: (() => Promise<void>) | null = null;
    let syncing: Promise<void> | null = null;
    const syncNow = async () => {
        const uid = currentUser;
        if (!uid) {
            pill.signIn('Use your cells.garden account to sync your garden across devices.');
            return;
        }
        if (syncing) return syncing;
        pill.setSyncState('syncing');
        syncing = (async () => {
            await app.finishSaves();
            if (uid !== currentUser) return;
            if (app.hasPendingSave && !await app.saveGardenData()) throw new Error('Pending changes could not be saved.');
            if (uid !== currentUser) return;
            if (reconnect) await reconnect();
            else if (app.store instanceof SupabaseStore) await app.store.refresh();
            else throw new Error('The account is still connecting.');
            await app.finishSaves();
            if (uid !== currentUser) return;
            if (app.hasPendingSave) throw new Error('The latest changes are still pending.');
            pill.setSyncState('synced');
            notify(host, 'Garden synced.');
        })().catch((error: unknown) => {
            if (uid !== currentUser) return;
            if (error instanceof GardenGoneError && shared) {
                app.onGone?.();
                return;
            }
            pill.setSyncState('error');
            notify(host, 'Could not sync. Check your connection and choose Sync now to retry.');
        }).finally(() => { syncing = null; });
        return syncing;
    };
    embedded?.onSyncReady(syncNow);
    if (embedded) window.addEventListener('online', () => {
        if (offline && app.store === offline && reconnect) void syncNow();
    }, { signal: embedded.signal });

    const newGarden = async (uid: string, name: string, open = true) => {
        if (uid !== currentUser || uid !== app.account?.userId) throw new Error('Sign in to create a garden.');
        const space = await createSpace(supabase, uid, name);
        if (open && uid === currentUser) await openGarden(uid, space);
    };
    const updateGardenLabel = (uid: string, id: string, name: string) => {
        if (currentUser !== uid || (shared?.id ?? ownId) !== id) return;
        if (shared) {
            shared = { ...shared, name };
            writeJson(activeKey(uid), shared);
        }
        pill.setLabel(name);
    };
    const accountMenu = async (): Promise<MenuItem[]> => {
        const uid = currentUser;
        const itemCount = shownItems(app.settings).length;
        const itemsMenu = EXTRAS && offeredItems().length > 0 ? [{
            label: 'Items',
            sub: itemCount ? itemCount + ' placed' : undefined,
            onClick: () => new ItemsModal(app).open(),
        }] : [];
        // The practice garden, display settings and About are available before
        // sign-in. auth.ts puts Sign in first.
        // Tags stay while the garden has them, so hidden plants can come back.
        // Export or import is among the rest, so the guide and the about page
        // say a backup on the website comes with signing in; a new account
        // starts with this browser's garden (the seed in openGarden above).
        const appearance = !appearanceInSettings && options.openAppearance ? [{ label: 'Appearance', onClick: options.openAppearance }] : [];
        if (!uid && routes) {
            return [
                ...(tour ? [] : [practice]),
                ...(EXTRAS && privateReady(app) ? reflectionMenu(app) : []),
                ...itemsMenu,
                ...appearance,
                settingsItem(null),
                help,
                ...tagsMenu(app),
            ];
        }
        const account: SettingsAccount | null = uid ? {
            client: supabase,
            userId: uid,
            onAvatar: (avatar) => {
                pill.setAvatar(avatar);
                people?.updateMe({ avatar });
            },
            onName: (name) => people?.updateMe({ name }),
        } : null;
        const files = { label: 'Export or import', onClick: () => openGardenFiles(app) };
        const profile = account && {
            label: 'My profile',
            onClick: () => {
                if (routes) location.assign(userPath(account.userId));
                else new SettingsModal(account).open();
            },
        };
        const profileItems: MenuItem[] | null = EXTRAS && routes && profile ? [profile, files] : null;
        const common: MenuItem[] = [
            ...(profile ? [profileItems ? { label: 'Profile', group: profileItems } : profile] : []),
            ...(embedded && uid ? [{ label: 'Sync now', onClick: syncNow }] : []),
            ...(EXTRAS && privateReady(app) ? reflectionMenu(app) : []),
            ...(embedded ? [{ label: 'Tutorial garden', onClick: embedded.tutorial }]
                : !uid && !(EXTRAS && routes) ? [{ label: 'Add tutorial plant', onClick: () => app.addProject(tutorialPlant()) }] : []),
            ...itemsMenu,
            ...(!EXTRAS ? [{
                label: 'Pets',
                sub: 'Off',
                onClick: () => new PetsModal().open(),
            }] : []),
            ...tagsMenu(app),
            ...appearance,
            settingsItem(account),
            ...(profileItems ? [] : [files]),
            help,
        ];
        if (!uid || (embedded && (reconnect || !navigator.onLine)) || !(await sharingAvailable(supabase))) return common;
        const sharing = await Promise.all([
            listSharedGardens(supabase, uid),
            listOwnSpaces(supabase, uid),
            ownGardenId(supabase, uid).catch(() => null),
            listPlantOffers(supabase).catch(() => []),
        ]).catch((error: unknown) => {
            if (!embedded) throw error;
            return null; // Keep Sync now and the tutorial available during an outage.
        });
        if (!sharing) return common;
        const [gardens, spaces, own, offers] = sharing;
        if (own && currentUser === uid) ownId = own.id;

        /** A garden was renamed: when it is the one on screen, the pill (and the remembered garden) say so. */
        const renamed = (id: string, name: string) => updateGardenLabel(uid, id, name);
        // The garden on screen may have been renamed elsewhere since it opened.
        const onScreen = shared ? [...spaces, ...gardens].find(g => g.id === shared?.id) : own;
        if (onScreen) renamed(onScreen.id, onScreen.name);

        // Each garden's own actions sit behind the ⋯ on its row and act on that
        // garden, whichever one is on screen. Only the one on screen needs more
        // than the call itself: the pill shows its name, and a garden that goes
        // away is left for the user's own first.
        const renameItem = (garden: { id: string; name: string }): MenuItem => ({
            label: 'Rename garden',
            onClick: () => new RenameGardenModal(garden.name, async (name) => {
                await renameGarden(supabase, garden.id, name);
                renamed(garden.id, name);
            }).open(),
        });
        const shareOwn = async () => {
            try {
                let row = await ownGardenId(supabase, uid);
                if (!row) {
                    // A fresh account has no row until its first save; the save
                    // writes the garden on screen, so that has to be this one.
                    if (shared) await openGarden(uid, null);
                    await app.saveGardenData();
                    row = await ownGardenId(supabase, uid);
                }
                if (!row) {
                    notify(host, 'Could not share yet. Try again in a moment.');
                    return;
                }
                const garden = row;
                new ShareGardenModal(supabase, garden.id, garden.name, name => renamed(garden.id, name)).open();
            } catch (e) {
                fail(e);
            }
        };
        const deleteItem = (space: { id: string; name: string }): MenuItem => ({
            label: 'Delete garden space',
            danger: true,
            onClick: () => new GardenQuestionModal(
                `Delete ${space.name}?`,
                'Its plants go too, for everyone who shares it.',
                'Delete',
                async () => {
                    try {
                        // Leave it first, so nothing saves into a row that is going away.
                        if (shared?.id === space.id) await openGarden(uid, null);
                        await deleteSpace(supabase, space.id);
                        notify(host, `Deleted ${space.name}.`);
                    } catch (e) {
                        fail(e);
                    }
                },
            ).open(),
        });
        const leaveItem = (garden: { id: string; name: string }): MenuItem => ({
            label: 'Leave garden',
            danger: true,
            onClick: () => new GardenQuestionModal(`Leave ${garden.name}?`, 'You can come back with a new link.', 'Leave', async () => {
                try {
                    await removeMember(supabase, garden.id, uid);
                    notify(host, `Left ${garden.name}.`);
                    if (shared?.id === garden.id) await openGarden(uid, null);
                } catch (e) {
                    fail(e);
                }
            }).open(),
        });

        const heading: MenuItem = {
            label: 'Gardens',
            heading: true,
            button: {
                text: '+',
                label: 'New garden space',
                onClick: () => new NewSpaceModal(async (name) => {
                    try {
                        await newGarden(uid, name);
                    } catch (e) {
                        notify(host, `Could not make the space: ${(e as Error).message}`);
                    }
                }).open(),
            },
        };
        const items: MenuItem[] = [{
            label: 'My garden',
            active: !shared,
            onClick: () => { openGarden(uid, null).catch(fail); },
            // Renaming needs the row a first save makes; sharing makes it itself.
            actions: [...(own ? [renameItem(own)] : []), { label: 'Share garden', onClick: () => void shareOwn() }],
        }];
        for (const s of spaces) {
            items.push({
                label: s.name,
                active: shared?.id === s.id,
                onClick: () => { openGarden(uid, s).catch(fail); },
                actions: [
                    renameItem(s),
                    { label: 'Share garden', onClick: () => new ShareGardenModal(supabase, s.id, s.name, name => renamed(s.id, name)).open() },
                    deleteItem(s),
                ],
            });
        }
        for (const g of gardens) {
            items.push({
                label: g.name,
                sub: `by ${g.ownerName}`,
                active: shared?.id === g.id,
                onClick: () => { openGarden(uid, { id: g.id, name: g.name }).catch(fail); },
                actions: [leaveItem(g)],
            });
        }
        const switcher: MenuItem[] = EXTRAS ? [{
            label: 'Gardens',
            group: [...items, { label: 'New garden space', onClick: heading.button?.onClick }],
        }] : [heading, ...items];
        (profileItems ?? switcher).push({
            label: 'Friends',
            sub: offers.length ? `${offers.length} new` : undefined,
            onClick: () => new FriendsModal(supabase, uid, plantOffered,
                routes ? (id) => location.assign(userPath(id)) : undefined).open(),
        });
        return [...switcher, ...common];
    };
    pill.setMenu(accountMenu);
    if (EXTRAS && routes) app.pipTools = {
        menu: accountMenu,
        newGarden,
        async manage(command, current) {
            const uid = currentUser;
            if (!uid || !(app.store instanceof SupabaseStore)) throw new Error('Sign in to manage gardens.');
            const store = app.store;
            if (!await openGardenRow(uid) && !shared) await app.saveGardenData();
            const active = await openGardenRow(uid);
            if (!active || !current()) throw new Error('Open a synced garden first.');
            const { manageGarden } = await import('./pip-gardens');
            return manageGarden(supabase, app, command, {
                uid, active, current, renamed: (id, name) => updateGardenLabel(uid, id, name),
                leave: () => openGarden(uid, null), refresh: () => store.refresh(),
            });
        },
        gardenName: () => shared?.name ?? (currentUser && pill.el.querySelector('.auth-pill-label')?.textContent || 'My garden'),
        appearance: options.appearanceAction,
        openAppearance: options.openAppearance,
    };

    let askedToSignIn = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        if (embedded?.signal.aborted) return;
        pill.setSession(session);
        const uid = session?.user.id ?? null;
        // An invite is waiting and nobody is signed in: ask once, on the first answer.
        if (!uid && !askedToSignIn && peekPendingJoin()) {
            askedToSignIn = true;
            window.setTimeout(() => pill.signIn('Sign in to open the garden you were invited to.'), 0);
        } else if (!uid && !askedToSignIn && pendingCell) {
            // A notification opened the app, and nobody is signed in here.
            askedToSignIn = true;
            window.setTimeout(() => pill.signIn('Sign in to open that cell.'), 0);
        } else if (!uid && !askedToSignIn && routes) {
            const route = parseRoute(location.pathname);
            if (route.kind === 'garden' && route.id !== 'local') {
                askedToSignIn = true;
                window.setTimeout(() => pill.signIn('Sign in to open this garden.'), 0);
            } else if (route.kind === 'home') showGardenAddress('local', 'replace');
        }
        if (uid === currentUser) return; // token refresh, same user
        if (EXTRAS) app.preparePrivateUser(uid);
        currentUser = uid;
        reconnect = null;
        offline = null;
        // Supabase asks that other client calls run outside this callback.
        window.setTimeout(() => {
            if (currentUser !== uid || embedded?.signal.aborted) return;
            plants?.stop();
            plants = null;
            center?.stop();
            center = null;
            people = null;
            ownId = null;
            app.account = null;
            showUnread();
            if (uid) {
                const sync = new PlantSync(supabase, uid, app);
                plants = sync;
                // The people on cells: known from the last visit at once, brought up to date below.
                const directory = new People(supabase, uid, () => app.view?.refreshAssignees());
                people = directory;
                app.account = makeAccount(uid, directory);
                if (pipOnline) app.askPip = pipRequest(supabase, uid, preloadKnowledge(supabase, uid));
                app.view?.refreshAssignees();
                const inbox = new NotificationCenter(supabase, uid, (n) => notify(host, n.title));
                center = inbox;
                inbox.watch(showUnread);
                const connect = async () => {
                    const joined = await joinPending(uid);
                    const addressed = await gardenAtAddress(uid);
                    if (currentUser !== uid || plants !== sync) return;
                    const remembered = joined ?? (addressed !== undefined ? addressed : readJson<OpenGarden>(activeKey(uid)));
                    const target = remembered?.id ? remembered : null;
                    try {
                        await openGarden(uid, target, 'replace');
                    } catch (error) {
                        // Only the signed-in user's own mirror is eligible. A cached
                        // shared garden cannot establish that the account still has access.
                        if (!embedded || target || currentUser !== uid || plants !== sync) throw error;
                        const cached = offline ?? new LocalStore(`${LOCAL_KEY}/user/${uid}`, undefined, true);
                        if (!await cached.load() || currentUser !== uid || plants !== sync) throw error;
                        offline = cached;
                        await app.useStore(cached, { reconcile: false });
                        if (currentUser !== uid || plants !== sync) return;
                        pill.setLabel('Offline garden');
                        pill.setSyncState('error');
                        notify(host, 'Showing your saved garden. Changes will sync when you reconnect.');
                        throw error;
                    }
                    if (currentUser !== uid || plants !== sync) return;
                    offline = null;
                    sync.start();
                    await joinPendingPlant(uid, sync);
                    if (currentUser !== uid || plants !== sync) return;
                    reconnect = null;
                    if (notionNotice) {
                        openPip(app, undefined, false, undefined, notionNotice);
                        notionNotice = null;
                    }
                    getProfile(supabase, uid).then((p) => pill.setAvatar(p.avatar)).catch(() => {});
                    void directory.refresh();
                    void inbox.start();
                    void syncPush(supabase, uid).catch(() => {});
                    if (pendingCell) {
                        const target = pendingCell;
                        pendingCell = null;
                        await openCell(target);
                    }
                    const offers = await listPlantOffers(supabase).catch(() => []);
                    if (offers.length === 1) notify(host, `${offers[0].fromName} sent you ${offers[0].seed}. Open Friends to plant it.`);
                    else if (offers.length > 1) notify(host, `${offers.length} plants are waiting for you in Friends.`);
                };
                const initial = connect().catch((error: unknown) => {
                    if (currentUser !== uid || plants !== sync || offline) return;
                    if (!embedded) fail(error);
                    else {
                        pill.setSyncState('error');
                        notify(host, 'Could not open the online garden. Choose Sync now to retry.');
                    }
                });
                if (embedded) {
                    reconnect = connect;
                    syncing = initial;
                }
                void initial.finally(() => {
                    if (syncing === initial) syncing = null;
                });
            } else {
                shared = null;
                pill.setLabel(null);
                pill.setAvatar(null);
                showGardenAddress('local', 'replace');
                // Sign-out: show the anonymous garden again, never write the account's data into it.
                app.useStore(anonymous, { reconcile: false }).catch(fail);
            }
        }, 0);
    });

    embedded?.signal.addEventListener('abort', () => {
        currentUser = null;
        subscription.unsubscribe();
        plants?.stop();
        plants = null;
        center?.stop();
        center = null;
        bell.show(null);
        pill.closeSignIn();
        app.onSyncState = null;
        app.onGone = null;
    }, { once: true });

    return app;
}

/**
 * The garden's tags in the pill menu, ticked where their plants are shown: a
 * tap hides or shows every plant with that tag, on this device. Absent while
 * no plant has a tag; a plant's own menu gives it tags.
 */
function tagsMenu(app: GardenApp): MenuItem[] {
    const tags = gardenTags(app.gardenData);
    if (tags.length === 0 && !app.soloTag) return [];
    const hiddenCount = () => tags.filter(tag => app.hiddenTags.has(tagKey(tag))).length;
    const sub = () => (hiddenCount() ? `${hiddenCount()} hidden` : 'All shown');
    return [{
        label: 'Tags',
        sub: app.soloTag ? 'Solo · ' + app.soloTag : sub(),
        panel: (panel, menu) => {
            if (app.soloTag) {
                const exit = menuRow(panel, { label: 'Exit solo', sub: app.soloTag });
                exit.onclick = () => { app.setSoloTag(''); menu.close(); };
                return;
            }
            for (const tag of tags) {
                const row = menuRow(panel, { label: tag, active: !app.hiddenTags.has(tagKey(tag)) });
                row.dataset.tag = tag;
                row.onclick = (event) => {
                    event.stopPropagation();
                    const shown = !app.hiddenTags.has(tagKey(tag));
                    app.setTagHidden(tag, shown);
                    row.toggleClass('is-active', !shown);
                    if (shown) row.removeAttribute('aria-current');
                    else row.setAttribute('aria-current', 'true');
                    const check = row.querySelector('.garden-menu-check');
                    if (check) check.textContent = shown ? '' : '✓';
                    menu.setSub(sub());
                };
                const solo = menuRow(panel, { label: 'Solo', sub: tag });
                solo.setAttribute('aria-label', 'Solo ' + tag);
                solo.onclick = () => { app.setSoloTag(tag); menu.close(); };
            }
        },
    }];
}
