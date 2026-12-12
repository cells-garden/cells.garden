import type { GardenApp } from './app';
import { type ProjectData, PIXEL_SCALE, FIXED_STACK_STEP } from './model';
import { readPrivate, writePrivate } from './private-garden';
import { sourceId } from './project-tools';
import { openProjectHistory } from './reflections';
import { shelterDay } from './review-state';
import { tagsOf, tagKey } from './tags';

const stages = import.meta.glob<string>('../assets/reflections/shelter-*.png', { eager: true, import: 'default' });

export function drawShelter(world: HTMLElement, app: GardenApp, x: number, date: Date) {
    const saved = readPrivate<string>(app, 'shelter', '');
    const first = new Date(saved);
    const day = shelterDay(first, date);
    if (!Number.isFinite(first.getTime())) writePrivate(app, 'shelter', date.toISOString());
    const sprite = world.createEl('img', { cls: 'pip-shelter', attr: {
        src: stages['../assets/reflections/shelter-' + String(day).padStart(2, '0') + '.png'],
        alt: 'Pip’s shelter · Day ' + day + ' of 30', draggable: 'false',
    } });
    sprite.dataset.day = String(day);
    sprite.width = 68 * PIXEL_SCALE;
    sprite.height = 46 * PIXEL_SCALE;
    sprite.style.left = x + 'px';
}

/** Connect consecutive occurrences of a tag, rather than every possible pair.
 * An archived parent keeps a short, clickable link under its child. */
export function drawLinks(layer: HTMLElement, app: GardenApp, shown: ProjectData[], centre: (i: number) => number) {
    layer.querySelectorAll('.project-link').forEach(button => button.remove());
    if (app.focusId) return;
    const all = new Map(app.gardenData.map(p => [p.id, p]));
    const positions = new Map(shown.map((p, i) => [p.id, i]));
    const previous = new Map<string, number>();
    const archived = new Map<string, ProjectData>();
    for (const project of all.values()) {
        if (app.isArchived(project)) for (const tag of tagsOf(project)) archived.set(tagKey(tag), project);
    }
    const depth = (project: ProjectData) => Math.max(project.minerals.length, project.roots.length);
    const pairs = new Set<string>();
    function join(i: number, target: ProjectData, tag?: string) {
        const j = positions.get(target.id);
        if (j === i) return;
        const key = j === undefined ? 'hidden-' + i : [Math.min(i, j), Math.max(i, j)].join('-');
        if (pairs.has(key)) return;
        pairs.add(key);
        const title = (tag ? '#' + tag + ' · ' : 'Source · ') + target.seed + (app.isArchived(target) ? ' (archived)' : '');
        const button = layer.createEl('button', { type: 'button', cls: 'project-link', attr: { title, 'aria-label': title } });
        const a = centre(i), b = j === undefined ? a - 150 : centre(j);
        button.style.left = Math.min(a, b) + 'px';
        button.style.width = Math.abs(b - a) + 'px';
        button.style.backgroundSize = (j === undefined ? 150 : Math.abs(b - a) / Math.abs(i - j)) + 'px auto';
        const rows = Math.max(depth(shown[i]), j === undefined ? 0 : depth(target));
        button.style.top = 'calc(var(--sky) + ' + ((rows + 1) * FIXED_STACK_STEP + 8) + 'px)';
        for (const event of ['mousedown', 'touchstart', 'touchend']) button.addEventListener(event, e => e.stopPropagation());
        button.onclick = event => {
            event.stopPropagation();
            openProjectHistory(app, target);
        };
    }
    for (const [i, p] of shown.entries()) {
        const source = sourceId(app, p);
        const target = source && all.get(source);
        if (target) join(i, target);
        for (const tag of tagsOf(p)) {
            const key = tagKey(tag);
            const last = previous.get(key);
            if (last !== undefined) join(i, shown[last], tag);
            else {
                const parent = archived.get(key);
                if (parent) join(i, parent, tag);
            }
            previous.set(key, i);
        }
    }
}
