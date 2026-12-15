/** Read Obsidian theme variables without installing a stylesheet or loading its assets. */
import { currentDocument } from '../core/host-document';
import { parseDocument } from 'yaml';

export type Mode = 'dark' | 'light';
export type Variables = Record<string, string>;
export interface Theme {
    name: string;
    dark: Variables;
    light: Variables;
    colors: Variables;
}

// Only these UI properties leave the parser. The scene and its artwork have
// their own renderer. Older themes often supply only the Obsidian base colors.
const tokens: Record<string, string[]> = {
    '--background-primary': ['--color-base-00'],
    '--background-primary-alt': ['--color-base-10'],
    '--background-secondary': ['--color-base-20'],
    '--background-modifier-border': ['--color-base-30'],
    '--background-modifier-hover': [],
    '--text-normal': ['--color-base-100'],
    '--text-muted': ['--color-base-70'],
    '--text-faint': ['--color-base-60'],
    '--interactive-accent': ['--color-accent', '--text-accent'],
    '--text-on-accent': [],
    '--font-ui': ['--font-interface', '--font-interface-theme', '--font-text-theme', '--font-default'],
};
export const properties = Object.keys(tokens);
const accentParts = ['--accent-h', '--accent-s', '--accent-l'];
const variable = /^--[\w-]+$/;
const functions = new Set(['var', 'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklch', 'oklab',
    'color', 'color-mix', 'calc', 'min', 'max', 'clamp', 'light-dark']);

function simpleValue(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 512
        && /^[\w\s#.,%()+*/'"-]+$/.test(value)
        && Array.from(value.matchAll(/([\w-]+)\s*\(/g)).every(m => functions.has(m[1].toLowerCase()));
}

function metadata(css: string) {
    const colors: Variables = {};
    let name = '';
    for (const match of css.matchAll(/\/\*\s*@settings\b([\s\S]*?)\*\//gi)) {
        // Style Settings is optional. A malformed settings block should not
        // discard an otherwise usable palette.
        try {
            const doc = parseDocument(match[1], { schema: 'failsafe' });
            if (doc.errors.length) continue;
            const data = doc.toJS({ maxAliasCount: 0 }) as { name?: unknown; settings?: unknown[] } | null;
            if (!name && typeof data?.name === 'string') name = data.name.trim();
            if (!Array.isArray(data?.settings)) continue;
            for (const entry of data.settings) {
                if (!entry || typeof entry !== 'object') continue;
                const row = entry as Record<string, unknown>;
                if (row.type !== 'variable-themed-color' && row.type !== 'variable-color') continue;
                if (row.format && (typeof row.format !== 'string' || !['hex', 'rgb', 'hsl'].includes(row.format))) continue;
                if (typeof row.id === 'string' && /^[\w-]+$/.test(row.id) && typeof row.title === 'string') {
                    colors['--' + row.id] = row.title.slice(0, 80);
                }
            }
        } catch { /* Optional metadata. */ }
    }
    return { name, colors };
}

function readMode(rules: CSSRuleList, mode: Mode) {
    const doc = currentDocument().implementation.createHTMLDocument();
    doc.body.className = 'theme-' + mode;
    const all: Variables = {};
    function collect(list: CSSRuleList) {
        for (const rule of list) {
            if (rule instanceof CSSMediaRule) {
                const scheme = rule.conditionText.match(/prefers-color-scheme:\s*(light|dark)/i);
                if (scheme ? scheme[1] === mode : matchMedia(rule.conditionText).matches) collect(rule.cssRules);
            } else if (rule instanceof CSSSupportsRule) {
                if (CSS.supports(rule.conditionText)) collect(rule.cssRules);
            } else if (rule instanceof CSSStyleRule) {
                if (!doc.body.matches(rule.selectorText) && !doc.documentElement.matches(rule.selectorText)) continue;
                for (const key of rule.style) {
                    if (!variable.test(key)) continue;
                    const value = rule.style.getPropertyValue(key).trim();
                    if (simpleValue(value)) all[key] = value;
                }
            }
        }
    }
    collect(rules);

    // Keep only the variables reachable from the supported UI properties.
    const kept: Variables = {};
    const wanted = new Set([...properties, ...Object.values(tokens).flat(), ...accentParts]);
    for (const key of wanted) {
        const value = all[key];
        if (!value) continue;
        kept[key] = value;
        for (const ref of value.matchAll(/var\(\s*(--[\w-]+)/g)) wanted.add(ref[1]);
    }
    return kept;
}

export function importTheme(css: string, filename: string): Theme {
    // Constructed sheets ignore @import. Never adopt the sheet, append CSS
    // to the document, or save selectors, font files or URLs.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const dark = readMode(sheet.cssRules, 'dark');
    const light = readMode(sheet.cssRules, 'light');
    if (!Object.keys(dark).length && !Object.keys(light).length) {
        throw new Error('No supported colors or interface fonts found. Choose an Obsidian theme.css or a CSS snippet with theme variables.');
    }
    const meta = metadata(css);
    const name = (meta.name || filename.replace(/\.css$/i, '') || 'Imported theme').slice(0, 80);
    const colors = Object.fromEntries(Object.entries(meta.colors).filter(([key]) => key in dark || key in light));
    return { name, dark, light, colors };
}

export function palette(mode: Mode, vars: Variables) {
    // Use the browser's own custom property resolution for nesting, fallbacks,
    // cycles and color-mix. Only concrete colors and local font lists are used.
    const probe = createSpan();
    probe.hidden = true;
    probe.style.colorScheme = mode;
    for (const [key, value] of Object.entries(vars)) {
        if (variable.test(key) && simpleValue(value)) probe.style.setProperty(key, value);
    }
    currentDocument().body.appendChild(probe);
    const style = getComputedStyle(probe);
    const result: Variables = {};
    try {
        for (const [key, aliases] of Object.entries(tokens)) {
            const property = key === '--font-ui' ? 'font-family' : 'color';
            for (const name of [key, ...aliases]) {
                if (!Object.hasOwn(vars, name)) continue;
                const value = style.getPropertyValue(name).trim();
                if (simpleValue(value) && !/var\(/i.test(value) && CSS.supports(property, value)) {
                    result[key] = value;
                    break;
                }
            }
        }
        if (!result['--interactive-accent'] && accentParts.every(key => Object.hasOwn(vars, key))) {
            const value = 'hsl(' + accentParts.map(key => style.getPropertyValue(key)).join(',') + ')';
            if (simpleValue(value) && CSS.supports('color', value)) result['--interactive-accent'] = value;
        }
    } finally { probe.remove(); }
    return result;
}

export const lightDefaults: Variables = {
    '--background-primary': '#ffffff', '--background-primary-alt': '#fafafa', '--background-secondary': '#f6f6f6',
    '--background-modifier-border': '#e0e0e0', '--background-modifier-hover': 'rgba(0, 0, 0, 0.06)',
    '--text-normal': '#222222', '--text-muted': '#5c5c5c', '--text-faint': '#777777',
    '--interactive-accent': '#705dcf', '--text-on-accent': '#ffffff',
};

// UI palette adapted from Mack Chirinos' Merry Christmas 1.0.1 (MIT).
// https://github.com/mack-yilman/obsidian-merry-christmas · /licenses/merry-christmas.txt
const christmasUI: Variables = {
    '--background-primary-alt': 'color-mix(in srgb, var(--background-primary) 85%, var(--background-secondary))',
    '--background-modifier-hover': 'color-mix(in srgb, var(--mc-gold) 9%, transparent)',
    '--interactive-accent': 'var(--mc-berry)', '--text-on-accent': '#ffffff',
    '--font-ui': '"EB Garamond", Garamond, Georgia, serif',
};
export const christmasCredit = 'Palette by Mack Chirinos';
export const christmas: Theme = {
    name: 'Merry Christmas',
    colors: { '--mc-gold': 'Gold', '--mc-berry': 'Cranberry' },
    dark: {
        ...christmasUI, '--background-primary': '#14211B', '--background-secondary': '#0E1814',
        '--background-modifier-border': '#26372E', '--text-normal': '#EFE6D3',
        '--text-muted': '#A99F8A', '--text-faint': '#7F7966', '--mc-berry': '#C0394B', '--mc-gold': '#D9B46C',
    },
    light: {
        ...christmasUI, '--background-primary': '#FBF6EC', '--background-secondary': '#EFE6D4',
        '--background-modifier-border': '#DCCFB6', '--text-normal': '#2B211C',
        '--text-muted': '#6B5D50', '--text-faint': '#8A7C6C', '--mc-berry': '#A3233A', '--mc-gold': '#846020',
    },
};
