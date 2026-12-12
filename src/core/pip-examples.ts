import { uniqueTitles, type ProjectIdea } from './pip-board';

export const examplePrompts = ['Plan dinner', 'Pack for a trip', 'Study for an exam'];

export function nextTitle(title: string, existing: string[]) {
    let name = title;
    for (let i = 2; !uniqueTitles([{ title: name }], existing); i++) {
        const suffix = ' ' + i;
        name = title.slice(0, 80 - suffix.length).trimEnd() + suffix;
    }
    return name;
}

function pancakes(n: number): ProjectIdea {
    return {
        title: 'Pancakes for ' + n,
        minerals: [n * 60 + ' g plain flour', 'A pinch of salt', n * 150 + ' ml milk', n === 1 ? '1 egg' : n + ' eggs', n * 10 + ' g butter'],
        method: [
            'Mix the flour and salt. Gradually whisk in the milk until smooth.',
            'Whisk in the eggs. Let the batter rest for 15 minutes.',
            'Heat a little butter in a frying pan over medium heat. Swirl in a thin layer of batter.',
            'Cook until the underside is golden, about 2 minutes. Flip, cook for another minute and repeat.',
        ],
    };
}

function dinner(n: number): ProjectIdea {
    return {
        title: 'Tomato pasta for ' + n,
        minerals: [n * 100 + ' g pasta', n * 125 + ' g cherry tomatoes', n + (n === 1 ? ' garlic clove' : ' garlic cloves'),
            n * 0.5 + ' tbsp olive oil', 'Salt', 'Fresh basil'],
        method: [
            'Halve the tomatoes and slice the garlic.',
            'Soften the garlic in olive oil over medium heat for 30 seconds.',
            'Add the tomatoes and a pinch of salt. Simmer for 10 minutes.',
            'Meanwhile, cook the pasta in salted water following the packet. Save a cup of water before draining.',
            'Toss the pasta with the sauce and a splash of pasta water. Finish with torn basil.',
        ],
    };
}

export function exampleRequest(message: string, attached = false): ProjectIdea | 'examples' | 'recipe' | undefined {
    const prompt = message.trim().toLowerCase().replace(/\s+/g, ' ')
        .replace(/^(?:(?:hey )?pip[, ]+)?(?:(?:can|could|would|will) you |kan du )?(?:please )?/, '')
        .replace(/[.!?…-]+$/, '').trim().replace(/ (?:for me|please)$/, '');
    if (!attached && /^(?:\/examples|(?:show me |give me |show )?(?:some )?(?:plant )?examples)$/.test(prompt)) return 'examples';
    const meal = prompt.replace(/^(?:use the (?:web|internet) to |bruke? (?:nettet|internett) til å )?(?:plan(?:legge?)?|make|prepare|create|organize|give me|write|lag) (?:a |an |my |tonight['’]s |en |ein )?/, '');
    const plain = /^(pancakes?|pannekake(?:[a-z]?r)?|dinner|supper|mis?ddag)(?: tonight| for tonight)?(?: (?:for|til) (\d{1,2})(?: people| personer)?)?$/.exec(meal);
    if (plain) {
        const n = Number(plain[2] ?? 2);
        if (attached || !n || n > 12 || /\b(?:web|internet|nettet|internett)\b/.test(prompt)) return 'recipe';
        return plain[1].startsWith('pan') ? pancakes(n) : dinner(n);
    }
    if (/^(?:pancakes?|pannekaker?|pizza|tacos?|lasagn[ae]|risotto|paella|omelett?e?|ramen|shakshuka|waffles|vafler|tomato soup|tomatsuppe)(?:$| (?:for|with|without|using|med|uten|utan|til|på|from)\b)/.test(meal)) return 'recipe';
    if (meal !== prompt && !/\b(?:plants?|projects?|tasks?|seeds?|invitations?|ideas|books?)\b/.test(meal.split(/ (?:for|with|using) /)[0])
        && /^(?:(?:quick|easy|simple|healthy|cheap|vegetarian|vegan|gluten-free|dairy-free|low-carb|family|[0-9]+-minute) )*(?:dinner|supper|mis?ddag|recipe|oppskrift)\b/.test(meal)) return 'recipe';
    if (attached) return;
    if (/^(?:pack for (?:a |my )?(?:weekend )?trip|(?:make|create) (?:a )?packing list)$/.test(prompt)) return {
        title: 'Weekend packing list',
        minerals: ['Check the forecast and lay out two outfits.', 'Pack sleepwear, socks and underwear.',
            'Add toiletries and personal essentials.', 'Pack a charger, ID, wallet and tickets.', 'Fill a water bottle and pick up the keys.'],
    };
    if (/^(?:study for (?:an? |my )?(?:exam|test)|plan (?:a |my )?study session)$/.test(prompt)) return {
        title: '30-minute study session',
        minerals: ['Pick one topic and write three questions about it. Take 5 minutes.', 'Answer from memory for 10 minutes.',
            'Spend 10 minutes checking the answers against your notes.', 'Use the final 5 minutes to retry the hardest question.'],
    };
}
