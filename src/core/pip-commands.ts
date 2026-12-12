import type { PipAction, pipContext } from './pip-actions';

type Outline = ReturnType<typeof pipContext>;
type Request = { actions: PipAction[]; reply?: string };
const reply = (text: string): Request => ({ actions: [], reply: text });
const normalized = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

const lists = {
    tasks: { heading: 'Open tasks', noun: 'open task', command: 'list tasks', limit: 25 },
    finished: { heading: 'Finished tasks', noun: 'finished task', command: 'list finished', limit: 5 },
    flowers: { heading: 'Flowers', noun: 'flower', command: 'list flowers', limit: 10 },
};
type Group = keyof typeof lists;

function list(outline: Outline, group: Group) {
    const { heading, limit } = lists[group];
    const rows = outline[group];
    if (!rows.length) return reply('No ' + heading.toLowerCase() + '.');
    const span = group === 'finished' ? 'latest' : 'first';
    const title = rows.length === limit ? heading + ' (' + span + ' ' + limit + ')' : heading;
    // Keep the original order and numbering, even when a row has an empty title.
    return reply([title, ...rows.map((row, i) => '#' + (i + 1) + ' ' + (row.trim().replace(/\s+/g, ' ') || '(untitled)'))].join('\n'));
}

function status(outline: Outline) {
    const count = (group: Group) => {
        const n = outline[group].length;
        return n + (n === lists[group].limit ? '+' : '');
    };
    return reply([
        outline.name, count('tasks') + ' open', count('finished') + ' finished',
        count('flowers') + (outline.flowers.length === 1 ? ' flower' : ' flowers'),
    ].filter(Boolean).join(' · '));
}

function addTasks(lines: string[], outline: Outline): Request {
    const items = lines.map(line => line.trim()).filter(Boolean);
    if (items.length > 4) return reply('Add up to four tasks at a time.');
    const seen = new Set([...outline.tasks, ...outline.finished].map(normalized));
    const actions: PipAction[] = [];
    for (const line of items) {
        const title = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)?.[1].trim();
        if (!title) return reply('Start each task on a new line with “- ”.');
        if (title.length > 180) return reply('Use up to 180 characters per task.');
        if (/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(title)) return reply('Use plain text on one line per task.');
        const key = normalized(title);
        if (seen.has(key)) return reply('“' + title + '” is already listed. Remove it or choose a different name.');
        seen.add(key);
        actions.push({ kind: 'add_task', text: title, index: 0 });
    }
    return actions.length ? { actions } : reply('Write one task per line, starting with “- ”.');
}

const commands = [
    [/^complete(?: task|(?= #))(?: (.+))?$/, 'complete_task', 'tasks'],
    [/^prioritize(?: (.+))?$/, 'prioritize_task', 'tasks'],
    [/^focus(?: on|(?= #))(?: (.+))?$/, 'focus', 'tasks'],
    [/^highlight(?: (.+))?$/, 'highlight_task', 'tasks'],
    [/^reopen(?: (.+))?$/, 'reopen_task', 'finished'],
    [/^press (?:a )?flower (.+)$/, 'press_flower', 'flowers'],
] as const;

/** Match only explicit requests. Numbers refer to this outline, exactly as listed above.
 * The caller resolves the real row and asks for confirmation before every change. */
export function localRequest(text: string, outline: Outline): Request | undefined {
    const [first, ...lines] = text.trim().split(/\r\n?|\n/);
    if (/^add tasks\s*:$/.test(normalized(first))) return addTasks(lines, outline);
    const input = normalized(text);
    const question = input.replace(/\s*\?$/, '');
    if (/^(?:(?:list|show) (?:open )?tasks|what(?:['’]s| is) left)$/.test(question)) return list(outline, 'tasks');
    if (/^(?:list|show) finished(?: tasks)?$/.test(question)) return list(outline, 'finished');
    if (/^(?:list|show) flowers$/.test(question)) return list(outline, 'flowers');
    if (/^(?:show )?(?:project )?status$/.test(question)) return status(outline);

    for (const [pattern, kind, group] of commands) {
        const match = pattern.exec(input);
        if (!match) continue;
        const { noun, command } = lists[group];
        const rows = outline[group].map(normalized);
        const target = match[1] ?? '';
        const named = rows.indexOf(target);
        if (input.endsWith('?') && named < 0) return;
        if (!rows.length) return list(outline, group);
        const number = /^#(\d+)$/.exec(target);
        const index = number ? Number(number[1]) - 1
            : group === 'finished' && target === 'last' ? rows.length - 1 : named;
        if (!target || !rows[index]) return reply('Use an exact ' + noun + ' name or a number from “' + command + '”.');
        if (named >= 0 && named !== index) return reply('That could mean two different entries. Check “' + command + '”.');
        if (rows.indexOf(rows[index]) !== rows.lastIndexOf(rows[index])) {
            return reply('More than one ' + noun + ' has that name. Rename one on the board first.');
        }
        return { actions: [{ kind, index: index + 1, text: '' }] };
    }
}
