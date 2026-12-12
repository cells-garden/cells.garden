import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import { pressFlower } from './logbook';
import type { LayerItem, ProjectData } from './model';
import { privateReady } from './private-garden';
import { openReview } from './reflections';

export type PipAction = {
    kind: 'add_task' | 'add_root' | 'add_flower' | 'complete_task' | 'focus' | 'rest' | 'resume' | 'review' | 'press_flower';
    text: string;
    index: number;
};

type Confirmation = { label: string; apply: () => Promise<string>; opensView: boolean };
/** Exact, single-action instructions stay on device, outside online chat history. */
export function directAction(message: string): PipAction | undefined {
    const text = message.trim();
    const add = /^add (?:a )?(task|root|flower)(?:\s*:\s*|\s+)(.+)$/i.exec(text);
    if (add) {
        const noun = add[1].toLowerCase();
        const kind = noun === 'task' ? 'add_task' : noun === 'root' ? 'add_root' : 'add_flower';
        return { kind, index: 0, text: add[2].trim() };
    }
    const command = text.toLowerCase();
    if (command === 'focus' || command === 'review' || command === 'rest' || command === 'resume') {
        return { kind: command, index: 0, text: '' };
    }
    if (command === 'press flower' || command === 'press a flower') return { kind: 'press_flower', index: 0, text: '' };
}

const openTasks = (project: ProjectData) => project.minerals.filter(task => !task.isComplete).slice(0, 25);
const flowers = (project: ProjectData) => project.flowers.slice(0, 10);
const title = (text: string, limit: number) => text.trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
const cellTitle = (cell: LayerItem) => title(cell.content, 180);

/** Only these titles may leave the garden when the gardener opts in. */
export function pipContext(project: ProjectData) {
    return {
        name: title(project.seed.trim() || project.name, 150),
        tasks: openTasks(project).map(cellTitle),
        roots: project.roots.slice(0, 5).map(cellTitle),
        finished: project.stem.slice(-5).map(cellTitle),
        flowers: flowers(project).map(cellTitle),
    };
}

/** Resolve a previously offered title by its original ID, even after earlier actions or a sync. */
function resolveTarget(project: ProjectData, layer: 'minerals' | 'flowers', id: string, content: string) {
    const item = project[layer].find(cell => cell.id === id);
    if (!item || item.content !== content || (layer === 'minerals' && item.isComplete)) return;
    const matches = [project.minerals, project.roots, project.stem, project.flowers, project.setAside ?? []]
        .reduce((count, items) => count + items.filter(cell => cell.id === id).length, 0);
    if (matches === 1) return item;
}

/** Suggestions carry no authority. Each button captures one local operation and its scope. */
export function pipPlan(app: GardenApp, project: ProjectData, actions: PipAction[], shared: boolean): Confirmation[] {
    if (!EXTRAS || !privateReady(app) || !Array.isArray(actions)) return [];
    const { store, account } = app;
    const key = store.key;
    const user = account?.userId;
    const { id, seed, name, sharedPlantId } = project;
    const projectTitle = seed.trim() || name;
    const audience = account || sharedPlantId ? ' · Visible to everyone with access' : '';
    const stale = 'The project changed. Ask Pip again.';

    function current() {
        if (app.store !== store || app.store.key !== key || app.account !== account ||
            app.account?.userId !== user || !privateReady(app)) return;
        const matches = app.gardenData.filter(p => p.id === id);
        const live = matches[0];
        if (matches.length !== 1 || live.seed !== seed || live.name !== name || live.sharedPlantId !== sharedPlantId ||
            app.isArchived(live) || (app.focusId && app.focusId !== id)) return;
        return live;
    }

    if (!id || current() !== project) return [];

    async function save(message: string) {
        app.view?.scheduleRender();
        const saved = await app.saveGardenData();
        if (!current()) throw new Error(stale);
        if (!saved) throw new Error('Changed here, but the garden could not save. Check sync before trying again.');
        return message;
    }

    const plan: Confirmation[] = [];
    const tasks = openTasks(project);
    const results = flowers(project);
    for (const action of actions) {
        if (!action || typeof action.text !== 'string' || action.text.length > 180 || !Number.isSafeInteger(action.index)) continue;
        const { kind, index } = action;
        if (index < 0 || (index > 0 && shared !== true)) continue;
        const layer = kind === 'press_flower' ? 'flowers' : 'minerals';
        const target = (layer === 'flowers' ? results : tasks)[index - 1];
        if (index && kind !== 'focus' && kind !== 'complete_task' && kind !== 'press_flower') continue;
        if (index && (!target?.id || !target.content.trim() || !resolveTarget(project, layer, target.id, target.content))) continue;
        const targetId = target?.id;
        const content = target?.content;
        const text = action.text.trim();
        const subject = target ? '“' + content + '” in ' + projectTitle : projectTitle;
        const offer = (label: string, run: (live: ProjectData, item?: LayerItem) => string | Promise<string>) => {
            let used = false;
            plan.push({
                label,
                opensView: kind === 'focus' || kind === 'review' || kind === 'press_flower',
                async apply() {
                    if (used) throw new Error('This action was already used.');
                    used = true;
                    const live = current();
                    if (!live) throw new Error(stale);
                    const item = targetId ? resolveTarget(live, layer, targetId, content) : undefined;
                    if (targetId && !item) throw new Error('That task or flower changed. Ask Pip again.');
                    return run(live, item);
                },
            });
        };
        switch (kind) {
            case 'add_task':
            case 'add_root':
            case 'add_flower': {
                if (!text || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(text)) break;
                const zone = kind === 'add_task' ? 'minerals' : kind === 'add_root' ? 'roots' : 'flowers';
                const noun = kind === 'add_task' ? 'task' : kind === 'add_root' ? 'root' : 'flower';
                offer('Add ' + noun + ' “' + text + '” to ' + projectTitle + audience, live => {
                    live[zone].unshift({
                        id: 'item_' + crypto.randomUUID(), content: text, isComplete: zone === 'flowers',
                        imagePath: app.assetManager.assignRandomImage(zone, live.plantType) || undefined,
                    });
                    return save('Added the ' + noun + '.');
                });
                break;
            }
            case 'complete_task':
                if (target) offer('Complete ' + subject + audience, (live, item) => {
                    if (!item) throw new Error(stale);
                    // Same move as Convert to stem. Keep notes, assignments, formatting and imported fields.
                    item.imagePath = app.assetManager.assignRandomImage('stem', live.plantType) || undefined;
                    live.minerals.splice(live.minerals.indexOf(item), 1);
                    live.stem.push(item);
                    return save('Task completed.');
                });
                break;
            case 'focus':
                offer('Focus on ' + subject, (live, item) => {
                    if (app.isResting(live)) throw new Error('Resume this project before focusing.');
                    app.setFocus(live, item);
                    return 'Focus started.';
                });
                break;
            case 'rest':
            case 'resume': {
                const rest = kind === 'rest';
                if (app.isResting(project) === rest) break;
                const note = rest && text ? text : undefined;
                const label = (rest ? 'Rest ' : 'Resume ') + projectTitle + (note ? ' · Private note “' + note + '”' : '');
                offer(label, live => {
                    if (app.isResting(live) === rest) throw new Error(stale);
                    if (!app.decide(live, rest ? 'rest' : 'active', note)) throw new Error('Could not save on this device.');
                    return rest ? 'Project resting.' : 'Project resumed.';
                });
                break;
            }
            case 'review':
                offer('Review ' + projectTitle, live => {
                    openReview(app, live);
                    return 'Review opened.';
                });
                break;
            case 'press_flower':
                offer(target ? 'Open flower ' + subject : 'Press a flower from ' + projectTitle, (live, item) => {
                    pressFlower(app, live, item);
                    return 'Logbook opened.';
                });
                break;
        }
    }
    return plan;
}
