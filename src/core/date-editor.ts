import type { GardenApp } from './app';
import { activityText, dateText, dueValue, localDay, localTime, overdue } from './dates';
import type { MenuItem } from './menu';
import type { GardenDates, LayerItem, LayerName, ProjectData } from './model';
import { privateReady, PrivateModal } from './private-garden';

export function showDates(el: HTMLElement, item: GardenDates & { completedAt?: string }) {
    const { dueAt, completedAt } = item;
    const label = dateText(completedAt || dueAt, true);
    if (label) {
        if (completedAt) el.dataset.dateLabel = 'Done ' + label;
        else if (dueAt) {
            el.dataset.due = dueAt;
            markDue(el, dueAt);
        }
    }
    const history = activityText(item);
    if (history) el.title = history;
}

export function markDue(el: HTMLElement, due: string, now = new Date()) {
    const late = overdue(due, now);
    el.toggleClass('is-overdue', late);
    el.dataset.dateLabel = (late ? 'Overdue ' : 'Due ') + dateText(due, true);
}

export function dateMenu(app: GardenApp, project: ProjectData, item?: LayerItem, layer?: LayerName): MenuItem {
    const target = item ?? project;
    const initial = target.dueAt;
    return {
        label: 'Date and time', sub: initial ? dateText(initial, true) : undefined,
        onClick() {
            const modal = new PrivateModal(app);
            modal.modalEl.addClass('garden-history', 'garden-dates');
            modal.modalEl.setAttribute('aria-label', 'Date and time');
            const el = modal.contentEl;
            const head = el.createDiv('review-head');
            head.createSpan({ text: 'Date and time' });
            head.createEl('h2', { text: item?.content || project.seed || project.name });
            const form = el.createEl('form');
            const fields = form.createDiv('garden-date-fields');
            const day = fields.createEl('label', { text: 'Due date' }).createEl('input', { type: 'date' });
            const time = fields.createEl('label', { text: 'Time (optional)' }).createEl('input', { type: 'time' });
            day.required = true;
            if (initial && dateText(initial)) {
                if (initial.length === 10) day.value = initial;
                else {
                    day.value = localDay(new Date(initial));
                    time.value = localTime(new Date(initial));
                }
            }
            const history = activityText(target);
            if (history) form.createEl('p', { text: history, cls: 'garden-activity' });
            const error = form.createDiv({ cls: 'review-error', attr: { role: 'alert' } });
            const row = form.createDiv('review-actions');
            if (initial) row.createEl('button', { type: 'button', text: 'Clear due date' }).onclick = () => void save();
            row.createEl('button', { type: 'button', text: 'Cancel' }).onclick = () => modal.close();
            const submit = row.createEl('button', { type: 'submit', text: 'Save', cls: 'mod-cta' });
            form.onsubmit = e => {
                e.preventDefault();
                const value = dueValue(day.value, time.value);
                if (!value) return error.setText('Choose a valid local date and time.');
                void save(value);
            };
            async function save(value?: string) {
                if (submit.disabled || !modal.containerEl.isConnected || !privateReady(app)) return;
                const live = app.gardenData.find(p => p.id === project.id);
                const current = item && layer ? live?.[layer].find(cell => cell.id === item.id) : live;
                if (!current || current.dueAt !== initial) return error.setText('This changed. Reopen it to check the date.');
                if (value === initial) return modal.close();
                if (value) current.dueAt = value;
                else delete current.dueAt;
                submit.disabled = true;
                app.view?.scheduleRender();
                if (await app.saveGardenData()) modal.close();
                else error.setText('Could not save the date. Check your connection.');
            }
            modal.open();
        },
    };
}
