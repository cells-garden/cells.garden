import type { GardenApp } from './app';
import type { MenuItem } from './menu';
import { DEFAULT_SETTINGS, type GardenSettings, type ProjectData } from './model';
import type { PipAction } from './pip-actions';
import type { GardenCommand } from './pip-operations';

export type PipOption = { label: string; apply: () => string | Promise<string>; opensView?: boolean; swatch?: string[]; items?: string[] };
export type PipTools = {
    menu: () => Promise<MenuItem[]>;
    newGarden: (user: string, name: string, open?: boolean) => Promise<void>;
    gardenName: () => string;
    manage?: (command: GardenCommand, current: () => boolean) => Promise<string>;
    appearance?: (value: string) => PipOption | undefined;
    openAppearance?: () => void;
};

export type ControlKind = 'set_theme' | 'set_accent' | 'set_sky' | 'set_fireflies' | 'create_garden' | 'switch_garden'
    | 'open_view' | 'press_plant' | 'visit_plant' | 'create_project';

const palettes: Record<string, string[]> = {
    sunset: ['#201d42', '#f0948c', '#ffce90', '#a65278'],
    ocean: ['#101f43', '#5ba3bb', '#89dce6', '#3869a3'],
    forest: ['#102525', '#68a391', '#bde3ab', '#49826d'],
    lavender: ['#231b46', '#b5a3d9', '#eedbf3', '#9878ab'],
};
const colors: Record<string, string> = {
    black: '#000000', white: '#ffffff', blue: '#518ae0', green: '#57ae7d', red: '#e95353', orange: '#ff9856',
    yellow: '#ffda64', pink: '#f69ab7', purple: '#9769d3', teal: '#239c96', mint: '#99e5c6', navy: '#18284c',
};
const key = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const unquote = (value: string) => value.trim().replace(/^["“](.+)["”]$/, '$1');
const color = (value: string) => /^#[\da-f]{6}$/i.test(value) ? value : Object.hasOwn(colors, value) ? colors[value] : '';
const action = (kind: ControlKind, text: string): PipAction => ({ kind, text, index: 0 });

const views: Record<string, string> = {
    settings: 'Settings', appearance: 'Appearance', profile: 'My profile', friends: 'Friends', items: 'Items',
    export: 'Export or import', import: 'Export or import', logbook: 'Logbook', archive: 'Project archive',
    drafts: 'Seeds and drafts', shortcuts: 'Shortcuts & gestures', drawing: 'Drawing mode', eraser: 'Eraser',
    'show board': 'Show board', 'hide board': 'Hide board', 'fit garden': 'Fit garden', 'leave focus': 'Leave focus',
    'share garden': 'Share garden', 'rename garden': 'Rename garden',
};

export function controlRequest(message: string): PipAction[] | undefined {
    const text = message.trim().replace(/^(?:(?:hey )?pip[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i, '')
        .replace(/[.!?]+$/, '').replace(/ (?:for me|please)$/i, '');
    const request = key(text);
    const make = /^(?:(?:create|make|add|start) (?:me )?(?:a )?(?:new )?|new )garden(?: (?:space|board))?(?: (?:called |named |for |titled )?(.+))?$/i.exec(text);
    if (make) return [action('create_garden', unquote(make[1] || 'New garden'))];
    const open = /^(?:open|switch to|go to|show me) (?:the )?garden (?:called |named )?(.+)$/i.exec(text);
    if (open && !/^(?:settings|archive)$/i.test(open[1])) return [action('switch_garden', unquote(open[1]))];
    if (/^(?:open|switch to|go to) my garden$/.test(request)) return [action('switch_garden', 'My garden')];
    const press = /^(?:press|archive) (?:the |this |my |a )?(?:plant|project|flower)(?: (?:called |named )?(.+))?$/i.exec(text);
    if (press && !/^press (?:a )?flower .+/i.test(text)) return [action('press_plant', unquote(press[1] || ''))];
    const named = /^(?:press|archive) (.+)$/i.exec(text);
    if (!press && named && !request.startsWith('press flower')) return [action('press_plant', unquote(named[1]))];
    const change = request.replace(/^(?:change|set|switch|use|make|apply|turn on)(?: to)? /, '').replace(/^(?:the|my|a) /, '');
    if (change === 'theme' || change === 'mode') return ['light', 'dark'].map(v => action('set_theme', v));
    const theme = /^(?:theme|mode) (?:to )?(.+)$/.exec(change) ?? /^(.+?) (?:theme|mode)$/.exec(change);
    if (theme && !/^(drawing|focus|eraser)$/.test(theme[1])) return [action('set_theme', theme[1].replace(/ (?:theme|mode)$/, ''))];
    const accent = /^accent(?: colou?r)? (?:to )?(.+)$/.exec(change);
    if (accent) return [action('set_accent', accent[1])];
    if (/^(?:reset|restore) (?:the )?(?:sky|gradient|sky gradient)$/.test(request)) return [action('set_sky', 'default')];
    const sky = /^(?:sky(?: gradient| colou?r)?|gradient)(?: (?:to |from )?(.+))?$/.exec(change) ?? /^(.+?) (?:sky|gradient)$/.exec(change);
    if (sky) return (sky[1] ? [sky[1]] : ['sunset', 'ocean']).map(v => action('set_sky', v));
    const lights = /^(?:show|hide|turn on|turn off) (?:the )?fireflies$/.test(request);
    if (lights) return [action('set_fireflies', /^(?:show|turn on)/.test(request) ? 'default' : '0')];
    const count = /^fireflies (?:to )?(\d+)$/.exec(change) ?? /^(?:show )?(\d+) fireflies$/.exec(change);
    if (count) return [action('set_fireflies', count[1])];
    const view = request.replace(/^(?:open|start|go to|show me) (?:the |my )?/, '').replace(/^garden (settings|archive)$/, '$1')
        .replace(/^(drawing|eraser) mode$/, '$1').replace(/^(share|rename|fit) (?:the|this|my) garden$/, '$1 garden')
        .replace(/^(hide|show) the board$/, '$1 board');
    if (Object.hasOwn(views, view)) return [action('open_view', view)];
}

export function findPlant(projects: ProjectData[], name: string) {
    const title = key(name);
    if (!title) return [];
    const exact = projects.filter(p => key(p.seed || p.name) === title);
    return exact.length || title.length < 3 ? exact : projects.filter(p => key(p.seed || p.name).includes(title));
}

function skySelection(value: string) {
    if (value === 'default' || value === 'original') {
        return { skyMode: DEFAULT_SETTINGS.skyMode, skyNodes: DEFAULT_SETTINGS.skyNodes.map(n => ({ ...n })) };
    }
    const shades = Object.hasOwn(palettes, value) ? palettes[value] : value.split(/\s*(?:→|,|\bto\b|\band\b)\s*|\s+/).map(color);
    if (shades.some(c => !c) || shades.length > 8) return;
    return {
        skyMode: shades.length === 1 ? 'static' as const : 'cycle' as const,
        skyNodes: shades.map((c, i) => ({ hour: 24 * i / shades.length, color: c })),
    };
}

export function controlOption(app: GardenApp, command: PipAction, current: () => boolean, series = false): PipOption | undefined {
    if (!command || command.index !== 0 || typeof command.text !== 'string' || command.text.length > 100 ||
        /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(command.text)) return;
    const tools = app.pipTools;
    const user = app.account?.userId;
    const value = command.text.trim();
    const name = key(value);
    const garden = tools?.gardenName() || 'this garden';
    const stale = 'The garden changed. Try again.';
    const open = (label: string, run: () => unknown) => ({
        label, opensView: true, apply: async () => { await run(); return ''; },
    });
    const setting = (label: string, patch: Partial<GardenSettings>, swatch?: string[]): PipOption => {
        const before = app.settings;
        return {
            label: label + ' · ' + garden, swatch,
            async apply() {
                if (!current() || app.settings !== before) throw new Error(stale);
                app.settings = { ...before, ...patch };
                app.view?.scheduleRender();
                return await app.saveGardenData() ? 'Updated.' : 'Changed here. Check sync.';
            },
        };
    };
    const menu = async () => {
        const items = await tools?.menu() ?? [];
        if (!current()) throw new Error(stale);
        return items.filter(item => !item.disabled);
    };
    switch (command.kind) {
        case 'set_theme':
            return tools?.appearance?.(name);
        case 'set_accent': {
            const hex = color(name);
            const option = hex && tools?.appearance?.(hex);
            if (option) return { ...option, swatch: [hex] };
            break;
        }
        case 'set_sky': {
            const sky = skySelection(name);
            if (sky) return setting('Set sky to ' + name, sky, sky.skyNodes.map(n => n.color));
            break;
        }
        case 'set_fireflies': {
            if (name === 'default') return setting('Restore fireflies', {
                fireflies: DEFAULT_SETTINGS.fireflies, mobileFireflies: DEFAULT_SETTINGS.mobileFireflies,
            });
            if (!/^\d{1,2}$/.test(name) || Number(name) > 64) return;
            return setting('Set fireflies to ' + name + ' on all devices', { fireflies: Number(name), mobileFireflies: Number(name) });
        }
        case 'create_garden':
            if (user && value && tools) return open('Create garden “' + value + '”', async () => {
                const items = (await menu()).find(i => i.label === 'Gardens')?.group;
                if (!items?.some(i => i.label === 'New garden space' && !i.disabled && i.onClick)) throw new Error('Garden creation is unavailable.');
                if (items.some(i => key(i.label) === name)) throw new Error('This garden already exists.');
                await tools.newGarden(user, value, !series);
            });
            break;
        case 'switch_garden':
            if (user && value && tools) return open('Open garden “' + value + '”', async () => {
                const items = (await menu()).find(i => i.label === 'Gardens')?.group ?? [];
                const match = items.filter(i => i.active !== undefined && key(i.label) === name && !i.disabled && i.onClick);
                if (match.length !== 1) throw new Error(match.length ? 'Several gardens share that name.' : 'Garden unavailable.');
                return match[0].onClick?.();
            });
            break;
        case 'open_view': {
            if (!Object.hasOwn(views, name)) return;
            const label = views[name];
            if (name === 'appearance' && tools?.openAppearance) return open(label, tools.openAppearance);
            const quick = app.view?.gardenActions().find(item => item.label === label);
            if (quick) return open(label, () => quick.run());
            if (!tools) return;
            if (name === 'share garden' || name === 'rename garden') {
                if (!user) return;
                return open(label + ' · ' + garden, async () => {
                    const active = (await menu()).find(i => i.label === 'Gardens')?.group?.find(i => i.active);
                    const item = active?.actions?.find(i => i.label === label && !i.disabled);
                    if (!item?.onClick) throw new Error('This action is unavailable in this garden.');
                    return item.onClick();
                });
            }
            if (!['settings', 'profile', 'friends', 'items', 'export', 'import'].includes(name)) return;
            return open(label, async () => {
                const items = await menu();
                const profile = items.find(i => i.label === 'Profile')?.group ?? [];
                const item = [...items, ...profile].find(i => i.label === label && !i.disabled);
                if (!item?.onClick) throw new Error('This action is unavailable in this garden.');
                return item.onClick();
            });
        }
    }
}
