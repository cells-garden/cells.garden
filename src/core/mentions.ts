import type { Account } from './app';
import { avatarEl } from './avatar';
import { menuRow, openMenu } from './menu';
import type { ProjectData } from './model';

/** Match only the word being edited. In particular, leave email addresses alone. */
function mentionAtCaret(field: HTMLElement) {
    const selection = field.ownerDocument.getSelection();
    if (!selection?.isCollapsed || !selection.rangeCount || !field.contains(selection.anchorNode)) return null;
    const range = selection.getRangeAt(0).cloneRange();
    const before = range.cloneRange();
    before.selectNodeContents(field);
    before.setEnd(range.endContainer, range.endOffset);
    const match = /(?:^|\s)@([\p{L}\p{M}\p{N}_'-]*)$/u.exec(before.toString());
    if (!match) return null;
    const query = match[1];
    // Locate the @ even if the user started or ended a bold run inside the name.
    let start = before.toString().length - query.length - 1;
    const walker = field.ownerDocument.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.nodeValue?.length ?? 0;
        if (start < length) {
            range.setStart(node, start);
            return { range, query, selection };
        }
        start -= length;
    }
    return null;
}

/** Keep focus and the text selection in the editor while its suggestions are open. */
export function editMentions(field: HTMLElement, account: Account, project: ProjectData, pick: (id: string) => void) {
    const doc = field.ownerDocument;
    let generation = 0;
    let close: (() => void) | undefined;
    let rows: HTMLButtonElement[] = [];
    let index = 0;
    const reset = () => {
        generation++;
        close?.();
        close = undefined;
        rows = [];
    };
    const select = (i: number) => {
        index = (i + rows.length) % rows.length;
        rows.forEach((row, j) => {
            row.setAttribute('aria-selected', String(j === index));
            row.querySelector('.garden-menu-check')?.setText(j === index ? '›' : '');
        });
        rows[index].scrollIntoView({ block: 'nearest' });
    };
    const update = async () => {
        reset();
        const token = mentionAtCaret(field);
        if (!token) return;
        const request = generation;
        const people = account.peopleFor(project) ?? await account.loadPeopleFor(project).catch(() => []);
        if (request !== generation || !field.isConnected || doc.activeElement !== field || people.length < 2) return;
        const matches = people.filter(p => p.name.toLowerCase().includes(token.query.toLowerCase()));
        if (!matches.length) return;
        openMenu([], field, doc, (menu, dismiss) => {
            close = dismiss;
            menu.addClass('garden-assign-panel', 'garden-mentions');
            menu.setAttribute('role', 'listbox');
            menu.setAttribute('aria-label', 'Assign to');
            menu.addEventListener('mousedown', e => e.preventDefault());
            rows = matches.map(person => {
                const row = menuRow(menu, { label: person.name, sub: person.id === account.userId ? 'you' : undefined, active: false },
                    slot => slot.appendChild(avatarEl(person.avatar, 18, 'garden-assignee')));
                row.addClass('garden-assign-person');
                row.setAttribute('role', 'option');
                row.dataset.userId = person.id;
                row.onclick = () => {
                    reset();
                    const current = mentionAtCaret(field);
                    if (!current || current.query !== token.query) return;
                    const { range, selection } = current;
                    range.deleteContents();
                    const name = doc.createTextNode('@' + person.name);
                    range.insertNode(name);
                    selection.collapse(name, name.length);
                    pick(person.id);
                };
                return row;
            });
        });
        select(0);
    };
    const input = (e: Event) => {
        if (!(e as InputEvent).isComposing) void update();
    };
    const key = (e: KeyboardEvent) => {
        if (e.isComposing || !rows[0]?.isConnected) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') select(index + (e.key === 'ArrowDown' ? 1 : -1));
        else if (e.key === 'Enter' || e.key === 'Tab') rows[index].click();
        else {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) reset();
            return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
    };
    field.addEventListener('keydown', key, true);
    field.addEventListener('input', input);
    field.addEventListener('blur', () => {
        reset();
        field.removeEventListener('keydown', key, true);
        field.removeEventListener('input', input);
    }, { once: true });
}
