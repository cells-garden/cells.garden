import { gardenPath, parseRoute } from './routes';

export type ProjectIdea = { title: string; task?: string; minerals?: string[]; method?: string[] };
const numberWords = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function boardRequest(text: string) {
    const prompt = text.trim().replace(/^(?:(?:hey )?pip[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i, '')
        .replace(/[.!?]+$/, '').replace(/ (?:for me|please)$/i, '');
    if (/^copy (?:(?:the|this|my|current|this current) )?(?:(?:board|garden|page)(?:['’]?s)? (?:url|link|address)|(?:url|link|address)(?: (?:of|to|for) (?:this|the|my) (?:board|garden|page))?)(?: to (?:my |the )?clipboard)?$/i.test(prompt)) {
        return { kind: 'copy' } as const;
    }
    if (/^(?:(?:list|show)(?: me)? (?:all )?(?:my )?(?:projects|plants)|what (?:projects|plants) do i have)$/i.test(prompt)) return { kind: 'list' } as const;
    if (/^(?:garden (?:summary|status)|how is my garden(?: doing)?|summarize my garden)$/i.test(prompt)) return { kind: 'summary' } as const;
    if (/^(?:help|what can you do|what can i ask you)$/i.test(prompt)) return { kind: 'help' } as const;
    const go = /^(?:fly to|go to|take me to|open|switch to|show me project) (?:the )?(?:project )?(.+)$/i.exec(prompt);
    if (go) return { kind: 'visit', title: go[1].trim() } as const;
    if (/^(?:lag|make|create|plant) (?:a|en|ei|ein) (?:new |ny )?plant(?:e)?$/i.test(prompt)) return { kind: 'new' } as const;
    const plant = /^(?:(?:create|add|plant|make|start|build|grow) (?:me )?(?:(?:a|an|one) )?(?:new |example |sample )?|new )(?:project|seed|plant)\b(.*)$/i.exec(prompt);
    if (plant) {
        const rest = plant[1].trim();
        if (!rest) return { kind: 'new' } as const;
        const named = /^(?:called |named |titled |for |:\s*|(?=["“]))(.+?)(?:[, ]+with (?:a |the )?(?:first )?task(?: called | to |:\s*| )(.+))?$/i.exec(rest);
        if (named) {
            const title = named[1].trim().replace(/^["“](.+)["”]$/, '$1');
            return { kind: 'named', title, ...(named[2] ? { task: named[2].trim() } : {}) } as const;
        }
    }
    const match = /^(?:create|add|plant|make|start) (?:me )?(a|\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:new )?(?:projects?|seeds?|plants?)\b/i.exec(prompt);
    if (!match) return;
    const word = match[1].toLowerCase();
    const count = word === 'a' ? 1 : /^\d+$/.test(word) ? Number(word) : numberWords.indexOf(word) + 1;
    return { kind: 'generate', count } as const;
}

// Never copy an invitation, callback, access token or temporary local address.
export function boardLink(url: URL) {
    const route = parseRoute(url.pathname);
    if (route.kind === 'garden' && route.id !== 'local' && /^https?:$/.test(url.protocol)) {
        return url.origin + gardenPath(route.id);
    }
}

export function validIdeas(value: unknown, count: number, kind?: 'recipe' | 'page'): value is ProjectIdea[] {
    const line = (s: unknown, max: number) => typeof s === 'string' && !!s.trim() && s.length <= max
        && !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(s);
    const list = (v: unknown, max: number) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(s => line(s, 180));
    return Array.isArray(value) && count >= 1 && count <= 10 && value.length === count
        && value.every((row: ProjectIdea) => !!row && line(row.title, 80)
            && (kind ? list(row.minerals, 20) : line(row.task, 180) && !row.minerals)
            && (kind === 'recipe' ? list(row.method, 10) : !row.method));
}

/** A small local collection for open-ended surprise requests when chat is unavailable. */
export function surpriseIdeas(brief: string, count: number, existing: string[]) {
    if (!/projects?\s*(?:for me)?[,!. ]*(?:make them |make it )?(?:oddly |very )?(?:surprising|weird|unexpected|random|surprise me)[.! ]*$/i.test(brief)) return;
    const pool = [
        ['A museum of borrowed shadows', 'Trace the shadow of a kitchen utensil at noon.'],
        ['Weather reports for houseplants', 'Write a forecast from the windowsill at sunrise.'],
        ['The lost sock atlas', 'Map the last known location of one missing sock.'],
        ['A choir of doors', 'Record three hinges singing at different pitches.'],
        ['Letters from a future fossil', 'Write a postcard home from a pebble in the year 3026.'],
        ['Tiny hotels for rain', 'Sketch a one-drop room on the underside of a leaf.'],
        ['A cookbook of colors', 'Describe how to mix dusk using only pantry ingredients.'],
        ['The stationery Olympics', 'Design a high jump for paper clips.'],
        ['Streetlights after hours', 'Draw where two streetlights go on their day off.'],
        ['An alphabet of cracks', 'Find three letters in the pavement on your next walk.'],
    ].map(([title, task]) => ({ title, task })).filter(p => uniqueTitles([p], existing));
    if (pool.length < count) return;
    return Array.from({ length: count }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
}

export function uniqueTitles(ideas: ProjectIdea[], existing: string[]) {
    const key = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    const seen = new Set(existing.map(key));
    for (const idea of ideas) {
        const title = key(idea.title);
        if (seen.has(title)) return false;
        seen.add(title);
    }
    return true;
}
