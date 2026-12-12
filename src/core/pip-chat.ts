import './pip-chat.css';
import './shim';
import type { GardenApp } from './app';
import type { ProjectData } from './model';
import { directAction, pipContext, pipPlan, type PipAction } from './pip-actions';
import { localRequest } from './pip-commands';
import type { PipTurn } from './pip-request';
import { privateReady } from './private-garden';
import { isComposing } from './ui';

const limit = 1600;

// Action indices refer to the rows at send time. Even a swap of two identically
// titled tasks must invalidate the response. IDs never leave the browser.
function scopeOf(project: ProjectData, shared: boolean) {
    const rows = shared ? [project.minerals, project.stem, project.flowers, project.roots] : [];
    return JSON.stringify([project.id, project.seed, project.name, project.sharedPlantId,
        rows.map(layer => layer.map(row => [row.id, row.content, row.isComplete]))]);
}

/** Only the last answer is visible. A small context stays in memory until dismissal. */
export function pipChat(host: HTMLElement, app: GardenApp, initial: ProjectData | undefined, close: () => void) {
    const ask = app.askPip;
    const store = app.store;
    const user = app.account?.userId;
    let project = initial;
    let identity = project && scopeOf(project, false);
    const results = host.createDiv('pip-results');
    const log = results.createDiv({ cls: 'pip-chat-log', attr: { role: 'log', 'aria-label': 'Pip' } });
    const choices = results.createDiv('pip-suggestions');
    const status = results.createDiv({ cls: 'pip-status', attr: { role: 'status' } });
    const signIn = !ask && app.signInForPip && !app.account
        ? results.createEl('button', { type: 'button', text: 'Sign in to chat' }) : undefined;
    if (signIn) {
        signIn.hidden = true;
        signIn.onclick = () => { close(); app.signInForPip?.(); };
    }
    const options = results.createDiv('pip-options');
    options.hidden = true;
    const projects = app.visibleProjects;
    const picker = options.createEl('select', { attr: { 'aria-label': 'Project' } });
    for (const p of projects) picker.createEl('option', { text: p.name || p.seed, attr: { value: p.id } });
    picker.hidden = projects.length < 2;
    picker.value = project?.id ?? '';
    const label = options.createEl('label');
    const include = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: 'Include project' });
    label.hidden = !ask || !project;
    const scope = options.createEl('small');
    scope.hidden = label.hidden;
    scope.setText('Share project and item titles in this chat.');
    const clear = options.createEl('button', { type: 'button', text: 'Clear chat' });
    const composer = host.createDiv('pip-chat-input');
    const composerLabel = 'Message Pip';
    const field = composer.createEl('textarea', {
        attr: {
            'aria-label': composerLabel, rows: '1', maxlength: String(limit),
            autocomplete: 'off', enterkeyhint: 'send', title: 'Enter to send · / for options',
        },
    });
    const button = composer.createEl('button', { type: 'button' });
    const messages: PipTurn[] = [];
    let pending: AbortController | undefined;
    let timer: number | undefined;
    let sentProject = false;
    let applying = false;
    const current = () => host.isConnected && privateReady(app) && store === app.store
        && user === app.account?.userId && ask === app.askPip;
    const liveProject = () => {
        const matches = app.gardenData.filter(p => p.id === project?.id);
        if (matches.length === 1 && scopeOf(matches[0], false) === identity) return matches[0];
    };
    const focus = () => field.focus({ preventScroll: true });

    function update() {
        const busy = !!pending || applying;
        field.readOnly = busy;
        include.disabled = clear.disabled = picker.disabled = busy;
        field.setCssStyles({ height: 'auto' });
        if (field.value) field.setCssStyles({ height: field.scrollHeight + 2 + 'px' });
        field.placeholder = include.checked ? 'With ' + (project?.name || project?.seed) : 'Ask Pip';
        button.setText(pending ? '■' : '↑');
        button.setAttribute('aria-label', pending ? 'Stop' : 'Send');
        button.setAttribute('aria-keyshortcuts', pending ? 'Escape' : 'Enter');
        button.disabled = applying || (!pending && (!field.value.trim() || field.value.trim() === '/'));
    }

    function stopPending() {
        if (!pending) return false;
        window.clearTimeout(timer);
        pending.abort();
        pending = undefined;
        status.empty();
        update();
        return true;
    }

    function reset() {
        messages.length = 0;
        sentProject = include.checked = false;
        log.empty();
        choices.empty();
        status.empty();
        options.hidden = true;
        field.value = '';
        if (signIn) signIn.hidden = true;
        stopPending();
        update();
    }

    function showReply(answer: string) {
        log.setText(answer);
        results.scrollTop = 0;
    }

    function suggest(target: ProjectData, actions: PipAction[], shared: boolean | 'local', reply?: PipTurn) {
        for (const plan of pipPlan(app, target, actions, shared)) {
            const choice = choices.createEl('button', { type: 'button' });
            choice.textContent = plan.label;
            const apply = async () => {
                if (!current() || host.hidden || applying || pending || !choice.isConnected || choice.disabled) return;
                applying = true;
                choice.disabled = true;
                update();
                try {
                    const result = await plan.apply();
                    if (!current()) return;
                    if (plan.opensView) return close();
                    status.textContent = result;
                    const outcome = '\nGarden update: ' + result;
                    if (reply) reply.text = reply.text.slice(0, Math.max(0, limit - outcome.length)) + outcome.slice(0, limit);
                } catch (error) {
                    if (current()) status.textContent = error instanceof Error ? error.message : 'Could not apply that change.';
                } finally {
                    choice.remove();
                    applying = false;
                    if (current()) update();
                }
            };
            choice.onclick = () => { void apply(); };
        }
    }

    async function send() {
        const text = field.value.trim();
        if (!current() || host.hidden || pending || applying || !text || text.length > limit) return;
        const target = liveProject();
        if (text === '/') return;
        if (project && !target) {
            status.setText('This project is no longer available.');
            return;
        }
        log.empty();
        status.empty();
        choices.empty();
        options.hidden = true;
        if (signIn) signIn.hidden = true;
        const direct = directAction(text);
        const local = !target ? undefined : direct ? { actions: [direct], reply: undefined } : localRequest(text, pipContext(target));
        if (local && target) {
            // Never append a local result, its question, or its confirmation to online turns.
            if (local.reply) {
                showReply(local.reply);
                field.value = '';
            } else {
                suggest(target, local.actions, 'local');
                if (choices.childElementCount !== local.actions.length) {
                    choices.empty();
                    status.setText(direct && direct.text.length > 180 ? 'Use up to 180 characters.'
                        : 'That change is unavailable or already made.');
                } else {
                    field.value = '';
                }
            }
            update();
            return;
        }
        if (!ask) {
            if (signIn) signIn.hidden = false;
            else status.setText('Try “list tasks” or “project status”.');
            return;
        }
        const shared = !!target && include.checked;
        const snapshot = target && scopeOf(target, shared);
        const question: PipTurn = { role: 'user', text };
        const controller = new AbortController();
        pending = controller;
        timer = window.setTimeout(() => {
            stopPending();
            status.setText('Pip took too long to reply. Try again.');
        }, 45000);
        status.setText('Thinking…');
        update();
        try {
            const answer = await ask({
                messages: [...messages, question],
                ...(shared && target ? { project: pipContext(target) } : {}),
            }, controller.signal);
            if (controller.signal.aborted || !current()) return;
            const live = liveProject();
            if (target && (!live || scopeOf(live, shared) !== snapshot)) {
                status.setText('The project changed. Try again with the latest version.');
                return;
            }
            const reply: PipTurn = { role: 'model', text: answer.reply.slice(0, limit) };
            if (live) suggest(live, answer.actions, shared, reply);
            sentProject ||= shared;
            messages.push(question, reply);
            // Four complete turns plus the next question fit in nine messages.
            if (messages.length > 8) messages.splice(0, 2);
            field.value = '';
            status.empty();
            showReply(reply.text);
        } catch (error) {
            if (controller.signal.aborted || !current()) return;

            status.textContent = error instanceof Error && error.name === 'Error' ? error.message
                : 'Pip is offline. Try again later.';
        } finally {
            if (pending === controller) {
                window.clearTimeout(timer);
                pending = undefined;
                update();
            }
        }
    }

    picker.onchange = () => {
        project = app.visibleProjects.find(p => p.id === picker.value);
        identity = project && scopeOf(project, false);
        reset();
        focus();
    };
    clear.onclick = () => { reset(); focus(); };
    include.onchange = () => {
        if (!include.checked && sentProject) reset();
        field.value = '';
        options.hidden = true;
        update();
        focus();
    };
    field.oninput = () => {
        choices.empty();
        status.empty();
        if (signIn) signIn.hidden = true;
        options.hidden = field.value !== '/';
        update();
    };
    host.onkeydown = event => {
        event.stopPropagation();
        if (event.defaultPrevented || isComposing(event) || event.key !== 'Enter' || event.shiftKey
            || event.altKey || event.ctrlKey || event.metaKey || event.target !== field) return;
        event.preventDefault();
        if (!event.repeat) void send();
    };
    button.onclick = () => {
        focus();
        if (!stopPending()) void send();
    };
    update();
    return {
        focus, status, stopPending,
        transcript(text: string) {
            if (!current()) return;
            field.value = text.trim();
            update();
            if (field.value.length > limit) status.setText('Shorten your message to send it.');
            else void send();
        },
        dispose: reset,
    };
}
