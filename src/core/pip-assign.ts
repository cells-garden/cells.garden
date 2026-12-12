import type { Account, GardenApp } from './app';
import { assigneesOf, newlyAssigned, setAssignees } from './assign';
import type { LayerItem, ProjectData } from './model';
import type { Person } from './people';

const key = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
const self = /^(?:me|myself|you|meg|meg selv|meg sjølv)$/i;
const ignored = new Set('that this these with from into make create first second next final step task work project update about more same after before last'.split(' '));
const terms = (text: string) => new Set((key(text).match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(word => !ignored.has(word)));

type Assignment = { task: string; person: string; mode: 'assign' | 'add' | 'remove' | 'split' };

export function assignmentRequest(message: string): Assignment | undefined {
    const text = message.trim().replace(/^(?:hey )?(?:pip[, ]+)?(?:(?:can|could|would) you |kan du )?(?:please )?/i, '')
        .replace(/[.!?]+$/, '');
    if (/^(?:(?:split|distribute|divide|assign) (?:all |the |these |open )*(?:tasks|work|minerals)(?: (?:between|among) (?:us|contributors|the team))?|fordel (?:alle )?(?:oppgavene|oppgåvene|oppgåver|oppgaver|arbeidet))$/i.test(text)) {
        return { task: 'all', person: '', mode: 'split' };
    }
    const match = /^(also assign|assign|reassign|delegate|give|unassign|tildel|gi)(?: (.+?))? (?:to|from|til|frå|fra) (.+)$/i.exec(text);
    if (!match || /[\p{Cc}\p{Bidi_Control}]/u.test(text)) return;
    if (/^gi nytt (?:navn|namn) til /i.test(text)) return;
    const mode = /^unassign/i.test(match[1]) ? 'remove' : /^also /i.test(match[1]) ? 'add' : 'assign';
    if (match[2] && /^(?:(?:the |all )?(?:tasks?|minerals?|oppg[aå]ve[rt]?)\b|#\d+$)/i.test(match[3])
        && !/^(?:task|oppg[aå]ve|mineral|#?\d)/i.test(match[2])) {
        return { task: match[3], person: match[2].replace(/^@/, '').trim(), mode };
    }
    return { task: match[2] ?? 'it', person: match[3].replace(/^@/, '').trim(), mode };
}

export function taskOwner(text: string) {
    const match = /^(.+?)\s+(?:(?:and |og )?(?:assign(?: it)? to|tildel(?: den)? til) |@)(.+)$/i.exec(text);
    if (!match) return;
    return { title: match[1].trim(), person: match[2].replace(/^@|[.!?]+$/g, '').trim() };
}

function resolvePerson(account: Account, people: Person[], name: string) {
    if (self.test(name)) return account.userId;
    const whole = people.filter(p => key(p.name) === key(name));
    const matches = whole.length ? whole : people.filter(p => key(p.name).split(' ')[0] === key(name));
    if (matches.length > 1) throw new Error('Several people match. Use their full name.');
    if (!matches.length || !name || key(name) === 'someone') throw new Error('No one with that name has access here.');
    return matches[0].id;
}

async function team(app: GardenApp, project: ProjectData, account: Account, required: boolean) {
    const members = await account.loadPeopleFor(project, true).catch(() => null);
    if (!members && required) throw new Error('Could not check who has access. Try again.');
    if (app.account !== account) throw new Error('The garden changed. Try again.');
    return members ?? [];
}

const contributors = (item: LayerItem) => item.completedBy ? [item.completedBy] : assigneesOf(item);

function planner(app: GardenApp, project: ProjectData, me: string, people: Person[], splitting?: LayerItem[]) {
    const allowed = new Set(people.map(p => p.id));
    const workload = new Map([[me, 0]]);
    const history: { owner: string; words: Set<string>; local: boolean }[] = [];
    for (const p of app.gardenData) {
        if (p.sharedPlantId && p.id !== project.id) continue;
        for (const item of p.stem) {
            const ids = contributors(item).filter(id => allowed.has(id));
            for (const id of ids) {
                if (!workload.has(id)) workload.set(id, 0);
                history.push({ owner: id, words: terms(item.content), local: p.id === project.id });
            }
        }
    }
    for (const p of app.gardenData) {
        for (const task of p.minerals) {
            if (task.isComplete || splitting?.includes(task)) continue;
            for (const id of assigneesOf(task)) if (workload.has(id)) workload.set(id, workload.get(id)! + 1);
        }
    }
    return (task: LayerItem, split: boolean) => {
        const words = terms(task.content);
        const scores = new Map<string, number>();
        for (const { owner, words: past, local } of history) {
            const overlap = [...words].filter(word => past.has(word)).length;
            if (overlap) scores.set(owner, (scores.get(owner) ?? 0) + overlap + Number(local));
        }
        const ranked = [...scores].sort((a, b) => b[1] - a[1]);
        const match = ranked[0]?.[1] >= 2 && ranked[0][1] > (ranked[1]?.[1] ?? 0) ? ranked[0][0] : undefined;
        const owner = split ? [...workload].sort(([a, x], [b, y]) => x - y || (scores.get(b) ?? 0) - (scores.get(a) ?? 0))[0][0] : match ?? me;
        workload.set(owner, workload.get(owner)! + 1);
        return owner;
    };
}

export async function prepareAssignments(app: GardenApp, project: ProjectData, tasks: LayerItem[], names: (string | undefined)[] = [], personal = false) {
    const account = app.account;
    if (!account && names.some(Boolean)) throw new Error('Sign in to assign tasks.');
    if (!account || !tasks.length) return;
    const me = account.userId;
    const named = names.some(name => name && !self.test(name));
    const prior = !personal && app.gardenData.some(p => p.stem.some(item => contributors(item).some(id => id !== me)));
    const people = named || prior ? await team(app, project, account, named) : [];
    const choose = prior ? planner(app, project, me, people) : undefined;
    for (const [i, task] of tasks.entries()) {
        const name = names[i];
        setAssignees(task, [name ? resolvePerson(account, people, name) : choose?.(task, false) ?? me]);
    }
}

export function announceAssignments(app: GardenApp, project: ProjectData, tasks: LayerItem[], before?: string[][]) {
    const account = app.account;
    if (!account) return;
    const live = app.gardenData.find(p => p.id === project.id);
    if (!live) return;
    for (const [i, task] of tasks.entries()) {
        const item = live.minerals.find(row => row.id === task.id);
        if (!item) continue;
        const added = newlyAssigned(before?.[i] ?? [], assigneesOf(item), account.userId);
        if (added.length) account.assigned(live, item, added);
    }
}

export function assignmentPlan(app: GardenApp, project: ProjectData, request: Assignment) {
    const { account, store } = app;
    if (!account) throw new Error('Sign in to assign tasks.');
    const open = project.minerals.filter(item => !item.isComplete);
    const ref = request.task.replace(/^(?:the |all the )/i, '');
    const number = /^(?:(?:task|oppgave|oppgåve|mineral) )?#?(\d+)$/i.exec(ref);
    const title = key(ref.replace(/^(?:task|mineral|oppgave|oppgåve) /i, '').replace(/^["“](.+)["”]$/, '$1'));
    const all = /^(?:all|(?:all |open |these )*(?:tasks|minerals)|(?:alle )?(?:oppgaver|oppgåver|oppgavene|oppgåvene)|this (?:plant|project)|everything)$/i.test(ref);
    const tasks = all ? open : number ? open.filter((_, i) => i + 1 === Number(number[1]))
        : /^(?:it|this|that|this task|first task|den|denne)$/i.test(ref) ? open.slice(0, 1)
            : open.filter(item => key(item.content) === title);
    if (!tasks.length || (!all && tasks.length !== 1)) throw new Error('Which open task? Use its number or exact title.');
    const before = tasks.map(assigneesOf);
    const snapshot = () => JSON.stringify(project.minerals.map(item => [item.id, item.content, item.isComplete, assigneesOf(item)]));
    const signature = snapshot();
    return {
        label: request.mode === 'split' ? 'Distribute tasks' : 'Assign tasks',
        async apply() {
            const split = request.mode === 'split';
            const people = split || !self.test(request.person) ? await team(app, project, account, true) : [];
            const person = split ? undefined : resolvePerson(account, people, request.person);
            if (app.store !== store || app.account !== account || !app.visibleProjects.includes(project)
                || snapshot() !== signature || tasks.some(task => !project.minerals.includes(task))) throw new Error('The project changed. Try again.');
            const movable = tasks.filter((_, i) => before[i].every(id => id === account.userId));
            const choose = planner(app, project, account.userId, people, movable);
            let changed = 0;
            for (const [i, task] of tasks.entries()) {
                if (split && !movable.includes(task)) continue;
                const id = person ?? choose(task, true);
                const ids = request.mode === 'remove' ? before[i].filter(member => member !== id)
                    : request.mode === 'add' ? [...new Set([...before[i], id])] : [id];
                if (JSON.stringify(ids) === JSON.stringify(before[i])) continue;
                setAssignees(task, ids);
                changed++;
            }
            if (!changed) return 'No assignment changes.';
            app.view?.scheduleRender();
            if (!await app.saveGardenData()) throw new Error('Check sync before retrying.');
            if (app.account !== account || app.store !== store) throw new Error('The garden changed.');
            announceAssignments(app, project, tasks, before);
            const count = changed === 1 ? '1 task' : changed + ' tasks';
            if (request.mode === 'remove') return 'Unassigned ' + count + '.';
            if (split) return 'Assigned ' + count + '.';
            return 'Assigned ' + count + ' to ' + (person === account.userId ? 'you' : people.find(p => p.id === person)?.name) + '.';
        },
    };
}
