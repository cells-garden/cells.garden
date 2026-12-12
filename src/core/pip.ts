import './pip.css';
import './shim';
import { pipChat } from './pip-chat';
import { journalFrom, journalLines, keepLine, type JournalEntry } from './pip-journal';
import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import type { ProjectData } from './model';
import { PrivateModal, readPrivate, writePrivate } from './private-garden';
import { openLogbook, openReview, reflectionKey } from './reflections';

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

function enterShortcut(button: HTMLButtonElement, switchMode = false) {
    const key = switchMode ? 'Shift+Enter' : 'Enter';
    button.setAttribute('aria-keyshortcuts', 'Control+' + key + ' Meta+' + key);
    button.title = (switchMode ? 'Switch writing mode' : button.textContent) + ' (Ctrl/⌘+' + key + ')';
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
    private title!: HTMLElement;
    private subtitle!: HTMLElement;
    private chat?: ReturnType<typeof pipChat>;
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
        this.chat?.dispose();
        this.chat = undefined;
        window.clearTimeout(this.timer);
        super.close();
    }

    private heading(online: boolean) {
        const title = online ? 'Pip · Online' : 'Private journal';
        this.modalEl.setAttribute('aria-label', title);
        this.title.setText(title);
        this.subtitle.setText(online ? 'Sends recent chat. Your journal stays here.' : 'On this device only');
    }

    onOpen() {
        const app = this.garden;
        this.modalEl.addClass('pip-journal');
        const head = this.contentEl.createDiv('pip-heading');
        this.image = head.createEl('img', { attr: { alt: '' } });
        const heading = head.createDiv();
        this.title = heading.createEl('h2');
        this.subtitle = heading.createSpan();
        this.heading(false);
        const projects = app.visibleProjects.slice();
        if (this.start && !projects.some(p => p.id === this.start?.id)) projects.unshift(this.start);
        if (!projects.length) {
            this.play('listen');
            this.contentEl.createEl('p', { text: 'Plant a seed or open an archived project to write.' });
            return;
        }
        const select = this.contentEl.createEl('select', { attr: { 'aria-label': 'Journal project' } });
        for (const p of projects) select.createEl('option', { text: p.name || p.seed, attr: { value: p.id } });
        if (this.start) select.value = this.start.id;
        const body = this.contentEl.createDiv();
        const show = () => {
            const online = this.chat?.visible;
            this.chat?.dispose();
            this.chat = undefined;
            this.heading(false);
            body.empty();
            const project = projects.find(p => p.id === select.value);
            if (project) this.showProject(body, project, select, online);
        };
        select.onchange = show;
        show();
        select.focus({ preventScroll: true });
    }

    private save(key: string, value: unknown): boolean {
        const saved = this.containerEl.isConnected && writePrivate(this.garden, key, value);
        this.status.setText(saved ? '' : 'Could not save. Check device storage and try again.');
        if (!saved) this.status.scrollIntoView({ block: 'nearest' });
        return saved;
    }

    private showProject(body: HTMLElement, project: ProjectData, select: HTMLSelectElement, online = false) {
        const app = this.garden;
        const recall = body.createDiv('pip-recall');
        const composer = body.createDiv();
        this.status = body.createDiv({ cls: 'pip-status', attr: { role: 'status' } });
        const saved = body.createDiv('setting-item-control pip-saved');
        saved.hidden = true;
        const footer = body.createDiv('pip-footer');
        const extras = footer.createDiv('pip-extras');
        const past = extras.createEl('details');
        const count = past.createEl('summary');
        const history = past.createDiv('pip-history');
        const more = extras.createEl('details');
        more.createEl('summary', { text: 'More', attr: { 'aria-label': 'More' } });
        const links = more.createDiv('setting-item-control');
        const review = action(links, 'Review', () => { this.close(); openReview(app, project); });
        review.hidden = app.isArchived(project) || !!app.focusId;
        action(links, 'Logbook', () => { this.close(); openLogbook(app, project); });
        const refresh = () => {
            const journal = entries(app, project);
            past.hidden = !journal.length;
            count.setText('Entries (' + journal.length + ')');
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
        const modes = draft.createDiv({ cls: 'setting-item-control pip-modes', attr: { role: 'group', 'aria-label': 'Writing mode' } });
        const local = draft.createDiv();
        const prompt = local.createDiv({ attr: { role: 'status' } });
        prompt.createEl('p', { text: 'What do you want to remember?' });
        prompt.hidden = true;
        const area = local.createDiv('setting-item-control').createEl('textarea', {
            attr: { 'aria-label': 'Private note', placeholder: 'Write a note…', rows: '4', autocomplete: 'off' },
        });
        if (app.signInForPip && !app.account) {
            const signIn = action(prompt.createDiv('setting-item-control'), 'Sign in to chat with Pip', () => {
                if (area.value.trim()) {
                    this.status.setText('Save your private note first.');
                    return;
                }
                this.close();
                app.signInForPip?.();
            });
            signIn.addClass('pip-hint');
        }
        const actions = footer.createDiv('setting-item-control pip-actions');
        const listen = (question: boolean) => {
            this.play('listen');
            ask.setAttribute('aria-pressed', String(question));
            quiet.setAttribute('aria-pressed', String(!question));
            const chat = question && !!app.askPip;
            this.heading(chat);
            local.hidden = footer.hidden = this.status.hidden = chat;
            recall.hidden = question;
            prompt.hidden = !question || chat;
            if (chat) {
                this.chat ??= pipChat(draft, modes, app, project, {
                    play: name => this.play(name),
                    close: () => this.close(),
                    hasNote: () => !!area.value.trim(),
                });
                this.chat.show();
                return;
            }
            this.chat?.hide();
            area.focus();
        };
        const quiet = action(modes, 'Just listen', () => listen(false));
        const ask = action(modes, 'Ask Pip', () => listen(true));
        enterShortcut(quiet, true);
        enterShortcut(ask, true);
        quiet.setAttribute('aria-pressed', 'true');
        ask.setAttribute('aria-pressed', 'false');
        const leave = action(actions, 'Keep working', () => {
            writePrivate(app, 'pip-day', new Date().toDateString());
            this.close();
            visits.get(app)?.flyHome();
        });
        const preview = composer.createDiv('pip-preview');
        preview.hidden = true;
        const edit = () => {
            draft.hidden = false;
            actions.hidden = false;
            preview.hidden = true;
            recall.hidden = !prompt.hidden;
            preview.empty();
        };
        const lock = () => {
            const writing = !!area.value.trim();
            select.disabled = extras.hidden = leave.hidden = writing;
            previewButton.hidden = !writing;
            if (writing) {
                more.open = past.open = false;
                this.status.empty();
            }
        };
        const previewButton = action(actions, 'Preview', () => {
            const text = area.value.trim();
            if (!text) return;
            draft.hidden = true;
            actions.hidden = true;
            recall.hidden = true;
            preview.hidden = false;
            preview.createEl('blockquote', { text });
            const keep = check(preview, 'Keep close', false);
            const picker = preview.createDiv();
            picker.hidden = true;
            const line = chooseLine(picker, text);
            keep.onchange = () => { picker.hidden = !keep.checked; };
            const row = preview.createDiv('setting-item-control');
            action(row, 'Edit', () => { edit(); area.focus(); });
            const save = action(row, 'Save entry', () => {
                const note = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), date: new Date().toISOString(), text };
                const updated = [note, ...entries(app, project)];
                if (!this.save(journalKey(project), keep.checked ? keepLine(updated, note.id, line()) : updated)) return;
                area.value = '';
                lock();
                edit();
                refresh();
                composer.hidden = true;
                actions.hidden = true;
                recall.hidden = false;
                saved.hidden = false;
                this.status.setText('Saved.');
                const another = action(saved, 'Write again', () => {
                    links.prepend(review);
                    review.removeClass('mod-cta');
                    saved.empty();
                    saved.hidden = true;
                    composer.hidden = false;
                    actions.hidden = false;
                    recall.hidden = !prompt.hidden;
                    this.status.empty();
                    area.focus();
                });
                if (!review.hidden) {
                    review.addClass('mod-cta');
                    saved.append(review);
                }
                (review.hidden ? another : review).focus({ preventScroll: true });
            }, true);
            enterShortcut(save);
            keep.focus();
        }, true);
        enterShortcut(previewButton);
        this.modalEl.onkeydown = event => {
            if (!reflectionKey(event, this.containerEl) || composer.hidden) return;
            const command = event.metaKey || event.ctrlKey;
            if (!draft.hidden && command && event.shiftKey && event.key === 'Enter') {
                event.preventDefault();
                listen(ask.getAttribute('aria-pressed') !== 'true');
                return;
            }
            if (!command && !event.shiftKey && (event.target === quiet || event.target === ask)
                && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault();
                const mode = event.key === 'ArrowLeft' ? quiet : ask;
                mode.click();
                mode.focus({ preventScroll: true });
                return;
            }
            if (this.chat?.visible) {
                this.chat.keydown(event);
                return;
            }
            if (event.key !== 'Enter' || !command || event.shiftKey) return;
            if (!preview.hidden && preview.contains(event.target as Node)) {
                event.preventDefault();
                preview.querySelector<HTMLButtonElement>('.mod-cta')?.click();
            } else if (event.target === area || event.target === previewButton) {
                event.preventDefault();
                if (!previewButton.hidden) previewButton.click();
            }
        };
        area.oninput = lock;
        lock();
        const hints = check(more, 'Pebble hints · once a day', readPrivate(app, 'pip-hints', true));
        hints.onchange = () => {
            if (!this.save('pip-hints', hints.checked)) hints.checked = !hints.checked;
        };
        if (!app.settings.petCrow) more.createEl('p', { text: 'Turn on the crow in the pets menu for visits.' });
        if (online && app.askPip) listen(true);
    }

    private showHistory(host: HTMLElement, project: ProjectData, journal: JournalEntry[], refresh: () => void) {
        host.empty();
        if (!journal.length) return;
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
