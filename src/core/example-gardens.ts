import { emptyGarden, type Garden, type LayerItem, type LayerName, type ProjectData } from './model';

export const GARDEN_EXAMPLES = [
    { id: 'timeline', name: 'One month to five years', detail: 'The same writing practice at four ages.' },
    { id: 'five-years', name: 'Five years of projects', detail: 'Writing, an orchard, field notes and a resting pottery practice.' },
    { id: 'ten-years', name: 'Ten years of a journal', detail: 'More than 1,200 entries in one plant.' },
] as const;

export type GardenExampleId = typeof GARDEN_EXAMPLES[number]['id'];

export function exampleShoots(count: number, single: boolean) {
    const pairs = Math.min(single ? 9 : 2, Math.floor(Math.sqrt(count / (single ? 15 : 30))));
    const spacing = single ? 18 : 13;
    const shoots = [{ direction: 0, base: 0, start: 0, delay: 0 }];
    for (let pair = 1; pair <= pairs; pair++) {
        const base = (pair - 1) * spacing;
        for (const direction of [-1, 1]) {
            const start = 7 + Math.ceil(base / 2) + (direction === 1 ? 5 : 0);
            const delay = pair * 3 + (direction === 1 ? pair % 3 : (pair + 1) % 4) * 4;
            shoots.push({ direction, base, start, delay });
        }
    }
    const parts = [];
    for (let level = 0; parts.length < count; level++) {
        for (const { direction, base, start, delay } of shoots) {
            const row = level - delay;
            if (row < start) continue;
            const spread = Math.min(2 * (row - start + 1), spacing);
            const bend = spread === spacing ? Math.round(3 * Math.sin((row - start - Math.ceil(spacing / 2) + 1) / 6)) : 0;
            const offset = direction * (base + spread + bend);
            parts.push({ row, offset, flipped: (row + start) % 2 !== 0 });
            if (parts.length === count) break;
        }
    }
    return parts;
}

interface Practice {
    name: string;
    plantType: string;
    seed: number;
    purpose: string[];
    years: string[];
    subjects: string[];
    actions: string[];
    milestones: string[];
    next: string[];
}

const writing: Practice = {
    name: 'A writing life', plantType: 'plant_1', seed: 1,
    purpose: ['Make room for a small creative practice.', 'Notice ordinary things before they disappear.',
        'Share work with people I trust, even when it feels unfinished.'],
    years: ['Learning to notice', 'Finding a voice', 'People and places', 'A collection takes shape',
        'Sharing the collection', 'Beginning again', 'Longer stories', 'Writing with others', 'A second collection', 'Keeping the practice alive'],
    subjects: ['the kitchen before sunrise', 'a familiar journey in winter', 'a conversation at the market',
        'the first open window of spring', 'a neighbour\'s small kindness', 'the sound of the harbour',
        'a place remembered from childhood', 'a letter never sent', 'the first evening of autumn',
        'the objects on a workbench', 'a walk home in the rain', 'a table with room for one more'],
    actions: ['Collected details about', 'Drafted a scene about', 'Read the draft aloud about',
        'Reworked the opening about', 'Asked a reader about', 'Revised the ending about',
        'Cut a paragraph from the piece about', 'Checked the sensory details about',
        'Saved a finished version about', 'Wrote a reflection on'],
    milestones: ['Shared a piece with a trusted reader', 'Kept writing through a difficult month',
        'Read a piece at the writing circle', 'Bound the year\'s favourite pieces into a small booklet'],
    next: ['Revisit the scene that still feels unfinished.', 'Ask two readers which piece stayed with them.',
        'Make a recording of a favourite passage.', 'Choose a piece for the next reading.',
        'Leave a quiet morning free for a new draft.', 'Write down a conversation before I forget it.',
        'Try a story told through objects.', 'Print the collection and read it away from the screen.',
        'Send a thank-you note to a reader.', 'Find the missing middle of an old draft.',
        'Collect three possible titles.', 'Plan next year\'s writing retreat.'],
};

const orchard: Practice = {
    name: 'The neighbourhood orchard', plantType: 'plant_4', seed: 7,
    purpose: ['Grow food within walking distance of home.', 'Create a place where neighbours can meet.',
        'Leave the soil healthier than we found it.'],
    years: ['Learning the site', 'Planting together', 'Caring for young trees', 'The first generous harvest', 'Passing skills on'],
    subjects: ['winter pruning', 'tool repairs', 'compost and mulch', 'spring planting', 'pollinator counts',
        'watering rotas', 'summer pruning', 'early apple varieties', 'the harvest table', 'juice pressing', 'leaf mould', 'next season\'s plan'],
    actions: ['Recorded observations on', 'Worked with a neighbour on', 'Updated our shared notes on', 'Finished the monthly session on'],
    milestones: ['Held a spring workday with new neighbours', 'Kept the young trees watered through summer',
        'Shared fruit at the harvest table', 'Passed the seasonal notes to next year\'s volunteers'],
    next: ['Repair the wheelbarrow tyre.', 'Ask the school about a spring visit.', 'Label the newest apple variety.',
        'Make a shaded place for volunteers to sit.', 'Arrange a tool-sharpening afternoon.', 'Check the water butt before summer.',
        'Invite a neighbour to lead pruning.', 'Find a use for surplus pears.', 'Photograph the same tree each season.',
        'Replace a broken tree guard.', 'Update the shared tool inventory.', 'Plan an accessible path to the harvest table.'],
};

const fieldNotes: Practice = {
    name: 'Field notes close to home', plantType: 'plant_7', seed: 13,
    purpose: ['Learn the names of the living things around me.', 'Return to the same places in different seasons.',
        'Measure attention rather than distance.'],
    years: ['Learning the footpaths', 'Birds by sound', 'Trees through the seasons', 'Small habitats', 'Sharing local knowledge'],
    subjects: ['tracks beside the frozen pond', 'birds at the feeder', 'buds on the riverside trees', 'flowers beside the railway',
        'the dawn chorus', 'insects in the long grass', 'life at the pond edge', 'swallows over the field',
        'berries along the path', 'fungi on fallen wood', 'the last leaves', 'winter light on the marsh'],
    actions: ['Sketched and recorded'],
    milestones: ['Recognised a spring arrival without a guidebook', 'Repeated the same walk in six kinds of weather',
        'Helped a friend identify a familiar species', 'Compared this year\'s observations with last year\'s'],
    next: ['Identify the tree beside the footbridge.', 'Return to the pond at dawn.', 'Compare two recordings of the same bird.',
        'Sketch the underside of a fern.', 'Ask the local group about moth walks.', 'Map the places where the path floods.',
        'Learn three common mosses.', 'Take a friend on the short loop.', 'Check an uncertain identification.',
        'Make a seasonal index for the notebook.', 'Look for the first hazel flowers.', 'Keep a rainy-day walk in the plan.'],
};

const pottery: Practice = {
    name: 'Learning clay', plantType: 'plant_10', seed: 19,
    purpose: ['Learn a craft with my hands.', 'Make useful objects slowly.', 'Accept that a failed pot still teaches something.'],
    years: ['Learning the material', 'Making a useful set', 'Finding a rhythm'],
    subjects: ['pinch pots', 'slab joins', 'small bowls', 'mug handles', 'carved surfaces', 'glaze test tiles',
        'pouring lips', 'plates that stack', 'lidded jars', 'a shared firing', 'gifts for friends', 'the studio shelf'],
    actions: ['Practised', 'Compared the results of', 'Recorded what worked with'],
    milestones: ['Kept a first useful bowl', 'Made a matching pair of cups', 'Gave a handmade piece to a friend',
        'Collected the year\'s glaze tests and firing notes'],
    next: ['Try a wider foot on the next bowl.', 'Test the blue glaze on a different clay.', 'Book a studio session when life is quieter.',
        'Photograph the pieces that survived.', 'Reclaim the dry clay.', 'Ask about a shared kiln load.',
        'Fix the uncomfortable handle shape.', 'Make a jug that pours cleanly.', 'Label the old test tiles.',
        'Sketch a set of breakfast bowls.', 'Return borrowed trimming tools.', 'Keep the first uneven cup.'],
};

const stamp = (year: number, month = 0, day = 1) => new Date(Date.UTC(year, month, day, 12)).toISOString();
const period = (date: string) => date.slice(0, 7);

function practicePlant(practice: Practice, months: number, start: number, entriesPerMonth: number, id: string): ProjectData {
    const end = stamp(start, months - 1, 28);
    const years = months / 12;
    const age = months === 1 ? '1 month' : `${years} ${years === 1 ? 'year' : 'years'}`;
    const plant: ProjectData = {
        id, name: practice.name, seed: practice.name, plantType: practice.plantType,
        seedImagePath: `seeds/seed${practice.seed}.png`, hue: 0, order: 0, standby: false,
        createdAt: stamp(start), updatedAt: end, tags: ['example'],
        description: `${age} of practice · ${start}–${end.slice(0, 4)}. Each entry adds a part to this example plant.`,
        roots: [], stem: [], flowers: [], minerals: [],
    };
    const add = (layer: LayerName, content: string, date: string, note?: string) => {
        const complete = layer === 'stem' || layer === 'flowers';
        const item: LayerItem = {
            id: `${id}_${layer}_${plant[layer].length}`, content,
            ...(note ? { note } : {}),
            createdAt: date, updatedAt: date, isComplete: complete,
            ...(complete ? { completedAt: date } : {}),
        };
        plant[layer].push(item);
    };
    for (const purpose of practice.purpose) add('roots', purpose, plant.createdAt!);
    for (let month = 0; month < months; month++) {
        const year = start + Math.floor(month / 12);
        const focus = practice.years[Math.floor(month / 12) % practice.years.length];
        const subject = practice.subjects[month % 12];
        if (month % 12 === 0) {
            add('roots', `${year} · ${focus}`, stamp(year), `This year I’m working on ${focus.toLowerCase()}. ${practice.purpose[Math.floor(month / 12) % practice.purpose.length]}`);
        }
        for (let entry = 0; entry < entriesPerMonth; entry++) {
            const date = stamp(year, month % 12, 2 + Math.floor(entry * 24 / entriesPerMonth));
            add('stem', `${period(date)} · ${practice.actions[entry % practice.actions.length]} ${subject}.`, date,
                `${focus}. Session ${entry + 1} of ${entriesPerMonth} this month.\n${practice.next[(month + entry) % practice.next.length]}`);
        }
        if (month % 3 === 2) {
            const date = stamp(year, month % 12, 28);
            add('flowers', `${period(date)} · ${practice.milestones[Math.floor(month % 12 / 3)]}.`, date,
                `${focus}. A milestone to remember alongside the ordinary work recorded in the stem.`);
        }
    }
    practice.next.forEach((idea, i) => add('minerals', idea, stamp(start, months - 1, 16 + i),
        'An open possibility at this point in the project, still waiting to become an action.'));
    for (const layer of ['stem', 'flowers', 'roots', 'minerals'] as const) plant[layer].reverse();
    return plant;
}

export function exampleGarden(id: GardenExampleId): Garden {
    let projects: ProjectData[];
    if (id === 'timeline') {
        projects = [1, 12, 36, 60].map(months => {
            const plant = practicePlant(writing, months, 2021, 2, `example_timeline_${months}`);
            plant.name = plant.seed = `Writing · ${months === 1 ? '1 month' : months === 12 ? '1 year' : `${months / 12} years`}`;
            return plant;
        });
    } else if (id === 'five-years') {
        projects = [writing, orchard, fieldNotes, pottery].map((practice, index) =>
            practicePlant(practice, index === 3 ? 36 : 60, 2021, [2, 4, 1, 3][index], `example_five_years_${index}`));
        projects[3].standby = true;
        projects[3].description += ' Resting since December 2023.';
    } else {
        projects = [practicePlant(writing, 120, 2016, 10, 'example_ten_years')];
    }
    projects.forEach((plant, order) => { plant.order = order; });
    return { ...emptyGarden(), projects, updatedAt: stamp(2025, 11, 28) };
}
