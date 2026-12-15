/**
 * The scenery behind the garden. Forest has the tree line in front of the
 * mountains; Mountains leaves it out, so the ridges and clouds stand open.
 * The choice stays on this device, like the camera, and never enters the
 * synced garden.
 */
export type Scene = 'forest' | 'mountains';

import { local } from './local';
import { accessibilityKeys, applyAccessibility } from './accessibility';
import { wallpaperChoices } from './wallpaper';
import './void-tile.css';

const KEY = 'cells.garden/scene';
const WALLPAPER_KEY = 'cells.garden/wallpaper';
const sceneKeys = new Set([KEY, WALLPAPER_KEY, ...accessibilityKeys]);

export const wallpapers = wallpaperChoices(import.meta.glob<string>('../assets/wallpaper/*.{png,PNG}', {
    eager: true,
    import: 'default',
    query: '?inline',
}));

// Only bundled files may supply CSS. Removed patterns fall back to the original tile.
export function currentWallpaper(value = local.get(WALLPAPER_KEY)) {
    return wallpapers.find(option => option.value === value) ?? wallpapers[0];
}

function applyWallpaper(doc: Document, image: string) {
    doc.documentElement.style.setProperty('--cells-garden-wallpaper', image);
}

export function setWallpaper(doc: Document, value: string) {
    const wallpaper = currentWallpaper(value);
    local.set(WALLPAPER_KEY, wallpaper.value);
    applyWallpaper(doc, wallpaper.image);
}

export function currentScene(): Scene {
    return local.get(KEY) === 'mountains' ? 'mountains' : 'forest';
}

function refreshScene(doc: Document) {
    doc.documentElement.dataset.scene = currentScene();
    applyWallpaper(doc, currentWallpaper().image);
    applyAccessibility(doc);
}

export function applyScene(doc: Document, signal?: AbortSignal) {
    refreshScene(doc);
    doc.defaultView?.addEventListener('storage', event => {
        if (event.key === null || sceneKeys.has(event.key)) refreshScene(doc);
    }, { signal });
}

export function setScene(doc: Document, scene: Scene) {
    local.set(KEY, scene); // Blocked storage: the scene still changes for this visit.
    doc.documentElement.dataset.scene = scene;
}

