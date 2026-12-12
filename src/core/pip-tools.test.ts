import assert from 'node:assert/strict';
import test from 'node:test';
import { quickAnswer, webQuery } from './pip-tools';

test('web search accepts public lookups and keeps garden work out of the query', () => {
    assert.equal(webQuery('/web When does the museum open?'), 'When does the museum open?');
    assert.equal(webQuery('Pip, please search the web for native ferns'), 'native ferns');
    assert.equal(webQuery('What is the latest news on public transport?'), 'What is the latest news on public transport?');
    assert.equal(webQuery('Weather in Oslo today'), 'Weather in Oslo today');
    assert.equal(webQuery('Can you use the internet to find museum hours?'), 'find museum hours?');
    assert.equal(webQuery('Plan dinner using the web'), 'Plan dinner using the web');
    const page = 'https://design.notion.site/Plan-1234567890abcdef1234567890abcdef?source=copy_link';
    assert.equal(webQuery(page + ' ' + page), page);
    assert.equal(webQuery('Read ' + page), 'Read ' + page);
    for (const text of ['Latest activity in my garden', 'Add task check weather', 'Create a project called News online',
        'Search for my project', 'Latest news from our board', 'Never use the web for the latest news',
        'Do not search online for this', 'Create a plant named Dinner online', 'https://example.org/?access_token=secret',
        'Look up my password', 'Add task price of the latest phone', '25% of 100']) {
        assert.equal(webQuery(text), undefined, text);
    }
});

test('quick calculations, unit conversion, city time and calendar arithmetic stay local', () => {
    const now = new Date('2026-11-30T12:00:00Z');
    assert.equal(quickAnswer('15% of 420'), '63');
    assert.equal(quickAnswer('What is 12.5 × 8?'), '100');
    assert.equal(quickAnswer('Convert 2.5 hours to minutes'), '150 minutes');
    assert.equal(quickAnswer('1 in to cm'), '2.54 cm');
    assert.equal(quickAnswer('1 mm to kg'), undefined);
    assert.equal(quickAnswer('3 / 0'), 'Cannot divide by zero.');
    assert.equal(quickAnswer('How many days until 2027-01-01?', new Date(2026, 11, 30)), '2 days');
    assert.match(quickAnswer('What time is it in Tokyo?', now) ?? '', /21:00/);
    assert.equal(quickAnswer('Add task 99 plus 1'), undefined);
});
