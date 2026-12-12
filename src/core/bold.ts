import type { LayerItem } from './model';
// Markdown imports the range validator in Node, where the DOM helpers cannot run.
import type {} from './shim';

type Title = Pick<LayerItem, 'content' | 'bold'>;

/** Ignore malformed or overlapping offsets in imported and shared cells. */
export function boldRanges(value: unknown, length: number): [number, number][] {
    const ranges: [number, number][] = [];
    if (!Array.isArray(value)) return ranges;
    let previous = 0;
    for (const pair of value) {
        if (!Array.isArray(pair) || pair.length !== 2) continue;
        const start: unknown = pair[0];
        const end: unknown = pair[1];
        if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start)
            || !Number.isInteger(end) || start < previous || start >= end || end > length) continue;
        ranges.push([start, end]);
        previous = end;
    }
    return ranges;
}

/** Browsers use <b>, <strong> or an inline font weight when editing rich text. */
function boldAt(node: Node, field: HTMLElement): boolean {
    for (let el = node.parentElement; el && el !== field; el = el.parentElement) {
        const weight = el.style?.fontWeight;
        if (weight) return weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
        if (el.matches('b, strong')) return true;
    }
    return false;
}

/** Keep plain text and ranges only. Trimming a title moves its ranges too. */
export function readTitle(field: HTMLElement): Title {
    const walker = field.ownerDocument.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    const runs: [number, number][] = [];
    let raw = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const start = raw.length;
        raw += node.nodeValue ?? '';
        if (raw.length === start || !boldAt(node, field)) continue;
        const previous = runs[runs.length - 1];
        if (previous?.[1] === start) previous[1] = raw.length;
        else runs.push([start, raw.length]);
    }
    const content = raw.trim();
    const offset = raw.length - raw.trimStart().length;
    const bold = boldRanges(runs.map(([start, end]) =>
        [Math.max(0, start - offset), Math.min(content.length, end - offset)]), content.length);
    return bold.length ? { content, bold } : { content };
}

/** No saved or pasted markup is interpreted as HTML. */
export function drawTitle(field: HTMLElement, { content, bold }: Title) {
    field.replaceChildren();
    let cursor = 0;
    for (const [start, end] of boldRanges(bold, content.length)) {
        if (cursor < start) field.append(content.slice(cursor, start));
        field.createEl('b', { text: content.slice(start, end) });
        cursor = end;
    }
    if (cursor < content.length) field.append(content.slice(cursor));
}
