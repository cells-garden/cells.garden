/**
 * Seasonal items: jack-o'-lanterns in October and November, a snowman from
 * the fifth of December to the end of February. In its season such an item
 * stands in every garden by itself, put out once where the camera looks; it
 * can be hidden for the rest of the season and shown again. Out of season it
 * is put away: not drawn, not offered, its place kept for the next one.
 *
 * Pure, no DOM, covered by seasons.test.ts. items.ts draws and offers them.
 */
import type { GardenItem, GardenSettings, ItemKind } from './model';

/** A day of the year: [month (1 to 12), day of the month]. */
export type MonthDay = readonly [number, number];

/**
 * A season: from its first day up to, not including, `until`. One whose
 * `until` comes before its first day runs on past New Year into the next.
 */
export interface SeasonWindow {
    from: MonthDay;
    until: MonthDay;
}

/** The kinds that come and go with the year. A kind not here stands all year round. */
export const ITEM_SEASONS: ReadonlyMap<ItemKind, SeasonWindow> = new Map<ItemKind, SeasonWindow>([
    ['pumpkin', { from: [10, 1], until: [12, 1] }],
    // To the last day of February, whichever it is that year.
    ['snowman', { from: [12, 5], until: [3, 1] }],
]);

/** The season `kind` comes out in, if it has one. Any string may be asked: a kind from a newer client has none. */
export function seasonFor(kind: string): SeasonWindow | undefined {
    return ITEM_SEASONS.get(kind as ItemKind);
}

const ordinal = ([month, day]: MonthDay) => month * 100 + day;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The season of `window` that `date` falls in, named by its first day
 * ('2026-12-05' for the winter of 2026 into 2027), or null when `date` is out
 * of season. Read in the viewer's own calendar, so a season turns at their
 * midnight.
 */
export function seasonStart(window: SeasonWindow, date: Date): string | null {
    const day = ordinal([date.getMonth() + 1, date.getDate()]);
    const from = ordinal(window.from);
    const until = ordinal(window.until);
    const overNewYear = until <= from;
    const inSeason = overNewYear ? day >= from || day < until : day >= from && day < until;
    if (!inSeason) return null;
    const year = date.getFullYear() - (overNewYear && day < until ? 1 : 0);
    return `${year}-${pad(window.from[0])}-${pad(window.from[1])}`;
}

/** The season `kind` is in on `date`, or null: out of season, or a kind without one. */
export function seasonOf(kind: string, date: Date): string | null {
    const window = seasonFor(kind);
    return window ? seasonStart(window, date) : null;
}

/** Whether `kind` can be in a garden on `date`: all year for most, only in its season for a seasonal one. */
export function inSeason(kind: string, date: Date): boolean {
    return !seasonFor(kind) || seasonOf(kind, date) !== null;
}

/** Whether `item` stands in the garden on `date`: in season, and not hidden for this one. */
export function standsOn(item: GardenItem, date: Date): boolean {
    if (!seasonFor(item.kind)) return true;
    const season = seasonOf(item.kind, date);
    return season !== null && item.hiddenFor !== season;
}

/**
 * The garden with its season's `kind` put out, or null when there is nothing
 * to do. In season, a garden without one gets one, at `spot()` (asked only
 * then), and the garden notes the season. Once noted, nothing is put out
 * again until the next season, so one hidden, or removed on a client that
 * offers Remove, stays away until then. One already there, from an earlier
 * season or put there by hand, is not doubled: it is noted, and one hidden
 * in an earlier season is shown again where it stood.
 *
 * Its id is the kind and the season, so two devices putting it out at once
 * merge into one item.
 */
export function putOut(settings: GardenSettings, kind: ItemKind, date: Date, spot: () => number): GardenSettings | null {
    const season = seasonOf(kind, date);
    if (!season || settings.itemSeasons?.[kind] === season) return null;
    const itemSeasons = { ...settings.itemSeasons, [kind]: season };
    if (!settings.items.some(item => item.kind === kind)) {
        return { ...settings, items: [...settings.items, { id: `${kind}_${season}`, kind, x: spot() }], itemSeasons };
    }
    const items = settings.items.map((item): GardenItem => {
        if (item.kind !== kind || item.hiddenFor === undefined || item.hiddenFor === season) return item;
        const { hiddenFor: _hidden, ...shown } = item;
        return shown;
    });
    return { ...settings, items, itemSeasons };
}

/**
 * The garden with every `kind` hidden for the season `date` is in, or shown
 * again. A hidden one keeps its place, and comes back there next season by
 * itself. Out of season nothing changes.
 */
export function withHidden(settings: GardenSettings, kind: string, hidden: boolean, date: Date): GardenSettings {
    const season = seasonOf(kind, date);
    if (!season) return settings;
    const items = settings.items.map((item): GardenItem => {
        if (item.kind !== kind) return item;
        if (hidden) return { ...item, hiddenFor: season };
        const { hiddenFor: _hidden, ...shown } = item;
        return shown;
    });
    return { ...settings, items };
}
