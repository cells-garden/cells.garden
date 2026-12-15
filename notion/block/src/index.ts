import { Worker } from '@notionhq/workers';

const worker = new Worker();
export default worker;

worker.customBlock('garden', {
    name: 'cells.garden',
    slashCommand: 'cells-garden',
    description: 'Grow a garden from a Notion database. Select a cell to open its original page.',
    path: './blocks/garden',
    command: 'npx vite build',
    output: 'dist',
    dataSources: {
        garden: {
            name: 'Garden',
            properties: {
                title: { name: 'Name', type: 'title' },
            },
        },
    },
    grants: [
        { action: 'page.read', resource: 'data_source:garden' },
    ],
});
