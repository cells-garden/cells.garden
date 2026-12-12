import type { AssetManager } from './assets';
import type { LayerItem, ProjectData } from './model';

/** Snapshot only the published sprites and captions. The original plant remains editable. */
export interface Pressing {
    projectId: string;
    title: string;
    type: string;
    sprites: string[];
    result: string;
}

interface Dated {
    id: string;
    date: string;
    cutting: Pressing;
}

export interface Spread extends Dated {
    note: string;
}

export interface Harvest extends Dated {
    people: string;
    feedback: string;
}

type Art = Pick<AssetManager, 'getImageUrlSync' | 'getPlantTypeImagePath' | 'ownSprite'>;

/** A damaged entry must not prevent the rest of the book from opening. */
export function recordsFrom(value: unknown, key: 'harvest'): Harvest[];
export function recordsFrom(value: unknown, key: 'logbook'): Spread[];
export function recordsFrom(value: unknown, key: 'logbook' | 'harvest'): (Harvest | Spread)[] {
    if (!Array.isArray(value)) return [];
    return (value as unknown[]).filter((entry): entry is Harvest | Spread => {
        if (!entry || typeof entry !== 'object') return false;
        const { id, date, cutting, people, feedback, note } = entry as Partial<Harvest & Spread>;
        if (!id || typeof id !== 'string' || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)
            || !Number.isFinite(Date.parse(date)) || !cutting || !Array.isArray(cutting.sprites)
            || !cutting.sprites.every(s => typeof s === 'string') || cutting.sprites.length > 6
            || ![cutting.projectId, cutting.title, cutting.type, cutting.result].every(s => typeof s === 'string')) return false;
        return key === 'harvest' ? typeof people === 'string' && typeof feedback === 'string' : typeof note === 'string';
    });
}

/** Take a short cutting, bottom first, even if the project has no completed tasks. */
export function pressing(art: Art, project: ProjectData, flower?: LayerItem, type = project.plantType): Pressing {
    function path(zone: 'stem' | 'flowers', index: number, item?: LayerItem) {
        if (item?.imagePath && art.getImageUrlSync(item.imagePath)) return item.imagePath;
        return (item && art.ownSprite(item.id, zone, type))
            || art.getPlantTypeImagePath(zone, type, index)
            || art.getPlantTypeImagePath(zone, 'plant_1', index);
    }
    const stem = type === project.plantType ? project.stem.slice(0, 5).reverse() : [];
    const parts = Array.from({ length: stem.length || 5 }, (_, i) => path('stem', i, stem[i]));
    parts.push(path('flowers', 0, flower));
    return {
        projectId: project.id, title: project.seed, type,
        sprites: parts.filter((s): s is string => !!s), result: flower?.content ?? '',
    };
}

/** Calendar dates stay in their original year, even when read in another time zone. */
export function localDate(now = new Date()): string {
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export function volumes(spreads: Spread[], projectId?: string): Map<string, Spread[]> {
    const years = new Map<string, Spread[]>();
    const ordered = spreads.filter(s => !projectId || projectId === s.cutting.projectId).sort((a, b) => b.date.localeCompare(a.date));
    for (const spread of ordered) {
        const year = spread.date.slice(0, 4);
        if (!years.has(year)) years.set(year, []);
        years.get(year)?.push(spread);
    }
    return years;
}

/** A flower can be revisited in the basket. Every press gets its own id. */
export function replaceRecord<T extends Spread | Harvest>(records: T[], record: T, remove = false): T[] {
    const others = records.filter(r => r.cutting.projectId !== record.cutting.projectId || r.id !== record.id);
    return remove ? others : [record, ...others];
}
