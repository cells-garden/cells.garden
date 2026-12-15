import type { DataSourceQueryItem, NotionDataSource } from '@notionhq/custom-blocks/data-sources';

export interface GardenEntry {
    id: string;
    title: string;
    createdTime?: string;
    page: DataSourceQueryItem['page'];
}

export interface GardenSnapshot {
    source: string;
    pages: GardenEntry[];
    message: string;
    hasMore: boolean;
}

const STEP = 100;
const LIMIT = 999;

function readGardenEntry({ page, data }: DataSourceQueryItem): GardenEntry | null {
    const title = data.getPropertyByKey('title');
    if (title?.type !== 'title' || title.restricted) return null;
    return {
        id: page.target.pageId,
        ...(data.createdTime ? { createdTime: data.createdTime } : {}),
        title: title.title.map(part => part.plainText).join('').trim() || 'Untitled page',
        page,
    };
}

/** Follow both bindings and rows. Never show an old source while another is loading. */
export function watchPages(source: NotionDataSource, render: (list: GardenSnapshot) => void) {
    let title = 'Garden';
    let displayed: GardenSnapshot | undefined;
    let limit = STEP;
    let generation = 0;
    let unsubscribe: (() => void) | undefined;

    function clear(message: string) {
        displayed = undefined;
        render({ source: title, pages: [], message, hasMore: false });
    }

    function stopQuery() {
        generation++;
        unsubscribe?.();
        unsubscribe = undefined;
    }

    function query() {
        stopQuery();
        const current = generation;
        const rows = source.createQuery({});
        unsubscribe = rows.subscribe({
            limit,
            onSnapshot(snapshot) {
                if (current !== generation) return;
                if (snapshot.status === 'loading') return clear('Loading pages…');
                if (snapshot.status === 'error') return clear('Could not load pages. ' + snapshot.error.message);

                const pages = snapshot.items.map(readGardenEntry).filter((entry): entry is GardenEntry => entry !== null);
                const notes = [];
                if (!snapshot.items.length) notes.push('Add a page in Notion to start growing.');
                if (pages.length < snapshot.items.length) notes.push('Some pages are unavailable.');
                if (snapshot.hasMore) notes.push('Showing the first ' + snapshot.items.length + ' rows.');
                displayed = { source: title, pages, message: notes.join(' '), hasMore: snapshot.hasMore && limit < LIMIT };
                render(displayed);
            },
        });
    }

    const unsubscribeBinding = source.subscribe(state => {
        if (state.status === 'success' && state.type === 'available'
            && state.getPropertyByKey('title')?.type === 'title') {
            title = state.getTitle()?.trim() || 'Garden';
            if (!unsubscribe) query();
            else if (displayed && title !== displayed.source) {
                displayed = { ...displayed, source: title };
                render(displayed);
            }
            return;
        }

        stopQuery();
        title = 'Garden';
        limit = STEP;
        if (state.status === 'error') clear('Could not open this garden. ' + state.error.message);
        else if (state.type === 'loading') clear('Connecting to Notion…');
        else if (state.type === 'unavailable') clear('You need read access to this garden’s database.');
        else clear('Open Data access in the block settings. Choose a database for Garden and map Name to its title.');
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
