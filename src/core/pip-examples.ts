import { uniqueTitles, type ProjectIdea } from './pip-board';

export const examplePrompts = ['Plan dinner', 'Pack for a trip', 'Study for an exam'];

export function nextTitle(title: string, existing: string[]) {
    let name = title;
    for (let i = 2; !uniqueTitles([{ title: name, task: '' }], existing); i++) {
        const suffix = ' ' + i;
        name = title.slice(0, 80 - suffix.length).trimEnd() + suffix;
    }
    return name;
}

export function exampleRequest(message: string, attached = false): ProjectIdea | 'examples' | 'recipe' | undefined {
    const prompt = message.trim().toLowerCase().replace(/\s+/g, ' ')
        .replace(/^(?:(?:hey )?pip[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/, '')
        .replace(/[.!?…-]+$/, '').trim().replace(/ (?:for me|please)$/, '');
    if (!attached && /^(?:\/examples|(?:show me |give me |show )?(?:some )?(?:plant )?examples)$/.test(prompt)) return 'examples';
    const dinner = /^(?:plan(?:legg)?|make|prepare|organize) (?:a |my |tonight['’]s )?(?:dinner|supper|mis?ddag)(?: tonight| for tonight)?(?: for (\d{1,2})(?: people)?)?$/.exec(prompt);
    if (dinner) {
        const n = Number(dinner[1] ?? 2);
        if (attached || !n || n > 12) return 'recipe';
        return {
            title: 'Tomato pasta for ' + n,
            task: 'Gather ' + n * 100 + ' g pasta, ' + n * 125 + ' g cherry tomatoes, garlic, olive oil, salt and basil.',
            steps: [
                'Halve the tomatoes and slice ' + n + (n === 1 ? ' garlic clove.' : ' garlic cloves.'),
                'Soften the garlic in ' + n * 0.5 + ' tbsp olive oil over medium heat for 30 seconds.',
                'Add the tomatoes and a pinch of salt. Simmer for 10 minutes.',
                'Meanwhile, cook the pasta in salted water following the packet. Save a cup of water before draining.',
                'Toss the pasta with the sauce and a splash of pasta water. Finish with torn basil.',
            ],
        };
    }
    const meal = prompt.replace(/^(?:plan(?:legg)?|make|prepare|create|organize|give me|write) (?:a |an |my |tonight['’]s )?/, '');
    if (meal !== prompt && !/\b(?:plants?|projects?|tasks?|seeds?|invitations?|ideas|books?)\b/.test(meal.split(/ (?:for|with|using) /)[0])
        && /^(?:(?:quick|easy|simple|healthy|cheap|vegetarian|vegan|gluten-free|dairy-free|low-carb|family|[0-9]+-minute) )*(?:dinner|supper|mis?ddag|recipe)\b/.test(meal)) return 'recipe';
    if (attached) return;
    if (/^(?:pack for (?:a |my )?(?:weekend )?trip|(?:make|create) (?:a )?packing list)$/.test(prompt)) return {
        title: 'Weekend packing list',
        task: 'Check the forecast and lay out two outfits.',
        steps: ['Pack sleepwear, socks and underwear.', 'Add toiletries and personal essentials.',
            'Pack a charger, ID, wallet and tickets.', 'Fill a water bottle and pick up the keys.'],
    };
    if (/^(?:study for (?:an? |my )?(?:exam|test)|plan (?:a |my )?study session)$/.test(prompt)) return {
        title: '30-minute study session',
        task: 'Pick one topic and write three questions about it. Take 5 minutes.',
        steps: ['Answer from memory for 10 minutes.', 'Spend 10 minutes checking the answers against your notes.',
            'Use the final 5 minutes to retry the hardest question.'],
    };
}
