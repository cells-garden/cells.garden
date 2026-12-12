import type { GardenApp } from './app';
import { journalFrom, journalLines, keepLine, type JournalEntry } from './pip-journal';
import { privateReady, readPrivate, writePrivate } from './private-garden';
import { isComposing } from './ui';
import './logbook-notes.css';

function action(parent: HTMLElement, label: string, run: () => void) {
    const button = parent.createEl('button', { type: 'button', text: label });
    button.onclick = run;
    return button;
}

function check(parent: HTMLElement, label: string) {
    const row = parent.createEl('label');
    const box = row.createEl('input', { type: 'checkbox' });
    row.createSpan({ text: label });
    return box;
}

function lineChoice(parent: HTMLElement, text: string, previous?: string) {
    const lines = journalLines(text);
    if (lines.length < 2) return () => lines[0] ?? '';
    const select = parent.createEl('select', { attr: { 'aria-label': 'Line to keep close' } });
    for (const line of lines) select.createEl('option', { text: line, attr: { value: line } });
    if (previous && lines.includes(previous)) select.value = previous;
    return () => select.value;
}

/** A local disclosure inside the book. Never load a journal just to turn a page. */
export function privateNotes(parent: HTMLElement, app: GardenApp, preferred?: string) {
    const origin = app.store.key;
    const panel = parent.createEl('details', { cls: 'logbook-notes' });
    const summary = panel.createEl('summary', { text: 'Private notes' });
    const current = () => panel.isConnected && app.store.key === origin && privateReady(app);
    panel.onkeydown = event => {
        if (event.key !== 'Escape' || !panel.open || isComposing(event)) return;
        event.preventDefault();
        event.stopPropagation();
        panel.open = false;
        summary.focus();
    };
    panel.ontoggle = () => {
        if (!panel.open || !current()) return;
        if (panel.childElementCount === 1) build();
        panel.querySelector('textarea')?.focus({ preventScroll: true });
    };
    function build() {
        const projects = app.visibleProjects.slice();
        const start = app.gardenData.find(p => p.id === preferred);
        if (start && !projects.some(p => p.id === start.id)) projects.unshift(start);
        const select = projects.length > 1
            ? panel.createEl('select', { attr: { 'aria-label': 'Journal project' } }) : undefined;
        if (select) {
            for (const p of projects) select.createEl('option', { text: p.name || p.seed, attr: { value: p.id } });
            if (start) select.value = start.id;
        } else if (projects.length) panel.createEl('strong', { text: projects[0].name || projects[0].seed });
        panel.createEl('small', { text: 'On this device' });
        const editor = panel.createDiv();
        const status = panel.createDiv({ attr: { role: 'status' } });
        const history = panel.createDiv('logbook-history');
        const clearStatus = () => {
            status.setAttribute('role', 'status');
            status.empty();
        };
        const hints = check(panel, 'Daily pebble hints');
        hints.checked = readPrivate(app, 'pip-hints', true);
        hints.onchange = () => {
            if (!save('pip-hints', hints.checked)) hints.checked = !hints.checked;
        };
        function save(key: string, value: unknown) {
            if (!current()) return false;
            const ok = writePrivate(app, key, value);
            status.setAttribute('role', ok ? 'status' : 'alert');
            status.setText(ok ? (key === 'pip-hints' ? '' : 'Saved.') : 'Could not save. Check device storage and try again.');
            if (!ok) status.scrollIntoView({ block: 'nearest' });
            return ok;
        }
        const show = () => {
            if (!current()) return;
            const id = select?.value ?? projects[0]?.id;
            clearStatus();
            history.empty();
            editor.empty();
            if (!id) {
                editor.createEl('p', { text: 'Open a project to write.' });
                return;
            }
            const key = 'journal/' + id;
            const read = () => journalFrom(readPrivate(app, key, []));
            let notes = read();
            let editing: JournalEntry | undefined;
            const area = editor.createEl('textarea', { attr: {
                'aria-label': 'Private note', rows: '3', placeholder: 'Write a note…', autocomplete: 'off',
            } });
            const picker = editor.createDiv();
            const row = editor.createDiv('logbook-note-actions');
            const keep = check(row, 'Keep close');
            let line: () => string = () => '';
            action(row, 'Cancel', () => { clearStatus(); compose(); });
            const commit = action(row, 'Save', () => {
                const text = area.value.trim();
                if (!text) return;
                const note = editing ? { id: editing.id, date: editing.date, text }
                    : { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), date: new Date().toISOString(), text };
                const next = editing ? notes.map(n => n.id === note.id ? note : n) : [note, ...notes];
                if (update(keep.checked ? keepLine(next, note.id, line()) : next)) compose();
            });
            commit.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
            editor.onkeydown = event => {
                if (event.key !== 'Enter' || event.defaultPrevented || isComposing(event) || event.altKey ||
                    event.shiftKey || event.ctrlKey === event.metaKey) return;
                event.preventDefault();
                if (!event.repeat) commit.click();
            };
            const sync = (previous?: string) => {
                const writing = !!area.value.trim();
                const busy = !!editing || writing;
                panel.toggleClass('has-draft', busy);
                row.hidden = !busy;
                history.hidden = busy;
                if (select) select.disabled = busy;
                commit.disabled = !writing;
                if (!writing) keep.checked = false;
                picker.empty();
                if (keep.checked) line = lineChoice(picker, area.value, previous);
            };
            area.oninput = () => { clearStatus(); sync(line()); };
            keep.onchange = () => sync();
            function compose(note?: JournalEntry) {
                if (note) clearStatus();
                editing = note;
                area.value = note?.text ?? '';
                keep.checked = !!note?.close;
                commit.setText(note ? 'Save changes' : 'Save');
                sync(note?.close);
                area.focus();
            }
            function update(next: JournalEntry[]) {
                if (!current()) return false;
                if (!app.gardenData.some(p => p.id === id) || JSON.stringify(read()) !== JSON.stringify(notes)) {
                    status.setAttribute('role', 'alert');
                    status.setText('Notes changed. Reopen the logbook to refresh.');
                    status.scrollIntoView({ block: 'nearest' });
                    return false;
                }
                if (!save(key, next)) return false;
                notes = next;
                refresh();
                return true;
            }
            function refresh() {
                const index = Array.from(history.children).findIndex(el => el.contains(history.ownerDocument.activeElement));
                history.empty();
                for (const note of notes) {
                    const article = history.createEl('article');
                    const date = new Date(note.date).toLocaleDateString('en-GB', { dateStyle: 'medium' });
                    article.createEl('time', { text: date + (note.close ? ' · Kept close' : ''), attr: { datetime: note.date } });
                    article.createEl('blockquote', { text: note.text });
                    const buttons = article.createDiv('logbook-note-actions');
                    action(buttons, 'Edit', () => compose(note));
                    action(buttons, note.close ? 'Release line' : 'Keep close', () => {
                        if (note.close) return update(keepLine(notes, note.id, ''));
                        const lines = journalLines(note.text);
                        if (lines.length === 1) return update(keepLine(notes, note.id, lines[0]));
                        buttons.empty();
                        const choice = lineChoice(buttons, note.text);
                        action(buttons, 'Cancel', refresh);
                        action(buttons, 'Keep close', () => update(keepLine(notes, note.id, choice())));
                        buttons.querySelector('select')?.focus();
                    });
                    action(buttons, 'Delete', () => {
                        buttons.empty();
                        action(buttons, 'Cancel', refresh).focus();
                        action(buttons, 'Confirm deletion', () => update(notes.filter(item => item.id !== note.id)))
                            .addClass('mod-warning');
                    });
                }
                if (index >= 0) {
                    const item = history.children[Math.min(index, notes.length - 1)];
                    (item?.querySelector('button') ?? area).focus({ preventScroll: true });
                }
            }
            sync();
            refresh();
        };
        if (select) select.onchange = show;
        show();
    }

    return () => {
        if (!current()) return;
        const menu = parent.closest('details');
        if (menu) menu.open = true;
        panel.open = true;
    };
}
