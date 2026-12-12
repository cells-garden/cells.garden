import assert from 'node:assert/strict';
import test from 'node:test';
import { changedMoment, journalFrom, journalLines, keepLine, mayLeavePebble, projectMoment, type JournalEntry } from './pip-journal';

const date = '2026-12-09T15:08:00.000Z';
const memory = { id: 'memory', text: 'Drawing together.\r\n\n  She gave every bird red boots.  ', date };
const old = { id: 'earlier', text: 'Sunday afternoon.', date, close: 'Sunday afternoon.' };

test('Pip recalls a chosen line unchanged and leaves the rest of the journal intact', () => {
    const journal: JournalEntry[] = [memory, old];
    const lines = journalLines(memory.text);
    assert.deepEqual(lines, ['Drawing together.', 'She gave every bird red boots.']);
    const next = keepLine(journal, memory.id, lines[1]);
    assert.deepEqual(next, [{ ...memory, close: lines[1] }, { id: old.id, date, text: old.text }]);
    assert.equal(journal[1].close, old.text);
    assert.deepEqual(keepLine(next, memory.id, ''), [memory, next[1]]);
});

test('no made-up line or prompt can become a memory, including when reading invalid storage', () => {
    const journal = [memory, old];
    const prompt = 'What do you want to remember?';
    assert.equal(keepLine(journal, memory.id, prompt), journal);
    assert.equal(keepLine(journal, 'deleted', old.text), journal);
    assert.deepEqual(journalFrom([null, false, {}, { ...memory, text: '  ' }, { ...old, date: '-' },
        { ...memory, close: prompt, prompt }, old]), journal);
    assert.deepEqual(journalFrom({}), []);
});

test('a pebble can follow a seed, return, completion, reopening or result, never a routine redraw', () => {
    const cell = { id: 'task', content: 'Draw a bird', isComplete: false };
    const plant = { stem: [], minerals: [cell], flowers: [] };
    const active = projectMoment(plant, false);
    const resting = projectMoment(plant, true);
    const done = projectMoment({ ...plant, minerals: [], stem: [cell] }, false);
    const result = projectMoment({ ...plant, flowers: [cell] }, false);
    assert.equal(changedMoment(undefined, active), true);
    assert.equal(changedMoment(active, active), false);
    assert.equal(changedMoment(active, { ...active, minerals: 2 }), false);
    assert.equal(changedMoment(active, resting), false);
    assert.equal(changedMoment(resting, active), true);
    assert.equal(changedMoment(active, done), true);
    assert.equal(changedMoment(done, active), true);
    assert.equal(changedMoment(active, result), true);
    assert.equal(changedMoment(result, active), false);
});

test('pebbles are optional, once per local day and silent during focus or a decision', () => {
    const day = new Date(2026, 11, 12, 0, 1);
    const prior = new Date(2026, 11, 11, 23, 59).toDateString();
    assert.equal(mayLeavePebble(true, prior, false, false, day), true);
    assert.equal(mayLeavePebble(true, day.toDateString(), false, false, day), false);
    assert.equal(mayLeavePebble(false, prior, false, false, day), false);
    assert.equal(mayLeavePebble(true, prior, true, false, day), false);
    assert.equal(mayLeavePebble(true, prior, false, true, day), false);
});
