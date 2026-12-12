import { assigneesOf } from './assign';
import { boldRanges } from './bold';
import { cleanDescription } from './description';
import type { LayerItem, LayerName, ProjectData } from './model';
import { notionBackupFields } from './notion';

export const layers: LayerName[] = ['minerals', 'roots', 'stem', 'flowers'];
type Aside = NonNullable<ProjectData['setAside']>[number];

/** Only text travels when someone sends an idea. A recipient can paste plain text too. */
export function ideaText(item: LayerItem): string {
    return [item.content, item.note].filter(Boolean).join('\n\n');
}

export function readIdea(text: string): LayerItem | null {
    const [title, ...body] = text.trim().split(/\r\n?|\n/);
    if (!title) return null;
    const note = body.join('\n').trim();
    return { id: 'item_' + crypto.randomUUID(), content: title.trim(), ...(note ? { note } : {}), isComplete: false };
}

/** A new task has its own identity, no assignments, and no link to another person's account. */
export function seedFrom(name: string, goal: string, original: LayerItem): ProjectData {
    const description = cleanDescription(goal);
    const item: LayerItem = {
        id: 'item_' + crypto.randomUUID(), content: original.content, isComplete: false,
        ...(original.note ? { note: original.note } : {}),
        ...(original.bold ? { bold: boldRanges(original.bold, original.content.length) } : {}),
    };
    return {
        id: 'proj_' + crypto.randomUUID(), name: name.trim(), seed: name.trim(),
        ...(description ? { description } : {}),
        order: 0, plantType: 'plant_1', standby: false, hue: 0,
        roots: [], stem: [], flowers: [], minerals: [item],
    };
}

/** Keep the chosen title, assignments and formatting. Retain the other title if it differs. */
export function mergedNote(keep: LayerItem, other: LayerItem): string {
    const parts = [keep.note, other.content === keep.content ? '' : other.content, other.note];
    return [...new Set(parts.filter(Boolean))].join('\n\n');
}

/** Move a live cell with all its metadata. Its original position is a hint after a reorder. */
export function putAside(project: ProjectData, layer: LayerName, item: LayerItem): boolean {
    const position = project[layer].indexOf(item);
    if (position < 0 || project.setAside?.some(entry => entry.id === item.id)
        || layers.some(zone => project[zone].some(other => other !== item && other.id === item.id))) return false;
    project.setAside = [{ ...item, layer, position }, ...(project.setAside ?? [])];
    project[layer].splice(position, 1);
    return true;
}

export function restoreCell(project: ProjectData, id: string): boolean {
    const entries = project.setAside;
    const entry = entries?.find(item => item.id === id);
    if (!entries || !entry || !layers.includes(entry.layer) || layers.some(zone => project[zone].some(item => item.id === id))) {
        return false;
    }
    const { layer, position, ...cell } = entry;
    project[layer].splice(position, 0, cell);
    entries.splice(entries.indexOf(entry), 1);
    if (!entries.length) delete project.setAside;
    return true;
}

/** Treat hand-edited backup entries as untrusted. Never copy arbitrary keys into a live cell. */
export function readAside(value: unknown): Aside[] {
    const result: Aside[] = [];
    if (!Array.isArray(value)) return result;
    const seen = new Set<string>();
    for (const raw of value as unknown[]) {
        if (!raw || typeof raw !== 'object') continue;
        const entry = raw as Partial<Aside>;
        const { id, content, position, layer, isComplete } = entry;
        if (typeof id !== 'string' || !id || seen.has(id) || typeof content !== 'string'
            || typeof position !== 'number' || !Number.isSafeInteger(position) || position < 0
            || !layer || !layers.includes(layer) || typeof isComplete !== 'boolean') continue;
        seen.add(id);
        const bold = boldRanges(entry.bold, content.length);
        const assignees = assigneesOf(entry);
        result.push({
            id, content, position, layer, isComplete,
            ...(bold.length ? { bold } : {}),
            ...(assignees.length ? { assignees } : {}),
            ...(typeof entry.imagePath === 'string' ? { imagePath: entry.imagePath } : {}),
            ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
            ...(typeof entry.highlighted === 'boolean' ? { highlighted: entry.highlighted } : {}),
            ...notionBackupFields(entry),
        });
    }
    return result;
}

export function yearsOf(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    const years = (value as unknown[]).filter((year): year is number =>
        typeof year === 'number' && Number.isInteger(year) && year >= 1 && year <= 9999);
    return [...new Set(years)].sort((a, b) => a - b);
}
