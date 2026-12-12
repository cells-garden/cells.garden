import './pip.css';
import './shim';
import { pipChat } from './pip-chat';
import { journalFrom } from './pip-journal';
import { beginSpeech, type SpeechCapture } from './pip-speech';
import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import type { ProjectData } from './model';
import { privateComposer, privateReady, readPrivate } from './private-garden';

export function keptLine(app: GardenApp, project: ProjectData): string {
    return journalFrom(readPrivate(app, 'journal/' + project.id, [])).find(note => note.close)?.close ?? '';
}

/** A garden prompt belongs to one store. It never mounts a modal or reads a note. */
export function openPip(app: GardenApp, project?: ProjectData, voice = false, anchor?: Element): SpeechCapture | undefined {
    if (!EXTRAS || !privateReady(app)) return;
    privateComposer.get(app)?.();
    const bird = anchor ?? document.querySelector('.garden-pet-crow');
    const rect = bird?.getBoundingClientRect();
    const host = document.body.createDiv({ cls: 'pip-composer', attr: { role: 'group', 'aria-label': 'Ask Pip' } });
    const abort = new AbortController();
    const { signal } = abort;
    const viewport = window.visualViewport;
    // Use the point where Pip was tapped. The field stays still if she hops away.
    const place = () => {
        const width = viewport?.width ?? window.innerWidth;
        const height = viewport?.height ?? window.innerHeight;
        const x = (viewport?.offsetLeft ?? 0);
        const y = (viewport?.offsetTop ?? 0);
        const visible = rect && rect.right > x && rect.left < x + width && rect.top < y + height && rect.bottom > y;
        const center = visible ? rect.left + rect.width / 2 : x + width / 2;
        const bottom = visible ? rect.top - 8 : y + height * .48;
        host.setCssProps({
            '--pip-x': Math.round(Math.max(x + 12, Math.min(center - host.offsetWidth / 2, x + width - host.offsetWidth - 12))) + 'px',
            '--pip-y': Math.round(Math.min(y + height - 12, Math.max(bottom, y + host.offsetHeight + 12))) + 'px',
            '--pip-room': Math.max(48, height - 32) + 'px',
        });
    };
    const observer = new ResizeObserver(place);
    observer.observe(host);
    viewport?.addEventListener('resize', place, { signal });
    viewport?.addEventListener('scroll', place, { signal });
    window.addEventListener('resize', place, { signal });

    let speech: SpeechCapture | undefined;
    const close = () => {
        if (signal.aborted) return;
        abort.abort();
        observer.disconnect();
        speech?.cancel();
        chat.dispose();
        host.remove();
        if (privateComposer.get(app) === close) privateComposer.delete(app);
    };
    const chat = pipChat(host, app, project ?? app.visibleProjects[0], close);
    privateComposer.set(app, close);
    document.addEventListener('pointerdown', event => {
        if (!event.composedPath().includes(host)) close();
    }, { signal, capture: true });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (!chat.stopPending()) {
            close();
            if (bird instanceof HTMLElement && bird.isConnected) bird.focus({ preventScroll: true });
        }
    }, { signal, capture: true });
    window.addEventListener('pagehide', close, { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) close(); }, { signal });
    place();
    if (!voice) {
        chat.focus();
        return;
    }

    host.addClass('is-speaking');
    speech = beginSpeech({
        onStatus: message => chat.status.setText(message),
        onTranscript: text => {
            if (signal.aborted) return;
            host.removeClass('is-speaking');
            chat.transcript(text);
        },
        onError: message => {
            if (signal.aborted) return;
            host.removeClass('is-speaking');
            chat.status.setText(message);
            chat.focus();
        },
    });
    return { release: speech.release, cancel: close };
}
