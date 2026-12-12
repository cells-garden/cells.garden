import '../core/shim';
import './app.css';
import '../core/chrome.css';
import '../core/ui.css';
import '../core/styles.css';

import { registerSW } from 'virtual:pwa-register';
import type { SupabaseClient } from '@supabase/supabase-js';
import { bootGarden } from '../core/boot';
import { local } from '../core/local';
import { isIos } from '../core/notify-core';
import { parseRoute } from '../core/routes';
import { examplesPage, localNavigation, missingPage, profilePage, tutorialPage } from './pages';
import { hadGardenBefore, showChangelog } from './changelog';
import { appearanceAction, openAppearance, startAppearance } from './appearance';
import { EXTRAS } from '../core/extras';
import { openTour, tourPending } from './tour';

const host = document.getElementById('app');
if (!host) throw new Error('cells.garden: #app element missing');

// Light mode keeps clouds and fireflies moving near the horizon and skips the star layers.
const nav: Navigator = navigator;
const IOS = isIos(nav.userAgent, nav.maxTouchPoints);
if (IOS) document.documentElement.dataset.lite = 'true';
const installed = (nav as Navigator & { standalone?: boolean }).standalone === true
    || window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const iphone = /iPhone|iPod/.test(nav.userAgent);
if (installed && iphone) {
    const root = document.documentElement;
    root.dataset.standalone = 'iphone';
    const fitScreen = () => {
        // Use the width to detect rotation. The keyboard can make a portrait
        // window shorter than it is wide without rotating the phone.
        const short = Math.min(screen.width, screen.height);
        const long = Math.max(screen.width, screen.height);
        const full = Math.abs(innerWidth - short) <= Math.abs(innerWidth - long) ? long : short;
        if (innerHeight < full) root.style.setProperty('--app-height', `${full}px`);
        else root.style.removeProperty('--app-height');
    };
    fitScreen();
    window.addEventListener('resize', fitScreen);
    window.addEventListener('orientationchange', fitScreen);
    window.addEventListener('pageshow', fitScreen);
    window.visualViewport?.addEventListener('resize', fitScreen);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) fitScreen(); });
}

/** What went wrong, on screen, with the system version: a screenshot is enough to report it. */
function showProblem(message: string) {
    if (!IOS) return;
    const ios = /OS (\d+)_(\d+)/.exec(nav.userAgent);
    const where = ios ? `iOS ${ios[1]}.${ios[2]}` : 'iOS';
    let bar = document.querySelector<HTMLElement>('.garden-problem');
    if (!bar) {
        bar = document.body.createDiv('garden-problem');
        bar.onclick = () => bar?.remove();
    }
    bar.textContent = `Something went wrong: ${message} (${where}). Tap to hide.`;
}
window.addEventListener('error', (event) => {
    // Browsers redact some script errors to this message, with no source or exception.
    if (!event.error && !event.filename && /^Script error\.?$/i.test(event.message)) return;
    const message = event.error instanceof Error ? event.error.message : event.message;
    if (message || event.error) showProblem(message || String(event.error));
});
window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as { message?: string } | undefined;
    // Network hiccups to the backend are handled by the app; only real faults show.
    const text = reason?.message ?? String(e.reason);
    if (!/fetch|network|load failed/i.test(text)) showProblem(text);
});

const extensionOAuthHandoff = Boolean(
    (window as Window & { __CELLS_EXTENSION_OAUTH_HANDOFF__?: boolean })
        .__CELLS_EXTENSION_OAUTH_HANDOFF__
);
const route = extensionOAuthHandoff ? undefined : parseRoute(location.pathname);
const iosGarden = EXTRAS && IOS && !!route && ['home', 'garden', 'invite'].includes(route.kind);

// Keep the initial fixed-scale viewport throughout the iOS garden, including
// dialogs outside #app. Safari can still start a pinch in a nested scroller.
if (iosGarden) {
    document.documentElement.classList.add('ios-garden');
    if (iphone) document.documentElement.classList.add('iphone-garden');
    // Board selection stops propagation. Cancel only the browser's default,
    // leaving the contacts for selection, drawing and the garden camera.
    document.addEventListener('touchmove', event => {
        if (event.cancelable && event.touches.length > 1) event.preventDefault();
    }, { capture: true, passive: false });
} else if (EXTRAS) {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
    if (viewport) viewport.content = 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content';
    document.documentElement.classList.add('native-page-zoom');
}
for (const type of ['gesturestart', 'gesturechange']) {
    document.addEventListener(type, (e) => {
        if (!EXTRAS || iosGarden || (e.target instanceof Element && e.target.closest('.garden-canvas-viewport, .logbook-stage.has-mesh'))) {
            e.preventDefault();
        }
    }, { capture: iosGarden, passive: false });
}

if (route) {
    if (route.kind === 'about') location.replace('/about/');
    else if (route.kind === 'tutorial') void tutorialPage(host);
    else if (route.kind === 'examples') void examplesPage(host);
    else if (route.kind === 'user') profilePage(host, route.id);
    else if (route.kind === 'missing') missingPage(host);
    else {
        startAppearance();
        const returning = hadGardenBefore();
        // Decide before boot consumes notification, invitation and sign-in links.
        const url = new URL(location.href);
        const pending = EXTRAS && local.get(tourPending) === '1';
        const home = route.kind === 'home';
        const tour = EXTRAS && (home || (pending && route.kind === 'garden' && route.id === 'local')) && !url.hash &&
            (!returning || pending || url.searchParams.has('tour')) &&
            Array.from(url.searchParams.keys()).every(key => key === 'tour' || key === 'snow' ||
                (key === 'code' && (pending || url.searchParams.has('tour'))));
        if (tour && url.searchParams.has('tour')) {
            url.searchParams.delete('tour');
            history.replaceState(history.state, '', url);
        }
        let client: SupabaseClient | null = null;
        void bootGarden(host, {
            routes: true, openAppearance, appearanceAction,
            onClient: value => { client = value; },
            openTour: EXTRAS ? app => openTour(app, client) : undefined,
        }).then((app) => {
            window.garden = app;
            if (!app.accounts) localNavigation(host, openAppearance);
            if (tour && app.view) {
                openTour(app, client, !returning || pending);
                // Remember this first build even if the gardener skips and reloads immediately.
                if (!returning) showChangelog(false);
            } else {
                window.setTimeout(() => showChangelog(returning), 900);
            }
        });
    }

    const updateServiceWorker = registerSW({
        immediate: true,
        // Safari/PWA can otherwise keep an older worker for a surprisingly long
        // time. Explicitly ask for an update on every app boot.
        onRegisteredSW(_swUrl, registration) {
            if (!registration) return;
            const update = () => registration.update().catch(error => console.warn('Service worker update check failed.', error));
            void update();
            if (location.hostname === 'dev.cells.garden') {
                const check = () => {
                    if (document.visibilityState === 'visible' && navigator.onLine) void update();
                };
                window.setInterval(check, 15000);
                document.addEventListener('visibilitychange', check);
            }
        },
        onNeedRefresh() {
            const busy = () => document.querySelector('.modal-container, .is-editing') !== null;
            const apply = () => {
                if (busy()) {
                    window.setTimeout(apply, 1200);
                    return;
                }
                void updateServiceWorker(true);
            };
            apply();
        },
    });
}
