import assert from 'node:assert/strict';
import test from 'node:test';
import { validIdeas } from './pip-board';
import { examplePrompts, exampleRequest, nextTitle } from './pip-examples';

test('the example shortcuts are complete, distinct checklists', () => {
    for (const prompt of ['Examples', '/examples', 'Pip, please show me some examples!']) {
        assert.equal(exampleRequest(prompt), 'examples');
    }
    const examples = examplePrompts.map(prompt => exampleRequest(prompt));
    assert.ok(validIdeas(examples, 3, true));
    assert.equal(new Set(examples.map(e => e.title)).size, 3);
    for (const example of examples) {
        const tasks = [example.task, ...example.steps ?? []];
        assert.equal(new Set(tasks).size, tasks.length);
    }
});

test('a simple dinner scales the ingredients and uses a fresh title for repeats', () => {
    const dinner = exampleRequest('Plan dinner');
    assert.ok(typeof dinner === 'object');
    assert.equal(dinner.steps?.length, 5);
    assert.match(dinner.task, /200 g pasta, 250 g cherry tomatoes/);
    const four = exampleRequest('Pip, could you plan dinner for 4 people?');
    assert.ok(typeof four === 'object');
    assert.match(four.task, /400 g pasta, 500 g cherry tomatoes/);
    assert.match(four.steps?.[0] ?? '', /4 garlic cloves/);
    assert.equal(nextTitle(dinner.title, [dinner.title.toUpperCase(), dinner.title + ' 2']), dinner.title + ' 3');
});

test('recipe constraints and files are preserved and ordinary discussion does not start a recipe', () => {
    for (const text of ['Plan a quick vegan dinner', 'Plan dinner for 14', 'Plan dinner using lentils', 'Make a recipe for soup']) {
        assert.equal(exampleRequest(text), 'recipe');
    }
    assert.equal(exampleRequest('Plan dinner', true), 'recipe');
    for (const text of ['What should I cook?', 'Write a poem about dinner', 'Make a plant called Dinner', 'Plan dinner invitations', 'Do not plan dinner']) {
        assert.equal(exampleRequest(text), undefined);
    }
    for (const steps of [undefined, [], ['A'], ['A', 'B\nC'], ['A', 'x'.repeat(181)], Array(10).fill('B')]) {
        assert.equal(validIdeas([{ title: 'Soup', task: 'Get broth', steps }], 1, true), false);
    }
});
