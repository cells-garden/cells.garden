import type { GardenApp } from './app';
import { local } from './local';
import { PrivateModal } from './private-garden';
import { isComposing, type Modal } from './ui';
import './shortcuts.css';

export const modifier = (nav: Navigator = navigator) => /Macintosh|iPhone|iPad|iPod/.test(nav.userAgent) ? '⌘' : 'Ctrl';
const preference = 'cells.garden/single-keys';
export const singleKeys = () => local.get(preference) !== 'off';

export interface QuickAction {
    label: string;
    key?: string;
    detail?: string;
    run(): void;
}

/** All entries are local. Only visible board titles are passed in by the view. */
export class QuickActions extends PrivateModal {
    private readonly abort = new AbortController();

    constructor(app: GardenApp, private commands: QuickAction[], private projects: QuickAction[], private cells: QuickAction[]) {
        super(app);
    }

    close() {
        this.abort.abort();
        super.close();
    }

    onOpen() {
        this.modalEl.addClass('garden-quick');
        this.modalEl.setAttribute('aria-label', 'Quick actions');
        const search = this.contentEl.createEl('input', { type: 'text', attr: {
            role: 'combobox', 'aria-label': 'Quick actions', 'aria-autocomplete': 'list',
            autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go',
            placeholder: 'Find an action, project or cell', 'aria-expanded': 'true', 'aria-controls': 'garden-results',
        } });
        const list = this.contentEl.createDiv({ cls: 'quick-results', attr: { role: 'listbox', id: 'garden-results', 'aria-label': 'Results' } });
        const status = this.contentEl.createSpan({ cls: 'quick-status', attr: { role: 'status' } });
        // Keep the search and results inside the visible area above the iOS keyboard.
        const viewport = window.visualViewport;
        if (viewport) {
            const resize = () => {
                if (viewport.scale !== 1) return;
                this.containerEl.style.height = viewport.height + 'px';
                this.containerEl.style.top = viewport.offsetTop + 'px';
            };
            for (const event of ['resize', 'scroll']) viewport.addEventListener(event, resize, { signal: this.abort.signal });
            resize();
        }

        let active = -1;
        let results: QuickAction[] = [];
        const choose = (index: number, scroll = true) => {
            list.children[active]?.setAttribute('aria-selected', 'false');
            active = index;
            const row = list.children[index];
            if (!row) return search.removeAttribute('aria-activedescendant');
            row.setAttribute('aria-selected', 'true');
            search.setAttribute('aria-activedescendant', row.id);
            if (scroll) row.scrollIntoView({ block: 'nearest' });
        };
        const activate = (index: number) => {
            const action = results[index];
            if (!action || !this.containerEl.isConnected) return;
            this.close();
            action.run();
        };
        const render = () => {
            const query = search.value.toLowerCase().trim();
            const words = query.split(/\s+/);
            if (query) {
                const matches = (action: QuickAction) => {
                    const title = (action.label + ' ' + (action.detail ?? '')).toLowerCase();
                    return words.every(word => title.includes(word));
                };
                const score = (a: QuickAction) => {
                    const name = a.label.toLowerCase();
                    return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3;
                };
                results = [...this.commands, ...this.projects, ...this.cells].filter(matches)
                    .sort((a, b) => score(a) - score(b)).slice(0, 60);
            } else {
                results = [...this.commands.slice(0, 4), ...this.projects.slice(0, 4), ...this.commands.slice(4)];
            }
            list.replaceChildren();
            list.scrollTop = 0;
            const showKeys = singleKeys();
            results.forEach((action, index) => {
                const { label, key, detail } = action;
                const row = list.createDiv({ cls: 'quick-option', attr: {
                    id: 'garden-action-' + index, role: 'option', 'aria-selected': 'false',
                } });
                if (!query && (action === this.projects[0] || action === this.commands[4])) row.addClass('quick-break');
                row.createSpan({ text: label });
                if (detail && (query || !key || detail !== results[index - 1]?.detail)) row.createEl('small', { text: detail });
                if (key && showKeys) row.createEl('kbd', { text: key.replace('Shift ', '⇧ ') });
                row.onmousedown = e => e.preventDefault();
                row.onpointermove = e => {
                    if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) choose(index, false);
                };
                row.onclick = () => activate(index);
            });
            if (!results.length) list.createDiv({ cls: 'quick-empty', text: 'No matches' });
            status.setText(results.length === 1 ? '1 result' : results.length + ' results');
            choose(results.length ? 0 : -1);
        };
        search.oninput = render;
        search.onkeydown = e => {
            if (isComposing(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            const count = results.length;
            if (e.key === 'Enter') {
                e.preventDefault();
                if (!e.repeat) activate(active);
            } else if (count && ['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown'].includes(e.key)) {
                e.preventDefault();
                if (e.key === 'PageUp') choose(0);
                else if (e.key === 'PageDown') choose(count - 1);
                else choose((active + (e.key === 'ArrowDown' ? 1 : -1) + count) % count);
            }
        };
        render();
        search.focus({ preventScroll: true });
    }
}

type Group = [string, [string, string][]];

function keyboard(): Group[] {
    const mod = modifier();
    return [
        ['Garden', [
            ['Quick actions', mod + ' K  or  /'], ['Shortcuts & gestures', '?'], ['Toggle board', 'B'],
            ['Pan view', 'G'], ['Pan without the board', '← ↑ ↓ →'], ['Zoom in, out, fit', '+ − 0'],
            ['Pen, eraser', 'D E'], ['Exit or deselect', 'Esc'],
        ]],
        ['Project', [
            ['Jump to plant', 'J'], ['Project tools', 'T'], ['Choose tool', '← →'], ['Save draft or water', mod + ' Enter'],
            ['Toggle focus', 'Shift F'],
            ['Pip', 'P'], ['Logbook', 'L'], ['Press flower', 'Shift P'],
        ]],
        ['Board', [
            ['New plant', 'N'], ['Flower, stem, root, mineral', 'F S R M'], ['Move between cells', '← ↑ ↓ →'],
            ['First, last in column', 'Home End'], ['Extend in zone', 'Shift ↑ ↓'], ['Select zone', mod + ' A'],
            ['Cell menu', 'Shift F10'], ['Edit or finish', 'Enter'], ['Cancel edit', 'Esc'], ['Duplicate', 'Shift D'],
            ['Copy, cut, paste', mod + ' C X V'], ['Delete selection', 'Delete'],
        ]],
        ['Pip', [
            ['Save note', mod + ' Enter'],
            ['Send message', 'Enter'], ['New line', 'Shift Enter'], ['Pip options', '/'], ['Stop or close', 'Esc'],
        ]],
        ['Logbook', [
            ['Turn page', '← →'], ['Flip through', 'Hold ← or →'], ['First, last', 'Home End'], ['Edit, menu', 'E M'],
            ['Zoom in, out, reset', '+ − 0'], ['Save memory', mod + ' Enter'],
        ]],
        ['Tour & menus', [
            ['Tour steps', '← →'], ['Move through menu', '↑ ↓'], ['Open panel, back', '→ ←'], ['Choose', 'Enter'],
        ]],
    ];
}

const touch: Group[] = [
    ['Garden', [
        ['Move the view', 'Drag'], ['Zoom around a point', 'Pinch'], ['Fit garden', 'Two-finger tap'],
        ['Ask Pip', 'Double-tap Pip'], ['Speak to Pip', 'Hold, release to send'], ['Cancel voice', 'Slide away'],
        ['Plant menu', 'Hold and release'],
    ]],
    ['Board', [
        ['Edit a cell', 'Tap twice'], ['Cell menu', 'Hold and release'],
        ['Select a range', 'Tap both ends together'], ['Toggle selection', 'Two fingers on one cell'],
        ['Move a cell', 'Hold and drag'], ['Resize board', 'Drag divider'],
    ]],
    ['Logbook', [
        ['Collection on iPhone & iPad', 'Turn sideways'], ['Turn page', 'Swipe sideways'],
        ['Flip through', 'Swipe again mid-turn'], ['Note or flower', 'Tap in portrait'],
    ]],
    ['Garden tour', [['Change step', 'Swipe sideways']]],
];

export function drawControls(modal: Modal) {
    modal.modalEl.addClass('garden-controls');
    modal.contentEl.createEl('h2', { text: 'Shortcuts & gestures' });
    const picker = modal.contentEl.createDiv('controls-switch');
    const keys = picker.createEl('button', { type: 'button', text: 'Keyboard' });
    const gestures = picker.createEl('button', { type: 'button', text: 'Touch' });
    const body = modal.contentEl.createDiv({ cls: 'controls-body', attr: { tabindex: '0', role: 'region' } });
    const draw = (onTouch: boolean) => {
        keys.setAttribute('aria-pressed', String(!onTouch));
        gestures.setAttribute('aria-pressed', String(onTouch));
        body.setAttribute('aria-label', onTouch ? 'Touch gestures' : 'Keyboard shortcuts');
        body.replaceChildren();
        for (const [heading, rows] of onTouch ? touch : keyboard()) {
            body.createEl('h3', { text: heading });
            for (const [label, value] of rows) {
                if (value === 'Pinch' && document.documentElement.classList.contains('ios-garden')) continue;
                const row = body.createDiv('controls-line');
                row.createSpan({ text: label });
                row.createEl(onTouch ? 'strong' : 'kbd', { text: value });
            }
        }
        if (!onTouch) {
            const label = body.createEl('label', { cls: 'controls-line' });
            label.createSpan({ text: 'Single-key garden shortcuts' });
            const box = label.createEl('input', { type: 'checkbox' });
            box.checked = singleKeys();
            box.onchange = () => {
                local.set(preference, box.checked ? 'on' : 'off');
                box.checked = singleKeys();
            };
        }
        body.scrollTop = 0;
    };
    keys.onclick = () => draw(false);
    gestures.onclick = () => draw(true);
    picker.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey || isComposing(event)) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const next = event.key === 'ArrowRight' ? gestures : keys;
        next.focus();
        next.click();
    };
    draw(matchMedia('(pointer: coarse)').matches);
    body.focus({ preventScroll: true });
}
