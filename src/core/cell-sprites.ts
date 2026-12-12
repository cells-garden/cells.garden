/**
 * A cell wears a sprite of the place it is in: of its zone and, above ground,
 * of its plant's type. Each type has its own stems and flowers; roots and
 * minerals are one set every plant shares. The sprites and their colours were
 * drawn for one plant at a time, so a cell that comes to a plant of another
 * type takes that type's sprite: no chimeras.
 *
 * A cell's sprite is stored on it (`imagePath`), so a cell that came to a plant
 * some other way (a client from before this, a merge, a vault, a shared plant)
 * may still hold another type's. Such a cell is given one of its own as the
 * garden or the plant arrives, picked by its id, so every device picks the same
 * one and nothing else of the cell changes. What arrives is healed before it is
 * merged, as the copy it is merged with was, so a heal never reads as an edit.
 *
 * Nothing here reads the pack (assets.ts globs it through Vite), so it runs
 * under `node --test`: the pack's folders are handed in.
 */
import { simpleHash, type Garden, type LayerName, type ProjectData } from './model';

/** The pack's folders, e.g. "plant_1/stem", each with the paths in it in number order. */
export type SpriteFolders = ReadonlyMap<string, readonly string[]>;

const ZONES: readonly LayerName[] = ['flowers', 'stem', 'roots', 'minerals'];

/**
 * The folder a zone of a plant of `plantType` draws from: the type's own,
 * else the shared one. Null for a type this pack does not have.
 */
export function spriteFolder(folders: SpriteFolders, zone: LayerName, plantType: string | undefined): string | null {
    const own = `${plantType}/${zone}`;
    if (plantType && folders.has(own)) return own;
    return folders.has(zone) ? zone : null;
}

/**
 * Whether a cell in `zone` of a plant of `plantType` keeps the sprite at
 * `path`. A sprite from another folder of the pack (another type's stems, a
 * root among the minerals) does not. One the pack does not know, art from a
 * newer pack or the user's own, is kept: there is no telling where it belongs.
 * So is no sprite at all, which the garden draws as one of the plant's own.
 */
export function spriteFits(folders: SpriteFolders, path: string | undefined, zone: LayerName, plantType: string | undefined): boolean {
    if (!path || typeof path !== 'string') return true;
    const folder = spriteFolder(folders, zone, plantType);
    if (!folder) return true;
    const dir = path.slice(0, path.lastIndexOf('/'));
    return dir === folder || !folders.has(dir);
}

/** One of the zone's sprites for the cell with this id, the same on every device; null when the pack has none. */
export function ownSprite(folders: SpriteFolders, id: string, zone: LayerName, plantType: string | undefined): string | null {
    const folder = spriteFolder(folders, zone, plantType);
    const paths = folder ? folders.get(folder) : undefined;
    return paths?.length ? paths[simpleHash(String(id)) % paths.length] : null;
}

/** The plant with every cell in a sprite that fits it; the same object when each one already did. */
export function fitPlantSprites<T extends Pick<ProjectData, LayerName | 'plantType'>>(folders: SpriteFolders, project: T): T {
    let fitted: T | null = null;
    for (const zone of ZONES) {
        const cells = project[zone];
        if (!Array.isArray(cells)) continue;
        // Most cells already match. Copy only an array that has a correction.
        let next: typeof cells | undefined;
        for (const [index, cell] of cells.entries()) {
            if (!cell || spriteFits(folders, cell.imagePath, zone, project.plantType)) continue;
            const path = ownSprite(folders, cell.id, zone, project.plantType);
            if (!path) continue;
            next ??= cells.slice();
            next[index] = { ...cell, imagePath: path };
        }
        if (next) fitted = { ...(fitted ?? project), [zone]: next };
    }
    return fitted ?? project;
}

/** The garden with every plant's cells in sprites that fit them; the same object when they all already did. */
export function fitGardenSprites(folders: SpriteFolders, garden: Garden): Garden {
    let changed = false;
    const projects = garden.projects.map(project => {
        if (!project) return project;
        const fitted = fitPlantSprites(folders, project);
        if (fitted !== project) changed = true;
        return fitted;
    });
    return changed ? { ...garden, projects } : garden;
}
