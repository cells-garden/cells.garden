import { hourOf, skyGradient, timeOf } from './garden-settings';
import { ICONS } from './icons';
import type { GardenSettings, SkyNode } from './model';
import { Setting } from './ui';

const LAST_MINUTE = 24 * 60 - 1;
const clamp = (minutes: number) => Math.max(0, Math.min(LAST_MINUTE, Math.round(minutes)));

/** The numbers stay with the colours. Sort the visible rows only, since
 * static skies use the first saved colour regardless of its time. */
export function skyEditor(details: HTMLDetailsElement, preview: HTMLElement, settings: GardenSettings,
    save: (nodes: SkyNode[], redraw?: boolean) => void) {
    const day = details.createDiv('garden-sky-day');
    const bar = day.createDiv('garden-sky-bar');
    const marks = day.createDiv('garden-sky-marks');
    const list = details.createDiv('garden-sky-list');
    let nodes = settings.skyNodes;
    let drag: { index: number; pointer: number; start: number; width: number } | null = null;

    const draw = (values: SkyNode[]) => {
        const gradient = skyGradient({ skyMode: settings.skyMode, skyNodes: values });
        bar.style.background = preview.style.background = gradient;
        const order = values.map((node, i) => ({ node, i })).sort((a, b) => a.node.hour - b.node.hour);
        // Keep coincident handles accessible even when two nodes have the same time.
        const ends: number[] = [];
        const width = bar.clientWidth || 280;
        order.forEach(({ node, i }, position) => {
            const { mark, row, time } = controls[i];
            const minutes = clamp(node.hour * 60);
            const label = timeOf(node.hour);
            const x = minutes / 1440;
            let lane = ends.findIndex(end => end <= x * width);
            if (lane < 0) lane = ends.length;
            ends[lane] = x * width + 24;
            mark.style.left = (x * 100) + '%';
            mark.style.top = (lane * 44) + 'px';
            mark.style.setProperty('--node-color', node.color);
            mark.setAttribute('aria-valuenow', String(minutes));
            mark.setAttribute('aria-valuetext', label);
            mark.title = 'Node ' + (i + 1) + ' · ' + label;
            if (time.value !== label) time.value = label;
            if (list.children[position] !== row) list.insertBefore(row, list.children[position] ?? null);
        });
        marks.style.height = (ends.length * 44 - 20) + 'px';
    };

    const changed = (i: number, patch: Partial<SkyNode>) =>
        nodes.map((node, index) => index === i ? { ...node, ...patch } : node);
    const update = (i: number, patch: Partial<SkyNode>) => {
        if (!details.isConnected) return;
        nodes = changed(i, patch);
        draw(nodes);
        save(nodes);
    };

    const controls = nodes.map((node, i) => {
        const name = 'Node ' + (i + 1);
        const dim = settings.skyMode === 'static' && i > 0;
        const row = new Setting(list).setName(name);
        row.settingEl.addClass('garden-sky-node');
        row.settingEl.toggleClass('is-dimmed', dim);
        row.addColorPicker(c => {
            c.colorPickerEl.setAttribute('aria-label', name + ' color');
            // Some WebKit hosts fall back to a text field for type=color.
            if (c.colorPickerEl.type === 'text') {
                c.colorPickerEl.addClass('is-hex-color');
                c.colorPickerEl.placeholder = '#rrggbb';
            }
            c.setValue(node.color).onChange(color => {
                if (/^#[0-9a-f]{6}$/i.test(color)) update(i, { color });
                else c.setValue(nodes[i].color);
            });
        });
        row.addText(t => {
            t.inputEl.type = 'time';
            t.inputEl.setAttribute('aria-label', name + ' time');
            t.inputEl.addEventListener('change', () => {
                const hour = hourOf(t.getValue());
                if (hour === null) t.setValue(timeOf(nodes[i].hour));
                else update(i, { hour });
            });
        });
        if (i > 0) {
            row.addExtraButton(b => b.setIcon(ICONS.close).setTooltip('Delete node')
                .onClick(() => save(nodes.filter((_, j) => j !== i), true)));
        }
        const mark = marks.createSpan({
            cls: 'garden-sky-mark', text: String(i + 1),
            attr: { role: 'slider', tabindex: '0', 'aria-label': name + ' time',
                'aria-valuemin': '0', 'aria-valuemax': String(LAST_MINUTE) },
        });
        mark.toggleClass('is-dimmed', dim);
        mark.onpointerdown = event => {
            if (drag || !event.isPrimary || event.button !== 0) return;
            event.preventDefault();
            mark.focus({ preventScroll: true });
            mark.setPointerCapture(event.pointerId);
            drag = { index: i, pointer: event.pointerId, start: event.clientX, width: bar.getBoundingClientRect().width };
            mark.addClass('is-moving');
        };
        // Preview locally. One drag makes a single saved garden change.
        const hourAt = (event: PointerEvent) => {
            if (drag?.index !== i || drag.pointer !== event.pointerId) return null;
            return clamp(nodes[i].hour * 60 + (event.clientX - drag.start) * 1440 / drag.width) / 60;
        };
        mark.onpointermove = event => {
            const hour = hourAt(event);
            if (hour !== null) draw(changed(i, { hour }));
        };
        mark.onpointerup = event => {
            const hour = hourAt(event);
            if (hour === null) return;
            drag = null;
            mark.removeClass('is-moving');
            if (hour !== nodes[i].hour) update(i, { hour });
            else draw(nodes);
        };
        const cancel = () => {
            if (drag?.index !== i) return;
            drag = null;
            mark.removeClass('is-moving');
            draw(nodes);
        };
        mark.onpointercancel = mark.onlostpointercapture = cancel;
        mark.onkeydown = event => {
            if (event.key === 'Escape' && drag) {
                event.stopPropagation();
                cancel();
                return;
            }
            const step = event.shiftKey ? 15 : 1;
            const delta: Record<string, number> = {
                ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step,
                PageUp: 60, PageDown: -60, Home: -1440, End: 1440,
            };
            if (drag || !Object.hasOwn(delta, event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            update(i, { hour: clamp(nodes[i].hour * 60 + delta[event.key]) / 60 });
        };
        return { row: row.settingEl, mark, time: row.controlEl.querySelector<HTMLInputElement>('input[type=time]')! };
    });
    draw(nodes);
    details.addEventListener('toggle', () => { if (details.open) draw(nodes); });
}
