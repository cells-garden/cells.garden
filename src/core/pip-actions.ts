import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import { dateText, readDates } from './dates';
import { pressFlower } from './logbook';
import type { LayerItem, ProjectData } from './model';
import { privateReady } from './private-garden';

export type PipAction = {
    kind: 'add_task' | 'add_root' | 'add_flower' | 'complete_task' | 'prioritize_task' | 'reopen_task'
        | 'highlight_task' | 'focus' | 'rest' | 'resume' | 'press_flower' | 'set_due';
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
    const command = text.toLowerCase().replace(/[!.]+$/, '');
    if (command === 'focus' || command === 'rest' || command === 'resume') {
        return { kind: command, index: 0, text: '' };
    }
    if (command === 'press flower' || command === 'press a flower') return { kind: 'press_flower', index: 0, text: '' };
}

export function unavailableReason(project: ProjectData, action: PipAction) {
    if (action.text.length > 180) return 'Use up to 180 characters.';
    if (action.kind === 'prioritize_task' && action.index === 1) return 'Already first.';
    if (action.kind === 'highlight_task' && openTasks(project)[action.index - 1]?.highlighted) return 'Already highlighted.';
    if (action.kind === 'add_task' && (containsTitle(project.minerals, action.text) || containsTitle(finished(project), action.text))) {
        return 'That task already exists.';
    }
    return 'Can’t make that change here.';
}

const openTasks = (project: ProjectData) => project.minerals.filter(task => !task.isComplete).slice(0, 25);
const finished = (project: ProjectData) => project.stem.slice(-5);
const flowers = (project: ProjectData) => project.flowers.slice(0, 10);
const title = (text: string, limit: number) => text.trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
const cellTitle = (cell: LayerItem) => title(cell.content, 180);
const normalized = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const containsTitle = (items: LayerItem[], text: string) => {
    const key = normalized(text);
    return items.some(item => normalized(item.content) === key);
};

/** Only these titles may leave the garden when the gardener opts in. */
export function pipContext(project: ProjectData) {
    return {
        name: title(project.seed.trim() || project.name, 150),
        tasks: openTasks(project).map(cellTitle),
        roots: project.roots.slice(0, 5).map(cellTitle),
        finished: finished(project).map(cellTitle),
        flowers: flowers(project).map(cellTitle),
    };
}

const targets = { minerals: openTasks, stem: finished, flowers };

/** Reordering is safe only while the original item still has a unique, complete title in the outline. */
function resolveTarget(project: ProjectData, layer: keyof typeof targets, id: string, content: string) {
    const rows = targets[layer](project);
    const item = rows.find(cell => cell.id === id);
    if (!item || item.content !== content || !id.trim() || !content.trim() || cellTitle(item) !== content.trim()) return;
    const key = normalized(content);
    if (rows.some(cell => cell !== item && normalized(cellTitle(cell)) === key)) return;
    const matches = [project.minerals, project.roots, project.stem, project.flowers, project.setAside ?? []]
        .reduce((count, items) => count + items.filter(cell => cell.id === id).length, 0);
    if (matches === 1) return item;
}

/** Suggestions carry no authority. Each button captures one local operation and its scope. */
export function pipPlan(app: GardenApp, project: ProjectData, actions: PipAction[], shared: boolean | 'local'): Confirmation[] {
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
    for (const action of actions) {
        if (!action || typeof action.text !== 'string' || action.text.length > 180 || !Number.isSafeInteger(action.index)) continue;
        const { kind, index } = action;
        if (index < 0 || (index > 0 && shared !== true && shared !== 'local')) continue;
        const taskChange = kind === 'prioritize_task' || kind === 'reopen_task' || kind === 'highlight_task';
        if (taskChange && (!index || action.text !== '')) continue;
        if (index && !taskChange && kind !== 'focus' && kind !== 'complete_task' && kind !== 'press_flower' && kind !== 'set_due') continue;
        const layer = kind === 'press_flower' ? 'flowers' : kind === 'reopen_task' ? 'stem' : 'minerals';
        const target = index ? targets[layer](project)[index - 1] : undefined;
        if (index && (!target?.id || !resolveTarget(project, layer, target.id, target.content))) continue;
        const targetId = target?.id;
        const content = target?.content;
        const text = action.text.trim();
        const subject = target ? '“' + content + '” in ' + projectTitle : projectTitle;
        const offer = (
            label: string,
            run: (live: ProjectData, item?: LayerItem) => string | Promise<string>,
            available?: (live: ProjectData, item?: LayerItem) => boolean,
        ) => {
            if (plan.some(button => normalized(button.label) === normalized(label))) return;
            if (available && !available(project, target)) return;
            let used = false;
            plan.push({
                label,
                opensView: kind === 'focus' || kind === 'press_flower',
                async apply() {
                    if (used) throw new Error('This action was already used.');
                    used = true;
                    const live = current();
                    if (!live) throw new Error(stale);
                    const item = targetId && content ? resolveTarget(live, layer, targetId, content) : undefined;
                    if (targetId && !item) throw new Error('That task or flower changed. Ask Pip again.');
                    if (available && !available(live, item)) throw new Error(stale);
                    return run(live, item);
                },
            });
        };
        switch (kind) {
            case 'set_due': {
                if (shared !== 'local' || (text && !readDates({ dueAt: text }).dueAt)) continue;
                const initial = (target ?? project).dueAt;
                const label = text ? subject + ' due ' + dateText(text) : 'Clear due date for ' + subject;
                offer(label + audience, (live, item) => {
                    const entry = item ?? live;
                    if (text) entry.dueAt = text;
                    else delete entry.dueAt;
                    return save(text ? 'Due ' + dateText(text) + '.' : 'Due date cleared.');
                }, (live, item) => (item ?? live).dueAt === initial && (initial ?? '') !== text);
                break;
            }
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
                }, live => !containsTitle(live[zone], text) && (zone !== 'minerals' || !containsTitle(finished(live), text)));
                break;
            }
            case 'prioritize_task':
                offer('Prioritize ' + subject + audience, (live, item) => {
                    if (!item) throw new Error(stale);
                    live.minerals.splice(live.minerals.indexOf(item), 1);
                    live.minerals.unshift(item);
                    return save('Task moved to the top.');
                }, (live, item) => openTasks(live)[0] !== item);
                break;
            case 'highlight_task':
                offer('Highlight ' + subject + audience, (_live, item) => {
                    if (!item) throw new Error(stale);
                    item.highlighted = true;
                    return save('Task highlighted.');
                }, (_live, item) => !item?.highlighted);
                break;
            case 'reopen_task':
                offer('Reopen ' + subject + audience, (live, item) => {
                    if (!item) throw new Error(stale);
                    item.imagePath = app.assetManager.assignRandomImage('minerals', live.plantType) || undefined;
                    item.isComplete = false;
                    live.stem.splice(live.stem.indexOf(item), 1);
                    live.minerals.unshift(item);
                    return save('Task reopened.');
                }, (live, item) => !!item && !containsTitle(live.minerals, item.content));
                break;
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
                }, (live, item) => app.focusId !== live.id || app.focusTask !== (item?.id ?? null));
                break;
            case 'rest':
            case 'resume': {
                const rest = kind === 'rest';
                const label = (rest ? 'Rest ' : 'Resume ') + projectTitle;
                offer(label, live => {
                    if (!app.decide(live, rest ? 'rest' : 'active')) throw new Error('Could not save on this device.');
                    return rest ? 'Project resting.' : 'Project resumed.';
                }, live => app.isResting(live) !== rest);
                break;
            }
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
