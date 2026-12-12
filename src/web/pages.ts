/** Small web pages around the garden. Ordinary links also work on reload and offline. */
import { GardenApp } from '../core/app';
import { AssetManager } from '../core/assets';
import { AuthPill } from '../core/auth';
import { avatarEl } from '../core/avatar';
import { helpItem } from '../core/support';
import { openMenu } from '../core/menu';
import { gardenPath } from '../core/routes';
import { applyScene } from '../core/scene';
import { SettingsModal } from '../core/settings';
import { getProfile, listFriends, type ProfileDetails, profileWebsite } from '../core/sharing';
import { LOCAL_KEY, LocalStore } from '../core/store';
import { createSupabase } from '../core/supabase';
import { installTouchAdapter } from '../core/touch';
import { tutorialGarden } from '../core/tutorial';
import { BoardToggleButton } from '../core/transfer';
import { EXTRAS } from '../core/extras';
import { exampleGarden, GARDEN_EXAMPLES } from '../core/example-gardens';
import { forgetDevice } from '../core/web-push';

function link(host: HTMLElement, text: string, href: string) {
    return host.createEl('a', { text, attr: { href } });
}

function page(host: HTMLElement, title: string): HTMLElement {
    document.title = `${title} · cells.garden`;
    host.addClass('site-page');
    const content = host.createEl('main', { cls: 'site-content' });
    const nav = content.createEl('nav', { attr: { 'aria-label': 'Main navigation' } });
    link(nav, 'My garden', '/');
    link(nav, 'Tutorial', '/tutorial');
    link(nav, 'Examples', '/examples');
    link(nav, 'About', '/about/');
    content.createEl('h1', { text: title });
    return content;
}

export function missingPage(host: HTMLElement) {
    const content = page(host, 'This page is not here');
    content.createEl('p', { text: 'Check the address, or return to your garden. If this was an invitation, ask for a new link.' });
    link(content, 'Open my garden →', '/').addClass('site-action');
}

export async function tutorialPage(host: HTMLElement) {
    if (EXTRAS) {
        const client = createSupabase();
        if (client) {
            const { data: { session } } = await client.auth.getSession();
            if (!session?.user.id || session.user.is_anonymous) return location.replace('/?tour');
        }
    }
    document.title = 'Tutorial garden · cells.garden';
    applyScene();
    const store = new LocalStore(`${LOCAL_KEY}/tutorial`, tutorialGarden);
    const app = new GardenApp(store);
    await app.mount(host);
    window.garden = app;
    installTouchAdapter(host);
    new BoardToggleButton(host);
    // The tutorial starts with its instructions visible, without changing the saved preference.
    document.documentElement.dataset.board = 'shown';
    const toggle = host.querySelector('.garden-board-toggle');
    toggle?.setAttribute('aria-label', 'Hide the board');
    toggle?.setAttribute('title', 'Hide the board');
    toggle?.classList.add('is-active');
    const menu = host.createEl('button', { cls: 'auth-pill', text: 'Tutorial garden', attr: { type: 'button' } });
    menu.addEventListener('click', () => openMenu([
        { label: 'Practice here. Changes stay on this device.', heading: true },
        { label: 'My garden', onClick: () => location.assign('/') },
        { label: 'Example gardens', onClick: () => location.assign('/examples') },
        EXTRAS ? helpItem(() => location.assign('/about/'), [['Garden tour', () => location.assign('/?tour')]])
            : { label: 'About cells.garden', onClick: () => location.assign('/about/') },
    ], menu));
}

export async function examplesPage(host: HTMLElement) {
    const selected = new URLSearchParams(location.search).get('example');
    const example = GARDEN_EXAMPLES.find(item => item.id === selected) ?? GARDEN_EXAMPLES[0];
    document.title = `${example.name} · Example gardens · cells.garden`;
    applyScene();
    const assets = new AssetManager();
    const store = new LocalStore(`${LOCAL_KEY}/examples/${example.id}`, () => {
        const garden = exampleGarden(example.id);
        for (const plant of garden.projects) {
            for (const layer of ['stem', 'flowers', 'roots', 'minerals'] as const) {
                for (const cell of plant[layer]) {
                    const spriteId = `${plant.plantType}_${cell.id.slice(plant.id.length + 1)}`;
                    cell.imagePath = assets.ownSprite(spriteId, layer, plant.plantType) ?? undefined;
                }
            }
        }
        return garden;
    });
    const app = new GardenApp(store);
    await app.mount(host);
    window.garden = app;
    installTouchAdapter(host);
    new BoardToggleButton(host, false);
    await new Promise<void>(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    app.view?.fitGarden();
    const menu = host.createEl('button', { cls: 'auth-pill', text: `Example · ${example.name}`, attr: { type: 'button' } });
    menu.addEventListener('click', () => openMenu([
        { label: example.detail, heading: true },
        { label: `${app.gardenData.length} ${app.gardenData.length === 1 ? 'plant' : 'plants'} · ${app.gardenData.reduce((total, plant) =>
            total + plant.stem.length + plant.flowers.length + plant.roots.length + plant.minerals.length, 0)} entries`, heading: true },
        { label: 'Fictional histories. Edits stay on this device.', heading: true },
        ...GARDEN_EXAMPLES.map(item => ({
            label: item.name, active: item.id === example.id,
            onClick: () => location.assign(`/examples?example=${item.id}`),
        })),
        { label: 'Fit garden', onClick: () => app.view?.fitGarden() },
        { label: 'My garden', onClick: () => location.assign('/') },
        { label: 'Tutorial garden', onClick: () => location.assign('/tutorial') },
    ], menu));
}

export function profilePage(host: HTMLElement, id: string) {
    const content = page(host, 'Gardener');
    const body = content.createDiv({ cls: 'profile', attr: { 'aria-live': 'polite' } });
    const client = createSupabase();
    if (!client) {
        body.createEl('p', { text: 'Profiles need an account. This build works locally.' });
        return;
    }
    const pill = new AuthPill(client, host);
    pill.setLabel('Account');
    let generation = 0;
    let editor: SettingsModal | undefined;
    client.auth.onAuthStateChange((_event, session) => {
        pill.setSession(session);
        // A token refresh should not detach the profile being edited.
        if (session?.user.id === id && editor?.containerEl.isConnected) return;
        if (session?.user.id !== id) {
            editor?.close();
            pill.setAvatar(null);
        }
        const revision = ++generation;
        body.empty();
        pill.beforeSignOut = session ? () => forgetDevice(client, session.user.id) : null;
        if (!session) {
            body.createEl('p', { text: 'Sign in to see your profile and the people you share a garden or plant with.' });
            body.createEl('button', { text: 'Sign in to view profile', attr: { type: 'button' } })
                .addEventListener('click', () => pill.signIn('Sign in to view this profile.'));
            return;
        }
        body.createEl('p', { text: 'Loading profile…' });
        // Database calls must run outside the auth callback.
        window.setTimeout(() => {
            void (async () => {
                const own = session.user.id === id;
                const [person, friends] = await Promise.all([getProfile(client, id), own ? [] : listFriends(client)]);
                const friend = friends.find(f => f.userId === id);
                if (revision !== generation) return;
                body.empty();
                if (!own && !friend) {
                    body.createEl('p', { text: 'This profile is unavailable. Profiles are visible to the people who share a garden or plant with them.' });
                    return;
                }
                const heading = body.createDiv('profile-heading');
                const picture = heading.createSpan('profile-avatar');
                const showPicture = (avatar: string) => {
                    picture.replaceChildren(avatarEl(avatar, 64));
                    if (own && revision === generation) pill.setAvatar(avatar);
                };
                showPicture(person.avatar);
                const name = heading.createEl('h2', { text: person.name || 'Gardener' });
                const details = body.createDiv();
                const showDetails = ({ bio, website }: ProfileDetails) => {
                    details.empty();
                    if (bio) details.createEl('p', { cls: 'profile-bio', text: bio });
                    const href = profileWebsite(website);
                    if (href) details.createEl('a', { cls: 'profile-website', text: href, attr: {
                        href, target: '_blank', rel: 'noopener noreferrer',
                    } });
                };
                if (person.details) showDetails(person.details);
                if (own) {
                    heading.createEl('button', { text: 'Edit profile', attr: { type: 'button' } }).addEventListener('click', () => {
                        editor = new SettingsModal({
                            client, userId: id,
                            onName: (value) => name.setText(value || 'Gardener'),
                            onAvatar: showPicture,
                            onDetails: showDetails,
                        });
                        editor.open();
                    });
                } else if (friend) {
                    body.createEl('p', { text: `You share ${friend.gardens} garden(s) and ${friend.plants} plant(s).` });
                }
            })().catch(() => {
                if (revision === generation) body.setText('Could not load this profile. Please try again.');
            });
        }, 0);
    });
}

/** Links for builds without the account menu. */
export function localNavigation(host: HTMLElement, openAppearance: () => void, openChanges?: () => void) {
    const nav = host.createEl('nav', { cls: 'local-navigation', attr: { 'aria-label': 'Garden navigation' } });
    if (EXTRAS) nav.addClass('has-garden-menu');
    link(nav, 'Tutorial', '/tutorial');
    link(nav, 'Examples', '/examples');
    if (!EXTRAS) nav.createEl('button', { type: 'button', text: 'Appearance' }).onclick = openAppearance;
    if (!EXTRAS && openChanges) nav.createEl('button', { type: 'button', text: "What's new" }).onclick = openChanges;
    link(nav, 'About', '/about/');
    if (location.pathname === '/') history.replaceState(null, '', gardenPath('local') + location.search + location.hash);
}
