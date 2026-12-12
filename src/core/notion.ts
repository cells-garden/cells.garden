import type { AssetManager } from './assets';
import type { Garden, LayerItem, LayerName, ProjectData } from './model';
import { simpleHash } from './model';

const layers: LayerName[] = ['minerals', 'stem', 'roots', 'flowers'];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const NOTION_FILE_LIMIT = 5 * 1024 * 1024;

interface Source { id: string; title: string }
interface Task extends Source { layer: LayerName; isComplete: boolean }
export interface NotionTasks { source: Source; tasks: Task[] }

/** Match only page IDs written by our exporter. Ignore unrelated frontmatter. */
export function notionBackupFields(value: unknown): Partial<LayerItem> | undefined {
    if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string'
        || !value.id.startsWith('notion_page_') || !uuid.test(value.id.slice('notion_page_'.length))
        || !('notion' in value) || !('isComplete' in value) || typeof value.isComplete !== 'boolean') return;
    const ref = value.notion;
    if (!ref || typeof ref !== 'object' || !('title' in ref) || typeof ref.title !== 'string' || ref.title.length > 2000
        || !('layer' in ref) || !('isComplete' in ref) || typeof ref.isComplete !== 'boolean') return;
    const layer = layers.find(key => key === ref.layer);
    if (layer) return {
        id: value.id, isComplete: value.isComplete,
        notion: { title: ref.title, layer, isComplete: ref.isComplete },
    };
}

function named(value: unknown, limit: number): Source {
    if (value && typeof value === 'object' && 'id' in value && 'title' in value) {
        const { id, title } = value;
        if (typeof id === 'string' && uuid.test(id) && typeof title === 'string' && title.trim() && title.length <= limit) {
            return { id, title: title.trim().replace(/[\r\n]+/g, ' ') };
        }
    }
    throw new Error('Each source and task needs a valid Notion ID and title.');
}

/** Validate the entire transfer before offering to change the open garden. */
export function readNotionTasks(value: unknown): NotionTasks {
    if (!value || typeof value !== 'object' || !('format' in value) || value.format !== 'cells.garden/notion'
        || !('version' in value) || value.version !== 1 || !('source' in value)
        || !('tasks' in value) || !Array.isArray(value.tasks) || !value.tasks.length || value.tasks.length > 10_000) {
        throw new Error('Choose a .notion.json file with 1 to 10,000 tasks from the cells.garden connector.');
    }
    const source = named(value.source, 200);
    const ids = new Set<string>();
    const tasks = value.tasks.map((row: unknown): Task => {
        const task = named(row, 2000);
        if (ids.has(task.id)) throw new Error('This file contains duplicate Notion pages.');
        ids.add(task.id);
        if (row && typeof row === 'object' && 'layer' in row && 'isComplete' in row && typeof row.isComplete === 'boolean') {
            const layer = layers.find(key => key === row.layer);
            if (layer) return { ...task, layer, isComplete: row.isComplete };
        }
        throw new Error('Each task needs a valid layer and completion state.');
    });
    return { source, tasks };
}

type PlantAssets = Pick<AssetManager, 'getPlantTypeImagePath'>;

function sprite(layer: LayerName, key: string, plantType: string, assets: PlantAssets) {
    const n = simpleHash(key);
    switch (layer) {
        case 'minerals': return 'minerals/mineral' + (n % 12 + 1) + '.png';
        case 'roots': return 'roots/root' + (n % 6 + 1) + '.png';
        case 'stem':
        case 'flowers': return assets.getPlantTypeImagePath(layer, plantType, n) ?? undefined;
    }
}

/** A refresh never removes a task, overwrites a local edit or updates someone else's shared plant. */
export function planNotionImport(current: Garden, { source, tasks }: NotionTasks, assets: PlantAssets) {
    const id = 'notion_' + source.id;
    const target = current.projects.find(p => p.id === id);
    if (target?.sharedPlantId) throw new Error('This plant is shared. Import into a personal garden instead.');
    const project: ProjectData = target ? {
        ...target, minerals: [...target.minerals], stem: [...target.stem], roots: [...target.roots], flowers: [...target.flowers],
    } : {
        id, seed: source.title, name: source.title, order: current.projects.length, plantType: 'plant_1',
        standby: false, hue: 0, seedImagePath: 'seeds/seed1.png', minerals: [], stem: [], roots: [], flowers: [],
    };
    const seen = new Map<string, { item: LayerItem; layer: LayerName; index: number } | null>();
    for (const plant of current.projects) {
        // A task put aside is still in the garden. Only an explicit restore should bring it back.
        if (Array.isArray(plant.setAside)) {
            for (const item of plant.setAside) if (item?.id) seen.set(item.id, null);
        }
        for (const layer of layers) {
            plant[layer].forEach((item, index) => {
                if (item.id.startsWith('notion_page_')) {
                    seen.set(item.id, plant !== target || seen.has(item.id) ? null : { item, layer, index });
                }
            });
        }
    }
    let added = 0, updated = 0, protectedCount = 0;
    const moved = new Set<LayerItem>();
    for (const { id: pageId, title, layer, isComplete } of tasks) {
        const cellId = 'notion_page_' + pageId;
        const old = seen.get(cellId);
        if (old === null) {
            protectedCount++;
            continue;
        }
        const notion = { title, layer, isComplete };
        if (old) {
            const previous = old.item.notion;
            if (title === old.item.content && layer === old.layer && isComplete === old.item.isComplete) continue;
            if (!previous || previous.title !== old.item.content || previous.layer !== old.layer || previous.isComplete !== old.item.isComplete) {
                protectedCount++;
                continue;
            }
            const next = { ...old.item, content: title, isComplete, notion };
            if (title !== old.item.content) delete next.bold;
            if (layer === old.layer) project[layer][old.index] = next;
            else {
                moved.add(old.item);
                project[layer].push({ ...next, imagePath: sprite(layer, pageId, project.plantType, assets) });
            }
            updated++;
        } else {
            const note = 'https://app.notion.com/p/' + pageId.replaceAll('-', '');
            const imagePath = sprite(layer, pageId, project.plantType, assets);
            project[layer].push({ id: cellId, content: title, isComplete, imagePath, note, notion });
            added++;
        }
    }
    if (moved.size) for (const layer of layers) project[layer] = project[layer].filter(item => !moved.has(item));
    const projects = target ? current.projects.map(p => p === target ? project : p) : [...current.projects, project];
    return { garden: { ...current, projects }, added, updated, protectedCount };
}
