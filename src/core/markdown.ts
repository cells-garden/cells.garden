/**
 * Max's markdown format: one file per plant, YAML frontmatter plus
 * `## Flowers / Stem / Roots / Minerals` sections. This is exactly what the
 * Obsidian plugin writes into its `Garden-Cells/` folder, so a garden exported
 * from the web opens in the vault, and a vault folder imports back (M3).
 *
 * The bytes match the plugin's output for every ordinary plant. Three things
 * are handled here that the plugin gets away with because it never meets them:
 *
 *  - **Quoting.** The plugin escapes `"` and nothing else, so a seed holding a
 *    backslash writes YAML that no parser will accept. `yamlString` emits a
 *    correct double-quoted scalar, the same bytes whenever the plugin was
 *    already right.
 *  - **Asset paths.** In the vault an `imagePath` is a full path
 *    (`Garden-Assets/plant_1/stem/plant_1_part3.png`); in the app it is
 *    relative to the bundled pack (`plant_1/stem/plant_1_part3.png`). Export
 *    adds the prefix, import strips it, so the two sides read each other.
 *  - **Line breaks in a cell.** One list item is one line. Anything multi-line
 *    is flattened to spaces, as the plugin already does for the seed.
 *
 * A plant's description and tags are ours too: written only when the plant has
 * them, so every other plant keeps the plugin's bytes, and the plugin passes
 * over keys it does not know.
 */
import { parseDocument } from 'yaml';
import { assigneesOf } from './assign';
import { boldRanges } from './bold';
import { descriptionOf } from './description';
import { readDates } from './dates';
import type { LayerItem, ProjectData } from './model';
import { simpleHash } from './model';
import { notionBackupFields } from './notion';
import { readAside } from './project-tools-data';
import { tagsOf } from './tags';

/** The vault folder Max's plugin scans for art. */
export const ASSET_FOLDER = 'Garden-Assets';
/** The vault folder Max's plugin keeps plant files in (his default setting). */
export const PLANT_FOLDER = 'Garden-Cells';

/** `plant_1/stem/part3.png` → `Garden-Assets/plant_1/stem/part3.png`. */
export function toVaultAssetPath(path: string): string {
    return path.startsWith(ASSET_FOLDER + '/') ? path : ASSET_FOLDER + '/' + path;
}

/** `Garden-Assets/plant_1/stem/part3.png` → `plant_1/stem/part3.png`. */
export function fromVaultAssetPath(path: string): string {
    const clean = path.replace(/\\/g, '/').replace(/^\.?\//, '');
    return clean.startsWith(ASSET_FOLDER + '/') ? clean.slice(ASSET_FOLDER.length + 1) : clean;
}

/** One line: no line breaks, no trailing space. */
function oneLine(value: string): string {
    return value.replace(/[\r\n]+/g, ' ');
}

/**
 * A value as a double-quoted YAML scalar, quotes included. Characters YAML
 * would misread are escaped; everything else is left alone, so the common case
 * is byte-for-byte what the plugin writes.
 */
function yamlString(value: string): string {
    const body = oneLine(value)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\t/g, '\\t')
        // The remaining control characters have no literal form inside a quoted scalar.
        .replace(/\p{Cc}/gu, (c) => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
    return '"' + body + '"';
}

// --- Export ---

function stringifyProjectFrontmatter(p: ProjectData): string {
    let yaml = `id: ${p.id}\ntype: garden-cell\nseed: ${yamlString(p.seed)}\nhue: ${p.hue}\norder: ${p.order ?? 0}\nplantType: ${p.plantType || 'plant_1'}\n`;
    if (p.seedImagePath) {
        yaml += `seedImagePath: ${yamlString(toVaultAssetPath(p.seedImagePath))}\n`;
    }
    if (p.standby) {
        yaml += `standby: true\n`;
    }
    // What the board writes under the plant's name, so an export and its import
    // bring them back. A list in `tags` is also what Obsidian reads as the
    // note's own tags.
    const description = descriptionOf(p);
    if (description) {
        yaml += `description: ${yamlString(description)}\n`;
    }
    const tags = tagsOf(p);
    if (tags.length > 0) {
        yaml += `tags: [${tags.map(yamlString).join(', ')}]\n`;
    }

    // Image paths as ordered arrays; the index matches the body list order.
    const imgArr = (arr: LayerItem[]) =>
        arr.map(item => item.imagePath ? yamlString(toVaultAssetPath(item.imagePath)) : '""').join(', ');
    yaml += `images:\n`;
    yaml += `  flowers: [${imgArr(p.flowers)}]\n`;
    yaml += `  stem: [${imgArr(p.stem)}]\n`;
    yaml += `  roots: [${imgArr(p.roots)}]\n`;
    yaml += `  minerals: [${imgArr(p.minerals)}]\n`;

    // The people cells are assigned to, the same way, and only when there are
    // any: every other plant keeps the plugin's bytes. The plugin ignores the key.
    const zones = [p.flowers, p.stem, p.roots, p.minerals];
    const dates: Record<string, unknown> = {};
    const seedDates = readDates(p);
    if (Object.keys(seedDates).length) dates.seed = seedDates;
    for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
        const items = p[zone].map(readDates);
        if (items.some(item => Object.keys(item).length)) dates[zone] = items;
    }
    if (Object.keys(dates).length) yaml += 'dates: ' + JSON.stringify(dates) + '\n';
    // The original format reserves **...** for Highlight. Keep text formatting
    // separate, just like notes and assignees, without changing plain exports.
    if (zones.some(zone => zone.some(item => item.bold?.length))) {
        yaml += 'bold:\n';
        for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
            if (p[zone].some(item => item.bold?.length)) {
                yaml += `  ${zone}: ${JSON.stringify(p[zone].map(item => boldRanges(item.bold, item.content.length)))}\n`;
            }
        }
    }
    if (zones.some(zone => zone.some(item => item.note))) {
        // JSON strings are valid YAML here and keep line breaks, including checklists.
        yaml += 'notes:\n';
        for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
            if (p[zone].some(item => item.note)) {
                yaml += `  ${zone}: ${JSON.stringify(p[zone].map(item => item.note ?? ''))}\n`;
            }
        }
    }
    if (zones.some(zone => zone.some(item => assigneesOf(item).length > 0))) {
        const peopleArr = (arr: LayerItem[]) =>
            arr.map(item => `[${assigneesOf(item).map(yamlString).join(', ')}]`).join(', ');
        yaml += `assignees:\n`;
        yaml += `  flowers: [${peopleArr(p.flowers)}]\n`;
        yaml += `  stem: [${peopleArr(p.stem)}]\n`;
        yaml += `  roots: [${peopleArr(p.roots)}]\n`;
        yaml += `  minerals: [${peopleArr(p.minerals)}]\n`;
    }

    // Keep page identity across a backup so a refresh updates the same tasks.
    if (zones.some(zone => zone.some(item => item.notion))) {
        yaml += 'notionPages:\n';
        for (const zone of ['flowers', 'stem', 'roots', 'minerals'] as const) {
            if (p[zone].some(item => item.notion)) {
                yaml += `  ${zone}: ${JSON.stringify(p[zone].map(notionBackupFields))}\n`;
            }
        }
    }

    // Keep recoverable cells out of the four live lists. Ordinary exports stay byte-identical.
    if (p.setAside?.length) {
        yaml += 'setAside: ' + JSON.stringify(readAside(p.setAside).map(item =>
            item.imagePath ? { ...item, imagePath: toVaultAssetPath(item.imagePath) } : item)) + '\n';
    }

    return yaml;
}

function stringifyProjectBody(p: ProjectData): string {
    const lines: string[] = [];

    const section = (heading: string, items: LayerItem[]) => {
        if (items.length === 0) return;
        lines.push(`## ${heading}`);
        for (const item of items) {
            const content = oneLine(item.content);
            lines.push(`- ${item.highlighted ? '**' + content + '**' : content}`);
        }
        lines.push('');
    };

    section('Flowers', p.flowers);
    section('Stem', p.stem);
    section('Roots', p.roots);
    section('Minerals', p.minerals);

    return lines.join('\n').trim();
}

/** The full `.md` file content for one plant. */
export function projectToMarkdown(project: ProjectData): string {
    const frontmatter = stringifyProjectFrontmatter(project);
    const body = stringifyProjectBody(project);
    return `---\n${frontmatter}---\n${body ? '\n' + body : ''}`;
}

/** File name Max used inside the vault folder. */
export function projectFileName(project: ProjectData): string {
    const safeName = project.seed.replace(/[^a-z0-9 _-]/gi, '').trim() || "Untitled Plant";
    return `${safeName}.md`;
}

// --- Import ---

interface Frontmatter {
    id?: string;
    type?: string;
    seed?: string;
    seedImagePath?: string;
    standby?: boolean;
    hue?: number;
    order?: number;
    plantType?: string;
    /** The line under the plant's name. Ours; absent from the plugin's files. */
    description?: unknown;
    dates?: Record<string, unknown>;
    /** The plant's tags: a list, or one line of them split by commas. Ours too. */
    tags?: unknown;
    setAside?: unknown;
    images?: Record<string, string[]>;
    bold?: Record<string, unknown>;
    notes?: Record<string, unknown>;
    notionPages?: Record<string, unknown>;
    /** Per zone, per cell: the account ids it is assigned to. Ours; absent from the plugin's files. */
    assignees?: Record<string, unknown>;
    // Old format: items in frontmatter YAML arrays
    flowers?: unknown[];
    stem?: unknown[];
    roots?: unknown[];
    minerals?: unknown[];
}

/** C0 control characters other than tab and line breaks, anywhere in the frontmatter. */
const CONTROL_CHARACTER = /[^\P{Cc}\t\n\r\x7F-\x9F]/u;

/**
 * Frontmatter read close to js-yaml's default schema: timestamps become
 * Dates, `<<` merges, a lone `\r` is a line break, and unknown tags, duplicate
 * keys or C0 control characters (also in comments) refuse the file. Unlike
 * js-yaml, `0b101` stays a string and C1 controls pass.
 */
function parseFrontmatter(src: string): Frontmatter | null {
    if (CONTROL_CHARACTER.test(src)) throw new Error('control character in frontmatter');
    const doc = parseDocument(src.replace(/\r\n?/g, '\n'), { customTags: ['timestamp'], merge: true });
    const problem = doc.errors[0] ?? doc.warnings[0];
    if (problem) throw problem;
    const data: unknown = doc.toJS();
    return data as Frontmatter | null;
}

/** A frontmatter value that is plain text, a number read as one included; anything else is nothing. */
function textOf(value: unknown): string | undefined {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return undefined;
}

/**
 * The description and tags a plant file carries, cleaned as the board keeps
 * them; a key is left out when there is nothing in it, so the plant stores no
 * empty field.
 */
function ownWordsOf(fm: Frontmatter): Pick<ProjectData, 'description' | 'tags'> {
    const description = descriptionOf({ description: textOf(fm.description) });
    const listed = Array.isArray(fm.tags) ? fm.tags : typeof fm.tags === 'string' ? fm.tags.split(',') : [];
    const tags = tagsOf({ tags: listed.map(textOf).filter((t): t is string => t !== undefined) });
    return {
        ...(description ? { description } : {}),
        ...(tags.length > 0 ? { tags } : {}),
    };
}

/** Unique enough that two id-less files imported in the same millisecond differ. */
let importCounter = 0;
function fallbackProjectId(basename: string): string {
    return `unknown_${simpleHash(basename)}_${Date.now()}_${importCounter++}`;
}

/**
 * Parse one plant file. Returns null when the file is not a garden cell.
 * `basename` is the file name without `.md`, used as the fallback seed.
 */
export function markdownToProject(contents: string, basename: string): ProjectData | null {
    const fmMatch = contents.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return null;

    let fm: Frontmatter;
    try {
        fm = parseFrontmatter(fmMatch[1]) ?? {};
    } catch (e) {
        console.error("Garden Cells: frontmatter parse failed", basename, e);
        return null;
    }
    if (!fm || fm.type !== 'garden-cell') return null;

    const projectId = fm.id || fallbackProjectId(basename);
    const setAside = readAside(fm.setAside).map(item =>
        item.imagePath ? { ...item, imagePath: fromVaultAssetPath(item.imagePath) } : item);

    // Detect new format: has 'images' key in frontmatter (even if empty)
    const isNewFormat = fm.images !== undefined;

    let flowers: LayerItem[] = [];
    let stem: LayerItem[] = [];
    let roots: LayerItem[] = [];
    let minerals: LayerItem[] = [];

    if (isNewFormat) {
        const bodyMatch = contents.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
        const body = bodyMatch ? bodyMatch[1] : '';
        const images = fm.images || {};

        // Parse body by splitting on ## headings (no regex $+m bug)
        const sections: Record<string, string> = {};
        let currentSection = '';
        let currentLines: string[] = [];
        for (const line of body.split('\n')) {
            const headingMatch = line.match(/^## (.+)/);
            if (headingMatch) {
                if (currentSection) sections[currentSection] = currentLines.join('\n');
                currentSection = headingMatch[1].trim();
                currentLines = [];
            } else {
                currentLines.push(line);
            }
        }
        if (currentSection) sections[currentSection] = currentLines.join('\n');

        const people = fm.assignees && typeof fm.assignees === 'object' ? fm.assignees : {};

        // Setting one of two identically titled cells aside shifts the other
        // into its old position. Keep the saved id available for restoration.
        const usedIds = new Set(setAside.map(item => item.id));
        const generatedId = (content: string, index: number) => {
            const base = 'item_' + simpleHash(content) + '_' + index;
            let id = base;
            for (let suffix = 1; usedIds.has(id); suffix++) id = base + '_' + suffix;
            usedIds.add(id);
            return id;
        };

        const parseListItems = (sectionName: string, category: string): LayerItem[] => {
            const sectionBody = sections[sectionName] || '';
            const imgPaths = Array.isArray(images[category]) ? images[category] : [];
            const zonePeople: unknown[] = Array.isArray(people[category]) ? people[category] : [];
            const notes = fm.notes?.[category];
            const dates = fm.dates?.[category];
            const formatting = fm.bold?.[category];
            const pages = fm.notionPages?.[category];
            return sectionBody.split('\n')
                .map(line => line.trim())
                // "- x" and a bare "-" (an emptied cell); "---" and "-- x" are not list items.
                .filter(line => /^-(?: |$)/.test(line))
                .map((line, idx) => {
                    // Strip checkbox syntax if present (backward compat), then strip bullet
                    const stripped = line.replace(/^- \[[ x]\] /, '').replace(/^-(?: |$)/, '');
                    // Check for **highlighted** syntax
                    const isHighlighted = /^\*\*(.+)\*\*$/.test(stripped);
                    const content = isHighlighted ? stripped.replace(/^\*\*(.+)\*\*$/, '$1') : stripped;
                    const raw = imgPaths[idx];
                    const imgPath: string | undefined = raw ? fromVaultAssetPath(String(raw)) : undefined;
                    const assignees = assigneesOf({ assignees: zonePeople[idx] });
                    const note: unknown = Array.isArray(notes) ? notes[idx] : undefined;
                    const bold = boldRanges(Array.isArray(formatting) ? formatting[idx] : undefined, content.length);
                    const notion = notionBackupFields(Array.isArray(pages) ? pages[idx] : undefined);

                    return {
                        id: notion?.id ?? generatedId(content, idx),
                        content: content,
                        ...readDates(Array.isArray(dates) ? dates[idx] : undefined),
                        ...(bold.length ? { bold } : {}),
                        ...(typeof note === 'string' && note ? { note } : {}),
                        isComplete: false,
                        ...notion,
                        highlighted: isHighlighted || undefined,
                        imagePath: imgPath,
                        ...(assignees.length > 0 ? { assignees } : {}),
                    };
                });
        };

        flowers = parseListItems('Flowers', 'flowers');
        stem = parseListItems('Stem', 'stem');
        roots = parseListItems('Roots', 'roots');
        minerals = parseListItems('Minerals', 'minerals');
    } else {
        // Old format: items in frontmatter YAML arrays
        const parseArr = (arr: unknown[] | undefined): LayerItem[] => {
            if (!arr) return [];
            return arr.map((raw) => {
                const i = (raw ?? {}) as Partial<LayerItem>;
                const assignees = assigneesOf(i);
                return {
                    id: i.id || 'unknown',
                    content: i.content || '',
                    isComplete: i.isComplete || false,
                    imagePath: i.imagePath ? fromVaultAssetPath(i.imagePath) : undefined,
                    ...(assignees.length > 0 ? { assignees } : {}),
                };
            });
        };
        flowers = parseArr(fm.flowers);
        stem = parseArr(fm.stem);
        roots = parseArr(fm.roots).reverse();
        minerals = parseArr(fm.minerals).reverse();
    }

    return {
        id: projectId,
        ...(setAside.length ? { setAside } : {}),
        name: basename,
        seed: typeof fm.seed === 'string' && fm.seed !== '' ? fm.seed : basename,
        seedImagePath: fm.seedImagePath ? fromVaultAssetPath(fm.seedImagePath) : undefined,
        standby: fm.standby === true,
        hue: typeof fm.hue === 'number' ? fm.hue : 0,
        order: typeof fm.order === 'number' ? fm.order : 0,
        plantType: fm.plantType || 'plant_1',
        ...ownWordsOf(fm),
        ...readDates(fm.dates?.seed),
        roots,
        stem,
        flowers,
        minerals
    };
}
