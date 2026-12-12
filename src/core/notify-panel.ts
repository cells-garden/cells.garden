/** A compact inbox under the bell. The garden stays visible and interactive. */
import './shim';
import { avatarEl } from './avatar';
import { dateText } from './dates';
import { EXTRAS } from './extras';
import { ICONS, setIcon } from './icons';
import type { NotificationCenter } from './notifications';
import { badgeText, timeAgo, type CellTarget } from './notify-core';
import { NOBODY_AVATAR, type Person } from './people';
import type { PipActivity } from './pip-activity';

type PipPanel = { activity: PipActivity; open: () => void };

/** Leave vertical gestures to the scrolling list. A horizontal drag must
 * never follow the cell link, even when it falls short of a full swipe. */
function swipeToDismiss(item: HTMLElement, dismiss: () => void) {
    let start: PointerEvent | null = null;
    let dragged = false;
    item.addEventListener('pointerdown', e => {
        dragged = false;
        if (e.pointerType === 'touch' && e.isPrimary) start = e;
        else {
            start = null;
            item.setCssStyles({ transform: '' });
        }
    });
    item.addEventListener('pointermove', e => {
        if (e.pointerId !== start?.pointerId) return;
        const dx = e.clientX - start.clientX;
        const dy = Math.abs(e.clientY - start.clientY);
        if (!dragged && dy > 8 && dy >= Math.abs(dx)) { start = null; return; }
        if (Math.abs(dx) > 8 && Math.abs(dx) > dy) dragged = true;
        if (dragged) item.setCssStyles({ transform: `translateX(${Math.min(0, dx)}px)` });
    });
    const finish = (e: PointerEvent) => {
        if (e.pointerId !== start?.pointerId) return;
        const dx = start.clientX - e.clientX;
        const dy = Math.abs(start.clientY - e.clientY);
        start = null;
        item.setCssStyles({ transform: '' });
        if (e.type === 'pointerup' && dx >= 60 && dx > 1.5 * dy) {
            dragged = true;
            dismiss();
        }
    };
    item.addEventListener('pointerup', finish);
    item.addEventListener('pointercancel', finish);
    item.addEventListener('click', e => {
        if (dragged && e.detail) e.stopPropagation();
    }, true);
}

export class NotificationBell {
    readonly el: HTMLButtonElement;
    private center: NotificationCenter | null = null;
    private close: (() => void) | null = null;

    constructor(
        host: HTMLElement,
        private readonly person: (id: string) => Person | undefined,
        private readonly openTarget: (target: CellTarget) => void,
        private readonly pip?: PipPanel,
    ) {
        this.el = host.createEl('button', {
            cls: 'garden-bell-toggle', attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
        });
        setIcon(this.el, ICONS.bell);
        this.el.addEventListener('click', e => {
            e.stopPropagation();
            if (this.close) this.close();
            else if (this.center || this.pip) this.open(this.center, e.detail > 0);
        });
        this.show(null);
    }

    show(center: NotificationCenter | null) {
        if (this.center !== center) this.close?.();
        this.center = center;
        this.el.hidden = !center && !this.pip;
        this.el.ownerDocument.documentElement.toggleAttribute('data-bell', !this.el.hidden);
        const count = badgeText(center?.unread ?? 0);
        const badge = this.el.querySelector('.garden-bell-badge');
        if (count) (badge ?? this.el.createSpan('garden-bell-badge')).setText(count);
        else badge?.remove();
        const label = count ? `Notifications, ${center?.unread} unread` : 'Notifications';
        this.el.title = label;
        this.el.setAttribute('aria-label', label);
    }

    private open(center: NotificationCenter | null, fromPointer: boolean) {
        const doc = this.el.ownerDocument;
        const win = doc.defaultView ?? window;
        const host = this.el.closest('.cells-garden-host') ?? doc.body;
        const panel = host.createDiv({
            cls: 'garden-notifications-panel', attr: { role: 'dialog', 'aria-label': 'Notifications', tabindex: '-1' },
        });
        panel.toggleClass('is-pan', !!this.el.closest('.garden-pan-layer'));
        panel.toggleClass('from-pointer', fromPointer);
        this.el.setAttribute('aria-expanded', 'true');
        let unwatch: (() => void) | undefined;
        const close = this.close = () => {
            unwatch?.();
            unwatchPip?.();
            win.removeEventListener('keydown', onEscape, true);
            win.removeEventListener('pointerdown', outside, true);
            win.removeEventListener('focusin', outside, true);
            const restore = panel.contains(doc.activeElement);
            panel.remove();
            this.el.setAttribute('aria-expanded', 'false');
            this.close = null;
            if (restore) this.el.focus({ preventScroll: true });
        };
        const onEscape = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            close();
        };
        const outside = (e: Event) => {
            if (!panel.contains(e.target as Node) && !this.el.contains(e.target as Node)) close();
        };
        win.addEventListener('keydown', onEscape, true);
        win.addEventListener('pointerdown', outside, true);
        win.addEventListener('focusin', outside, true);
        // A keyboard shortcut on a notification must not edit a selected cell.
        panel.addEventListener('keydown', e => e.stopPropagation());

        const head = panel.createDiv('garden-notifications-head');
        head.createEl('h2', { text: 'Notifications' });
        const read = head.createEl('button', { cls: 'garden-notifications-read', type: 'button', text: 'Mark all read' });
        const clear = head.createEl('button', { cls: 'garden-notifications-clear', type: 'button', text: 'Clear all' });
        const exit = head.createEl('button', {
            cls: 'garden-notifications-close', type: 'button', attr: { 'aria-label': 'Close notifications' },
        });
        setIcon(exit, ICONS.close);
        exit.onclick = close;
        const unwatchPip = this.pip ? pipActivityPanel(panel, this.pip, close) : undefined;
        panel.focus({ preventScroll: true });
        if (!center) {
            read.hidden = clear.hidden = true;
            return;
        }
        read.onclick = () => void markRead(null, read);
        clear.onclick = () => void dismiss(null, clear);
        const body = panel.createDiv('garden-notifications');
        const message = body.createDiv({ cls: 'garden-notifications-message', attr: { role: 'status' } });
        const list = body.createDiv({ attr: { role: 'list' } });
        const update = async (control: HTMLElement, action: () => Promise<boolean>, failure: string) => {
            if (control.hasAttribute('aria-busy')) return;
            control.setAttribute('aria-busy', 'true');
            message.empty();
            const ok = await action();
            control.removeAttribute('aria-busy');
            if (!ok) message.setText(failure);
        };
        const dismiss = (id: string | null, control: HTMLElement) =>
            update(control, () => center.dismiss(id), 'Could not clear notifications. Try again.');
        const markRead = (id: string | null, control: HTMLElement) =>
            update(control, () => id ? center.markRead([id]) : center.markAllRead(), 'Could not mark as read. Try again.');
        const render = () => {
            const focus = doc.activeElement;
            const selected = focus?.closest<HTMLElement>('.garden-notification-item');
            const index = selected ? Array.from(list.children).indexOf(selected) : -1;
            const scroll = body.scrollTop;
            read.hidden = !center.unread;
            clear.hidden = !center.canDismiss || !center.list.length;
            list.empty();
            message.empty();
            body.hidden = !center.list.length;
            for (const n of center.list) {
                const item = list.createDiv({ cls: 'garden-notification-item', attr: { role: 'listitem', 'data-id': n.id } });
                const row = item.createEl('button', { cls: 'garden-notification', type: 'button' });
                row.toggleClass('is-unread', !n.readAt);
                const actor = n.actorId ? this.person(n.actorId) : undefined;
                row.appendChild(avatarEl(actor?.avatar ?? NOBODY_AVATAR, 28, 'garden-notification-avatar'));
                const text = row.createSpan('garden-notification-text');
                text.createSpan({ cls: 'garden-notification-title', text: n.title });
                if (n.body) text.createSpan({ cls: 'garden-notification-body', text: n.body });
                row.createEl('time', { cls: 'garden-notification-time',
                    text: EXTRAS ? dateText(n.createdAt, true).replace(' · ', '\n') : timeAgo(new Date(n.createdAt)),
                    attr: { datetime: n.createdAt, title: dateText(n.createdAt) } });
                if (!n.readAt) row.setAttribute('aria-label', `Unread. ${n.title}. ${n.body}`);
                row.onclick = () => {
                    close();
                    void center.markRead([n.id]);
                    this.openTarget(n.target);
                };
                if (!n.readAt) {
                    const mark = item.createEl('button', {
                        cls: 'garden-notification-read', type: 'button', text: '✓',
                        attr: { 'aria-label': `Mark as read. ${n.title}. ${n.body}`, title: 'Mark as read' },
                    });
                    mark.onclick = () => void markRead(n.id, item);
                }
                if (!center.canDismiss) continue;
                const remove = item.createEl('button', {
                    cls: 'garden-notification-dismiss', type: 'button',
                    attr: { 'aria-label': `Dismiss ${n.title}. ${n.body}`, title: 'Dismiss notification' },
                });
                setIcon(remove, ICONS.close);
                remove.onclick = () => void dismiss(n.id, item);
                swipeToDismiss(item, () => void dismiss(n.id, item));
            }
            body.scrollTop = scroll;
            // Realtime can add a row above the focused one. After dismissal
            // move to the same control on the next row, or back to the header.
            if (index >= 0) {
                const same = Array.from(list.children).find(el => el.getAttribute('data-id') === selected?.dataset.id);
                const next = same ?? list.children[Math.min(index, list.childElementCount - 1)];
                const selector = focus?.hasClass('garden-notification-dismiss') ? '.garden-notification-dismiss'
                    : focus?.hasClass('garden-notification-read') ? '.garden-notification-read' : '.garden-notification';
                (next?.querySelector<HTMLButtonElement>(selector) ?? next?.querySelector('button') ?? exit).focus();
            } else if ((focus === read && read.hidden) || (focus === clear && clear.hidden)) {
                exit.focus();
            }
        };
        unwatch = center.watch(render);
        render();
    }
}

function pipActivityPanel(host: HTMLElement, { activity, open }: PipPanel, close: () => void) {
    const section = host.createEl('section', { cls: 'garden-pip-work', attr: { 'aria-label': 'Pip activity' } });
    const head = section.createDiv('garden-notifications-head garden-pip-head');
    const count = head.createEl('h2', { attr: { 'aria-live': 'polite' } });
    const chat = head.createEl('button', { type: 'button', text: 'Open Pip' });
    chat.onclick = () => { close(); open(); };
    const stop = head.createEl('button', { type: 'button', text: 'Stop', attr: { 'aria-label': 'Stop and clear queue' } });
    stop.onclick = () => activity.stop?.();
    const details = section.createDiv('garden-pip-details');
    const current = details.createDiv({ cls: 'garden-pip-current', attr: { role: 'status' } });
    const planned = details.createDiv();
    const waiting = details.createDiv();
    const form = section.createEl('form', { cls: 'garden-pip-queue' });
    const field = form.createEl('textarea', {
        attr: { 'aria-label': 'Queued message', placeholder: 'Message Pip', rows: '1', maxlength: '1600', enterkeyhint: 'send' },
    });
    const send = form.createEl('button', { type: 'submit', text: '↑', attr: { 'aria-label': 'Queue', title: 'Queue message' } });
    send.disabled = true;
    const feedback = section.createEl('p', { attr: { role: 'status' } });
    field.oninput = () => {
        send.disabled = !field.value.trim();
        feedback.empty();
    };
    form.onsubmit = event => {
        event.preventDefault();
        const message = field.value.trim();
        if (!message) return;
        if (!activity.enqueue) open();
        if (activity.enqueue?.(message)) { field.value = ''; send.disabled = true; feedback.empty(); }
        else feedback.setText('Couldn’t queue this message. Try again.');
    };
    field.onkeydown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !event.repeat) {
            event.preventDefault();
            form.requestSubmit();
        }
    };
    const render = () => {
        const { message, status, queued, planned: tasks, hasReply } = activity.state;
        head.hidden = !message && !status && !queued.length && !tasks.length && !hasReply;
        count.hidden = !queued.length;
        count.setText(queued.length ? queued.length + ' queued' : '');
        current.empty();
        if (message) current.createEl('p', { text: message });
        if (status && status !== message && !tasks.includes(status)) current.createEl('p', { text: status });
        stop.hidden = !activity.stop || (!message && !queued.length);
        waiting.empty();
        queued.forEach((text, index) => {
            const row = waiting.createDiv('garden-pip-row');
            row.createSpan({ text });
            const remove = row.createEl('button', { cls: 'garden-pip-remove', type: 'button',
                attr: { 'aria-label': `Remove queued message ${index + 1}`, title: 'Remove queued message' } });
            setIcon(remove, ICONS.close);
            const discard = () => {
                if (row.isConnected && activity.state.queued[index] === text) activity.remove?.(index);
            };
            remove.onclick = discard;
            swipeToDismiss(row, discard);
        });
        planned.empty();
        if (tasks.length === 1) planned.createEl('p', { cls: 'garden-pip-next', text: tasks[0] });
        else if (tasks.length) {
            const group = planned.createEl('details');
            group.open = tasks.length <= 3;
            group.createEl('summary', { text: tasks.length + ' steps' });
            const list = group.createEl('ol');
            for (const task of tasks) list.createEl('li', { text: task });
        }
    };
    const unwatch = activity.watch(render);
    render();
    return unwatch;
}
