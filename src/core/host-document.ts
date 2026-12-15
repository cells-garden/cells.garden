/** Dialogs and menus can be opened in an Obsidian pop-out. Standalone
 * clients have just the page that loaded them. Prefer an element's own
 * ownerDocument whenever one is available. */
export function currentDocument(): Document {
    const host: Window & { activeDocument?: Document } = window;
    return host.activeDocument ?? host.document;
}

/** Obsidian moves an existing tab between windows without closing it.
 * Release the old window's listeners before attaching to the next one.
 * Browsers without pop-outs only run the initial binding. */
export function followDocument(host: HTMLElement, bind: (doc: Document, signal: AbortSignal) => void) {
    const element: HTMLElement & { onWindowMigrated?: (listen: () => void) => () => void } = host;
    let lifetime = new AbortController();
    bind(host.ownerDocument, lifetime.signal);
    const stop = element.onWindowMigrated?.(() => {
        lifetime.abort();
        lifetime = new AbortController();
        bind(host.ownerDocument, lifetime.signal);
    });
    return () => {
        stop?.();
        lifetime.abort();
    };
}
