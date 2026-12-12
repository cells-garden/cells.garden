import { local } from '../core/local';
import { Modal, Setting } from '../core/ui';
import { christmas, christmasCredit, importTheme, lightDefaults, palette, properties, type Mode, type Theme, type Variables } from './themes';
import './appearance.css';

const KEY = 'cells.garden/appearance';
const system = window.matchMedia('(prefers-color-scheme: light)');
const fonts: Record<string, string> = {
    System: 'system-ui, sans-serif', Serif: 'Georgia, serif', Monospace: 'ui-monospace, monospace',
};

interface Installed extends Theme { id: string }
interface Appearance {
    theme: string;
    scheme: Mode | 'system';
    font: string;
    accent?: string;
    themes: Installed[];
    snippets: (Installed & { enabled: boolean })[];
    overrides: Variables;
}

const defaults = (): Appearance => ({
    theme: 'default', scheme: 'dark', font: 'Theme', themes: [], snippets: [], overrides: {},
});

function read(): Appearance {
    try {
        const value = JSON.parse(local.get(KEY) ?? 'null') as Appearance | null;
        if (value && Array.isArray(value.themes) && Array.isArray(value.snippets)
            && value.overrides && typeof value.overrides === 'object'
            && [...value.themes, ...value.snippets].every(t => t?.id && typeof t.name === 'string' && t.light && t.dark && t.colors)) return value;
    } catch { /* Start with the site's usual appearance. */ }
    return defaults();
}

function selected(s: Appearance): Installed | undefined {
    return s.theme === 'christmas' ? { ...christmas, id: 'christmas' } : s.themes.find(t => t.id === s.theme);
}

function scheme(s: Appearance): Mode {
    return s.scheme === 'light' || (s.scheme === 'system' && system.matches) ? 'light' : 'dark';
}

function values(s: Appearance, mode: Mode) {
    const vars: Variables = {};
    const colors: Variables = {};
    for (const t of [selected(s), ...s.snippets.filter(item => item.enabled)]) {
        if (!t) continue;
        Object.assign(vars, t[mode]);
        for (const [key, title] of Object.entries(t.colors)) {
            if (!Object.hasOwn(t[mode], key)) continue;
            const id = t.id + ':' + mode + ':' + key;
            if (s.overrides[id]) vars[key] = s.overrides[id];
            colors[key] = title;
        }
    }
    return { vars, colors };
}

function resolve(s: Appearance, mode: Mode) {
    const { vars } = values(s, mode);
    const ui: Variables = { ...mode === 'light' ? lightDefaults : {}, ...palette(mode, vars) };
    if (Object.hasOwn(fonts, s.font)) ui['--font-ui'] = fonts[s.font];
    if (s.accent && /^#[\da-f]{6}$/i.test(s.accent)) {
        ui['--interactive-accent'] = s.accent;
        delete ui['--text-on-accent'];
    }
    const accent = ui['--interactive-accent'];
    if (accent && (!vars['--text-on-accent'] || s.accent)) {
        const hex = colorHex(accent);
        const [r, g, b] = [1, 3, 5].map(i => {
            const c = parseInt(hex.slice(i, i + 2), 16) / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        ui['--text-on-accent'] = r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? '#000000' : '#ffffff';
    }
    return ui;
}

function colorHex(color: string) {
    const ctx = createEl('canvas').getContext('2d');
    if (!ctx) return '#a88bfa';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return '#' + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), c => c.toString(16).padStart(2, '0')).join('');
}

function apply(s: Appearance) {
    const root = document.documentElement;
    const mode = scheme(s);
    for (const key of properties) root.style.removeProperty(key);
    root.style.colorScheme = mode;
    const ui = resolve(s, mode);
    for (const key of properties) if (ui[key]) root.style.setProperty(key, ui[key]);
}

let editor: AppearanceModal | undefined;

export function startAppearance() {
    const refresh = () => {
        if (editor) editor.refresh();
        else apply(read());
    };
    refresh();
    system.addEventListener('change', refresh);
    window.addEventListener('storage', e => { if (!editor && (e.key === KEY || e.key === null)) refresh(); });
}

export function openAppearance() {
    if (editor) return;
    editor = new AppearanceModal();
    editor.open();
}

export function appearanceAction(value: string) {
    const state = read();
    const before = JSON.stringify(state);
    const name = value.trim().toLowerCase();
    let label: string;
    if (name === 'light' || name === 'dark' || name === 'system') {
        state.scheme = name;
        label = 'Use ' + name + ' mode';
    } else if (/^#[\da-f]{6}$/.test(name)) {
        state.accent = name;
        label = 'Set accent to ' + name;
    } else {
        const themes = [{ id: 'default', name: 'Default' }, { id: 'christmas', name: 'Christmas' }, ...state.themes];
        const matches = themes.filter(t => t.name.toLowerCase() === name);
        if (matches.length !== 1) return;
        state.theme = matches[0].id;
        label = 'Use ' + matches[0].name + ' theme';
    }
    return {
        label,
        apply() {
            if (editor || JSON.stringify(read()) !== before) throw new Error('Appearance changed. Try again.');
            if (!local.set(KEY, JSON.stringify(state))) throw new Error('Could not save on this device.');
            apply(state);
            return 'Appearance updated.';
        },
    };
}

class AppearanceModal extends Modal {
    private draft = read();
    private status!: HTMLElement;

    onOpen() {
        this.modalEl.addClass('garden-appearance');
        this.refresh();
    }

    close() {
        editor = undefined;
        super.close();
        apply(read());
    }

    private filePicker(parent: HTMLElement, snippet: boolean) {
        const label = snippet ? 'Add CSS snippet' : 'Import theme';
        const input = parent.createEl('input', { type: 'file', attr: { accept: '.css', 'aria-label': label } });
        input.hidden = true;
        input.multiple = true;
        const button = parent.createEl('button', { type: 'button', text: label + '…' });
        button.onclick = () => input.click();
        input.onchange = async () => {
            const files = Array.from(input.files ?? []);
            if (!files.length) return;
            try {
                const loaded: Installed[] = [];
                for (const file of files) {
                    if (!/\.css$/i.test(file.name) || file.size > 5 * 1024 * 1024) throw new Error('Choose a CSS file up to 5 MiB.');
                    const theme = importTheme(await file.text(), file.name);
                    if (![...Object.keys(palette('dark', theme.dark)), ...Object.keys(palette('light', theme.light))].length) {
                        throw new Error('The theme needs a supported interface color or font.');
                    }
                    loaded.push({ ...theme, id: crypto.randomUUID() });
                }
                if (!this.containerEl.isConnected) return;
                const s = this.draft;
                if (snippet) s.snippets.push(...loaded.map(item => ({ ...item, enabled: true })));
                else {
                    s.themes.push(...loaded);
                    s.theme = loaded[0].id;
                    if (!Object.keys(loaded[0][scheme(s)]).length) s.scheme = scheme(s) === 'light' ? 'dark' : 'light';
                }
                this.refresh();
                this.status.setText('Previewing ' + loaded.map(t => t.name).join(', ') + '. Save to keep your changes.');
            } catch (error) {
                this.status.setText(error instanceof Error ? error.message : 'Could not read the file.');
            } finally { input.value = ''; }
        };
    }

    private choice(name: string, options: Record<string, string>, current: string, change: (value: string) => void) {
        return new Setting(this.contentEl).setName(name).addDropdown(dropdown => {
            dropdown.selectEl.setAttribute('aria-label', name);
            for (const [value, label] of Object.entries(options)) dropdown.addOption(value, label);
            dropdown.setValue(current).onChange(value => {
                change(value);
                this.refresh();
                this.contentEl.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')?.focus({ preventScroll: true });
            });
        });
    }

    private color(name: string, value: string, change: (next?: string) => void, changed: boolean) {
        const row = new Setting(this.contentEl).setName(name);
        row.addButton(btn => {
            btn.setButtonText('Reset').onClick(() => { change(); this.refresh(); });
            btn.buttonEl.setAttribute('aria-label', 'Reset ' + name);
            btn.buttonEl.disabled = !changed;
        });
        row.addColorPicker(well => {
            const input = well.colorPickerEl;
            input.setAttribute('aria-label', name);
            if (input.type !== 'color') {
                input.addClass('appearance-hex');
                input.maxLength = 7;
                input.pattern = '#[0-9a-fA-F]{6}';
            }
            well.setValue(colorHex(value)).onChange(next => {
                if (/^#[\da-f]{6}$/i.test(next)) change(next);
                this.refresh();
            });
        });
    }

    refresh() {
        const s = this.draft;
        const el = this.contentEl;
        const scroll = this.modalEl.scrollTop;
        apply(s);
        el.empty();
        el.createEl('h2', { text: 'Appearance' });
        el.createEl('p', { text: 'Preview colors and fonts on this device. Your garden artwork stays the same.' });
        this.choice('Base color scheme', { dark: 'Dark', light: 'Light', system: 'Match device' }, s.scheme, v => {
            if (v === 'light' || v === 'dark' || v === 'system') s.scheme = v;
        });
        const themes: Variables = { default: 'cells.garden', christmas: christmas.name };
        for (const theme of s.themes) {
            let name = theme.name;
            for (let n = 2; Object.values(themes).includes(name); n++) name = theme.name + ' (' + n + ')';
            themes[theme.id] = name;
        }
        const themeRow = this.choice('Theme', themes, s.theme, v => { s.theme = v; });
        if (s.theme === 'christmas') {
            themeRow.descEl.createEl('a', { text: christmasCredit, attr: {
                href: '/licenses/merry-christmas.txt', target: '_blank', rel: 'noopener noreferrer',
            } });
        }
        const active = selected(s);
        if (active && !Object.keys(active[scheme(s)]).length) themeRow.setDesc('No colors for this scheme. Try the other mode.');
        this.choice('Interface font', { Theme: 'From theme', System: 'System', Serif: 'Serif', Monospace: 'Monospace' },
            s.font, v => { s.font = v; });
        this.color('Accent color', getComputedStyle(document.documentElement).getPropertyValue('--interactive-accent').trim(),
            v => { s.accent = v; }, !!s.accent);

        const mode = scheme(s);
        const { vars, colors } = values(s, mode);
        if (Object.keys(colors).length) {
            new Setting(el).setName('Style settings').setHeading();
            for (const [key, name] of Object.entries(colors)) {
                const owner = s.snippets.filter(t => t.enabled && t.colors[key]).at(-1)?.id ?? s.theme;
                const id = owner + ':' + mode + ':' + key;
                this.color(name, vars[key], v => {
                    if (v) s.overrides[id] = v;
                    else delete s.overrides[id];
                }, !!s.overrides[id]);
            }
        }

        new Setting(el).setName('Obsidian themes and snippets').setHeading();
        const help = el.createEl('p', { text: 'Choose a theme.css or snippet from your device. Only supported colors and local font names are read. ' });
        help.createEl('a', { text: 'Browse community themes', attr: {
            href: 'https://community.obsidian.md/themes', target: '_blank', rel: 'noopener noreferrer',
        } });
        const files = el.createDiv('setting-item-control appearance-files');
        this.filePicker(files, false);
        this.filePicker(files, true);
        if (s.themes.some(t => t.id === s.theme)) {
            files.createEl('button', { type: 'button', text: 'Remove theme' }).onclick = () => {
                s.themes = s.themes.filter(t => t.id !== s.theme);
                s.theme = 'default';
                this.refresh();
            };
        }
        for (const snippet of s.snippets) {
            new Setting(el).setName(snippet.name).addToggle(toggle => {
                toggle.toggleEl.setAttribute('aria-label', 'Use ' + snippet.name);
                toggle.setValue(snippet.enabled).onChange(on => { snippet.enabled = on; this.refresh(); });
            }).addButton(btn => btn.setButtonText('Remove').onClick(() => {
                s.snippets = s.snippets.filter(t => t !== snippet);
                this.refresh();
            }));
        }
        this.status = el.createDiv({ cls: 'appearance-status', attr: { role: 'status' } });
        new Setting(el)
            .addButton(btn => btn.setButtonText('Restore defaults').onClick(() => {
                this.draft = { ...defaults(), themes: s.themes, snippets: s.snippets.map(t => ({ ...t, enabled: false })) };
                this.refresh();
            }))
            .addButton(btn => btn.setButtonText('Cancel').onClick(() => this.close()))
            .addButton(btn => btn.setButtonText('Save').setCta().onClick(() => {
                if (local.set(KEY, JSON.stringify(s))) this.close();
                else this.status.setText('Could not save on this device. Check available browser storage.');
            }));
        this.modalEl.scrollTop = scroll;
    }
}
