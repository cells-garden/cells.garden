import '../../../../../src/core/styles.css';
import { GardenApp } from '../../../../../src/core/app';
import { GardenView } from '../../../../../src/core/garden';
import { simpleHash } from '../../../../../src/core/model';
import { pageOrder, plantPages, type GardenPage } from './layout';
export type { GardenPage } from './layout';

export function createScene(host: HTMLElement, openPage: (pageId: string) => void, database = '') {
    // The scene never saves page content to a regular garden.
    const app = new GardenApp({ key: 'notion', async load() { return null; }, async save() {} });
    const ordered = pageOrder();
    const firstSpecies = simpleHash(database.toLowerCase());
    let rows = new Set<string>();
    const view = new GardenView(host, app, id => {
        if (rows.has(id)) openPage(id);
    });
    app.view = view;
    let fingerprint: string | undefined;
    return {
        update(pages: readonly GardenPage[]) {
            const placed = ordered(pages);
            const next = JSON.stringify(placed.map(t => [t.id, t.title, t.slot]));
            if (next === fingerprint) return;
            fingerprint = next;
            rows = new Set(pages.map(t => t.id));
            app.gardenData = plantPages(placed, firstSpecies,
                (species, level) => app.assetManager.getPlantTypeImagePath('stem', species, level) ?? undefined,
                id => 'minerals/mineral' + (simpleHash(id) % 12 + 1) + '.png');
            view.scheduleRender();
        },
        destroy() {
            rows.clear();
            void app.unmount();
            view.contentEl.remove();
        },
    };
}
