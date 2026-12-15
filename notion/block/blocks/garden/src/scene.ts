import '../../../../../src/core/styles.css';
import { GardenApp } from '../../../../../src/core/app';
import { GardenView } from '../../../../../src/core/garden';
import { simpleHash, type ProjectData } from '../../../../../src/core/model';

export interface GardenPage {
    id: string;
    title: string;
}

// Limit each plant's height so even a long database fits a short inline block.
const PER_PLANT = 10;

export function createScene(host: HTMLElement, openPage: (pageId: string) => void) {
    // Notion owns these rows. There is no account, browser cache or remote garden.
    const app = new GardenApp({ key: 'notion', async load() { return null; }, async save() {} });
    let rows = new Set<string>();
    const view = new GardenView(host, app, id => {
        if (rows.has(id)) openPage(id);
    });
    app.view = view;
    let fingerprint: string | undefined;
    return {
        update(pages: readonly GardenPage[]) {
            const next = JSON.stringify(pages.map(t => [t.id, t.title]));
            if (next === fingerprint) return;
            fingerprint = next;
            rows = new Set(pages.map(t => t.id));
            const plants: ProjectData[] = [];
            for (let i = 0; i < pages.length; i += PER_PLANT) {
                const order = plants.length;
                const plant: ProjectData = {
                    id: 'group_' + order, name: 'Garden', seed: 'Garden', order, plantType: 'plant_1',
                    seedImagePath: 'seeds/seed1.png', hue: 0, standby: false,
                    stem: [], minerals: [], flowers: [], roots: [],
                };
                // Alternate new cells above and below ground. The position is
                // purely visual and needs no extra property on the page.
                for (const [index, page] of pages.slice(i, i + PER_PLANT).entries()) {
                    const zone = index % 2 === 0 ? 'stem' : 'minerals';
                    const imagePath = zone === 'stem'
                        ? app.assetManager.getPlantTypeImagePath('stem', plant.plantType, plant.stem.length) ?? undefined
                        : 'minerals/mineral' + (simpleHash(page.id) % 12 + 1) + '.png';
                    plant[zone].push({ id: page.id, content: page.title, isComplete: false, imagePath });
                }
                plants.push(plant);
            }
            app.gardenData = plants;
            view.scheduleRender();
        },
        destroy() {
            rows.clear();
            void app.unmount();
            view.contentEl.remove();
        },
    };
}
