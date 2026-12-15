import type { ProjectData } from '../../../../../src/core/model';

export interface GardenPage {
    id: string;
    title: string;
    slot?: number;
    createdTime?: string;
}

// Keep this cycle independent of asset discovery order. The same group always
// grows the same species, even if a different group has no visible pages.
const SPECIES = [1, 3, 7, 10, 5, 11, 9, 2, 6, 4, 8];
const PER_PLANT = 10;

/** The hosted connection supplies durable slots. The SDK and local companion
 * can work offline from the layout service using creation order and page IDs. */
export function pageOrder() {
    const assigned = new Map<string, number>();
    return (pages: readonly GardenPage[]) => {
        const fresh = pages.filter(p => p.slot === undefined && !assigned.has(p.id));
        fresh.sort((a, b) => {
            const time = (Date.parse(a.createdTime ?? '') || 0) - (Date.parse(b.createdTime ?? '') || 0);
            return time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        });
        for (const page of fresh) assigned.set(page.id, assigned.size);
        return pages.map(p => ({ ...p, slot: p.slot ?? assigned.get(p.id)! })).sort((a, b) => a.slot - b.slot);
    };
}

export function plantPages(
    pages: readonly (GardenPage & { slot: number })[],
    firstSpecies: number,
    stem: (species: string, level: number) => string | undefined,
    mineral: (id: string) => string,
): ProjectData[] {
    const plants = new Map<number, ProjectData>();
    for (const page of pages) {
        const group = Math.floor(page.slot / PER_PLANT);
        let plant = plants.get(group);
        if (!plant) {
            const species = SPECIES[(firstSpecies + group) % SPECIES.length];
            plant = {
                id: 'group_' + group, name: 'Garden', seed: 'Garden', order: group,
                plantType: 'plant_' + species, seedImagePath: 'seeds/seed1.png', hue: 0, standby: false,
                stem: [], minerals: [], flowers: [], roots: [],
            };
            plants.set(group, plant);
        }
        const level = Math.floor(page.slot % PER_PLANT / 2);
        const item = { id: page.id, content: page.title, isComplete: false };
        if (page.slot % 2) {
            // The renderer skips empty depths. Never promote another mineral
            // into a row that was deleted or is private to another viewer.
            plant.minerals[level] = { ...item, imagePath: mineral(page.id) };
        } else {
            // Keep the stalk continuous under a higher page. Structural pieces
            // have no page content, link, accessible label or Notion ID.
            while (plant.stem.length < level) {
                const i = plant.stem.length;
                plant.stem.push({
                    id: 'support_' + group + '_' + i, content: '', isComplete: false,
                    imagePath: stem(plant.plantType, i),
                });
            }
            plant.stem.push({ ...item, imagePath: stem(plant.plantType, level) });
        }
    }
    // The shared renderer draws stems from the end of the array upwards.
    // Keep level zero at the horizon as new stems grow above it.
    for (const plant of plants.values()) plant.stem.reverse();
    return [...plants.values()];
}
