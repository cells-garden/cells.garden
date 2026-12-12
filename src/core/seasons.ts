import type { GardenItem, ItemKind } from './model';

/** The local opening date identifies a season, even when it crosses New Year.
 * null means out of season. Ordinary items have no calendar restriction. */
export function itemSeason(kind: ItemKind, date: Date): string | null | undefined {
    const month = date.getMonth() + 1;
    const year = date.getFullYear();
    if (kind === 'pumpkin') return month === 10 || month === 11 ? `${year}-10-01` : null;
    if (kind === 'snowman') {
        if (month <= 2) return `${year - 1}-12-05`;
        return month === 12 && date.getDate() >= 5 ? `${year}-12-05` : null;
    }
    return undefined;
}

/** Supply a default in the gap beside the first plant. Simply opening a garden
 * should never write to it. Only a drag or a visibility change saves the item. */
export function visibleItems(items: GardenItem[], available: ItemKind[], date: Date): GardenItem[] {
    const candidates = new Set(available);
    const visible: GardenItem[] = [];
    for (const item of items) {
        const kind = item.kind as ItemKind;
        if (!candidates.delete(kind)) continue;
        const season = itemSeason(kind, date);
        if (season === undefined || (season && item.hiddenFor !== season)) visible.push(item);
    }
    for (const kind of candidates) {
        if (itemSeason(kind, date)) visible.push({ id: `seasonal_${kind}`, kind, x: 1 });
    }
    return visible;
}

/** Use the same id on every device so simultaneous first edits merge as one item. */
export function saveItem(items: GardenItem[], item: GardenItem): GardenItem[] {
    const index = items.findIndex(other => other.id === item.id);
    if (index === -1) return [...items, item];
    return items.map((other, i) => i === index ? item : other);
}

export function toggleSeasonalItem(items: GardenItem[], kind: ItemKind, date: Date): GardenItem[] {
    const season = itemSeason(kind, date);
    if (!season) return items;
    const current = items.find(item => item.kind === kind) ?? { id: `seasonal_${kind}`, kind, x: 1 };
    const { hiddenFor, ...shown } = current;
    return saveItem(items, hiddenFor === season ? shown : { ...shown, hiddenFor: season });
}
