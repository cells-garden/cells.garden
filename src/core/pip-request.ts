import type { SupabaseClient } from '@supabase/supabase-js';
import type { PipAction, pipContext } from './pip-actions';

import type { ProjectIdea } from './pip-board';
import { encodeFile, partSize, type PipFile } from './pip-files';
import type { NotionConnection } from './pip-notion';

export type PipTurn = { role: 'user' | 'model'; text: string };
export type PipSource = { url: string; title: string; start: number; end: number };
export type AskPip = ((
    input: { messages: PipTurn[]; attachments?: PipFile[]; projectCount?: number; recipe?: true; page?: true; project?: ReturnType<typeof pipContext>; web?: true; notionDate?: string },
    signal: AbortSignal,
    progress?: (text: string) => void,
) => Promise<{ reply: string; actions: PipAction[]; projects?: ProjectIdea[]; choices?: string[]; sources?: PipSource[] }>) & { notion?: NotionConnection };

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
    async function sender(signal: AbortSignal, connection = false) {
        const { data: { session } } = await client.auth.getSession();
        if (!session || session.user.id !== userId) throw new Error(messages[401]);
        signal.throwIfAborted();
        return async (body: unknown): Promise<unknown> => {
            const response = await window.fetch('/api/pip', {
                method: 'POST', credentials: connection ? 'same-origin' : 'omit', redirect: 'error', cache: 'no-store', signal,
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
                body: JSON.stringify(body),
            });
            if (connection && response.status === 409) throw new Error('Disconnect and sign in to Notion again.');
            if (connection && response.status === 422) throw new Error('Check the link and your access in Notion.');
            if (!response.ok) throw new Error(messages[response.status] || 'Pip could not reply. Try again.');
            return response.json();
        };
    }
    const ask: AskPip = async (input, signal, progress) => {
        const knowledge = !input.web && !input.notionDate && !input.projectCount && search ? await search(input.messages.at(-1)?.text ?? '', signal) : '';
        const send = await sender(signal);
        const attachments = [];
        for (const { name, data } of input.attachments ?? []) {
            if (typeof data === 'string') {
                attachments.push({ name, data });
                continue;
            }
            let ticket: string | undefined;
            for (let offset = 0; offset < data.size; offset += partSize) {
                signal.throwIfAborted();
                progress?.('Uploading ' + name + ' · ' + Math.floor(offset / data.size * 100) + '%');
                const chunk = await encodeFile(data.slice(offset, offset + partSize));
                const result = await send({ upload: { name, size: data.size, ticket, data: chunk } });
                if (!result || typeof result !== 'object' || !('ticket' in result) || typeof result.ticket !== 'string') {
                    throw new Error('Upload interrupted. Try again.');
                }
                ticket = result.ticket;
            }
            attachments.push({ name, ticket });
            progress?.('Reading files…');
        }
        const value = await send({ ...input, ...(attachments.length ? { attachments } : {}), ...(knowledge ? { knowledge } : {}) });
        if (!value || typeof value !== 'object' || !('reply' in value) || typeof value.reply !== 'string'
            || !value.reply.trim() || !('actions' in value) || !Array.isArray(value.actions)) {
            throw new Error('Pip could not reply. Try again.');
        }
        if (input.web || input.notionDate) {
            const sources = 'sources' in value && Array.isArray(value.sources)
                ? value.sources.slice(0, 12).filter((source: unknown): source is PipSource => {
                    if (!source || typeof source !== 'object') return false;
                    const { url, title, start, end } = source as Partial<PipSource>;
                    return typeof url === 'string' && /^https?:\/\//i.test(url) && typeof title === 'string'
                        && typeof start === 'number' && Number.isInteger(start) && start >= 0
                        && typeof end === 'number' && Number.isInteger(end) && end >= start;
                }) : [];
            return {
                reply: value.reply, sources, actions: [],
                ...((input.recipe || input.page) && sources.length && 'projects' in value ? { projects: value.projects as ProjectIdea[] } : {}),
            };
        }
        // pipPlan validates each suggestion against the selected project before rendering it.
        const choices = 'choices' in value && Array.isArray(value.choices)
            ? value.choices.filter((s): s is string => typeof s === 'string' && !!s.trim() && s.length <= 60 &&
                !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(s)).slice(0, 2) : [];
        return {
            reply: value.reply, actions: value.actions.slice(0, 25) as PipAction[], choices,
            ...(input.projectCount && 'projects' in value ? { projects: value.projects as ProjectIdea[] } : {}),
        };
    };
    ask.notion = async (notion, signal) => {
        const send = await sender(signal, true);
        const result = await send({ notion });
        if (!result || typeof result !== 'object') throw new Error('Could not check the connection.');
        return result;
    };
    return ask;
}
