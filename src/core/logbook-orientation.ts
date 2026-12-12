import type { GardenApp } from './app';
import { openCollection } from './logbook';
import { isIos } from './notify-core';
import { privateReady } from './private-garden';

/** An actual rotation is the gesture. Viewport size also changes for the
 * keyboard, Split View, browser controls and resizing a window on iPad. */
export function installLogbookOrientation(app: GardenApp) {
    const nav: Navigator = navigator;
    if (!isIos(nav.userAgent, nav.maxTouchPoints)) return;
    const orientation = window.screen.orientation;
    const modern = () => orientation?.type?.startsWith('landscape');
    // Older versions of Safari only provide a rotation angle on the window.
    const safari: { readonly orientation?: number } = window;
    const legacy = () => typeof safari.orientation === 'number' ? Math.abs(safari.orientation) % 180 === 90 : undefined;
    let landscape = modern() ?? legacy();
    let dismiss: (() => void) | undefined;

    function rotate(next: boolean | undefined) {
        if (!app.view?.contentEl.isConnected) return cleanup();
        if (next === undefined || next === landscape) return;
        // Consume a rotation even when blocked. A second event from WebKit
        // must not reopen a dismissed book or wait for an editor to close.
        landscape = next;
        if (!next) {
            dismiss?.();
            dismiss = undefined;
            return;
        }
        if (document.hidden || !privateReady(app)) return;
        if (document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
        if (document.querySelector('.garden-context-menu, .is-editing, .is-drawing, .is-dragging, .sortable-chosen')) return;
        const layers = document.querySelectorAll('.modal-container, dialog[open], [role="dialog"]');
        const top = layers[layers.length - 1];
        if (top) {
            if (top.matches('.garden-logbook.is-reading')) top.dispatchEvent(new Event('logbook-landscape'));
            return;
        }
        dismiss = openCollection(app);
    }

    const onModern = () => rotate(modern());
    const onLegacy = () => rotate(legacy() ?? modern());
    const onPageHide = (event: PageTransitionEvent) => {
        if (!event.persisted) cleanup();
    };
    function cleanup() {
        orientation?.removeEventListener('change', onModern);
        window.removeEventListener('orientationchange', onLegacy);
        window.removeEventListener('pagehide', onPageHide);
        dismiss = undefined;
    }
    orientation?.addEventListener('change', onModern);
    window.addEventListener('orientationchange', onLegacy);
    window.addEventListener('pagehide', onPageHide);
}
