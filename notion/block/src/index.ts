import { Worker } from '@notionhq/workers';

const worker = new Worker();
export default worker;

worker.customBlock('garden', {
    name: 'cells.garden',
    slashCommand: 'cells-garden',
    description: 'Grow a garden from your tasks. Open a task from the garden or mark it done in the list.',
    path: './blocks/garden',
    command: 'npx vite build',
    output: 'dist',
    dataSources: {
        tasks: {
            name: 'Tasks',
            properties: {
                title: { name: 'Task name', type: 'title' },
                done: { name: 'Done', type: 'checkbox' },
            },
        },
    },
    grants: [
        { action: 'page.read', resource: 'data_source:tasks' },
        { action: 'page.update', resource: 'data_source:tasks' },
    ],
});
