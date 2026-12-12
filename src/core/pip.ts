import './pip.css';
import './shim';
import { pipChat } from './pip-chat';
import { beginSpeech, type SpeechCapture } from './pip-speech';
import type { GardenApp } from './app';
import { EXTRAS } from './extras';
import type { ProjectData } from './model';
import { privateComposer, privateReady } from './private-garden';

/** A garden prompt belongs to one store. It never mounts a modal or reads a note. */
export function openPip(app: GardenApp, project?: ProjectData, voice = false, anchor?: Element, notionNotice?: string): SpeechCapture | undefined {
    if (!EXTRAS || !privateReady(app)) return;
    const session = privateComposer.get(app);
    if (session && !notionNotice) {
        session.resume();
        return;
    }
    session?.close();
    let bird = anchor instanceof HTMLElement ? anchor : document.querySelector<HTMLElement>('.garden-pet-crow');
    const host = document.body.createDiv({ cls: 'pip-composer', attr: { role: 'group', 'aria-label': 'Ask Pip' } });
    const abort = new AbortController();
    const { signal } = abort;
    const viewport = window.visualViewport;
    let lift = 0;
    let frame = 0;
    let lastPosition = '';
    const place = () => {
        frame = window.requestAnimationFrame(place);
        if (!bird?.isConnected) {
            bird = document.querySelector<HTMLElement>('.garden-pet-crow');
            lift = 0;
        }
        const rect = bird?.getBoundingClientRect();
        const width = viewport?.width ?? window.innerWidth;
        const height = viewport?.height ?? window.innerHeight;
        const x = (viewport?.offsetLeft ?? 0);
        const y = (viewport?.offsetTop ?? 0);
        const visible = rect && rect.height && rect.right > x && rect.left < x + width && rect.bottom > y && !host.hasClass('is-flying');
        const center = visible ? rect.left + rect.width / 2 : x + width / 2;
        const bottom = visible ? rect.bottom + lift * rect.height + 6 : y + height * .42;
        const room = Math.max(48, height - (visible ? rect.height : 0) - 30);
        const top = Math.max(y + 12, Math.min(bottom, y + height - 12 - Math.min(host.offsetHeight, room)));
        const next = visible ? Math.max(0, (bottom - top) / rect.height) : 0;
        if (bird && Math.abs(next - lift) > .001) {
            lift = next;
            bird.style.translate = lift ? '0 ' + -lift * 100 + '%' : '';
        }
        const left = Math.round(Math.max(x + 12, Math.min(center - host.offsetWidth / 2, x + width - host.offsetWidth - 12)));
        const position = [left, Math.round(top), room].join(',');
        if (lastPosition === position) return;
        lastPosition = position;
        host.setCssProps({
            '--pip-x': left + 'px',
            '--pip-y': Math.round(top) + 'px',
            '--pip-room': room + 'px',
        });
    };

    let speech: SpeechCapture | undefined;
    const unpin = () => {
        window.cancelAnimationFrame(frame);
        bird?.style.removeProperty('translate');
        lift = 0;
    };
    const close = () => {
        if (signal.aborted) return;
        abort.abort();
        unpin();
        speech?.cancel();
        chat.dispose();
        host.remove();
        privateComposer.delete(app);
    };
    const chat = pipChat(host, app, project ?? app.visibleProjects[0], close);
    const visible = () => !host.hasClass('is-minimized');
    const dismiss = () => {
        if (!visible()) return;
        const { message, queued, planned } = app.pipActivity.state;
        if (!message && !queued.length && !planned.length) return close();
        host.addClass('is-minimized');
        unpin();
    };
    const resume = () => {
        if (!visible()) {
            host.removeClass('is-minimized');
            place();
        }
        chat.focus();
    };
    privateComposer.set(app, { close, dismiss, resume, visible });
    document.addEventListener('pointerdown', event => {
        if (event.target instanceof Element && event.target.closest('.garden-bell-toggle, .garden-notifications-panel')) return;
        if (!event.composedPath().includes(host)) dismiss();
    }, { signal, capture: true });
    document.addEventListener('keydown', event => {
        if (!visible() || document.querySelector('.garden-notifications-panel')) return;
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (chat.closeOptions()) return;
        if (app.pipActivity.state.queued.length || !chat.stopPending()) {
            dismiss();
            if (bird instanceof HTMLElement && bird.isConnected) bird.focus({ preventScroll: true });
        }
    }, { signal, capture: true });
    window.addEventListener('pagehide', close, { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden && !chat.pickingFiles()) dismiss(); }, { signal });
    place();
    if (notionNotice) {
        chat.openNotion(notionNotice);
        return;
    }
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
