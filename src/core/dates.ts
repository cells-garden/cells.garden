import type { GardenDates, LayerItem, ProjectData } from './model';

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const pad = (n: number) => String(n).padStart(2, '0');

export function localDay(date = new Date()) {
    return String(date.getFullYear()).padStart(4, '0') + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

export function localTime(date: Date) {
    return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

export function dueValue(day: string, time = '') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (time && !/^\d{2}:\d{2}$/.test(time))) return;
    const date = new Date(day + 'T' + (time || '12:00'));
    if (localDay(date) !== day || (time && localTime(date) !== time)) return;
    return time ? date.toISOString() : day;
}

export function dateText(value?: string, compact = false) {
    if (!value || typeof value !== 'string') return '';
    const allDay = value.length === 10;
    const date = new Date(allDay ? value + 'T12:00' : value);
    if (!Number.isFinite(+date)) return '';
    const format = compact && date.getFullYear() === new Date().getFullYear() ? shortDay : dayFormat;
    return format.format(date) + (allDay ? '' : ' · ' + localTime(date));
}

export function overdue(value: string, now = new Date()) {
    return value.length === 10 ? value < localDay(now) : Date.parse(value) < +now;
}

export function activityText(item: GardenDates & { completedAt?: string }) {
    const updated = dateText(item.updatedAt);
    return [
        item.createdAt && 'Created ' + dateText(item.createdAt),
        item.completedAt && 'Completed ' + dateText(item.completedAt),
        updated && updated !== dateText(item.createdAt) && updated !== dateText(item.completedAt) && 'Updated ' + updated,
    ].filter(Boolean).join('\n');
}

const layers = ['minerals', 'stem', 'roots', 'flowers'] as const;

export function stampActivity(previous: ProjectData[], projects: ProjectData[], at: string, userId?: string) {
    const plants = new Map(previous.map(p => [p.id, p]));
    const cells = new Map<string, { item: LayerItem; layer: string; project: string }>();
    for (const p of previous) {
        for (const layer of layers) {
            for (const item of p[layer]) cells.set(item.id, { item, layer, project: p.id });
        }
    }
    for (const p of projects) {
        const before = plants.get(p.id);
        if (before && JSON.stringify(before) === JSON.stringify(p)) continue;
        for (const layer of layers) {
            for (const item of p[layer]) {
                const old = cells.get(item.id);
                if (old && old.project === p.id && old.layer === layer && JSON.stringify(old.item) === JSON.stringify(item)) continue;
                if (!old) item.createdAt ??= at;
                const done = layer === 'stem' || item.isComplete;
                if (done && (!old || (old.layer !== 'stem' && !old.item.isComplete))) item.completedAt ??= at;
                if (userId && old?.layer === 'minerals' && !old.item.isComplete && layer === 'stem') item.completedBy = userId;
                if (!done) {
                    delete item.completedAt;
                    delete item.completedBy;
                }
                item.updatedAt = at;
            }
        }
        if (!before) p.createdAt ??= at;
        p.updatedAt = at;
    }
}

export function readDates(value: unknown) {
    const dates: GardenDates & { completedAt?: string } = {};
    if (!value || typeof value !== 'object') return dates;
    for (const key of ['dueAt', 'createdAt', 'updatedAt', 'completedAt'] as const) {
        const raw: unknown = (value as Record<string, unknown>)[key];
        if (typeof raw !== 'string') continue;
        if (key === 'dueAt' && dueValue(raw)) dates[key] = raw;
        else if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(raw) && Number.isFinite(Date.parse(raw))) dates[key] = raw;
    }
    return dates;
}
