export interface PipWork {
    message: string;
    status: string;
    queued: string[];
    planned: string[];
    hasReply: boolean;
}

export class PipActivity {
    state: PipWork = { message: '', status: '', queued: [], planned: [], hasReply: false };
    enqueue?: (message: string) => boolean;
    remove?: (index: number) => void;
    stop?: () => void;
    private listeners = new Set<() => void>();

    update(change: Partial<PipWork>) {
        this.state = { ...this.state, ...change };
        for (const listener of this.listeners) listener();
    }

    clear() {
        this.enqueue = this.remove = this.stop = undefined;
        this.update({ message: '', status: '', queued: [], planned: [], hasReply: false });
    }

    watch(listener: () => void) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
}
