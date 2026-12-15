import { currentDocument } from '../core/host-document';
import '../core/shim';
import './app.css';
import '../core/chrome.css';
import '../core/ui.css';
import '../core/styles.css';

import { registerSW } from 'virtual:pwa-register';
import { bootGarden } from '../core/boot';
import { isIos } from '../core/notify-core';
import { parseRoute } from '../core/routes';
import { localNavigation, missingPage, profilePage, tutorialPage } from './pages';
import { hadGardenBefore, showChangelog } from './changelog';
import { openAppearance, startAppearance } from './appearance';

const doc = currentDocument();
const host = doc.getElementById('app');
if (!host) throw new Error('cells.garden: #app element missing');

// Light mode keeps clouds and fireflies moving near the horizon and skips the star layers.
const nav: Navigator = navigator;
const IOS = isIos(nav.userAgent, nav.maxTouchPoints);
if (IOS) doc.documentElement.dataset.lite = 'true';
if (/iPhone|iPod/.test(nav.userAgent)) {
    const root = doc.documentElement;
    const display = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
    const fitScreen = () => {
        if (!(nav as Navigator & { standalone?: boolean }).standalone && !display.matches) {
            delete root.dataset.standalone;
            root.style.removeProperty('--app-height');
            return;
        }
        root.dataset.standalone = 'iphone';
        // Use the width to detect rotation. The keyboard can make a portrait
        // window shorter than it is wide without rotating the phone.
        const short = Math.min(screen.width, screen.height);
        const long = Math.max(screen.width, screen.height);
        const full = Math.abs(innerWidth - short) <= Math.abs(innerWidth - long) ? long : short;
        // WebKit can update innerHeight before 100vh catches up. Removing
        // this minimum at that point clips one status bar off the bottom.
        root.style.setProperty('--app-height', `${full}px`);
    };
    fitScreen();
    display.addEventListener('change', fitScreen);
    window.addEventListener('load', fitScreen);
    window.addEventListener('resize', fitScreen);
    window.addEventListener('orientationchange', fitScreen);
    window.addEventListener('pageshow', fitScreen);
    window.visualViewport?.addEventListener('resize', fitScreen);
    doc.addEventListener('visibilitychange', () => { if (!doc.hidden) fitScreen(); });
}

/** What went wrong, on screen, with the system version: a screenshot is enough to report it. */
function showProblem(message: string) {
    if (!IOS) return;
    const ios = /OS (\d+)_(\d+)/.exec(nav.userAgent);
    const where = ios ? `iOS ${ios[1]}.${ios[2]}` : 'iOS';
    let bar = doc.querySelector<HTMLElement>('.garden-problem');
    if (!bar) {
        bar = doc.body.createDiv('garden-problem');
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

// Safari zooms the whole page on a pinch whatever the viewport says. Only the
// garden canvas zooms, and it reads the touches itself, so the page gesture goes.
for (const type of ['gesturestart', 'gesturechange']) {
    doc.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

const extensionOAuthHandoff = Boolean(
    (window as Window & { __CELLS_EXTENSION_OAUTH_HANDOFF__?: boolean })
        .__CELLS_EXTENSION_OAUTH_HANDOFF__
);

if (!extensionOAuthHandoff) {
    const route = parseRoute(location.pathname);
    if (route.kind === 'about') location.replace('/about/');
    else if (route.kind === 'tutorial') void tutorialPage(host);
    else if (route.kind === 'user') profilePage(host, route.id);
    else if (route.kind === 'missing') missingPage(host);
    else {
        startAppearance();
        const returning = hadGardenBefore();
        void bootGarden(host, { routes: true, openAppearance }).then((app) => {
            window.garden = app;
            if (!app.accounts) localNavigation(host, openAppearance);
            // After the garden has drawn, so the popup is the only thing moving.
            window.setTimeout(() => showChangelog(returning), 900);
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
                    if (doc.visibilityState === 'visible' && navigator.onLine) void update();
                };
                window.setInterval(check, 15000);
                doc.addEventListener('visibilitychange', check);
            }
        },
        onNeedRefresh() {
            const busy = () => doc.querySelector('.modal-container, .is-editing') !== null;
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
