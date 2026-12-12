import type { ProjectData } from './model';

/** Entries are stored privately under the project id, never in the plant. */
export interface JournalEntry {
    id: string;
    date: string;
    text: string;
    close?: string;
}

export function journalLines(text: string): string[] {
    return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

export function journalFrom(value: unknown): JournalEntry[] {
    if (!Array.isArray(value)) return [];
    return (value as unknown[]).flatMap(item => {
        if (!item || typeof item !== 'object') return [];
        const { id, date, text, close } = item as Partial<JournalEntry>;
        if (!id || typeof id !== 'string' || typeof date !== 'string' || !Number.isFinite(Date.parse(date))
            || typeof text !== 'string' || !text.trim()) return [];
        const entry: JournalEntry = { id, date, text };
        if (close && journalLines(text).includes(close)) entry.close = close;
        return [entry];
    });
}

/** Keep a single line verbatim. Choosing a new one leaves the older note intact. */
export function keepLine(entries: JournalEntry[], id: string, line: string): JournalEntry[] {
    const entry = entries.find(note => note.id === id);
    if (!entry || (line && !journalLines(entry.text).includes(line))) return entries;
    return entries.map(note => {
        if (note.id === id && line) return { ...note, close: line };
        if (!note.close || (!line && note.id !== id)) return note;
        const copy = { ...note };
        delete copy.close;
        return copy;
    });
}

/** Only remember counts and status between redraws. No cell or journal text. */
export function projectMoment(project: Pick<ProjectData, 'stem' | 'flowers' | 'minerals'>, resting: boolean) {
    return { stem: project.stem.length, flowers: project.flowers.length, minerals: project.minerals.length, resting };
}

type Moment = ReturnType<typeof projectMoment>;

/** A new seed, returning to work, finishing a task, saving a result or reopening a task. */
export function changedMoment(before: Moment | undefined, now: Moment): boolean {
    if (now.resting) return false;
    return !before || before.resting || now.stem > before.stem || now.flowers > before.flowers
        || (now.minerals > before.minerals && (now.stem < before.stem || now.flowers < before.flowers));
}

/** Use the gardener's calendar day even across a daylight saving change. */
export function mayLeavePebble(hints: boolean, last: string, focused: boolean, busy: boolean, now = new Date()): boolean {
    return hints && !focused && !busy && last !== now.toDateString();
}
