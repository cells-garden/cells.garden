/**
 * Notifications inside the app, in every build: someone assigned you a cell.
 *
 * They are rows of the `notifications` table (migration 0012), written only by
 * the notify function (supabase/functions/notify), which also pushes them to
 * the devices that asked (web-push.ts). Dismissing a row (migration 0015)
 * keeps it for the sender's rate limit and removes it from the recipient's
 * inbox on every device. The bell and panel live in notify-panel.ts.
 */
import { followDocument } from './host-document';
import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { AssignNotice } from './assign';
import type { CellTarget } from './notify-core';
import { notThereYet } from './sharing';

export interface GardenNotification {
    id: string;
    actorId: string | null;
    title: string;
    body: string;
    createdAt: string;
    readAt: string | null;
    target: CellTarget;
}

interface NotificationRow {
    id: string;
    actor_id: string | null;
    garden_id: string | null;
    plant_id: string | null;
    project_id: string;
    item_id: string;
    title: string;
    body: string | null;
    created_at: string;
    read_at: string | null;
    dismissed_at?: string | null;
}

const COLUMNS = 'id, actor_id, garden_id, plant_id, project_id, item_id, title, body, created_at, read_at';
/** The newest this many; older ones stay in the table. */
const SHOWN = 50;

type InboxChange = (list: GardenNotification[]) => GardenNotification[];

/** Realtime and REST can use different UTC offsets. Date.parse handles those,
 * but PostgreSQL also orders the last three digits of a fractional second. */
function compareTimes(a: string, b: string): number {
    const milliseconds = Date.parse(a) - Date.parse(b);
    if (milliseconds) return milliseconds;
    const fraction = (time: string) => Number((/\.(\d+)/.exec(time)?.[1] ?? '').padEnd(6, '0'));
    return fraction(a) - fraction(b);
}

function fromRow(row: NotificationRow): GardenNotification {
    return {
        id: row.id,
        actorId: row.actor_id,
        title: row.title,
        body: row.body ?? '',
        createdAt: row.created_at,
        readAt: row.read_at,
        target: {
            itemId: row.item_id,
            projectId: row.project_id,
            ...(row.garden_id ? { gardenId: row.garden_id } : {}),
            ...(row.plant_id ? { plantId: row.plant_id } : {}),
        },
    };
}

let warned = false;

/**
 * Ask the notify function to tell the people just assigned. Nothing waits for
 * it, and a failure (the function not deployed yet, no network) only costs
 * the notification: the assignment is saved either way.
 */
export function sendAssignNotice(client: SupabaseClient, notice: AssignNotice) {
    client.functions.invoke('notify', { body: notice })
        .then(({ error }) => {
            if (error && !warned) {
                warned = true;
                console.warn('Garden Cells: could not notify', (error as Error).message);
            }
        })
        .catch(() => {});
}

export class NotificationCenter {
    list: GardenNotification[] = [];
    /** False until the table answers; stays false before migration 0012. */
    available = false;
    /** A deployment still on 0012 can list notifications and mark them read. */
    canDismiss = true;
    private pendingLoad: InboxChange[] | null = null;
    private olderUnread = 0;
    private refreshPage: number | null = null;
    private channel: RealtimeChannel | null = null;
    private stopped = false;
    private stopPageWatch?: () => void;
    private retry: number | null = null;
    private retryDelay = 1000;
    private lastRefresh = 0;
    private readonly watchers = new Set<() => void>();

    private readonly client: SupabaseClient;
    private readonly userId: string;
    private readonly host?: HTMLElement;
    private readonly arrived: (notification: GardenNotification) => void;

    constructor(client: SupabaseClient, userId: string, arrived: (notification: GardenNotification) => void, host?: HTMLElement) {
        this.client = client;
        this.userId = userId;
        this.arrived = arrived;
        this.host = host;
    }

    get unread(): number {
        return this.olderUnread + this.list.filter(n => !n.readAt).length;
    }

    /** A burst of realtime events (e.g. Clear all on another device) only
     * needs one refresh to refill the first page and check the older count. */
    private refreshFullPage() {
        if (this.list.length < SHOWN || this.refreshPage !== null) return;
        this.refreshPage = window.setTimeout(() => {
            this.refreshPage = null;
            if (!this.stopped) void this.load();
        }, 200);
    }

    /** Be told whenever the list or what is read changes. Returns the way to stop. */
    watch(fn: () => void): () => void {
        this.watchers.add(fn);
        return () => this.watchers.delete(fn);
    }

    /** Replay changes on an in-flight poll so it can still bring in missed assignments. */
    private change(apply: InboxChange) {
        this.pendingLoad?.push(apply);
        const next = apply(this.list);
        if (next === this.list) return;
        this.list = next;
        for (const fn of this.watchers) fn();
    }

    async start() {
        await this.load();
        if (!this.available || this.stopped) return;
        this.join();
        if (this.host) this.stopPageWatch = followDocument(this.host, (doc, signal) => {
            doc.defaultView?.addEventListener('focus', this.catchUp, { signal });
            doc.defaultView?.addEventListener('online', this.catchUp, { signal });
            doc.addEventListener('visibilitychange', this.catchUp, { signal });
        });
    }

    private catchUp = () => {
        if (this.stopped || this.host?.ownerDocument.visibilityState === 'hidden' || Date.now() - this.lastRefresh < 1000) return;
        this.lastRefresh = Date.now();
        void this.load();
    };

    private join() {
        if (this.stopped) return;
        const previous = this.channel;
        this.channel = null;
        if (previous) void this.client.removeChannel(previous);
        const filter = `user_id=eq.${this.userId}`;
        const channel = this.client
            .channel(`notifications:${this.userId}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter }, (payload) => {
                const row = payload.new as NotificationRow | undefined;
                if (!row?.id || row.dismissed_at || this.list.some(n => n.id === row.id)) return;
                const notification = fromRow(row);
                this.refreshFullPage();
                // Transactions can commit out of order. Clear all uses the first row as its cutoff.
                this.change(list => list.some(n => n.id === row.id) ? list : [notification, ...list]
                    .sort((a, b) => compareTimes(b.createdAt, a.createdAt)).slice(0, SHOWN));
                this.arrived(notification);
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter }, (payload) => {
                const row = payload.new as NotificationRow | undefined;
                if (!row?.id) return;
                if (row.dismissed_at || !this.list.some(n => n.id === row.id)) this.refreshFullPage();
                this.change(list => {
                    if (!list.some(n => n.id === row.id)) return list;
                    return row.dismissed_at
                        ? list.filter(n => n.id !== row.id)
                        : list.map(n => (n.id === row.id ? fromRow(row) : n));
                });
            });
        this.channel = channel;
        channel.subscribe(status => {
            if (this.stopped || this.channel !== channel) return;
            if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
                this.retryDelay = 1000;
                void this.load();
            } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status) && this.retry === null) {
                this.retry = window.setTimeout(() => {
                    this.retry = null;
                    this.join();
                }, this.retryDelay);
                this.retryDelay = Math.min(30000, this.retryDelay * 2);
            }
        });
    }

    stop() {
        this.stopped = true;
        this.watchers.clear();
        if (this.refreshPage !== null) window.clearTimeout(this.refreshPage);
        if (this.retry !== null) window.clearTimeout(this.retry);
        this.stopPageWatch?.();
        this.stopPageWatch = undefined;
        if (this.channel) void this.client.removeChannel(this.channel);
        this.channel = null;
    }

    async load() {
        const changes: InboxChange[] = [];
        this.pendingLoad = changes;
        const query = this.client
            .from('notifications')
            .select(COLUMNS)
            .eq('user_id', this.userId)
            .order('created_at', { ascending: false })
            .limit(SHOWN);
        // Filter before limiting, so older rows move up as newer ones go.
        if (this.canDismiss) query.is('dismissed_at', null);
        const { data, error } = await query;
        if (this.stopped || this.pendingLoad !== changes) return;
        this.pendingLoad = null;
        if (error) {
            if (this.canDismiss && ['42703', 'PGRST204'].includes(error.code)) {
                this.canDismiss = false;
                await this.load();
                return;
            }
            if (!notThereYet(error)) console.warn('Garden Cells: could not load notifications', error.message);
            return;
        }
        this.available = true;
        const loaded = ((data ?? []) as NotificationRow[]).map(fromRow);
        if (loaded.length < SHOWN) this.olderUnread = 0;
        this.change(() => changes.reduce((list, apply) => apply(list), loaded));
        if (this.list.length < SHOWN) return;

        // Only a full page can hide unread assignments. Count them without
        // downloading any more messages, including when all 50 shown are read.
        const page = this.list;
        const total = this.client.from('notifications').select('id', { count: 'exact', head: true })
            .eq('user_id', this.userId).is('read_at', null);
        if (this.canDismiss) total.is('dismissed_at', null);
        const { count } = await total;
        if (this.stopped || count === null) return;
        if (page !== this.list) {
            this.refreshFullPage();
            return;
        }
        const older = Math.max(0, count - page.filter(n => !n.readAt).length);
        if (older === this.olderUnread) return;
        this.olderUnread = older;
        for (const fn of this.watchers) fn();
    }

    /** null clears the whole inbox through its newest visible row, including
     * rows past the first page. Leave anything arriving during the request. */
    async dismiss(id: string | null): Promise<boolean> {
        if (!this.canDismiss || this.stopped || !this.list.length) return false;
        const before = this.list;
        const now = new Date().toISOString();
        const query = this.client.from('notifications')
            .update({ read_at: now, dismissed_at: now })
            .eq('user_id', this.userId)
            .is('dismissed_at', null);
        const cutoff = before[0].createdAt;
        const { error } = await (id === null ? query.lte('created_at', cutoff) : query.eq('id', id));
        if (error || this.stopped) return false;
        if (id === null) this.olderUnread = 0;
        this.change(list => list.filter(n => id === null ? compareTimes(n.createdAt, cutoff) > 0 : n.id !== id));
        if (id !== null && before.length === SHOWN) await this.load();
        return true;
    }

    /** Mark one or more rows, or all unread assignments through the newest
     * visible one. A new assignment arriving during the request stays unread. */
    async markRead(ids: string[] | null): Promise<boolean> {
        if (this.stopped || !this.list.length) return false;
        const cutoff = this.list[0].createdAt;
        const unread = ids && new Set(this.list.filter(n => !n.readAt && ids.includes(n.id)).map(n => n.id));
        if (unread?.size === 0) return true;
        const now = new Date().toISOString();
        const query = this.client.from('notifications')
            .update({ read_at: now })
            .eq('user_id', this.userId)
            .is('read_at', null);
        if (this.canDismiss) query.is('dismissed_at', null);
        const { error } = await (unread ? query.in('id', [...unread]) : query.lte('created_at', cutoff));
        if (error || this.stopped) return false;
        if (!unread) this.olderUnread = 0;
        this.change(list => list.map(n => {
            const included = unread ? unread.has(n.id) : compareTimes(n.createdAt, cutoff) <= 0;
            return included && !n.readAt ? { ...n, readAt: now } : n;
        }));
        return true;
    }

    markAllRead() {
        return this.markRead(null);
    }
}
