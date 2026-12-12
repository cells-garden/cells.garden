/** A compact inbox under the bell. The garden stays visible and interactive. */
import './shim';
import { avatarEl } from './avatar';
import { dateText } from './dates';
import { EXTRAS } from './extras';
import { ICONS, setIcon } from './icons';
import type { NotificationCenter } from './notifications';
import { badgeText, timeAgo, type CellTarget } from './notify-core';
import { NOBODY_AVATAR, type Person } from './people';

/** Leave vertical gestures to the scrolling list. A horizontal drag must
 * never follow the cell link, even when it falls short of a full swipe. */
function swipeToDismiss(item: HTMLElement, dismiss: () => void) {
    let start: PointerEvent | null = null;
    let dragged = false;
    item.addEventListener('pointerdown', e => {
        dragged = false;
        if (e.pointerType === 'touch' && e.isPrimary) start = e;
    });
    item.addEventListener('pointermove', e => {
        if (e.pointerId !== start?.pointerId) return;
        const dx = e.clientX - start.clientX;
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - start.clientY)) dragged = true;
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
    ) {
        this.el = host.createEl('button', {
            cls: 'garden-bell-toggle', attr: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
        });
        setIcon(this.el, ICONS.bell);
        this.el.addEventListener('click', e => {
            e.stopPropagation();
            if (this.close) this.close();
            else if (this.center) this.open(this.center);
        });
        this.show(null);
    }

    show(center: NotificationCenter | null) {
        if (this.center !== center) this.close?.();
        this.center = center;
        this.el.hidden = !center;
        this.el.ownerDocument.documentElement.toggleAttribute('data-bell', !!center);
        const count = badgeText(center?.unread ?? 0);
        const badge = this.el.querySelector('.garden-bell-badge');
        if (count) (badge ?? this.el.createSpan('garden-bell-badge')).setText(count);
        else badge?.remove();
        const label = count ? `Notifications, ${center?.unread} unread` : 'Notifications';
        this.el.title = label;
        this.el.setAttribute('aria-label', label);
    }

    private open(center: NotificationCenter) {
        const doc = this.el.ownerDocument;
        const win = doc.defaultView ?? window;
        const host = this.el.closest('.cells-garden-host') ?? doc.body;
        const panel = host.createDiv({
            cls: 'garden-notifications-panel', attr: { role: 'dialog', 'aria-label': 'Notifications', tabindex: '-1' },
        });
        panel.toggleClass('is-pan', !!this.el.closest('.garden-pan-layer'));
        this.el.setAttribute('aria-expanded', 'true');
        const close = this.close = () => {
            unwatch();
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
        read.onclick = () => void markRead(null, read);
        const clear = head.createEl('button', { cls: 'garden-notifications-clear', type: 'button', text: 'Clear all' });
        clear.onclick = () => void dismiss(null, clear);
        const exit = head.createEl('button', {
            cls: 'garden-notifications-close', type: 'button', attr: { 'aria-label': 'Close notifications' },
        });
        setIcon(exit, ICONS.close);
        exit.onclick = close;
        const message = panel.createDiv({ cls: 'garden-notifications-message', attr: { role: 'status' } });
        const list = panel.createDiv({ cls: 'garden-notifications', attr: { role: 'list' } });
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
            const scroll = list.scrollTop;
            read.hidden = !center.unread;
            clear.hidden = !center.canDismiss || !center.list.length;
            list.empty();
            message.setText(center.list.length ? '' : 'Nothing yet. When someone assigns you a cell, it shows up here.');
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
            list.scrollTop = scroll;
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
        const unwatch = center.watch(render);
        render();
        panel.focus({ preventScroll: true });
    }
}
