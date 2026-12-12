import assert from 'node:assert/strict';
import test from 'node:test';
import { boardLink, boardRequest, surpriseIdeas, uniqueTitles, validIdeas } from './pip-board';

test('copy is limited to explicit requests and canonical synced boards', () => {
    const id = 'a4d928a4-87d1-4a7d-ba01-203e5327366b';
    const base = 'https://example.test';
    for (const q of ['please copy this boards url to my clipboard', 'Copy this board’s URL.', 'Could you copy the link to this garden?']) {
        assert.equal(boardRequest(q)?.kind, 'copy');
    }
    for (const q of ['Explain how to copy this link', 'copy my invite link', 'copy the URL and publish it']) {
        assert.equal(boardRequest(q), undefined);
    }
    assert.equal(boardLink(new URL(base + '/garden/' + id + '?token=sample#secret')), base + '/garden/' + id);
    for (const path of ['/invite/' + id, '/garden/local', '/user/' + id, '/']) {
        assert.equal(boardLink(new URL(base + path)), undefined);
    }
});

test('project generation distinguishes requested counts, advice and literal titles', () => {
    for (const q of ['Create 5 new projects for me, make them oddly surprising', 'Pip, please plant five seeds']) {
        assert.deepEqual(boardRequest(q), { kind: 'generate', count: 5 });
    }
    assert.deepEqual(boardRequest('Create a project called Seed Bank'), { kind: 'named', title: 'Seed Bank' });
    assert.equal(boardRequest('Should I create five projects?'), undefined);
    const surprise = surpriseIdeas('create 5 new projects for me, make them oddly surprising', 5, []);
    assert.ok(validIdeas(surprise, 5));
    assert.ok(uniqueTitles(surprise, []));
    assert.equal(surpriseIdeas('create 5 projects about jazz', 5, []), undefined);
    const idea = { title: 'Leaf', task: 'Draw it' };
    assert.equal(validIdeas([idea], 1), true);
    for (const row of [null, {}, { ...idea, task: 'a\nb' }, { ...idea, title: '   ' }]) {
        assert.equal(validIdeas([row], 1), false);
    }
    assert.equal(uniqueTitles([idea], ['Ｌeaf']), false);
    assert.equal(uniqueTitles([idea, idea], []), false);
});
