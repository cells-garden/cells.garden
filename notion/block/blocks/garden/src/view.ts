import { currentDocument } from '../../../../../src/core/host-document';
import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import { createScene, type GardenPage } from './scene';
import './style.css';

export function gardenView<Page extends GardenPage>(open: (page: Page) => void | Promise<void>) {
    const doc = currentDocument();
    const host = doc.querySelector<HTMLElement>('.garden-scene')!;
    const heading = doc.querySelector<HTMLElement>('#garden-source')!;
    const status = doc.querySelector<HTMLElement>('#garden-status')!;
    const error = doc.querySelector<HTMLElement>('#garden-error')!;
    const more = doc.querySelector<HTMLButtonElement>('#garden-more')!;
    let pages = new Map<string, Page>();
    let scene: ReturnType<typeof createScene> | undefined;

    async function openPage(id: string) {
        const page = pages.get(id);
        if (!page) return;
        error.textContent = '';
        try {
            await open(page);
        } catch {
            if (pages.has(id)) error.textContent = 'Could not open this page in Notion.';
        }
    }

    function render(state: {source: string; databaseId?: string; pages: Page[]; message: string; hasMore: boolean}) {
        pages = new Map(state.pages.map(page => [page.id, page]));
        heading.textContent = state.source;
        status.textContent = state.message;
        more.hidden = !state.hasMore;
        host.hidden = !pages.size;
        if (pages.size) {
            scene ??= createScene(host, id => void openPage(id), state.databaseId);
            scene.update(state.pages);
        } else {
            error.textContent = '';
            scene?.destroy();
            scene = undefined;
            host.replaceChildren();
        }
    }

    return { render, status, more, destroy() { scene?.destroy(); } };
}
