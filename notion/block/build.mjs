import { build } from '@notionhq/custom-blocks/bundle';

// Exercise the Worker's actual declaration, including its working directory
// and output path, before a workspace owner publishes it.
const { blocks } = await build({ out: 'dist/blocks' });
if (blocks.length !== 1 || blocks[0].key !== 'garden') throw new Error('Missing garden block.');
console.log('Packaged cells.garden for Notion (' + blocks[0].bundleSizeBytes + ' bytes).');
