import { openPip } from './pip';
import { openNotes } from './logbook';
import { changedMoment, mayLeavePebble, projectMoment } from './pip-journal';
import type { GardenApp } from './app';
import { mountCrow } from './crow';
import type { PetLife, PetScene, PetSpot } from './pets';
import { readPrivate, writePrivate } from './private-garden';

type Snapshot = { store: GardenApp['store']; moments: Map<string, ReturnType<typeof projectMoment>> };
const previous = new WeakMap<GardenApp, Snapshot>();

/** Compare only worlds that reached the screen, never a discarded render stage. */
function changedProject(app: GardenApp) {
    const before = previous.get(app);
    const moments = new Map(app.gardenData.map(p => [p.id, projectMoment(p, app.isResting(p) || app.isArchived(p))]));
    previous.set(app, { store: app.store, moments });
    if (!before || before.store !== app.store) return;
    return app.visibleProjects.find(p => changedMoment(before.moments.get(p.id), moments.get(p.id)!));
}

/** Drop a single invitation beside the plant, never over a task or inside a dialog. */
export function mountPip(layer: HTMLElement, scene: PetScene, spot: PetSpot | null): PetLife {
    const { app } = scene;
    const store = app.store;
    const doc = layer.ownerDocument;
    let timer: number | undefined;
    let pebble: HTMLButtonElement | undefined;
    let pending = false;
    let destination: string | undefined;
    const plants = () => Array.from(layer.parentElement?.querySelectorAll<HTMLElement>('.garden-plant-wrapper') ?? []);
    // Pip stays quietly at home during Focus, still available on tap.
    const focused = !!app.focusId;
    const crow = mountCrow(layer, focused ? { ...scene, reducedMotion: true } : scene,
        focused ? { x: scene.shelterX, facing: 1 } : spot, (x, voice) => {
            if (app.store !== store) return;
            const nearest = plants().sort((a, b) => Math.abs(a.offsetLeft - x) - Math.abs(b.offsetLeft - x))[0];
            const id = app.focusId || destination || nearest?.dataset.projectId;
            dismiss();
            return openPip(app, app.visibleProjects.find(p => p.id === id), voice, layer.querySelector('.garden-pet-crow') ?? undefined);
        });

    const dismiss = () => {
        window.clearTimeout(timer);
        pending = false;
        destination = undefined;
        pebble?.remove();
        pebble = undefined;
    };
    const busy = () => doc.hidden || !layer.isConnected || app.store !== store ||
        !!doc.activeElement?.closest('input, textarea, select, [contenteditable="true"]') ||
        !!doc.querySelector('.modal-container, .pip-composer, .garden-context-menu, .garden-notifications-panel, .sortable-drag');
    const allowed = () => mayLeavePebble(
        readPrivate(app, 'pip-hints', true), readPrivate(app, 'pip-day', ''), !!app.focusId, busy(),
    );

    const invite = (id: string) => {
        const plant = plants().find(el => el.dataset.projectId === id);
        const project = app.visibleProjects.find(p => p.id === id);
        const view = scene.view();
        if (!project || !plant || !view || !allowed()) return;
        const x = plant.offsetLeft;
        if (x < view.left || x > view.right) return;
        const side = x < (view.left + view.right) / 2 ? 1 : -1;
        const at = x + side * 94;
        const url = app.assetManager.getImageUrlSync('minerals/mineral91.png');
        if (!url || at < view.left || at > view.right || !writePrivate(app, 'pip-day', new Date().toDateString())) return;
        destination = id;
        pending = true;
        crow.visit(at + side * 48, () => {
            if (!pending || busy() || app.focusId) return dismiss();
            const label = 'Pip’s pebble · Write a private note about ' + project.name;
            pebble = layer.createEl('button', {
                cls: 'garden-pet pip-pebble', type: 'button', attr: { title: label, 'aria-label': label },
            });
            pebble.setCssStyles({ left: at + 'px', top: scene.horizon + 'px' });
            pebble.createEl('img', { attr: { src: url, alt: '', draggable: 'false' } });
            for (const event of ['pointerdown', 'mousedown', 'touchstart', 'touchmove', 'touchend']) {
                pebble.addEventListener(event, e => e.stopPropagation());
            }
            pebble.onclick = e => {
                e.stopPropagation();
                dismiss();
                if (app.store === store && !app.focusId) openNotes(app, project);
            };
            timer = window.setTimeout(() => {
                if (!scene.reducedMotion) pebble?.addClass('is-fading');
                timer = window.setTimeout(dismiss, 1200);
            }, 20000);
        });
    };

    return {
        start() {
            crow.start();
            if (focused) {
                previous.delete(app);
                return;
            }
            const project = changedProject(app);
            if (project) timer = window.setTimeout(() => invite(project.id), 4000);
        },
        stop() {
            dismiss();
            return crow.stop();
        },
    };
}
