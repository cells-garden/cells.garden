import type { SupabaseClient } from '@supabase/supabase-js';
import type { GardenApp } from '../core/app';
import { SignInForm } from '../core/auth';
import { local } from '../core/local';
import { FIXED_STACK_STEP, PIXEL_SCALE } from '../core/model';
import { CROW_ATLAS_URL } from '../core/crow';
import { reflectionKey } from '../core/reflections';
import { practiceGarden, tutorialPlant } from '../core/tutorial';
import { zoneIcon } from '../core/zone-icons';
import './tour.css';

export const tourPending = 'cells.garden/tour-pending';

const parts = [
    ['seed', 'Seed', 'The seed gives your project a name.'],
    ['roots', 'Roots', 'Roots hold the reasons you started.'],
    ['minerals', 'Minerals', 'Minerals are ideas and tasks waiting in the soil.'],
    ['stem', 'Stem', 'Each task you finish adds a new section to the stem.'],
    ['flowers', 'Flowers', 'Flowers mark the results you want to remember.'],
] as const;

export function openTour(app: GardenApp, client: SupabaseClient | null, firstVisit = false) {
    if (document.querySelector('.modal-container')) return;
    const dialog = createEl('dialog', { cls: 'modal-container garden-tour', attr: { 'aria-label': 'Garden tour' } });
    const panel = dialog.createDiv('tour-panel');
    const stage = panel.createDiv({ cls: 'tour-stage', attr: { 'aria-hidden': 'true' } });
    stage.createSpan({ cls: 'tour-brand', text: 'cells.garden' });
    stage.createDiv('tour-pip').setCssProps({ '--tour-atlas': 'url("' + CROW_ATLAS_URL + '")' });
    const content = panel.createDiv('tour-content');
    let signedIn: boolean | undefined;
    let unsubscribe: (() => void) | undefined;
    const close = () => {
        unsubscribe?.();
        dialog.close();
        dialog.remove();
    };
    dialog.oncancel = e => {
        e.preventDefault();
        if (!firstVisit || signedIn || !client) close();
    };
    const show = (authenticated: boolean) => {
        if (!dialog.isConnected || signedIn === authenticated) return;
        signedIn = authenticated;
        content.empty();
        stage.querySelector('.tour-plant')?.remove();
        dialog.onkeydown = dialog.ontouchstart = dialog.ontouchend = dialog.ontouchcancel = null;
        panel.toggleClass('is-login', !!client && !signedIn);
        if (client && !signedIn) {
            if (firstVisit) local.set(tourPending, '1');
            const form = content.createDiv('modal-content tour-auth');
            const signIn = new SignInForm(form, client, {
                hideHeading: true,
                redirectTo: location.origin + '/?tour',
            }, () => {
                if (form.isConnected) signIn.showPasswordStep();
            });
            signIn.showPasswordStep(false);
            dialog.focus({ preventScroll: true });
            if (!firstVisit) content.createEl('button', { cls: 'tour-close', type: 'button', text: 'Close' }).onclick = close;
            return;
        }
        local.remove(tourPending);
        plantGuide(app, dialog, stage, content, signedIn, close);
    };
    document.body.append(dialog);
    dialog.showModal();
    if (!client) return show(false);
    const { data } = client.auth.onAuthStateChange((_event, session) => show(!!session?.user.id && !session.user.is_anonymous));
    unsubscribe = () => data.subscription.unsubscribe();
}

function plantGuide(app: GardenApp, dialog: HTMLDialogElement, stage: HTMLElement, content: HTMLElement,
    signedIn: boolean, close: () => void) {
    const example = practiceGarden().projects[0];
    const art = tutorialPlant('tour');
    const plant = stage.createDiv('tour-plant');
    const layers = parts.map(([part]) => {
        const layer = plant.createDiv('tour-layer tour-' + part);
        const above = part === 'stem' || part === 'flowers';
        const start = part === 'seed' || part === 'stem' ? 0 : part === 'flowers' ? 3 : 1;
        const items = part === 'seed' ? [art.seedImagePath] : art[part].slice(0, 3).map(cell => cell.imagePath);
        for (const [i, path] of items.entries()) {
            const src = path && app.assetManager.getImageUrlSync(path);
            if (!src) continue;
            const sprite = layer.createEl('img', { attr: { src, alt: '' } });
            sprite.setCssProps({
                [above ? 'bottom' : 'top']: 'calc(var(--pixel) * ' + (start + i) * FIXED_STACK_STEP / PIXEL_SCALE + ')',
                '--side': i % 2 ? '-1' : '1',
                '--delay': i * 65 + 'ms',
            });
        }
        return layer;
    });
    const copy = content.createDiv({ cls: 'tour-copy', attr: { 'aria-live': 'polite', 'aria-atomic': 'true' } });
    const counter = copy.createSpan('tour-counter');
    const title = copy.createEl('h1', { attr: { tabindex: '-1' } });
    const body = copy.createEl('p');
    const sample = copy.createDiv('tour-sample');
    const controls = content.createDiv('tour-controls');
    const back = controls.createEl('button', { type: 'button', text: 'Back', attr: { 'aria-keyshortcuts': 'ArrowLeft' } });
    const next = controls.createEl('button', { type: 'button', cls: 'tour-next', attr: { 'aria-keyshortcuts': 'ArrowRight' } });
    const skip = controls.createEl('button', { type: 'button', text: 'Skip tour' });
    const nav = content.createDiv({ cls: 'tour-nav', attr: { 'aria-label': 'Plant parts', role: 'group' } });
    const steps = parts.map(([, name], i) => {
        const button = nav.createEl('button', { type: 'button', attr: { 'aria-label': name, title: name } });
        button.onclick = () => show(i);
        return button;
    });
    const first = signedIn ? -1 : 0;
    let step = first;
    function show(index: number) {
        if (index < first) return;
        if (index >= parts.length) return close();
        step = index;
        content.toggleClass('is-intro', index < 0);
        layers.forEach((layer, i) => layer.toggleClass('is-grown', i <= index || index < 0));
        steps.forEach((button, i) => button.setAttribute('aria-current', String(i === index)));
        nav.hidden = index < 0;
        back.disabled = index === first;
        skip.hidden = index === parts.length - 1;
        sample.empty();
        sample.hidden = index < 0 || !signedIn;
        counter.setText(index < 0 ? '' : (index + 1) + ' of ' + parts.length);
        if (index < 0) {
            title.setText('How plants grow');
            body.setText('Every project is a plant. See how a picture book grows from a seed to a flower.');
        } else {
            const [part, heading, description] = parts[index];
            title.setText(heading);
            body.setText(description);
            if (signedIn) {
                if (part !== 'seed') zoneIcon(sample, part);
                sample.createSpan({ text: part === 'seed' ? example.seed : example[part][0].content });
            }
        }
        next.setText(index < 0 ? 'Try example' : index === parts.length - 1 ? 'Open garden' : 'Next');
        next.setAttribute('aria-label', next.textContent ?? 'Next');
        title.focus({ preventScroll: true });
    }
    back.onclick = () => show(step - 1);
    next.onclick = () => show(step + 1);
    skip.onclick = close;
    dialog.onkeydown = e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || !reflectionKey(e, dialog)) return;
        if (e.key === 'Enter' && e.target === title && !e.repeat) {
            e.preventDefault();
            return show(step + 1);
        }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        show(step + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    let swipe: { x: number; y: number; step: number; start: number } | undefined;
    dialog.ontouchstart = event => {
        swipe = undefined;
        if (event.touches.length !== 1 || !(event.target instanceof Element) || event.target.closest('button')) return;
        const { clientX: x, clientY: y } = event.touches[0];
        if (x > 24 && x < window.innerWidth - 24) swipe = { x, y, step, start: event.timeStamp };
    };
    dialog.ontouchcancel = () => { swipe = undefined; };
    dialog.ontouchend = event => {
        const start = swipe;
        swipe = undefined;
        if (!start || start.step !== step || event.touches.length || event.timeStamp - start.start > 750) return;
        const end = event.changedTouches[0];
        const dx = end.clientX - start.x, dy = end.clientY - start.y;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.6) show(step + (dx < 0 ? 1 : -1));
    };
    show(first);
}
