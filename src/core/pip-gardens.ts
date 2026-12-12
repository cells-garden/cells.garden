import type { SupabaseClient } from '@supabase/supabase-js';
import type { GardenApp } from './app';
import type { Garden, ProjectData } from './model';
import { nameKey as key, type GardenCommand } from './pip-operations';
import { renameGarden } from './sharing';

type Row = { id: string; name: string; user_id: string | null; owner_id: string | null };
type Saved = { id: string; rev: number; data: Garden };

export async function manageGarden(client: SupabaseClient, app: GardenApp, command: GardenCommand, context: {
    uid: string; active: string; current: () => boolean; renamed: (id: string, name: string) => void;
    leave: () => Promise<void>; refresh: () => Promise<void>;
}) {
    const { uid, active, current } = context;
    const guard = () => {
        if (!current() || app.account?.userId !== uid) throw new Error('The garden changed. Try again.');
    };
    guard();
    const { data, error } = await client.from('gardens').select('id, name, user_id, owner_id').order('name');
    if (error || !data) throw new Error('Could not load your gardens.');
    guard();
    const gardens = data as Row[];
    function find(name: string) {
        const matches = gardens.filter(g => !name ? g.id === active : key(g.name) === key(name) ||
            (g.user_id === uid && key(name) === 'my garden'));
        if (matches.length !== 1) throw new Error(matches.length ? 'Several gardens share that name.' : 'No matching garden.');
        return matches[0];
    }
    if (command.kind !== 'move') {
        const garden = find(command.garden);
        if (garden.owner_id !== uid && garden.user_id !== uid) throw new Error('Only the owner can change that garden.');
        if (command.kind === 'rename') {
            await renameGarden(client, garden.id, command.name);
            context.renamed(garden.id, command.name);
            return 'Renamed garden to “' + command.name + '”.';
        }
        if (garden.user_id) throw new Error('Your primary garden cannot be deleted.');
        if (garden.id === active) await app.finishSaves();
        guard();
        const removed = await client.from('gardens').delete().eq('id', garden.id).eq('owner_id', uid)
            .eq('name', garden.name).is('user_id', null).select('id');
        if (removed.error || !removed.data?.length) throw new Error('Could not delete that garden.');
        if (garden.id === active && current()) await context.leave();
        return 'Deleted “' + garden.name + '”.';
    }
    const from = find(command.from);
    const to = /^(?:the )?next garden$/i.test(command.to)
        ? gardens[(gardens.indexOf(from) + 1) % gardens.length] : find(command.to);
    if (from.id === to.id) throw new Error('Choose a different garden.');
    await app.finishSaves();
    guard();
    const result = await client.from('gardens').select('id, rev, data').in('id', [from.id, to.id]);
    const rows: Saved[] | null = result.data;
    const source = rows?.find(r => r.id === from.id);
    const target = rows?.find(r => r.id === to.id);
    if (result.error || !source || !target || !Array.isArray(source.data?.projects) || !Array.isArray(target.data?.projects)) {
        throw new Error('Both gardens need to be online.');
    }
    const matches = source.data.projects.filter(p => key(p.seed || p.name) === key(command.plant));
    if (matches.length !== 1) throw new Error(matches.length ? 'Several plants share that name.' : 'No matching plant.');
    const plant = matches[0];
    if (!plant.id || source.data.projects.filter(p => p.id === plant.id).length !== 1) throw new Error('The plant changed.');
    if (from.id === active && !app.gardenData.some(p => p.id === plant.id && key(p.seed || p.name) === key(command.plant))) {
        throw new Error('The plant changed. Try again.');
    }
    if (target.data.projects.some(p => p.id === plant.id || key(p.seed || p.name) === key(command.plant))) {
        throw new Error('That plant already exists in “' + to.name + '”.');
    }
    const now = new Date().toISOString();
    const write = async (row: Saved, changes: Partial<Garden>) => {
        const next = { ...row.data, ...changes, updatedAt: now };
        const { data, error } = await client.from('gardens').update({ data: next, updated_at: now })
            .eq('id', row.id).eq('rev', row.rev).select('rev');
        return error ? undefined : data?.[0]?.rev as number | undefined;
    };
    guard();
    const moved: ProjectData = { ...plant, order: target.data.projects.length, updatedAt: now };
    if (target.data.pressedProjects?.[plant.id]) moved.id = 'proj_' + crypto.randomUUID();
    const inserted = await write(target, { projects: [...target.data.projects, moved] });
    if (inserted === undefined) throw new Error('The destination changed. Nothing moved.');
    const removed = current() && await write(source, {
        projects: source.data.projects.filter(p => p.id !== plant.id).map((p, order) => ({ ...p, order })),
        pressedProjects: { ...source.data.pressedProjects, [plant.id]: now },
    });
    if (removed === undefined || removed === false) {
        const original = await client.from('gardens').select('data').eq('id', source.id).maybeSingle();
        const stillThere = (original.data?.data as Garden | undefined)?.projects?.some(p => p.id === plant.id);
        if (stillThere && current() && await write({ ...target, rev: inserted }, target.data) !== undefined) {
            throw new Error('The source changed. Nothing moved.');
        }
        throw new Error('Saved to “' + to.name + '”. Check the original before retrying.');
    }
    if (current() && (active === from.id || active === to.id)) await context.refresh();
    return 'Moved “' + command.plant + '” to “' + to.name + '”.';
}
