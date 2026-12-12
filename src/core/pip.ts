import './pip.css';
import './shim';
import { journalFrom, journalLines, keepLine, type JournalEntry } from './pip-journal';
import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import type { ProjectData } from './model';
import { PrivateModal, readPrivate, writePrivate } from './private-garden';
import { openLogbook, openReview } from './reflections';

const journalKey = (project: ProjectData) => 'journal/' + project.id;
const frames = import.meta.glob<string>('../assets/reflections/{listen,recall}-*.png', {
    eager: true, import: 'default', query: '?url',
});
const entries = (app: GardenApp, project: ProjectData) => journalFrom(readPrivate(app, journalKey(project), []));
const dateLabel = (date: string) => new Date(date).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
});

export function keptLine(app: GardenApp, project: ProjectData): string {
    return entries(app, project).find(note => note.close)?.close ?? '';
}

/** Present only while this garden's crow is on screen. */
export const visits = new WeakMap<GardenApp, { dismiss(): void; flyHome(): void }>();

export function openPip(app: GardenApp, project?: ProjectData) {
    if (!EXTRAS) return;
    visits.get(app)?.dismiss();
    new PipJournal(app, project).open();
}

function action(row: HTMLElement, text: string, click: () => void, primary = false) {
    const button = row.createEl('button', { type: 'button', text, cls: primary ? 'mod-cta' : '' });
    button.onclick = click;
    return button;
}

function check(parent: HTMLElement, text: string, checked: boolean) {
    const label = parent.createEl('label', { cls: 'pip-check' });
    const box = label.createEl('input', { type: 'checkbox' });
    box.checked = checked;
    label.createSpan({ text });
    return box;
}

/** A multiline note can give Pip any one of its lines. The rest stays in the journal. */
function chooseLine(parent: HTMLElement, text: string) {
    const lines = journalLines(text);
    if (lines.length < 2) return () => lines[0];
    const select = parent.createEl('select', { attr: { 'aria-label': 'Line to keep close' } });
    for (const line of lines) select.createEl('option', { text: line, attr: { value: line } });
    return () => select.value;
}

class PipJournal extends PrivateModal {
    private status!: HTMLElement;
    private image!: HTMLImageElement;
    private timer?: number;

    constructor(private readonly garden: GardenApp, private readonly start?: ProjectData) {
        super(garden);
    }

    private play(name: 'listen' | 'recall') {
        window.clearTimeout(this.timer);
        const urls = Object.keys(frames).filter(key => key.includes('/' + name + '-')).sort().map(key => frames[key]);
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const step = (i: number) => {
            this.image.src = urls[i];
            if (i + 1 < urls.length) this.timer = window.setTimeout(() => step(i + 1), 180);
        };
        step(reduced ? urls.length - 1 : 0);
    }

    close() {
        window.clearTimeout(this.timer);
        super.close();
    }

    onOpen() {
        const app = this.garden;
        this.modalEl.addClass('pip-journal');
        this.modalEl.setAttribute('aria-label', 'Private journal');
        const head = this.contentEl.createDiv('pip-heading');
        this.image = head.createEl('img', { attr: { alt: '' } });
        const heading = head.createDiv();
        heading.createSpan({ text: 'Saved on this device only' });
        heading.createEl('h2', { text: 'Private journal' });
        const projects = app.visibleProjects.slice();
        if (this.start && !projects.some(p => p.id === this.start?.id)) projects.unshift(this.start);
        if (!projects.length) {
            this.play('listen');
            this.contentEl.createEl('p', { text: 'Plant a seed or open a project from your archive to start writing.' });
            return;
        }
        const select = this.contentEl.createEl('select', { attr: { 'aria-label': 'Journal project' } });
        for (const p of projects) select.createEl('option', { text: p.name || p.seed, attr: { value: p.id } });
        if (this.start) select.value = this.start.id;
        const body = this.contentEl.createDiv();
        const show = () => {
            body.empty();
            const project = projects.find(p => p.id === select.value);
            if (project) this.showProject(body, project, select);
        };
        select.onchange = show;
        show();
        select.focus({ preventScroll: true });
    }

    private save(key: string, value: unknown): boolean {
        const saved = this.containerEl.isConnected && writePrivate(this.garden, key, value);
        this.status.setText(saved ? '' : 'Could not save on this device. Check your available storage and try again.');
        if (!saved) this.status.scrollIntoView({ block: 'nearest' });
        return saved;
    }

    private showProject(body: HTMLElement, project: ProjectData, select: HTMLSelectElement) {
        const app = this.garden;
        const recall = body.createDiv('pip-recall');
        const composer = body.createDiv();
        this.status = body.createDiv({ cls: 'pip-status', attr: { role: 'status' } });
        const links = body.createDiv('setting-item-control pip-links');
        const review = action(links, 'Review', () => { this.close(); openReview(app, project); });
        review.hidden = app.isArchived(project) || !!app.focusId;
        const logbook = action(links, 'Logbook', () => { this.close(); openLogbook(app, project); });
        const history = body.createDiv('pip-history');
        const refresh = () => {
            const journal = entries(app, project);
            recall.empty();
            const kept = journal.find(note => note.close);
            const words = kept?.close || project.roots.find(root => root.content.trim())?.content || project.description;
            this.play(words ? 'recall' : 'listen');
            if (words) {
                recall.createSpan({ text: kept ? 'Kept close · ' + dateLabel(kept.date) : 'Why I started' });
                recall.createEl('blockquote', { text: words });
            }
            this.showHistory(history, project, journal, refresh);
        };
        refresh();

        const draft = composer.createDiv('pip-draft');
        const prompt = draft.createEl('p', { text: 'What do you want to remember?' });
        prompt.hidden = true;
        const area = draft.createDiv('setting-item-control').createEl('textarea', {
            attr: { 'aria-label': 'Private note', placeholder: 'Write a note…', rows: '4', autocomplete: 'off' },
        });
        const actions = draft.createDiv('setting-item-control');
        const listen = (question: boolean) => {
            this.play('listen');
            prompt.hidden = !question;
            ask.setAttribute('aria-pressed', String(question));
            quiet.setAttribute('aria-pressed', String(!question));
            area.focus();
        };
        const ask = action(actions, 'Ask Pip', () => listen(true));
        const quiet = action(actions, 'Just listen', () => listen(false));
        action(actions, 'Keep working', () => {
            writePrivate(app, 'pip-day', new Date().toDateString());
            this.close();
            visits.get(app)?.flyHome();
        });
        const preview = composer.createDiv('pip-preview');
        preview.hidden = true;
        const edit = () => {
            draft.hidden = false;
            preview.hidden = true;
            links.hidden = false;
            preview.empty();
        };
        const lock = () => {
            const writing = !!area.value.trim();
            select.disabled = review.disabled = logbook.disabled = writing;
            previewButton.disabled = !writing;
        };
        const previewButton = action(links, 'Preview', () => {
            const text = area.value.trim();
            if (!text) return;
            draft.hidden = true;
            links.hidden = true;
            preview.hidden = false;
            preview.createEl('h3', { text: 'New entry' });
            preview.createEl('blockquote', { text });
            const keep = check(preview, 'Keep close', false);
            const picker = preview.createDiv();
            picker.hidden = true;
            const line = chooseLine(picker, text);
            keep.onchange = () => { picker.hidden = !keep.checked; };
            const row = preview.createDiv('setting-item-control');
            action(row, 'Edit', () => { edit(); area.focus(); });
            action(row, 'Save entry', () => {
                const note = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), date: new Date().toISOString(), text };
                const updated = [note, ...entries(app, project)];
                if (!this.save(journalKey(project), keep.checked ? keepLine(updated, note.id, line()) : updated)) return;
                area.value = '';
                lock();
                edit();
                refresh();
                this.status.setText('Entry saved.');
                select.focus({ preventScroll: true });
            }, true);
            keep.focus();
        }, true);
        area.oninput = lock;
        lock();
        const hints = check(body, 'Let Pip leave a pebble at most once a day', readPrivate(app, 'pip-hints', true));
        hints.onchange = () => {
            if (!this.save('pip-hints', hints.checked)) hints.checked = !hints.checked;
        };
        if (!app.settings.petCrow) body.createEl('p', { text: 'Pip can visit when you turn her on in the pets menu.' });
    }

    private showHistory(host: HTMLElement, project: ProjectData, journal: JournalEntry[], refresh: () => void) {
        host.empty();
        if (!journal.length) return;
        host.createEl('h3', { text: 'Your entries' });
        const update = (next: JournalEntry[]) => {
            if (this.save(journalKey(project), next)) refresh();
        };
        for (const note of journal) {
            const row = host.createEl('article');
            row.createEl('time', {
                text: dateLabel(note.date) + (note.close ? ' · Kept close' : ''), attr: { datetime: note.date },
            });
            row.createEl('blockquote', { text: note.text });
            const buttons = row.createDiv('setting-item-control');
            const live = () => entries(this.garden, project);
            action(buttons, note.close ? 'Release line' : 'Keep close', () => {
                if (note.close) return update(keepLine(live(), note.id, ''));
                const lines = journalLines(note.text);
                if (lines.length === 1) return update(keepLine(live(), note.id, lines[0]));
                buttons.empty();
                const line = chooseLine(buttons, note.text);
                action(buttons, 'Cancel', refresh);
                action(buttons, 'Keep close', () => update(keepLine(live(), note.id, line())), true);
            });
            action(buttons, 'Delete', () => {
                buttons.empty();
                buttons.createSpan({ text: 'Delete this entry?' });
                action(buttons, 'Cancel', refresh);
                action(buttons, 'Delete entry', () => update(live().filter(entry => entry.id !== note.id)));
            });
        }
    }
}
