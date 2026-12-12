import { dueValue, localDay } from './dates';

function request(text: string) {
    return text.trim().replace(/^(?:(?:hey )?pip[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i, '').trim();
}

export function linkOnly(text: string) {
    const links = new Set(text.trim().split(/\s+/));
    const [link] = links;
    if (links.size !== 1 || !/^https?:\/\//i.test(link)) return false;
    try {
        const url = new URL(link);
        return !!url.hostname && !url.username && !url.password;
    } catch { return false; }
}

export function webQuery(text: string) {
    const links = new Set<string>();
    const input = request(text).replace(/^kan du /i, '').replace(/https?:\/\/[^\s<>"']+/gi, link => {
        if (links.has(link)) return '';
        links.add(link);
        return link;
    }).trim();
    const direct = /^(?:\/web|(?:search|browse|check|look up on|use) (?:the )?(?:web|internet)|web search|search online|look online|(?:søke?|sjekke?|leite?|lete?) på (?:nettet|nett|internett)|bruke? (?:nettet|internett))(?:\s+(?:for|to|etter|til å))?(?:\s*:\s*|\s+)(.+)$/is.exec(input);
    if (direct) return direct[1].trim();
    if (/\b(?:don't|do not|never|ikke|ikkje)\b.*\b(?:search|web|online|internet|nettet|nettsøk|internett)\b/i.test(input)) return;
    if (/^(?:add|create|make|start|change|set|rename|edit|press|archive|complete|focus|highlight|prioritize|schedule|open(?! https?:)|fly to|go to|list tasks|copy)\b/i.test(input)
        && !/^(?:make|create) (?:a |an )?(?:recipe|dinner|supper)\b/i.test(input)) return;
    if (/@|\b(?:private|password|token|passord)\b|[?&](?:code|key|access_token|sig|signature|auth|secret)=/i.test(input)) return;
    if (links.size) return input;
    if (/\b(?:my|our|garden|board|project|plant|tasks?|notes?|attachment|document|uploaded|deadline)\b/i.test(input)) return;
    if (/\b(?:min|mitt|mine|vår|våre|hage|hagen|prosjektet|oppgaver|oppgåver)\b/i.test(input)) return;
    if (/\b(?:on the web|using the (?:web|internet)|from the (?:web|internet)|use the (?:web|internet)|search online|on the internet|online|web sources|på nett(?:et)?|frå nettet|fra nettet|bruk nettet)\b/i.test(input)) return input;
    if (/\b(?:don't|do not|without|no|never|ikkje|ikke)\b/i.test(input)) return;
    if (/^(?:look up|search for|find online|search|google|søk etter|søk opp|slå opp)\s+\S/i.test(input)) return input;
    if (/\b(?:latest|weather|forecast|breaking news|current (?:price|rate|president|version|score)|stock price|exchange rate|today['’]s news|who won|været|vêret|veret|værmelding(?:en|a)?|siste nytt|nyheter|nyheiter|hvem vant|kven vann|hva skjer i|kva skjer i)\b/i.test(input)) return input;
}

const units: Record<string, [string, number]> = {
    mm: ['length', .001], cm: ['length', .01], m: ['length', 1], km: ['length', 1000],
    in: ['length', .0254], inches: ['length', .0254], ft: ['length', .3048], mi: ['length', 1609.344],
    g: ['mass', 1], kg: ['mass', 1000], lb: ['mass', 453.59237], oz: ['mass', 28.349523125],
    seconds: ['time', 1], minutes: ['time', 60], hours: ['time', 3600], days: ['time', 86400], weeks: ['time', 604800],
    ml: ['volume', .001], l: ['volume', 1],
};

const number = new Intl.NumberFormat('en-GB', { maximumSignificantDigits: 12 });

export function quickAnswer(text: string, now = new Date()) {
    const input = request(text).toLowerCase().replace(/[?!.]+$/, '').replace(/^(?:what(?:['’]s| is)|calculate|convert|how much is)\s+/, '');
    const math = /^(-?\d+(?:\.\d+)?)\s*(\+|-|×|x|\*|\/|÷|% of|percent of|plus|minus|times|divided by)\s*(-?\d+(?:\.\d+)?)$/.exec(input);
    if (math) {
        const a = Number(math[1]), b = Number(math[3]), op = math[2];
        const value = op === '+' || op === 'plus' ? a + b : op === '-' || op === 'minus' ? a - b
            : ['/', '÷', 'divided by'].includes(op) ? a / b : op.endsWith('of') ? a * b / 100 : a * b;
        if (!b && ['/', '÷', 'divided by'].includes(op)) return 'Cannot divide by zero.';
        if (Number.isFinite(value)) return number.format(value);
    }
    const unit = /^(-?\d+(?:\.\d+)?)\s*([a-z]+) (?:to|in) ([a-z]+)$/.exec(input);
    if (unit && Object.hasOwn(units, unit[2]) && Object.hasOwn(units, unit[3])) {
        const from = units[unit[2]], to = units[unit[3]];
        if (from[0] === to[0]) return number.format(Number(unit[1]) * from[1] / to[1]) + ' ' + unit[3];
    }
    const until = /^(?:how many )?days (?:until|to) (\d{4}-\d{2}-\d{2})$/.exec(input);
    if (until && dueValue(until[1])) {
        const days = (Date.parse(until[1]) - Date.parse(localDay(now))) / 86400000;
        return days === 0 ? 'Today' : Math.abs(days) + (Math.abs(days) === 1 ? ' day' : ' days') + (days < 0 ? ' ago' : '');
    }
    const time = /^(?:(?:what )?time(?: is it)?|the time) in (.+)$/.exec(input);
    if (time && typeof Intl.supportedValuesOf === 'function') {
        const places = ['UTC', ...Intl.supportedValuesOf('timeZone')].filter(zone =>
            zone.toLowerCase() === time[1] || zone.split('/').at(-1)?.toLowerCase().replaceAll('_', ' ') === time[1]);
        if (places.length === 1) return new Intl.DateTimeFormat('en-GB', {
            timeZone: places[0], weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
        }).format(now);
    }
}
