/**
 * The pet layer: animals living in the garden, one layer in front of its
 * items and behind the grass and the plants. Each kind moves in its own way,
 * written in a behaviour module of its own (the crow's is crow.ts).
 *
 * Only a build with the extras (extras.ts) has pets. Without them the Pets
 * menu shows what is coming, greyed out, as it has since before any was ready.
 */
import './shim';
import type { GardenApp } from './app';
import { mountPip } from './pip-pebble';
import { CROW_PREVIEW_URL } from './crow';
import { EXTRAS } from './extras';
import { offeredItems } from './items';
import { pictureTile } from './tiles';
import { Modal } from './ui';

/** What a pet knows of the garden around it, in world px. */
export interface PetScene {
    app: GardenApp;
    /** Where Pip returns after a journal visit, in world px. */
    shelterX: number;
    /** The world's width. A pet keeps inside it. */
    width: number;
    /** The ground line, down from the top of the world: where feet go. */
    horizon: number;
    /** Plant centres in world coordinates, in left-to-right order. */
    plants: number[];
    /** The slice of the world the camera shows now, or null while nothing is laid out. */
    view(): { left: number; right: number } | null;
    /** The viewer asked for less motion: pets hold still. */
    reducedMotion: boolean;
}

/** Where a pet stood and which way it looked when the garden last redrew, so a redraw does not send it back to the start. */
export interface PetSpot {
    x: number;
    facing: 1 | -1;
}

/**
 * A pet in the garden. Building it starts nothing: it lives from start() until
 * stop(), which ends every timer and frame it runs and says where it got to.
 */
export interface PetLife {
    start(): void;
    stop(): PetSpot;
}

/** A kind of pet, its preview and the behaviour that brings it to life. */
interface PetType {
    /** Which sprite this is; styles.css sizes its preview by it. */
    kind: string;
    label: string;
    preview: string;
    /** Build the pet in `layer`, where `spot` says it last stood (null the first time). */
    mount(layer: HTMLElement, scene: PetScene, spot: PetSpot | null): PetLife;
}

const PETS: PetType[] = [
    { kind: 'crow', label: 'Crow', preview: CROW_PREVIEW_URL, mount: mountPip },
];

/** Read-only artwork preview in builds without extras. */
export class PetsModal extends Modal {
    onOpen() {
        this.modalEl.addClass('share-modal');
        this.modalEl.addClass('garden-tiles-modal');
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Pets' });
        const grid = contentEl.createDiv('garden-tiles');
        for (const type of [...offeredItems(), ...PETS]) {
            pictureTile(grid, { kind: type.kind, label: type.label, preview: type.preview, state: 'Unavailable', disabled: true });
        }
    }
}

/** The pets of one drawing of the garden. */
export interface GardenPets {
    start(): void;
    stop(): void;
}

/** Keep each animal's position across redraws. Old visibility flags are ignored. */
export function renderGardenPets(
    world: HTMLElement,
    scene: PetScene,
    spots: Map<string, PetSpot>,
): GardenPets | null {
    if (!EXTRAS) return null;
    const layer = world.createDiv('garden-pets-layer');
    const lives = PETS.map(pet => ({ key: pet.kind, life: pet.mount(layer, scene, spots.get(pet.kind) ?? null) }));
    return {
        start: () => {
            for (const { life } of lives) life.start();
        },
        stop: () => {
            for (const { key, life } of lives) spots.set(key, life.stop());
        },
    };
}
