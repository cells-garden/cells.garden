import type { ProjectData } from './model';
import { isHidden } from './tags';

export interface Decision {
    id: string;
    status: 'rest' | 'compost' | 'active';
    date: string;
    note?: string;
}

/** Project IDs come from imported gardens too. Keep them out of object keys. */
export function decisionsFrom(value: unknown): Map<string, Decision> {
    const decisions = new Map<string, Decision>();
    if (Array.isArray(value)) for (const item of value as unknown[]) {
        if (!item || typeof item !== 'object') continue;
        const { id, status, date, note } = item as Partial<Decision>;
        if (!id || typeof id !== 'string' || typeof date !== 'string' || !Number.isFinite(Date.parse(date))) continue;
        if (status !== 'rest' && status !== 'compost' && status !== 'active') continue;
        decisions.set(id, { id, status, date, note: typeof note === 'string' ? note : undefined });
    }
    return decisions;
}

export function visiblePlants(projects: ProjectData[], decisions: ReadonlyMap<string, Decision>, focus: string | null,
    hidden: ReadonlySet<string>, solo: string) {
    if (focus) {
        const selected = projects.find(p => p.id === focus && decisions.get(p.id)?.status !== 'compost');
        if (selected) return [selected];
    }
    if (!decisions.size && !hidden.size && !solo) return projects;
    return projects.filter(p => decisions.get(p.id)?.status !== 'compost' && !isHidden(p, hidden, solo));
}

/** Count local calendar days, including across daylight saving and New Year. */
export function shelterDay(first: Date, today: Date): number {
    const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const elapsed = (midnight(today) - midnight(first)) / 86400000;
    return Number.isFinite(elapsed) ? Math.min(30, Math.max(1, elapsed + 1)) : 1;
}
