import assert from 'node:assert/strict';
import test from 'node:test';
import type { PipAction } from './pip-actions';
import { localRequest } from './pip-commands';

const book = {
    name: 'Picture book', tasks: ['Sketch cover', 'Paint café', 'Ink'], roots: ['Draw together'],
    finished: ['Storyboard', 'First proof'], flowers: ['Blue bell'],
};

test('local lists preserve the exact outline order and expose the command numbers', () => {
    for (const text of ['list tasks', 'List tasks.', 'Show my tasks!', 'SHOW   OPEN TASKS', 'what’s left?', "What's left?", 'What is left ?']) {
        assert.deepEqual(localRequest(text, book), { actions: [], reply: 'Open tasks\n#1 Sketch cover\n#2 Paint café\n#3 Ink' });
    }
    assert.equal(localRequest('Show completed tasks.', book)?.reply, localRequest('list finished', book)?.reply);
    assert.equal(localRequest('List flowers.', book)?.reply, localRequest('show flowers', book)?.reply);
    assert.equal(localRequest('list finished', book)?.reply, 'Finished tasks\n#1 Storyboard\n#2 First proof');
    assert.equal(localRequest('show flowers', book)?.reply, 'Flowers\n#1 Blue bell');
    assert.equal(localRequest('Project status?', book)?.reply, 'Picture book · 3 open · 2 finished · 1 flower');
    const empty = { ...book, tasks: [], finished: [], flowers: [] };
    assert.equal(localRequest('list tasks', empty)?.reply, 'No open tasks.');
    assert.equal(localRequest('reopen last', empty)?.reply, 'No finished tasks.');
    assert.equal(localRequest('press flower #1', empty)?.reply, 'No flowers.');
    const rows = { ...book, tasks: ['', 'A\nnew title'] };
    assert.equal(localRequest('list tasks', rows)?.reply, 'Open tasks\n#1 (untitled)\n#2 A new title');
    assert.deepEqual(localRequest('focus #1', rows)?.actions, []);
});

test('capped outlines never imply that the visible counts are totals', () => {
    const many = Array.from({ length: 25 }, (_, i) => 'Task ' + i);
    const outline = { ...book, tasks: many, finished: many.slice(-5), flowers: many.slice(0, 10) };
    assert.match(localRequest('status', outline)?.reply ?? '', /25\+ open · 5\+ finished · 10\+ flowers/);
    assert.match(localRequest('list tasks', outline)?.reply ?? '', /first 25[^]*#25 Task 24$/);
    assert.match(localRequest('list finished', outline)?.reply ?? '', /latest 5[^]*#5 Task 24$/);
    assert.equal(localRequest('reopen last', outline)?.actions[0].index, 5);
});

test('commands use exact normalized names or one-based references within the correct list', () => {
    const commands: [string, PipAction['kind'], number][] = [
        ['complete task Sketch cover', 'complete_task', 1],
        ['Done with task one.', 'complete_task', 1],
        ['Prioritize task number two.', 'prioritize_task', 2],
        ['Focus on task two!', 'focus', 2],
        ['Highlight task 3.', 'highlight_task', 3],
        ['Reopen last.', 'reopen_task', 2],
        ['Complete #2', 'complete_task', 2],
        ['prioritize   PAINT  cafe\u0301', 'prioritize_task', 2],
        ['prioritize #3', 'prioritize_task', 3],
        ['focus on ＩＮＫ', 'focus', 3],
        ['focus #2', 'focus', 2],
        ['Focus on #3', 'focus', 3],
        ['highlight sketch  COVER', 'highlight_task', 1],
        ['highlight #2', 'highlight_task', 2],
        ['reopen storyboard', 'reopen_task', 1],
        ['Reopen last', 'reopen_task', 2],
        ['reopen #1', 'reopen_task', 1],
        ['press flower Blue Bell', 'press_flower', 1],
        ['press a flower #1', 'press_flower', 1],
    ];
    const before = structuredClone(book);
    for (const [text, kind, index] of commands) {
        assert.deepEqual(localRequest(text, book), { actions: [{ kind, index, text: '' }] }, text);
    }
    assert.deepEqual(book, before);
});

test('missing, ambiguous and malformed references get a clarification without an action', () => {
    for (const text of [
        'complete task', 'complete task sketch', 'prioritize draft', 'highlight', 'highlight Paint cafe',
        'focus on Storyboard', 'reopen Ink', 'press flower #2', 'reopen #0', 'focus #-1', 'focus #2.5',
        'focus #9999999999999999999999', 'reopen #1 and focus #2',
    ]) {
        const request = localRequest(text, book);
        assert.deepEqual(request?.actions, [], text);
        assert.match(request?.reply ?? '', /Try “.+ #1”.\n.+\n#1 /);
    }
    const titles = { ...book, tasks: ['Ink', 'Ink!', 'Task one'] };
    assert.equal(localRequest('highlight Ink!', titles)?.actions[0].index, 2);
    assert.deepEqual(localRequest('highlight task one', titles)?.actions, []);
    const repeated = { ...book, tasks: ['Ink', ' ＩＮＫ '], finished: ['Last', 'Story'] };
    for (const text of ['prioritize Ink', 'highlight #2', 'reopen last']) {
        assert.deepEqual(localRequest(text, repeated)?.actions, []);
        assert.match(localRequest(text, repeated)?.reply ?? '', /More than one|two different/);
    }
});

test('a short task list produces separate confirmations, preserving original spelling and order', () => {
    const request = localRequest('Add tasks:\r\n- Study clouds\r\n* Write a title\r\n\r\n• Draw a crow\r\n4. Check Café', book);
    assert.deepEqual(request, {
        actions: ['Study clouds', 'Write a title', 'Draw a crow', 'Check Café'].map(text => ({ kind: 'add_task', text, index: 0 })),
    });
});

test('invalid batches never return a partial set of actions', () => {
    for (const body of [
        '', '- First\n- Next\n- Third\n- Fourth\n- Fifth', '- First\nOops', '- First\n- ' + 'X'.repeat(181),
        '- First\n- Hidden\u202Etext', '- First\n- ＦＩＲＳＴ', '- First\n- Paint café', '- First\n- first proof',
    ]) {
        const request = localRequest('add tasks:\n' + body, book);
        assert.deepEqual(request?.actions, []);
        assert.ok(request?.reply);
    }
});

test('ordinary conversation and requests for advice stay in chat', () => {
    for (const text of [
        '', 'What is next?', 'Help me get started.', 'Can you prioritize my work?', 'What should I focus on?',
        'Focus on the cover?', 'What does “reopen last” do?', 'List tasks for my next book',
        'How should I add tasks?', 'Show finished tasks and recommend one', 'I want to highlight Ink',
    ]) assert.equal(localRequest(text, book), undefined, text);
});
