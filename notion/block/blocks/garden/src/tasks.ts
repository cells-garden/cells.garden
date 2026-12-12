import type { DataSourceQueryItem, NotionDataSource } from '@notionhq/custom-blocks/data-sources';

export interface Task {
    id: string;
    title: string;
    isComplete: boolean;
    page: DataSourceQueryItem['page'];
}

export interface TaskList {
    source: string;
    tasks: Task[];
    message: string;
    hasMore: boolean;
}

const STEP = 100;
const LIMIT = 999;

function readTask({ page, data }: DataSourceQueryItem): Task | null {
    const title = data.getPropertyByKey('title');
    const done = data.getPropertyByKey('done');
    // A restricted checkbox is neither open nor safe to write.
    if (title?.type !== 'title' || title.restricted || done?.type !== 'checkbox' || done.restricted) return null;
    return {
        id: page.target.pageId,
        title: title.title.map(part => part.plainText).join('').trim() || 'Untitled task',
        isComplete: done.checkbox,
        page,
    };
}

export async function setDone(task: Task, value: boolean) {
    return task.page.updateByKey({ properties: { done: { type: 'checkbox', checkbox: value } } });
}

/** Follow both bindings and rows. Never show an old source while another is loading. */
export function watchTasks(source: NotionDataSource, render: (list: TaskList) => void) {
    let title = 'Tasks';
    let displayed: TaskList | undefined;
    let limit = STEP;
    let generation = 0;
    let unsubscribe: (() => void) | undefined;

    function clear(message: string) {
        displayed = undefined;
        render({ source: title, tasks: [], message, hasMore: false });
    }

    function stopQuery() {
        generation++;
        unsubscribe?.();
        unsubscribe = undefined;
    }

    function query() {
        stopQuery();
        const current = generation;
        const rows = source.createQuery({ sorts: [{ key: 'title', direction: 'ascending' }] });
        unsubscribe = rows.subscribe({
            limit,
            onSnapshot(snapshot) {
                if (current !== generation) return;
                if (snapshot.status === 'loading') return clear('Loading tasks…');
                if (snapshot.status === 'error') return clear('Could not load tasks. ' + snapshot.error.message);

                const tasks = snapshot.items.map(readTask).filter((task): task is Task => task !== null);
                const notes = [];
                if (!snapshot.items.length) notes.push('Add a task to this database to start growing.');
                if (tasks.length < snapshot.items.length) notes.push('Some task fields are unavailable.');
                if (snapshot.hasMore) notes.push('Showing the first ' + snapshot.items.length + ' rows.');
                displayed = { source: title, tasks, message: notes.join(' '), hasMore: snapshot.hasMore && limit < LIMIT };
                render(displayed);
            },
        });
    }

    const unsubscribeBinding = source.subscribe(state => {
        if (state.status === 'success' && state.type === 'available'
            && state.getPropertyByKey('title')?.type === 'title' && state.getPropertyByKey('done')?.type === 'checkbox') {
            title = state.getTitle()?.trim() || 'Tasks';
            if (!unsubscribe) query();
            else if (displayed && title !== displayed.source) {
                displayed = { ...displayed, source: title };
                render(displayed);
            }
            return;
        }

        stopQuery();
        title = 'Tasks';
        limit = STEP;
        if (state.status === 'error') clear('Could not connect to Tasks. ' + state.error.message);
        else if (state.type === 'loading') clear('Connecting to Notion…');
        else if (state.type === 'unavailable') clear('You need read access to the linked Tasks database.');
        else clear('Open Data access in the block settings. Connect Tasks and map Task name to a title and Done to a checkbox.');
    });

    return {
        more() {
            if (!unsubscribe || limit >= LIMIT) return;
            limit = Math.min(LIMIT, limit + STEP);
            query();
        },
        destroy() {
            stopQuery();
            unsubscribeBinding();
        },
    };
}
