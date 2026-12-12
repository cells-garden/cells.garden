import '../../../../../src/core/styles.css';
import { GardenApp } from '../../../../../src/core/app';
import { GardenView } from '../../../../../src/core/garden';
import { simpleHash, type ProjectData } from '../../../../../src/core/model';

export interface GardenTask {
    id: string;
    title: string;
    isComplete: boolean;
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
        update(tasks: readonly GardenTask[]) {
            const next = JSON.stringify(tasks.map(t => [t.id, t.title, t.isComplete]));
            if (next === fingerprint) return;
            fingerprint = next;
            rows = new Set(tasks.map(t => t.id));
            const plants: ProjectData[] = [];
            for (let i = 0; i < tasks.length; i += PER_PLANT) {
                const order = plants.length;
                const plant: ProjectData = {
                    id: 'group_' + order, name: 'Tasks', seed: 'Tasks', order, plantType: 'plant_1',
                    seedImagePath: 'seeds/seed1.png', hue: 0, standby: false,
                    stem: [], minerals: [], flowers: [], roots: [],
                };
                for (const task of tasks.slice(i, i + PER_PLANT)) {
                    const zone = task.isComplete ? 'stem' : 'minerals';
                    const imagePath = task.isComplete
                        ? app.assetManager.getPlantTypeImagePath('stem', plant.plantType, plant.stem.length) ?? undefined
                        : 'minerals/mineral' + (simpleHash(task.id) % 12 + 1) + '.png';
                    plant[zone].push({ id: task.id, content: task.title, isComplete: task.isComplete, imagePath });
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
