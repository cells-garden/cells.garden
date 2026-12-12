import assert from 'node:assert/strict';
import test from 'node:test';
import type { GardenApp } from './app';
import type { LayerItem, ProjectData } from './model';
import { announceAssignments, assignmentPlan, assignmentRequest, prepareAssignments, taskOwner } from './pip-assign';
import { requestList } from './pip-operations';

const task = (content: string, id = content): LayerItem => ({ id, content, isComplete: false });
const past = (content: string, owner: string) => ({ ...task(content), isComplete: true, assignees: [owner] });
const person = (name: string) => ({ id: name.split(' ')[0].toLowerCase(), name, avatar: '' });

function setup() {
    const people = [person('Sam'), person('Ada Grey'), person('Jo Lee')];
    const events: string[] = [];
    const project: ProjectData = {
        id: 'main', seed: 'Book', name: 'Book', order: 0, hue: 0, standby: false, plantType: 'plant_1',
        minerals: [task('Cover'), task('Page layout'), task('Binding')], roots: [], flowers: [],
        stem: [past('Draw portraits', 'ada'), past('Mix pigments', 'jo'), past('Bind proofs', 'former')],
    };
    const account = {
        userId: 'sam', peopleFor: () => [...people, person('Former')],
        async loadPeopleFor(p: ProjectData, fresh: boolean) {
            assert.equal(p.id, project.id);
            assert.equal(fresh, true);
            return people;
        },
        assigned(p: ProjectData, item: LayerItem, ids: string[]) {
            assert.equal(p, project);
            events.push(item.content + ' → ' + ids.join(','));
        },
    };
    const app = { account, store: {}, gardenData: [project], visibleProjects: [project],
        async saveGardenData() { events.push('save'); return true; } } as unknown as GardenApp;
    const plan = (message: string) => assignmentPlan(app, project, assignmentRequest(message)!);
    return { app, account, project, people, events, plan };
}

test('new work matches current contributors by finished work and otherwise belongs to the signed-in user', async () => {
    const { app, project, events } = setup();
    const items = ['Draw illustrations', 'Mix colours', 'Bind proofs', 'Find a printer', 'Draw and mix pigments'].map(t => task(t));
    await prepareAssignments(app, project, items);
    assert.deepEqual(items.map(t => t.assignees), [['ada'], ['sam'], ['sam'], ['sam'], ['sam']]);
    project.minerals.push(...items);
    announceAssignments(app, project, items);
    assert.deepEqual(events, ['Draw illustrations → ada']);
    const personal = task('Draw a portrait');
    await prepareAssignments(app, project, [personal], [], true);
    assert.deepEqual(personal.assignees, ['sam']);
    const explicit = task('Draw icons');
    await prepareAssignments(app, project, [explicit], ['Jo']);
    assert.deepEqual(explicit.assignees, ['jo']);
    app.account = null;
    const offline = task('Local');
    await prepareAssignments(app, project, [offline]);
    assert.equal(offline.assignees, undefined);
});

test('the gardener who actually finished the work takes precedence over its original assignee', async () => {
    const { app, project } = setup();
    project.stem[0].completedBy = 'jo';
    project.stem.push({ ...task('Deliver parcels'), completedBy: 'ada' });
    const tasks = [task('Draw posters'), task('Deliver samples')];
    await prepareAssignments(app, project, tasks);
    assert.deepEqual(tasks.map(t => t.assignees), [['jo'], ['ada']]);
    project.stem[0].completedBy = 'former';
    await prepareAssignments(app, project, tasks);
    assert.deepEqual(tasks[0].assignees, ['sam']);
});

test('assign exact tasks, share, reassign and remove without duplicate or self notifications', async () => {
    const { plan, project, events } = setup();
    await plan('Assign task 2 to @Ada').apply();
    await plan('Assign “Page layout” to Ada Grey').apply();
    assert.deepEqual(events, ['save', 'Page layout → ada']);
    await plan('Also assign #2 to me').apply();
    assert.deepEqual(project.minerals[1].assignees, ['ada', 'sam']);
    await plan('Unassign Ada from task 2').apply();
    assert.deepEqual(project.minerals[1].assignees, ['sam']);
    await plan('Reassign task 2 to Jo Lee').apply();
    assert.deepEqual(project.minerals[1].assignees, ['jo']);
    await plan('Assign all tasks to me').apply();
    assert.deepEqual(project.minerals.map(t => t.assignees), [['sam'], ['sam'], ['sam']]);
    assert.deepEqual(events, ['save', 'Page layout → ada', 'save', 'save', 'save', 'Page layout → jo', 'save']);
});

test('splitting balances work among active contributors and keeps existing teammates', async () => {
    const { plan, project, events, people } = setup();
    people.push(person('Visitor'));
    for (const t of project.minerals) t.assignees = ['sam'];
    project.minerals.push({ ...task('Proof'), assignees: ['jo'] });
    await plan('Split the tasks').apply();
    assert.deepEqual(project.minerals.map(t => t.assignees), [['sam'], ['ada'], ['sam'], ['jo']]);
    assert.deepEqual(events, ['save', 'Page layout → ada']);
});

test('ambiguous, stale, departed and unavailable recipients never fall back to another user', async () => {
    const { plan, app, project, people, events } = setup();
    people.push({ ...person('Ada May'), id: 'another-ada' });
    await assert.rejects(plan('Assign Cover to Ada').apply(), /Several/);
    await assert.rejects(plan('Assign Cover to Former').apply(), /access/);
    const stale = plan('Assign #2 to me');
    project.minerals.reverse();
    await assert.rejects(stale.apply(), /changed/);
    const switched = plan('Assign Cover to Jo');
    app.account = null;
    await assert.rejects(switched.apply(), /changed/);
    assert.deepEqual(events, []);
    assert.ok(project.minerals.every(t => !t.assignees));
});

test('save failures produce no assignment notice and unrelated input cannot choose people', async () => {
    const { app, plan, events } = setup();
    app.saveGardenData = async () => false;
    await assert.rejects(plan('Assign Cover to Jo').apply(), /sync/);
    assert.deepEqual(events, []);
    for (const text of ['Who should I assign?', 'Do not assign Cover to Ada', 'Assign', 'Draw a cover']) assert.equal(assignmentRequest(text), undefined);
    assert.deepEqual(taskOwner('Plan the launch @Ada Grey'), { title: 'Plan the launch', person: 'Ada Grey' });
    assert.deepEqual(taskOwner('Book venue and assign it to Jo'), { title: 'Book venue', person: 'Jo' });
    assert.deepEqual(requestList('Add task Cover and assign it to Jo\nAssign task 2 to me'), ['Add task Cover and assign it to Jo', 'Assign task 2 to me']);
});
