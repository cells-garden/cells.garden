import { ICONS } from './icons';
import { local } from './local';
import { Setting } from './ui';
import './accessibility.css';

const CONTRAST = 'cells.garden/high-contrast';
const levels = { ground: 'Ground brightness', plant: 'Plant brightness' };
type Layer = keyof typeof levels;
const key = (layer: Layer) => `cells.garden/${layer}-brightness`;
export const accessibilityKeys = [CONTRAST, key('ground'), key('plant')];

function brightness(layer: Layer) {
    const percent = Number(local.get(key(layer)));
    return Number.isInteger(percent) && percent >= 85 && percent <= 115 ? percent : 100;
}

function showBrightness(layer: Layer, percent: number) {
    // At 100% there is no filter or extra compositing surface.
    document.documentElement.style.setProperty(`--cells-${layer}-filter`, percent === 100 ? '' : `brightness(${percent}%)`);
}

function showContrast(on: boolean) {
    document.documentElement.toggleAttribute('data-garden-high-contrast', on);
}

export function applyAccessibility() {
    showContrast(local.get(CONTRAST) === 'true');
    showBrightness('ground', brightness('ground'));
    showBrightness('plant', brightness('plant'));
}

export function accessibilitySettings(el: HTMLElement) {
    new Setting(el).setHeading().setName('Accessibility').setDesc('On this device.');
    new Setting(el).setName('High contrast').setDesc('Stronger text, borders and focus indicators.')
        .addToggle(toggle => {
            toggle.toggleEl.setAttribute('aria-label', 'High contrast');
            toggle.setValue(document.documentElement.hasAttribute('data-garden-high-contrast')).onChange(on => {
                local.set(CONTRAST, String(on));
                showContrast(on);
            });
        });

    for (const layer of ['ground', 'plant'] as const) {
        const label = levels[layer];
        const row = new Setting(el).setName(label);
        row.controlEl.addClass('garden-brightness');
        const input = row.controlEl.createEl('input', { type: 'range', attr: {
            'aria-label': label, min: '85', max: '115', step: '1', value: String(brightness(layer)),
        } });
        const describe = () => {
            row.setDesc(`${input.value}%`);
            input.setAttribute('aria-valuetext', `${input.value}%`);
        };
        describe();
        const update = () => {
            describe();
            showBrightness(layer, input.valueAsNumber);
        };
        const save = () => local.set(key(layer), input.value);
        input.addEventListener('input', update);
        input.addEventListener('change', save);
        row.addExtraButton(button => button.setIcon(ICONS.reset).setTooltip('Reset ' + label.toLowerCase()).onClick(() => {
            input.value = '100';
            update();
            save();
        }));
    }
}
