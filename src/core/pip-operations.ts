import type { GardenApp } from './app';
import type { LayerName, ProjectData } from './model';

export type GardenCommand =
    | { kind: 'rename'; garden: string; name: string }
    | { kind: 'delete'; garden: string }
    | { kind: 'move'; plant: string; from: string; to: string };

export type PlantCommand =
    | { kind: 'grow'; plant: string; create: boolean }
    | { kind: 'remove'; layer: LayerName | 'plant' | 'any'; name: string; all: boolean };

export const nameKey = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const label = (s = '') => s.trim().replace(/^["“](.+)["”]$/, '$1');
const garden = (s = '') => /^(?:this|current|the|this garden|current garden|the garden)$/i.test(s) ? '' : label(s.replace(/^(?:the )?garden /i, ''));
const layers: Record<string, LayerName | 'plant'> = {
    plant: 'plant', project: 'plant', task: 'minerals', mineral: 'minerals', root: 'roots', stem: 'stem', flower: 'flowers',
    plante: 'plant', prosjekt: 'plant', oppgave: 'minerals', oppgåve: 'minerals', blomst: 'flowers', rot: 'roots',
};

export function requestList(message: string) {
    const text = message.trim();
    if (/^(?:add tasks|tasks|add these tasks|legg til oppgaver|legg til oppgåver)\s*:/i.test(text)) return;
    const commands = text.split(/\s*(?:\r?\n|;\s+|,?\s+(?:(?:and |og )?then|deretter|og så)\s+|,?\s+(?:and|og)\s+(?=(?:add|assign(?! it to)|reassign|unassign|tildel(?! den til)|rename|change|set|make|create|move|delete|complete|highlight|plan|lag|flytt|slett)\b))\s*/i)
        .map(s => s.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '')).filter(Boolean);
    if (commands.length < 2) return;
    if (!commands.every(command => /^(?:add|assign|reassign|unassign|split|distribute|tildel|fordel|make|create|rename|change|set|switch|move|transfer|delete|remove|complete|highlight|prioritize|reopen|schedule|plant|grow|plan|pack|study|pancakes?|tall|full|lag|slett|flytt|planlegg|pannekake\w*|https?:\/\/)\b/i.test(command))) return;
    const grouped: string[] = [];
    for (let i = 0; i < commands.length; i++) {
        const add = /^add (?:a )?task(?:\s*:\s*|\s+)(.+)$/i;
        const first = add.exec(commands[i]);
        if (!first) {
            grouped.push(commands[i]);
            continue;
        }
        const tasks = [first[1]];
        while (i + 1 < commands.length && add.test(commands[i + 1])) tasks.push(add.exec(commands[++i])![1]);
        grouped.push(tasks.length === 1 ? commands[i] : 'Add tasks:\n- ' + tasks.join('\n- '));
    }
    return grouped;
}

export function operation(message: string): PlantCommand | GardenCommand | undefined {
    const request = message.trim().replace(/^(?:hey )?pip[, ]+/i, '');
    const text = (/^(?:(?:can|could|would|will) you |kan du )/i.test(request) ? request.replace(/\?$/, '') : request)
        .replace(/^(?:(?:can|could|would|will) you |kan du )?(?:please )?/i, '')
        .replace(/[.!]+$/, '').trim();
    if (/[?\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(text)) return;
    const rename = /^(?:rename|change (?:the )?name of|changename of|endre (?:namn|navn) på|gi nytt navn til) (?:(?:the|this|current|my) )?(?:garden|hagen?)(?: (.+?))? (?:to|til) (.+)$/i.exec(text)
        ?? /^change (?:the )?garden name(?: of (.+?))? to (.+)$/i.exec(text);
    if (rename) return { kind: 'rename', garden: label(rename[1]), name: label(rename[2]) };
    const move = /^(?:move|transfer|flytt) (?:(?:the )?(?:plant|project|planten?|prosjektet) )?(.+?)(?: (?:from|frå|fra) (.+?))? (?:to|into|til) (.+)$/i.exec(text);
    if (move) return { kind: 'move', plant: label(move[1]), from: garden(move[2]), to: garden(move[3]) };
    const del = /^(?:delete|remove|erase|slett|fjern) (?:the )?(?:garden(?: space)?|hagen?) (?:called |named )?(.+)$/i.exec(text);
    if (del) return { kind: 'delete', garden: label(del[1]) };
    if (/^(?:delete|remove|slett) (?:this garden|current garden|denne hagen)$/i.test(text)) return { kind: 'delete', garden: '' };
    const remove = /^(?:delete|remove|erase|slett|fjern) (?:the )?(?:(all) )?(plant|project|task|mineral|root|stem|flower|plante|prosjekt|oppgave|oppgåve|blomst|rot)s?(?: (?:named |called )?(.+))?$/i.exec(text);
    if (remove) {
        return { kind: 'remove', layer: layers[remove[2].toLowerCase()], name: label(remove[3]), all: !!remove[1] && !remove[3] };
    }
    if (/^(?:delete|remove|erase|slett|fjern) (?:this (?:plant|project)|denne plant[ae]n)$/i.test(text)) {
        return { kind: 'remove', layer: 'plant', name: 'this', all: false };
    }
    const named = /^(?:delete|slett) (.+)$/i.exec(text);
    if (named) return { kind: 'remove', layer: 'any', name: label(named[1]), all: false };
    const tall = '(?:tall|full|høy|høg|stor)';
    const make = new RegExp('^(?:(?:create|make|plant|grow|lag) )?(?:(?:a|an|en|ein|ei|new|ny) )?' + tall + ' (?:plant|project|plante|prosjekt)(?: (?:called |named |for |som heiter )?(.+))?$', 'i').exec(text);
    if (make) return { kind: 'grow', create: true, plant: label(make[1]) };
    const grow = new RegExp('^(?:(?:make|grow|gjør|gjer) (?:(?:the )?plant )?(.+?) )?' + tall + '$', 'i').exec(text);
    if (grow) return { kind: 'grow', create: false, plant: label(grow[1]) || 'this' };
}

export function resolvePlant(projects: ProjectData[], name: string, selected?: ProjectData) {
    if (/^(?:it|this|(?:this |the |my )?(?:plant|project)|denne|planten|planta|denne planten|denne planta)$/i.test(name) && selected && projects.includes(selected)) return selected;
    const matches = projects.filter(p => nameKey(p.seed || p.name) === nameKey(name));
    if (!name || matches.length !== 1) throw new Error(matches.length > 1 ? 'Several plants share that name.' : 'Which plant? Use the exact name.');
    return matches[0];
}

export function fillPlant(app: GardenApp, plant: ProjectData) {
    for (const layer of ['stem', 'flowers'] as const) {
        const labels = layer === 'stem'
            ? ['First idea', 'Research', 'Sketches', 'First draft', 'Feedback', 'Revision', 'Final touches', 'Review']
            : ['Working example', 'Finished piece', 'What I learned'];
        for (const label of labels) {
            const content = plant[layer].some(cell => cell.content === label) ? label + ' ' + (plant[layer].length + 1) : label;
            plant[layer].push({
                id: 'item_' + crypto.randomUUID(), content, isComplete: true,
                imagePath: app.assetManager.assignRandomImage(layer, plant.plantType) || undefined,
            });
        }
    }
}

export function plantOperation(app: GardenApp, cmd: PlantCommand, selected?: ProjectData) {
    const plants = app.gardenData;
    if (cmd.kind === 'grow') {
        const target = resolvePlant(plants, cmd.plant, selected);
        return { target, apply: async () => {
            if (resolvePlant(app.gardenData, cmd.plant, selected) !== target) throw new Error('The plant changed.');
            fillPlant(app, target);
            app.view?.scheduleRender();
            return await app.saveGardenData() ? 'Added 8 stems and 3 flowers.' : 'Changed here. Check sync.';
        } };
    }
    const { name, layer, all } = cmd;
    const group = layer === 'any' && plants.some(p => nameKey(p.seed || p.name) === nameKey(name)) ? 'plant' : layer;
    const zones: LayerName[] = ['minerals', 'roots', 'stem', 'flowers'];
    if (group === 'plant') {
        if (layer === 'any' && selected && zones.some(z => selected[z].some(c => nameKey(c.content) === nameKey(name)))) {
            throw new Error('Use “delete plant” or “delete task” with the name.');
        }
        const targets = all ? [...plants] : [resolvePlant(plants, name, selected)];
        if (!targets.length) throw new Error('No plants to delete.');
        const before = JSON.stringify(targets);
        return { target: targets[0], apply: async () => {
            const live = all ? app.gardenData : [resolvePlant(app.gardenData, name, selected)];
            if (JSON.stringify(live) !== before) throw new Error('The plant changed. Try again.');
            const message = targets.length === 1 ? 'Deleted “' + targets[0].seed + '”.' : 'Deleted ' + targets.length + ' plants.';
            return await app.removeProjects(live, new Date().toISOString()) ? message : 'Removed here. Check sync.';
        } };
    }
    if (!selected || !name && !all) throw new Error('Which item? Use its name or number.');
    const index = /^#?(\d+)$/.exec(name);
    const matches = (group === 'any' ? zones : [group]).flatMap(z => selected[z].flatMap((item, i) =>
        all || (index ? i + 1 === Number(index[1]) : nameKey(item.content) === nameKey(name)) ? [{ z, item }] : []));
    if (!matches.length || (!all && matches.length !== 1)) throw new Error(matches.length ? 'Several items match. Use a number.' : 'No matching item.');
    const before = JSON.stringify(selected);
    return { target: selected, apply: async () => {
        if (!app.gardenData.includes(selected) || JSON.stringify(selected) !== before) throw new Error('The plant changed. Try again.');
        for (const { z, item } of matches) selected[z].splice(selected[z].indexOf(item), 1);
        app.view?.scheduleRender();
        if (!await app.saveGardenData()) return 'Removed here. Check sync.';
        return matches.length === 1 ? 'Deleted “' + matches[0].item.content + '”.' : 'Deleted ' + matches.length + ' items.';
    } };
}
