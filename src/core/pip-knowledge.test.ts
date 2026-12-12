import assert from 'node:assert/strict';
import test from 'node:test';
import { documents, preloadKnowledge, relevant } from './pip-knowledge';

const row = { id: 'one', name: 'Studio', rev: 1, data: {
    settings: { secret: 'private' },
    projects: [
        { seed: 'Art', description: 'Studio project', tags: ['painting'], minerals: [{ content: 'Mix paint', note: 'Ultramarine', assignees: ['private'] }] },
        { seed: 'Revoked', sharedPlantId: 'gone', stem: [{ content: 'private' }] },
    ],
} };

test('Pip indexes project content without retaining private settings or stale shared copies', () => {
    const docs = documents('gardens', row);
    assert.equal(docs.length, 1);
    assert.doesNotMatch(JSON.stringify(docs), /private|Revoked/);
    assert.match(relevant(docs, 'where was ultramarine used?'), /Studio \/ Art.*Mix paint/s);
    assert.equal(relevant(docs, 'Hello'), '');
    assert.ok(relevant(Array(100).fill(docs[0]), 'all projects').length <= 6000);
});

test('each lookup rechecks permissions, revisions and account identity', async () => {
    let user = 'first';
    let rows = [structuredClone(row)];
    let reads = 0;
    const client = {
        auth: { getSession: async () => ({ data: { session: { user: { id: user } } } }) },
        from(source: string) {
            return {
                select() { return this; }, order() { return this; }, range() { return this; },
                in() { reads++; return this; },
                abortSignal: () => ({ data: source === 'gardens' ? rows : [] }),
            };
        },
    };
    const search = preloadKnowledge(client as unknown as Parameters<typeof preloadKnowledge>[0], user);
    const lookup = () => search('all projects', new AbortController().signal);
    assert.match(await lookup(), /Mix paint/);
    assert.equal(reads, 1);
    rows[0].rev++;
    rows[0].data.projects[0].seed = 'Poster';
    assert.match(await lookup(), /Poster/);
    assert.equal(reads, 2);
    rows = [];
    assert.equal(await lookup(), '');
    rows = [row];
    user = 'second';
    assert.equal(await lookup(), '');
});
