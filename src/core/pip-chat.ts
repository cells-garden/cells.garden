import './pip-chat.css';
import './shim';
import type { GardenApp } from './app';
import type { ProjectData } from './model';
import { directAction, pipContext, pipPlan, type PipAction } from './pip-actions';
import type { PipTurn } from './pip-request';
import { privateReady } from './private-garden';

type Controls = {
    play(name: 'listen' | 'recall'): void;
    close(): void;
    hasNote(): boolean;
};
const limit = 1600;

// Action indices refer to the rows at send time. Even a swap of two identically
// titled tasks must invalidate the response. IDs never leave the browser.
function scopeOf(project: ProjectData, shared: boolean) {
    const rows = shared ? [project.minerals, project.stem, project.flowers, project.roots] : [];
    return JSON.stringify([project.id, project.seed, project.name, project.sharedPlantId,
        rows.map(layer => layer.map(row => [row.id, row.content, row.isComplete]))]);
}

/** Keep this dialog's conversation separate from the journal. Only an
 * explicit opt-in adds project titles to the most recent chat turns. */
export function pipChat(parent: HTMLElement, modes: HTMLElement, app: GardenApp, project: ProjectData, controls: Controls) {
    const ask = app.askPip;
    const store = app.store;
    const user = app.account?.userId;
    const projectId = project.id;
    const identity = scopeOf(project, false);
    const host = parent.createDiv('pip-chat');
    const clear = modes.createEl('button', { type: 'button', text: 'Clear chat', cls: 'pip-clear' });
    const intro = host.createEl('p', { text: 'Ask a question or type “add task …”' });
    const log = host.createDiv({ cls: 'pip-chat-log', attr: { role: 'log', 'aria-label': 'Conversation with Pip', tabindex: '0' } });
    const choices = host.createDiv('setting-item-control pip-suggestions');
    const status = host.createDiv({ cls: 'pip-status', attr: { role: 'status' } });
    const composerLabel = 'Message Pip';
    const field = host.createDiv('setting-item-control').createEl('textarea', {
        attr: {
            'aria-label': composerLabel, rows: '2', placeholder: composerLabel + '…', maxlength: String(limit),
            autocomplete: 'off', enterkeyhint: 'send',
        },
    });
    const row = host.createDiv('setting-item-control pip-chat-controls');
    const label = row.createEl('label', { cls: 'pip-check' });
    const include = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: 'Include project' });
    const button = row.createEl('button', { type: 'button', cls: 'mod-cta' });
    const scope = host.createDiv({ cls: 'pip-hint', attr: { role: 'status' } });
    const messages: PipTurn[] = [];
    let pending: AbortController | undefined;
    let timer: number | undefined;
    let sentProject = false;
    let applying = false;
    let failed = false;
    const current = () => host.isConnected && privateReady(app) && store === app.store
        && user === app.account?.userId && ask === app.askPip;
    const liveProject = () => {
        const matches = app.gardenData.filter(p => p.id === projectId);
        if (matches.length === 1 && scopeOf(matches[0], false) === identity) return matches[0];
    };

    function update() {
        const busy = !!pending || applying;
        field.readOnly = !!pending;
        include.disabled = clear.disabled = busy;
        clear.hidden = host.hidden || !messages.length;
        intro.hidden = !!messages.length;
        const explanation = include.checked ? 'Sends the project name and titles of tasks, roots and flowers.'
            + (sentProject ? ' Turn off to clear this chat.' : '') : '';
        if (scope.textContent !== explanation) scope.setText(explanation);
        button.setText(pending ? 'Stop' : failed ? 'Retry' : 'Send');
        button.setAttribute('aria-keyshortcuts', pending ? 'Escape' : 'Enter');
        button.title = pending ? 'Stop (Esc)' : button.textContent + ' (Enter) · New line (Shift + Enter)';
        button.disabled = applying || !field.value.trim();
    }

    function stop() {
        window.clearTimeout(timer);
        pending?.abort();
        pending = undefined;
        status.empty();
        update();
    }

    function reset() {
        messages.length = 0;
        sentProject = false;
        log.empty();
        choices.empty();
        failed = false;
        stop();
    }

    function suggest(target: ProjectData, actions: PipAction[], shared: boolean, reply?: PipTurn) {
        for (const plan of pipPlan(app, target, actions, shared)) {
            const choice = choices.createEl('button', { type: 'button' });
            choice.textContent = plan.label;
            const apply = async () => {
                if (!current() || host.hidden || applying || pending || !choice.isConnected || choice.disabled) return;
                if (plan.opensView && controls.hasNote()) {
                    status.setText('Save your private note first.');
                    return;
                }
                applying = true;
                choice.disabled = true;
                update();
                try {
                    const result = await plan.apply();
                    if (!current()) return;
                    if (plan.opensView) return controls.close();
                    status.textContent = result;
                    const outcome = '\nGarden update: ' + result;
                    if (reply) reply.text = reply.text.slice(0, Math.max(0, limit - outcome.length)) + outcome.slice(0, limit);
                    else field.value = '';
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
        if (!ask || !current() || host.hidden || pending || applying || !text || text.length > limit) return;
        const target = liveProject();
        if (!target) {
            status.setText('This project is no longer available.');
            return;
        }
        const direct = directAction(text);
        if (direct) {
            choices.empty();
            suggest(target, [direct], false);
            status.setText(choices.childElementCount ? 'No chat sent. Tap to confirm.'
                : direct.text.length > 180 ? 'Use up to 180 characters.' : 'That action is unavailable here.');
            return;
        }
        const shared = include.checked;
        const snapshot = scopeOf(target, shared);
        const question: PipTurn = { role: 'user', text };
        const controller = new AbortController();
        pending = controller;
        timer = window.setTimeout(() => {
            failed = true;
            stop();
            status.setText('Pip took too long to reply. Try again.');
        }, 45000);
        choices.empty();
        failed = false;
        status.setText('Thinking…');
        controls.play('listen');
        update();
        try {
            const answer = await ask({
                messages: [...messages, question],
                ...(shared ? { project: pipContext(target) } : {}),
            }, controller.signal);
            if (controller.signal.aborted || !current()) return;
            const live = liveProject();
            if (!live || scopeOf(live, shared) !== snapshot) {
                failed = true;
                status.setText('The project changed. Try again with the latest version.');
                return;
            }
            const reply: PipTurn = { role: 'model', text: answer.reply.slice(0, limit) };
            suggest(live, answer.actions, shared, reply);
            sentProject ||= shared;
            messages.push(question, reply);
            // Four complete turns plus the next question fit in nine messages.
            if (messages.length > 8) messages.splice(0, 2);
            field.value = '';
            status.empty();
            intro.hidden = true;
            log.createDiv({ cls: 'pip-question', attr: { 'aria-label': 'You' } }).textContent = text;
            const response = log.createDiv({ cls: 'pip-answer', attr: { 'aria-label': 'Pip' } });
            response.textContent = reply.text;
            log.scrollTop = response.offsetTop;
            controls.play('recall');
        } catch (error) {
            if (controller.signal.aborted || !current()) return;
            failed = true;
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

    clear.onclick = () => {
        field.value = '';
        include.checked = false;
        reset();
        field.focus();
    };
    include.onchange = () => {
        if (!include.checked && sentProject) {
            reset();
            status.setText('Shared chat cleared.');
        } else update();
    };
    field.oninput = () => {
        failed = false;
        choices.empty();
        status.empty();
        update();
    };
    button.onclick = () => {
        field.focus();
        if (pending) stop();
        else void send();
    };
    return {
        get visible() { return !host.hidden; },
        keydown(event: KeyboardEvent) {
            if (event.shiftKey || event.ctrlKey || event.metaKey) return;
            if (event.key === 'Escape' && pending) {
                event.preventDefault();
                stop();
                field.focus();
            } else if (event.key === 'Enter' && event.target === field) {
                event.preventDefault();
                void send();
            }
        },
        show() {
            host.hidden = false;
            update();
            field.focus();
        },
        hide() {
            host.hidden = true;
            if (pending) stop();
            else update();
        },
        dispose() {
            field.value = '';
            reset();
            host.remove();
            clear.remove();
        },
    };
}
