// Local checks for the repository-wide CSS review and the installer package.
// The typed source rules run separately in npm run lint.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { parse } from 'yaml';
import { appTag, desktopDownloads } from './app-releases.mjs';

const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const root = json('package.json');
const block = json('notion/block/package.json');
for (const name of ['@notionhq/custom-blocks', '@notionhq/workers']) {
    assert.equal(root.devDependencies[name], block.dependencies[name] ?? block.devDependencies[name],
        'The root review and the Notion build need the same types for ' + name);
}
const styles = execFileSync('git', ['ls-files', '-z', '*.css'], { encoding: 'utf8' }).split('\0').filter(Boolean);
assert(styles.includes('obsidian-plugin/styles.css'));
for (const file of styles) {
    const css = read(file).replace(/\/\*[^]*?\*\//g, '');
    const hit = /!\s*important\b|:has\s*\(|\b(?:column-gap|clip-path|text-decoration-thickness)\s*:/i.exec(css);
    assert(!hit, file + ' uses ' + hit?.[0]);
}
const plugin = read('obsidian-plugin/styles.css');
const font = readFileSync('src/fonts/PixelgardenProportional-Regular.ttf').toString('base64');
assert(plugin.includes(font), 'The plugin must carry the original Pixelgarden font offline');
assert(!plugin.includes('assets/pins/'), 'The plugin cannot rely on separately downloaded note artwork');

const manifest = json('manifest.json');
assert.deepEqual(json('obsidian-plugin/manifest.json'), manifest);
const files = ['main.js', 'manifest.json', 'styles.css'].map(name => 'obsidian-plugin/' + name);
for (const file of files) assert(statSync(file).size > 0, 'Missing release file ' + file);
const { jobs } = parse(read('.github/workflows/obsidian-plugin.yml'));
const release = jobs.release;
assert.match(release.if, /github\.ref == 'refs\/heads\/main'/);
const attestation = release.steps.find(step => step.uses?.startsWith('actions/attest-build-provenance@'));
assert.deepEqual(attestation.with['subject-path'].trim().split(/\s+/).sort(), files);
const publish = release.steps.map(step => step.run).join('\n').replace(/\\\s*\n\s*/g, ' ');
const archives = publish.match(/gh release create "\$apps" (.+)/)?.[1];
assert.match(archives, /cells\.garden-chrome\.zip packages\/cells\.garden-\* .*--latest=false/);
const installer = publish.match(/gh release create "\$version" (.+)/)?.[1];
assert.deepEqual(installer.split(' --')[0].trim().split(/\s+/).sort(), files, 'Only Obsidian files belong in the plugin release');
assert.match(installer, / --latest /);

const template = read('public/desktop/index.html');
function checkLinks(page, tag) {
    assert(page.includes('/releases/download/' + tag + '/cells.garden-win32-x64.zip'));
    assert(page.includes('/releases/tag/' + tag + '"'));
}
checkLinks(desktopDownloads(template, '0.3.1'), '0.3.1');
checkLinks(desktopDownloads(template, '0.3.2'), 'apps-0.3.2');
assert.throws(() => appTag('latest'));
if (existsSync('dist/desktop/index.html')) checkLinks(read('dist/desktop/index.html'), appTag(manifest.version));
console.log('Verified', styles.length, 'stylesheets, Notion types, offline font, plugin release files, attestations and app links.');
