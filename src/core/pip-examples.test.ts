import assert from 'node:assert/strict';
import test from 'node:test';
import { validIdeas } from './pip-board';
import { examplePrompts, exampleRequest, nextTitle } from './pip-examples';

test('the example shortcuts are complete, distinct checklists', () => {
    for (const prompt of ['Examples', '/examples', 'Pip, please show me some examples!']) {
        assert.equal(exampleRequest(prompt), 'examples');
    }
    const examples = examplePrompts.map(prompt => exampleRequest(prompt));
    const titles = new Set();
    for (const example of examples) {
        assert.ok(typeof example === 'object');
        assert.ok(validIdeas([example], 1, example.method ? 'recipe' : 'page'));
        assert.equal(new Set(example.minerals).size, example.minerals?.length);
        titles.add(example.title);
    }
    assert.equal(titles.size, 3);
});

test('recipes scale each ingredient separately and keep the method out of the checklist', () => {
    const dinner = exampleRequest('Plan dinner');
    assert.ok(typeof dinner === 'object');
    assert.equal(dinner.method?.length, 5);
    assert.deepEqual(dinner.minerals?.slice(0, 2), ['200 g pasta', '250 g cherry tomatoes']);
    const four = exampleRequest('Pip, could you plan dinner for 4 people?');
    assert.ok(typeof four === 'object');
    assert.deepEqual(four.minerals?.slice(0, 3), ['400 g pasta', '500 g cherry tomatoes', '4 garlic cloves']);
    assert.equal(nextTitle(dinner.title, [dinner.title.toUpperCase(), dinner.title + ' 2']), dinner.title + ' 3');
    const pancakes = exampleRequest('Pancakes');
    assert.ok(typeof pancakes === 'object');
    assert.equal(pancakes.minerals?.length, 5);
    assert.ok(pancakes.minerals?.includes('2 eggs'));
    assert.match(pancakes.method?.join(' ') ?? '', /batter/);
});

test('recipe constraints and files are preserved and ordinary discussion does not start a recipe', () => {
    for (const text of ['Plan a quick vegan dinner', 'Plan dinner for 14', 'Plan dinner using lentils', 'Make a recipe for soup',
        'Pancakes without milk', 'Use the web to plan dinner', 'Shakshuka']) {
        assert.equal(exampleRequest(text), 'recipe');
    }
    assert.equal(exampleRequest('Plan dinner', true), 'recipe');
    for (const text of ['What should I cook?', 'Write a poem about dinner', 'Make a plant called Dinner', 'Plan dinner invitations', 'Do not plan dinner']) {
        assert.equal(exampleRequest(text), undefined);
    }
    for (const method of [undefined, [], ['A', 'B\nC'], ['A', 'x'.repeat(181)], Array(11).fill('B')]) {
        assert.equal(validIdeas([{ title: 'Soup', minerals: ['Broth'], method }], 1, 'recipe'), false);
    }
});
