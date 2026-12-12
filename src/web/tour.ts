import type { GardenApp } from '../core/app';
import { drawCutting } from '../core/logbook';
import { pressing } from '../core/logbook-data';
import { tutorialPlant } from '../core/tutorial';
import { landPip, reflectionKey } from '../core/reflections';
import ribbon from '../assets/reflections/ribbon.png';
import './tour.css';

const chapters = [
    ['Welcome to cells.garden', 'Use + to plant a project. Let’s try a picture book.', 'Plant a seed'],
    ['Sketch the cover', 'Tasks start as Minerals. Drag this one to Stem or tap to finish.', 'Finish task'],
    ['Watch it grow', 'Finished tasks grow the stem. Add your sketch to Flowers.', 'Add flower'],
    ['Your first flower', 'Hold or right-click a flower, then press it into your logbook.', 'Press flower'],
    ['A page to keep', 'Private notes live in your logbook. Double-tap Pip to type, or hold to speak.', 'Enter garden'],
];

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A practice plant made from bundled sprites. No garden, journal or logbook writes. */
export function openTour(app: GardenApp) {
    if (document.querySelector('.modal-container')) return;
    const dialog = createEl('dialog', { cls: 'modal-container garden-tour', attr: { 'aria-label': 'Garden tour' } });
    dialog.setAttribute('aria-description', 'Swipe or use the left and right arrow keys to change steps.');
    const panel = dialog.createDiv('tour-panel');
    const stage = panel.createDiv({ cls: 'tour-stage', attr: { 'aria-hidden': 'true' } });
    const example = tutorialPlant('tour');
    const cutting = pressing(app.assetManager, example, example.flowers[0]);
    const stopLanding = landPip(stage.createEl('img', { cls: 'tour-pip', attr: { alt: '' } }));
    const seed = app.assetManager.getImageUrlSync(example.seedImagePath ?? '');
    if (seed) stage.createEl('img', { cls: 'tour-seed', attr: { src: seed, alt: '', draggable: 'false' } });
    const target = stage.createSpan({ cls: 'tour-target', text: 'Stem' });
    const book = stage.createDiv('tour-book');
    book.createEl('img', { cls: 'logbook-ribbon', attr: { src: ribbon, alt: '' } });
    const note = book.createDiv('tour-note');
    note.createEl('strong', { text: 'Picture book' });
    note.createSpan({ text: 'Our first sketch.' });
    drawCutting(stage, app, cutting);
    const copy = panel.createDiv({ cls: 'tour-copy', attr: { 'aria-live': 'polite', 'aria-atomic': 'true' } });
    const counter = copy.createSpan('tour-counter');
    const title = copy.createEl('h1');
    const body = copy.createEl('p');
    const next = panel.createEl('button', { type: 'button', cls: 'tour-next' });
    const mineral = app.assetManager.getImageUrlSync(example.minerals[0].imagePath ?? '');
    if (mineral) next.createEl('img', { attr: { src: mineral, alt: '', draggable: 'false' } });
    const label = next.createSpan();
    const nav = panel.createDiv('tour-nav');
    const back = nav.createEl('button', { type: 'button', text: 'Back' });
    back.setAttribute('aria-keyshortcuts', 'ArrowLeft');
    next.setAttribute('aria-keyshortcuts', 'ArrowRight');
    back.title = 'Back (←)';
    const progress = nav.createDiv('tour-progress');
    const steps = chapters.map(() => progress.createSpan());
    const skip = nav.createEl('button', { type: 'button', text: 'Skip' });
    let step = 0;
    let closing = false;
    const close = async () => {
        if (closing) return;
        closing = true;
        stopLanding();
        if (!reduced()) await dialog.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }).finished;
        dialog.close();
        dialog.remove();
    };
    function show(index: number) {
        if (closing || index < 0) return;
        if (index >= chapters.length) { void close(); return; }
        const forward = index >= step;
        step = index;
        panel.dataset.step = String(index);
        steps.forEach((s, i) => s.toggleClass('is-filled', i <= index));
        back.disabled = index === 0;
        skip.hidden = index === chapters.length - 1;
        const [heading, description, action] = chapters[index];
        counter.setText('Step ' + (index + 1) + ' of ' + chapters.length);
        title.setText(heading);
        body.setText(description);
        label.setText(action);
        next.title = action + ' (→)';
        if (!reduced()) {
            copy.animate([
                { opacity: 0, transform: 'translateY(' + (forward ? 12 : -12) + 'px)' },
                { opacity: 1, transform: 'translateY(0)' },
            ], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
        next.focus({ preventScroll: true });
    }
    back.onclick = () => show(step - 1);
    skip.onclick = close;
    // Let a tap or long press on the illustration mirror the action below.
    stage.onclick = stage.oncontextmenu = e => {
        e.preventDefault();
        if (step === 0 || step === 3) show(step + 1);
    };
    dialog.oncancel = e => { e.preventDefault(); void close(); };
    dialog.onkeydown = e => {
        if (drag || e.ctrlKey || e.metaKey || e.shiftKey || !reflectionKey(e, dialog)) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        show(step + (e.key === 'ArrowLeft' ? -1 : 1));
    };
    // Swipes start on the background or instructions. Leave native edge
    // gestures, vertical scrolling, buttons and the practice plant alone.
    let swipe: { x: number; y: number; step: number; start: number } | undefined;
    dialog.ontouchstart = event => {
        swipe = undefined;
        if (drag || event.touches.length !== 1 || !(event.target instanceof Element)
            || event.target.closest('button, .tour-seed, .logbook-specimen')) return;
        const { clientX: x, clientY: y } = event.touches[0];
        if (x > 24 && x < window.innerWidth - 24) swipe = { x, y, step, start: event.timeStamp };
    };
    dialog.ontouchcancel = () => { swipe = undefined; };
    dialog.ontouchend = event => {
        const start = swipe;
        swipe = undefined;
        if (!start || drag || start.step !== step || event.touches.length || event.timeStamp - start.start > 750) return;
        const end = event.changedTouches[0];
        const dx = end.clientX - start.x, dy = end.clientY - start.y;
        if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.6) show(step + (dx < 0 ? 1 : -1));
    };
    // A real drag is optional. Taps, Enter and Space take exactly the same path.
    let drag: { id: number; x: number; y: number; moved: boolean } | undefined;
    let suppressClick = false;
    next.onpointerdown = e => {
        suppressClick = false;
        if (step !== 1 || !e.isPrimary || e.button !== 0) return;
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
        next.setPointerCapture(e.pointerId);
    };
    next.onpointermove = e => {
        if (!drag || drag.id !== e.pointerId) return;
        const x = e.clientX - drag.x, y = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(x, y) < 8) return;
        drag.moved = true;
        next.addClass('is-dragging');
        next.setCssProps({ '--tour-drag': x + 'px ' + y + 'px' });
        target.toggleClass('is-over', overlaps(next, target));
    };
    const release = (e: PointerEvent) => {
        if (!drag || drag.id !== e.pointerId) return;
        const finish = drag.moved && e.type === 'pointerup' && overlaps(next, target);
        suppressClick = drag.moved;
        drag = undefined;
        target.removeClass('is-over');
        next.removeClass('is-dragging');
        next.setCssProps({ '--tour-drag': '' });
        if (finish && step === 1) show(2);
    };
    next.onpointerup = next.onpointercancel = next.onlostpointercapture = release;
    next.onclick = e => {
        if (!suppressClick || !e.detail) show(step + 1);
        suppressClick = false;
    };
    document.body.append(dialog);
    show(0);
    dialog.showModal();
    next.focus({ preventScroll: true });
}

function overlaps(a: HTMLElement, b: HTMLElement) {
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    return x.bottom >= y.top && x.top <= y.bottom && x.right >= y.left && x.left <= y.right;
}
