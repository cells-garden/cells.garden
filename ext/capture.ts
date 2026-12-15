/** Toolbar task entry. Drafts belong to one plant in one garden on this device. */
import type { GardenApp } from '../src/core/app';
import { local } from '../src/core/local';
import type { Garden, LayerName, ProjectData } from '../src/core/model';
import { LOCAL_KEY, readJson } from '../src/core/store';

const zones: LayerName[] = ['minerals', 'roots', 'stem', 'flowers'];
interface Draft {
    id: string;
    text: string;
    zone: LayerName;
}

export function taskCapture(parent: HTMLElement, app: GardenApp, notice: (message: string) => void) {
    const form = parent.createEl('form', { cls: 'popup-capture' });
    const row = form.createDiv('popup-capture-row');
    const field = row.createEl('input', {
        type: 'text', attr: { autocomplete: 'off', 'aria-label': 'New task', placeholder: 'New task…' },
    });
    const submit = row.createEl('button', { type: 'submit', text: 'Add' });
    const destination = form.createDiv('popup-destination');
    const name = destination.createSpan();
    const layer = destination.createEl('select', { attr: { 'aria-label': 'Task layer' } });
    for (const zone of zones) layer.createEl('option', { value: zone, text: zone[0].toUpperCase() + zone.slice(1) });

    let target: { key: string; garden: string; plant: string; id: string } | null = null;
    let saving = false;
    const update = () => {
        const writing = !!target && field.value.length > 0;
        destination.hidden = !writing;
        parent.ownerDocument.documentElement.classList.toggle('popup-writing', writing);
        field.readOnly = saving;
        layer.disabled = saving;
        submit.disabled = saving || (!!target && !field.value.trim());
    };
    const remember = () => {
        update();
        if (!target) return;
        if (!field.value) local.remove(target.key);
        else if (!local.set(target.key, JSON.stringify({ id: target.id, text: field.value, zone: layer.value }))) {
            notice('This draft could not be saved on this device.');
        }
    };
    field.oninput = remember;
    layer.onchange = remember;

    form.onsubmit = event => {
        event.preventDefault();
        if (saving) return;
        if (!target) {
            if (app.gardenData.length) app.showAllTags();
            else void app.view?.createNewProject();
            return;
        }
        const content = field.value.trim();
        if (!content) return;
        const { garden, plant, id, key } = target;
        // A sync can replace every object or switch gardens while the popup is open.
        const project = app.gardenData.find(p => p.id === plant);
        if (!project || app.store.key !== garden || (app.account && garden === LOCAL_KEY)) {
            notice('The garden is changing. Check the plant and try again.');
            return;
        }
        const zone = zones[layer.selectedIndex];
        const cell = {
            id, content, isComplete: zone === 'flowers',
            imagePath: app.assetManager.assignRandomImage(zone, project.plantType) || undefined,
        };
        saving = true;
        update();
        project[zone].unshift(cell);
        void app.saveGardenData().then(ok => {
            const includesTask = (saved: Garden | null) =>
                saved?.projects?.find(p => p.id === plant)?.[zone]?.some(item => item.id === id);
            if (garden === LOCAL_KEY) ok = !!includesTask(readJson<Garden>(LOCAL_KEY));
            // A failed remote write can already be durable on this device. The
            // online retry reads the live garden, so keep that task in place.
            const queued = !ok && app.store.key === garden && includesTask(app.pendingMirror);
            if (!ok && !queued) {
                const index = project[zone].indexOf(cell);
                if (index >= 0) project[zone].splice(index, 1);
                notice('Could not confirm the save. Your draft is still here.');
                return;
            }
            local.remove(key);
            if (target?.key === key) {
                field.value = '';
                layer.value = 'minerals';
                target.id = 'item_' + crypto.randomUUID();
                notice(queued ? 'Saved on this device. Waiting to sync.' : 'Task added.');
                field.focus();
            }
            app.view?.scheduleRender();
        }).finally(() => {
            saving = false;
            update();
        });
    };

    return (project?: ProjectData) => {
        field.hidden = !project;
        if (!project) {
            target = null;
            field.value = '';
            submit.setText(app.gardenData.length ? 'Show all plants' : 'Plant a seed');
        } else {
            const garden = app.store.key;
            const key = 'cells.garden/popup/draft/' + JSON.stringify([garden, project.id]);
            if (target?.key !== key) {
                // Closing Chrome's popup can interrupt the confirmation after a successful save.
                const draft = readJson<Draft>(key);
                const saved = draft && zones.some(zone => project[zone].some(item => item.id === draft.id));
                if (saved) local.remove(key);
                const resume = !saved && draft && typeof draft.text === 'string' && typeof draft.id === 'string' ? draft : null;
                target = { key, garden, plant: project.id, id: resume?.id ?? 'item_' + crypto.randomUUID() };
                field.value = resume?.text ?? '';
                layer.value = resume && zones.includes(resume.zone) ? resume.zone : 'minerals';
            }
            const title = project.seed || project.name || 'Untitled plant';
            field.title = 'Task for ' + title;
            name.title = title;
            name.setText(title);
            submit.setText('Add');
            if (field.ownerDocument.activeElement === field.ownerDocument.body) field.focus();
        }
        update();
    };
}
