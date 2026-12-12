import type { SupabaseClient } from '@supabase/supabase-js';
import type { PipAction, pipContext } from './pip-actions';

import type { ProjectIdea } from './pip-board';
import type { PipFile } from './pip-files';

export type PipTurn = { role: 'user' | 'model'; text: string };
export type PipSource = { url: string; title: string; start: number; end: number };
export type AskPip = (
    input: { messages: PipTurn[]; attachments?: PipFile[]; projectCount?: number; project?: ReturnType<typeof pipContext>; web?: true },
    signal: AbortSignal,
) => Promise<{ reply: string; actions: PipAction[]; projects?: ProjectIdea[]; choices?: string[]; sources?: PipSource[] }>;

const messages: Record<number, string> = {
    400: 'Shorten your message and try again.',
    401: 'Sign in again to talk to Pip.',
    402: 'Pip is out of credits.',
    403: 'Pip is only online in the dev garden.',
    413: 'Shorten your message or attach smaller files.',
    415: 'Pip could not read the file. Try a different format.',
    422: 'Try asking a different way.',
    429: 'Try again in a minute.',
    503: 'Pip is offline.',
    504: 'No reply. Try again.',
};

/** Send relevant excerpts as read-only data, separate from the actionable outline. */
export function pipRequest(client: SupabaseClient, userId: string, search?: (text: string, signal: AbortSignal) => Promise<string>): AskPip {
    return async (input, signal) => {
        const knowledge = !input.web && !input.projectCount && search ? await search(input.messages.at(-1)?.text ?? '', signal) : '';
        const { data: { session } } = await client.auth.getSession();
        if (!session || session.user.id !== userId) throw new Error(messages[401]);
        signal.throwIfAborted();
        const response = await window.fetch('/api/pip', {
            method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
            body: JSON.stringify(knowledge ? { ...input, knowledge } : input),
        });
        if (!response.ok) throw new Error(messages[response.status] || 'Pip could not reply. Try again.');
        const value: unknown = await response.json();
        if (!value || typeof value !== 'object' || !('reply' in value) || typeof value.reply !== 'string'
            || !value.reply.trim() || !('actions' in value) || !Array.isArray(value.actions)) {
            throw new Error('Pip could not reply. Try again.');
        }
        if (input.web) {
            const sources = 'sources' in value && Array.isArray(value.sources)
                ? value.sources.slice(0, 12).filter((source: unknown): source is PipSource => {
                    if (!source || typeof source !== 'object') return false;
                    const { url, title, start, end } = source as Partial<PipSource>;
                    return typeof url === 'string' && /^https?:\/\//i.test(url) && typeof title === 'string'
                        && typeof start === 'number' && Number.isInteger(start) && start >= 0
                        && typeof end === 'number' && Number.isInteger(end) && end >= start;
                }) : [];
            return { reply: value.reply, sources, actions: [] };
        }
        // pipPlan validates each suggestion against the selected project before rendering it.
        const choices = 'choices' in value && Array.isArray(value.choices)
            ? value.choices.filter((s): s is string => typeof s === 'string' && !!s.trim() && s.length <= 60 &&
                !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(s)).slice(0, 2) : [];
        return {
            reply: value.reply, actions: value.actions.slice(0, 4) as PipAction[], choices,
            ...(input.projectCount && 'projects' in value ? { projects: value.projects as ProjectIdea[] } : {}),
        };
    };
}
