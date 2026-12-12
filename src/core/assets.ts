/**
 * The Asset Manager.
 *
 * In Obsidian this scanned the user's `Garden-Assets/` vault folder. On the web
 * the same folder layout is bundled by Vite from `src/assets/pack/`:
 *
 *   pack/<plantType>/<category>/*.png   plant-specific stems / flowers
 *   pack/<category>/*.png               shared roots / minerals / seeds
 *
 * `imagePath` on an item is the path relative to `pack/`, so it round-trips
 * through the markdown export unchanged.
 */

import { legacyImagePath } from './asset-paths';
import { fitGardenSprites, fitPlantSprites, ownSprite, spriteFits, type SpriteFolders } from './cell-sprites';
import type { Garden, LayerName, ProjectData } from './model';

const PACK_PREFIX = '../assets/pack/';

const packFiles = import.meta.glob<string>('../assets/pack/**/*.{png,gif,webp,jpg,jpeg,svg}', {
    eager: true,
    import: 'default',
    query: '?url',
});

/** path relative to pack/ → resolved URL (data URL after build) */
const PACK: Map<string, string> = new Map(
    Object.entries(packFiles).map(([file, url]) => [file.slice(PACK_PREFIX.length), url])
);

/** folder → files in that folder (non-recursive), e.g. "plant_1/stem" → [...] */
const FOLDERS: Map<string, string[]> = new Map();
for (const path of PACK.keys()) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    const list = FOLDERS.get(dir) ?? [];
    list.push(path);
    FOLDERS.set(dir, list);
}

/** FOLDERS with each folder in number order, stem2 before stem10. */
const SORTED: SpriteFolders = new Map(
    Array.from(FOLDERS, ([dir, paths]) => [dir, [...paths].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))]),
);

// --- PLANT TYPES REGISTRY ---
// Every top-level folder in the pack that has a stem/ or flowers/ subfolder.
export const PLANT_TYPES: string[] = Array.from(
    new Set(
        Array.from(FOLDERS.keys())
            .map(dir => dir.split('/'))
            .filter(parts => parts.length === 2 && (parts[1] === 'stem' || parts[1] === 'flowers'))
            .map(parts => parts[0])
    )
).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); // plant_10 after plant_9, not after plant_1

/** Product labels for the bundled plant types. */
export const PLANT_TYPE_NAMES: Readonly<Record<string, string>> = {
    plant_1: 'Bell',
    plant_2: 'Bushy',
    plant_3: 'Vine',
    plant_4: 'Spray',
    plant_5: 'Arch',
    plant_6: 'Fork',
    plant_7: 'Starburst',
    plant_8: 'Cluster',
    plant_9: 'Plume',
    plant_10: 'Leafy',
    plant_11: 'Parasol',
};

/** A plant type's name. A folder new to the pack goes by its own, "plant_10" as "Plant 10". */
export function plantTypeName(plantType: string): string {
    return PLANT_TYPE_NAMES[plantType] ?? plantType.replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** One seed a plant can be given: the sprite the garden draws and the icon a menu shows for it. */
export interface SeedChoice {
    /** What `seedImagePath` holds, e.g. "seeds/seed7.png". */
    path: string;
    /** "Seed 7", for whoever cannot see the icon. */
    name: string;
    iconUrl: string;
}

export class AssetManager {
    getMineralChoices(): readonly string[] {
        return this.sortedFolder('minerals');
    }

    /** The plant's own folder first, else the shared one (roots, minerals, seeds). No folder is ever empty. */
    assignRandomImage(category: string, plantType?: string): string | null {
        const paths = (plantType && FOLDERS.get(`${plantType}/${category}`)) || FOLDERS.get(category) || [];
        return paths.length ? paths[Math.floor(Math.random() * paths.length)] : null;
    }

    getImageUrlSync(path: string): string | null {
        const url = PACK.get(path);
        if (url) return url;
        const legacy = legacyImagePath(path);
        return (legacy && PACK.get(legacy)) ?? null;
    }

    /** Stable numeric ordering inside one art folder. */
    private sortedFolder(folder: string): readonly string[] {
        return SORTED.get(folder) ?? [];
    }

    /** Whether a cell in `zone` of a plant of `plantType` keeps the sprite at `path` (cell-sprites.ts). */
    spriteFits(path: string | undefined, zone: LayerName, plantType: string | undefined): boolean {
        return spriteFits(SORTED, path, zone, plantType);
    }

    /** The sprite the cell with this id wears in `zone` of a plant of `plantType` when it has none that fits. */
    ownSprite(id: string, zone: LayerName, plantType: string | undefined): string | null {
        return ownSprite(SORTED, id, zone, plantType);
    }

    /** The plant with each cell in a sprite of its own zone and type; the same object when all were. */
    fitPlant<T extends Pick<ProjectData, LayerName | 'plantType'>>(project: T): T {
        return fitPlantSprites(SORTED, project);
    }

    /** The same for every plant of a garden. */
    fitGarden(garden: Garden): Garden {
        return fitGardenSprites(SORTED, garden);
    }

    /**
     * The exact sprite path used when a plant is switched to a type.
     * Keeping this deterministic makes the plant menu truthful: the stem it
     * shows for a type is the first stem the plant gets.
     */
    getPlantTypeImagePath(category: 'stem' | 'flowers', plantType: string, index: number): string | null {
        const paths = this.sortedFolder(`${plantType}/${category}`);
        return paths.length ? paths[Math.abs(index) % paths.length] : null;
    }

    /**
     * The seeds in the pack, in number order. Each icon in seeds/seed_icons/
     * stands for the seed sprite of the same name one folder up; an icon
     * without its sprite is left out.
     */
    getSeedChoices(): SeedChoice[] {
        return this.sortedFolder('seeds/seed_icons').flatMap(icon => {
            const file = icon.slice(icon.lastIndexOf('/') + 1);
            const path = `seeds/${file}`;
            const name = file.replace(/\.\w+$/, '').replace(/(\D)(\d)/, '$1 $2').replace(/^\w/, c => c.toUpperCase());
            const iconUrl = PACK.get(icon);
            return PACK.has(path) && iconUrl ? [{ path, name, iconUrl }] : [];
        });
    }
}
