import './pip-chat.css';
import './shim';
import type { GardenApp } from './app';
import type { LayerName, ProjectData } from './model';
import { directAction, pipContext, pipPlan, unavailableReason, type PipAction } from './pip-actions';
import { PLANT_TYPES } from './assets';
import { localDay } from './dates';
import { ICONS, setIcon } from './icons';
import { boardLink, boardRequest, surpriseIdeas, uniqueTitles, validIdeas, type ProjectIdea } from './pip-board';
import { calendarReply, localRequest } from './pip-commands';
import { controlOption, controlRequest, findPlant, type PipOption } from './pip-controls';
import { examplePrompts, exampleRequest, nextTitle } from './pip-examples';
import { acceptFiles, checkFiles, prepareFiles } from './pip-files';
import { notionPanel, notionRequest } from './pip-notion';
import { announceAssignments, assignmentPlan, assignmentRequest, prepareAssignments, taskOwner } from './pip-assign';
import { fillPlant, operation, plantOperation, requestList, resolvePlant } from './pip-operations';
import type { PipSource, PipTurn } from './pip-request';
import { linkOnly, quickAnswer, webQuery } from './pip-tools';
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
    const label = options.createEl('label', { attr: { title: 'Share this project with Pip for edits' } });
    const include = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: 'Include project' });
    label.hidden = !ask || !project;
    const examples = options.createEl('button', { type: 'button', text: 'Examples' });
    const notion = ask?.notion ? options.createEl('button', { type: 'button', text: 'Notion' }) : undefined;
    const webSearch = ask ? options.createEl('button', { type: 'button', text: 'Search the web' }) : undefined;
    const clear = options.createEl('button', { type: 'button', text: 'Clear chat' });
    const files: File[] = [];
    const tray = host.createDiv('pip-files');
    const composer = host.createEl('form', { cls: 'pip-chat-input' });
    const attach = composer.createEl('button', {
        type: 'button', text: '+', attr: { 'aria-label': 'Attach files', title: 'Up to 12 files · 40 megabytes total' },
    });
    attach.hidden = !ask;
    const upload = composer.createEl('input', { type: 'file', attr: { accept: acceptFiles, multiple: '', hidden: '' } });
    let picking = false;
    const composerLabel = 'Message Pip';
    const field = composer.createEl('textarea', {
        attr: {
            'aria-label': composerLabel, rows: '1', maxlength: String(limit),
            autocomplete: 'off', enterkeyhint: 'send', title: 'Enter to send · / for options',
        },
    });
    const more = composer.createEl('button', {
        cls: 'pip-more', type: 'button', attr: { 'aria-label': 'Pip options', title: 'Pip options', 'aria-keyshortcuts': '/' },
    });
    setIcon(more, ICONS.dots);
    const button = composer.createEl('button', { type: 'submit' });
    const messages: PipTurn[] = [];
    let pending: AbortController | undefined;
    let flight: AbortController | undefined;
    let timer: number | undefined;
    let sentProject = false;
    let applying = false;
    let processing = false;
    let cancelled = false;
    let workingMessage = '';
    let planned: string[] = [];
    let remaining: string[] = [];
    const queue: { text: string; projectId?: string; include: boolean }[] = [];
    const activity = app.pipActivity;
    let dismissNotion: (() => void) | undefined;
    const current = () => host.isConnected && privateReady(app) && store === app.store
        && user === app.account?.userId && ask === app.askPip;
    const liveProject = () => {
        const matches = app.gardenData.filter(p => p.id === project?.id);
        if (matches.length === 1 && scopeOf(matches[0], false) === identity) return matches[0];
    };
    const focus = () => field.focus({ preventScroll: true });

    function update() {
        if (!current()) return;
        const busy = !!pending || applying;
        log.hidden = choices.hidden = status.hidden = !options.hidden;
        clear.hidden = !messages.length && !log.textContent && !status.textContent && !choices.childElementCount && !queue.length;
        host.setAttribute('aria-busy', String(busy));
        field.readOnly = busy;
        include.disabled = clear.disabled = picker.disabled = attach.disabled = busy;
        examples.disabled = busy || files.length > 0;
        if (notion) notion.disabled = examples.disabled;
        if (webSearch) webSearch.disabled = examples.disabled;
        for (const remove of tray.querySelectorAll('button')) remove.disabled = busy;
        field.setCssStyles({ height: 'auto' });
        if (field.value) field.setCssStyles({ height: field.scrollHeight + 2 + 'px' });
        field.placeholder = include.checked ? 'With ' + (project?.name || project?.seed) : 'Ask Pip';
        const stopping = !!pending || !!flight;
        const draft = field.value.trim();
        more.hidden = busy || stopping || files.length > 0 || (draft !== '' && draft !== '/');
        more.setAttribute('aria-expanded', String(!options.hidden));
        button.hidden = !more.hidden;
        button.setText(stopping ? '■' : '↑');
        button.setAttribute('aria-label', stopping ? 'Stop' : 'Send');
        button.setAttribute('aria-keyshortcuts', stopping ? 'Escape' : 'Enter');
        button.disabled = !stopping && (applying || (!draft && !files.length) || draft === '/');
        const review = Array.from(choices.querySelectorAll<HTMLElement>('[data-pip-task]:not(:disabled)'), item => item.dataset.pipTask!);
        const hasDraft = !processing && !busy && !review.length && queue.length && (field.value.trim() || files.length || composer.hidden);
        activity.update({
            message: workingMessage,
            status: status.textContent || (hasDraft ? 'Finish your draft to continue.' : ''),
            hasReply: !!log.textContent || !!choices.childElementCount,
            queued: queue.map(item => item.text),
            planned: [...planned, ...remaining, ...review],
        });
        queueMicrotask(drainQueue);
    }

    function drainQueue() {
        if (!queue.length || !current() || processing || pending || applying || flight || composer.hidden
            || choices.querySelector('[data-pip-task]') || field.value.trim() || files.length) return;
        const next = queue.shift()!;
        const target = next.projectId ? app.visibleProjects.find(p => p.id === next.projectId) : undefined;
        if (next.projectId && !target) {
            queue.length = 0;
            status.setText('The queued project is no longer available. Queue cleared.');
            update();
            return;
        }
        if (target && project?.id !== target.id) select(target);
        else if (!target && project) {
            project = identity = undefined;
            label.hidden = true;
            picker.value = '';
            reset();
        }
        include.checked = next.include;
        field.value = next.text;
        void send();
    }

    activity.enqueue = text => {
        if (!current() || !text.trim() || text.length > limit || queue.length >= 20) return false;
        queue.push({ text: text.trim(), projectId: project?.id, include: include.checked });
        update();
        return true;
    };
    activity.remove = index => {
        queue.splice(index, 1);
        update();
    };
    activity.stop = () => { cancelWork(); };

    function cancelWork() {
        const busy = processing || !!pending || applying || !!flight || queue.length > 0;
        cancelled = true;
        queue.length = 0;
        planned = [];
        remaining = [];
        stopPending();
        if (busy) status.setText('Stopped. Queued messages cleared.');
        update();
        return busy;
    }

    function showFiles() {
        tray.empty();
        files.forEach((file, index) => {
            const remove = tray.createEl('button', { type: 'button', attr: { 'aria-label': 'Remove ' + file.name } });
            remove.createSpan({ text: file.name });
            remove.createSpan({ text: '×' });
            remove.onclick = () => {
                files.splice(index, 1);
                status.empty();
                showFiles();
                update();
                focus();
            };
        });
    }

    function addFiles(selected: FileList) {
        if (!ask || !current() || applying || pending || !selected.length) return;
        closeOptions();
        const problem = checkFiles([...files, ...selected]);
        if (problem) return status.setText(problem);
        files.push(...selected);
        choices.empty();
        status.empty();
        showFiles();
        update();
        focus();
    }

    attach.onclick = () => {
        picking = true;
        upload.click();
    };
    upload.oncancel = () => { picking = false; };
    upload.onchange = () => {
        picking = false;
        if (upload.files) addFiles(upload.files);
        upload.value = '';
    };
    field.onpaste = event => {
        if (!ask || !event.clipboardData?.files.length) return;
        event.preventDefault();
        addFiles(event.clipboardData.files);
    };
    host.ondragover = event => {
        if (ask && event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    host.ondrop = event => {
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        addFiles(event.dataTransfer.files);
    };

    function stopPending() {
        if (flight) {
            flight.abort();
            return true;
        }
        if (!pending) return false;
        window.clearTimeout(timer);
        pending.abort();
        pending = undefined;
        status.empty();
        update();
        return true;
    }

    function reset() {
        dismissNotion?.();
        dismissNotion = undefined;
        composer.hidden = false;
        messages.length = 0;
        files.length = 0;
        tray.empty();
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

    function openNotion(notice?: string) {
        if (!ask?.notion || pending || applying || !current()) return;
        reset();
        composer.hidden = true;
        dismissNotion = notionPanel(results, ask.notion, () => { reset(); focus(); }, notice);
    }

    function showReply(answer: string, sources?: PipSource[]) {
        if (!sources?.length) log.setText(answer);
        else {
            log.empty();
            let from = 0;
            for (const source of sources.sort((a, b) => a.start - b.start)) {
                let url: URL;
                try { url = new URL(source.url); } catch { continue; }
                if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
                const start = Math.min(answer.length, Math.max(from, source.start));
                const end = Math.min(answer.length, Math.max(start, source.end));
                const token = answer.slice(start, end);
                const marker = /https?:\/\/|^\(?\[.+\]|^【|^\uE200/.test(token);
                log.append(answer.slice(from, marker ? start : end), ' ');
                log.createEl('a', {
                    text: source.title === 'Notion' && /(^|\.)notion\.(com|so)$/.test(url.hostname) ? 'Open in Notion' : url.hostname.replace(/^www\./, ''),
                    attr: { href: url.href, title: source.title, target: '_blank', rel: 'noopener noreferrer' },
                });
                from = end;
            }
            log.append(answer.slice(from));
        }
        results.scrollTop = 0;
    }

    async function visit(title: string, id?: string, seed?: string) {
        const controller = new AbortController();
        flight = controller;
        field.blur();
        host.addClass('is-flying');
        status.setText((id ? 'Flying to ' : 'Planting ') + title + '…');
        update();
        try {
            const arrived = await app.view?.flyPip(id, controller.signal, seed);
            if (!current()) return false;
            if (controller.signal.aborted || arrived === false) {
                status.setText(controller.signal.aborted ? 'Cancelled.' : 'The garden changed. Try again.');
                return false;
            }
            status.empty();
            return true;
        } finally {
            flight = undefined;
            host.removeClass('is-flying');
            update();
        }
    }

    function select(p: ProjectData) {
        project = p;
        identity = scopeOf(p, false);
        picker.value = p.id;
        label.hidden = !ask;
        reset();
    }

    function refreshSelection() {
        const projects = app.visibleProjects;
        picker.empty();
        for (const p of projects) picker.createEl('option', { text: p.seed || p.name, attr: { value: p.id } });
        picker.hidden = projects.length < 2;
        const selected = projects.find(p => p.id === project?.id) ?? projects[0];
        if (selected) select(selected);
        else {
            project = identity = undefined;
            label.hidden = true;
            reset();
        }
    }

    async function run(plans: Pick<PipOption, 'apply' | 'label' | 'items'>[], target?: ProjectData) {
        applying = true;
        field.value = '';
        planned = plans.flatMap(plan => plan.items ?? [plan.label]);
        update();
        let done = 0;
        try {
            if (target && !await visit(target.seed || target.name, target.id)) return false;
            let result = '';
            for (const plan of plans) {
                if (!current() || cancelled) return false;
                status.setText(plan.label);
                update();
                result = await plan.apply();
                done++;
                planned.splice(0, plan.items?.length ?? 1);
                update();
            }
            if (!current()) return false;
            if (!liveProject() || picker.options.length !== app.visibleProjects.length) refreshSelection();
            status.setText(done === 1 ? result : done + ' changes made.');
            return true;
        } catch (error) {
            if (current()) status.setText((done ? done + ' done. ' : '') + (error instanceof Error ? error.message : 'Could not apply that change.'));
            return false;
        } finally {
            applying = false;
            planned = [];
            if (current()) update();
        }
    }

    function offer(option: PipOption, target?: ProjectData, reply?: PipTurn) {
        const choice = choices.createEl('button', { type: 'button', text: option.label });
        choice.dataset.pipTask = 'Review: ' + (option.items?.join('; ') || option.label);
        if (option.items) choice.createEl('small', { text: option.items.join('\n') });
        if (option.swatch?.length) {
            const stops = option.swatch;
            const swatch = choice.createSpan('pip-swatch');
            swatch.style.background = stops.length === 1 ? stops[0] : 'linear-gradient(to right,' + stops.join(',') + ')';
        }
        choice.onclick = async () => {
            if (!current() || host.hidden || applying || pending || !choice.isConnected || choice.disabled) return;
            applying = true;
            cancelled = false;
            workingMessage = option.label;
            choice.disabled = true;
            update();
            try {
                if (target && !await visit(target.seed || target.name, target.id)) return;
                if (!current()) return;
                const result = await option.apply();
                if (!current()) return;
                if (option.opensView) return close();
                if (target && target.id === project?.id && !liveProject()) {
                    const renamed = app.visibleProjects.find(p => p.id === target.id);
                    if (renamed) {
                        const item = Array.from(picker.options).find(o => o.value === target.id);
                        if (item) item.text = renamed.seed;
                        select(renamed);
                    }
                }
                status.textContent = result;
                if (reply) {
                    const outcome = '\nGarden update: ' + result;
                    reply.text = reply.text.slice(0, Math.max(0, limit - outcome.length)) + outcome.slice(0, limit);
                }
            } catch (error) {
                if (current()) status.textContent = error instanceof Error ? error.message : 'Could not apply that change.';
            } finally {
                choice.remove();
                applying = false;
                workingMessage = '';
                if (current()) update();
            }
        };
    }

    function suggest(target: ProjectData | undefined, actions: PipAction[], shared: boolean | 'local', reply?: PipTurn) {
        const plans = target ? pipPlan(app, target, actions, shared, true) : [];
        for (const plan of plans) offer(plan, target, reply);
        for (const action of actions) {
            if (!action || action.index !== 0 || typeof action.text !== 'string') continue;
            if (action.kind === 'press_plant' || action.kind === 'visit_plant') {
                const matches = action.text ? findPlant(app.visibleProjects, action.text) : target ? [target] : [];
                if (matches.length !== 1) {
                    if (!reply) status.setText(matches.length ? 'Several plants match that name.' : 'No matching plant.');
                    continue;
                }
                const p = matches[0];
                if (action.kind === 'press_plant') {
                    const [press] = pipPlan(app, p, [{ kind: 'press_flower', index: 0, text: '' }], 'local');
                    if (press) offer(press, p);
                } else {
                    offer({ label: 'Fly to ' + p.seed, apply: async () => {
                        if (!app.visibleProjects.includes(p)) throw new Error('The plant changed.');
                        select(p);
                        await app.view?.showPipProject(p.id);
                        return p.seed;
                    } }, p);
                }
            } else {
                const option = controlOption(app, action, current);
                if (option) offer(option, undefined, reply);
            }
        }
        return plans[0]?.items?.length ?? plans.length;
    }

    function prompts(values: string[]) {
        for (const value of values) {
            const button = choices.createEl('button', { type: 'button', cls: 'pip-prompt', text: value });
            button.onclick = () => {
                if (!current() || pending || applying || !button.isConnected) return;
                field.value = value;
                void send(true);
            };
        }
    }

    async function copyBoard() {
        const link = boardLink(new URL(location.href));
        field.value = '';
        update();
        if (!link) return status.setText('Open a synced board first.');
        applying = true;
        update();
        try {
            // Call immediately, while the tap or Enter still grants clipboard access.
            await navigator.clipboard.writeText(link);
            if (current()) status.setText('Copied.');
        } catch {
            if (current()) {
                field.value = link;
                focus();
                field.select();
                status.setText('Copy the selected link.');
            }
        } finally {
            applying = false;
            if (current()) update();
        }
    }

    function preview(ideas: ProjectIdea[], options: {
        reply?: PipTurn; direct?: boolean; placeholders?: boolean; tall?: boolean; sources?: PipSource[]; localTasks?: boolean;
    } = {}) {
        const { reply, direct, placeholders, sources } = options;
        const sourceLinks = sources?.length ? [...new Set(sources.map(s => s.url))].join('\n') : undefined;
        const available = () => uniqueTitles(ideas, app.gardenData.map(p => p.seed || p.name));
        if (!available()) return status.setText('That name is already in use.');
        field.value = '';
        const count = ideas.length;
        const caption = count === 1 ? 'Plant project' : 'Plant ' + count + ' projects';
        for (const { title, task, minerals } of ideas) {
            if (!task && !minerals) showReply(title);
            else {
                const details = choices.createEl('details');
                details.createEl('summary', { text: title });
                details.createDiv({ text: minerals?.join('\n') ?? task });
            }
        }
        const plant = choices.createEl('button', { type: 'button', text: caption });
        plant.dataset.pipTask = 'Review: ' + ideas.map(idea => 'Plant ' + idea.title).join('; ');
        if (store.key.includes('/garden/')) plant.setText(caption + ' · Shared garden');
        const create = async () => {
            if (!current() || !plant.isConnected || applying || pending || host.hidden || app.requirePlantSignIn?.()) return;
            if (!available()) {
                choices.empty();
                return status.setText('That name is already in use.');
            }
            applying = true;
            plant.disabled = true;
            planned = ideas.map(idea => 'Plant ' + idea.title);
            update();
            try {
                const batch = ideas.map(({ title, task, minerals, method }) => {
                    const plantType = PLANT_TYPES[Math.floor(Math.random() * PLANT_TYPES.length)];
                    const note = [method?.map((s, i) => i + 1 + '. ' + s).join('\n'), sourceLinks].filter(Boolean).join('\n\n');
                    const tasks = minerals ?? (task ? [task] : placeholders ? ['My first step'] : []);
                    const cell = (layer: LayerName, content: string, note?: string) => [{
                        id: 'item_' + crypto.randomUUID(), content, isComplete: false,
                        ...(note ? { note } : {}),
                        imagePath: app.assetManager.assignRandomImage(layer, plantType) || undefined,
                    }];
                    return {
                        id: 'proj_' + crypto.randomUUID(), name: title, seed: title, order: 0, plantType,
                        hue: Math.floor(Math.random() * 360), standby: false,
                        seedImagePath: app.assetManager.assignRandomImage('seeds') || undefined,
                        roots: placeholders ? cell('roots', 'Why this matters') : [],
                        minerals: tasks.flatMap((step, i) => cell('minerals', step, i === 0 ? note : undefined)),
                        stem: placeholders ? cell('stem', 'A step I’ve finished') : [],
                        flowers: placeholders ? cell('flowers', 'A result to remember') : [],
                    };
                });
                const first = batch[0];
                if (options.tall) fillPlant(app, first);
                if (!await visit(first.seed, undefined, first.seedImagePath)) return;
                if (!current()) return;
                await Promise.all(batch.map(async (p, i) => {
                    const names = p.minerals.map(item => {
                        const owner = options.localTasks ? taskOwner(item.content) : undefined;
                        if (owner) item.content = owner.title;
                        return owner?.person;
                    });
                    await prepareAssignments(app, p, p.minerals, names, !!sources?.length || !!ideas[i].method || !!placeholders);
                }));
                if (!current() || app.requirePlantSignIn?.()) return;
                if (!available()) return status.setText('That name is already in use.');
                const saved = await app.addProjects(batch);
                if (!current()) return;
                if (saved) for (const p of batch) announceAssignments(app, p, p.minerals);
                const planted = app.gardenData.find(p => p.id === first.id);
                if (!planted) return status.setText('The garden changed. Check the board before retrying.');
                for (const p of batch) picker.createEl('option', { text: p.seed, attr: { value: p.id } });
                picker.hidden = picker.options.length < 2;
                if (!project || count === 1) select(planted);
                void app.view?.showPipProject(first.id);
                const result = saved ? (count === 1 ? 'Planted “' + first.seed + '”.' : count + ' planted.') : 'Planted here. Check sync.';
                if (reply) reply.text = (reply.text + '\nGarden update: ' + result).slice(0, limit);
                status.empty();
                status.createSpan({ text: result });
                if (sources?.length) showReply(ideas[0].method ? 'Recipe from' : 'From', sources);
                if (ideas[0].method) {
                    const details = status.createEl('details');
                    details.createEl('summary', { text: 'Method' });
                    const list = details.createEl('ol');
                    for (const step of ideas[0].method) list.createEl('li', { text: step });
                }
                return saved;
            } catch (error) {
                if (current()) status.setText(error instanceof Error && /assign|access|full name/.test(error.message) ? error.message : 'Check the board before retrying.');
            } finally {
                applying = false;
                planned = [];
                choices.empty();
                if (!sources?.length) log.empty();
                if (current()) update();
            }
        };
        plant.onclick = create;
        if (direct && (placeholders || options.tall || ideas[0].minerals || !store.key.includes('/garden/'))) return create();
        results.scrollTop = 0;
        update();
    }

    async function send(suggested = false) {
        if (!current() || processing || pending || applying) return;
        processing = true;
        cancelled = false;
        workingMessage = field.value.trim() || 'Attached files';
        update();
        try {
            return await sendNow(suggested);
        } finally {
            processing = false;
            workingMessage = '';
            planned = [];
            remaining = [];
            if (current()) update();
        }
    }

    async function sendNow(suggested = false) {
        if (!current() || host.hidden || pending || applying || field.value.length > limit) return;
        const text = field.value.trim();
        if (ask?.notion && !files.length && notionRequest(text)) {
            if (/^(?:\/?notion|(?:connect|manage|link|disconnect|set up) (?:my )?notion(?: database)?)$/i.test(text)) return openNotion();
            if (suggested) return;
            const controller = new AbortController();
            pending = controller;
            options.hidden = true;
            choices.empty();
            log.empty();
            status.setText('Checking Notion…');
            update();
            timer = window.setTimeout(() => { stopPending(); status.setText('Check Notion before retrying.'); }, 65000);
            try {
                const reply = await ask({ messages: [{ role: 'user', text }], notionDate: localDay() }, controller.signal);
                if (controller.signal.aborted || !current()) return;
                field.value = '';
                status.empty();
                showReply(reply.reply, reply.sources);
                if (reply.reply.includes('/notion')) choices.createEl('button', { type: 'button', text: 'Notion' }).onclick = () => openNotion();
            } catch (error) {
                if (current() && !controller.signal.aborted) status.setText(error instanceof Error ? error.message : 'Check Notion before retrying.');
            } finally {
                if (pending === controller) {
                    window.clearTimeout(timer);
                    pending = undefined;
                    update();
                }
            }
            return;
        }
        const list = !suggested && !files.length && !linkOnly(field.value) && requestList(field.value);
        if (!list) return dispatch(suggested, false);
        let done = 0;
        for (const command of list) {
            if (!current() || host.hidden || cancelled) return;
            workingMessage = command;
            remaining = list.slice(done + 1);
            update();
            field.value = command;
            if (!await dispatch(false, true)) {
                if (current() && done) status.prepend(done + ' of ' + list.length + ' done. ');
                return;
            }
            done++;
        }
        if (current() && done > 1) status.prepend(done + ' done. ');
    }

    async function dispatch(suggested: boolean, series: boolean) {
        const attached = files.length > 0;
        const text = field.value.trim() || (attached ? 'Summarize the attached files.' : '');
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
        const example = exampleRequest(text, attached);
        if (example === 'examples') {
            field.value = '';
            prompts(examplePrompts);
            results.scrollTop = 0;
            update();
            return;
        }
        const titles = () => app.gardenData.map(p => p.seed || p.name);
        const assignment = !attached && !suggested && assignmentRequest(text);
        if (assignment) {
            if (!target) return status.setText('Open a project with tasks first.');
            if (!app.account && app.signInForPip) { close(); app.signInForPip(); return; }
            try {
                return run([assignmentPlan(app, target, assignment)], target);
            } catch (error) {
                return status.setText(error instanceof Error ? error.message : 'Could not assign that task.');
            }
        }
        const command = !attached && !suggested && operation(text);
        if (command) {
            if (app.requirePlantSignIn?.()) return close();
            try {
                if (command.kind === 'grow' && (command.create || !target)) {
                    const title = nextTitle(command.create && command.plant || 'New project', titles());
                    if (title.length > 80) return status.setText('Use a shorter plant name.');
                    return preview([{ title }], { direct: true, tall: true });
                }
                if (command.kind === 'grow' || command.kind === 'remove') {
                    const plan = plantOperation(app, command, target);
                    return run([{ ...plan, label: text }], plan.target);
                }
                const manage = app.pipTools?.manage;
                if (!manage || !app.account) return status.setText('Open a synced garden first.');
                const plant = command.kind === 'move' && !command.from ? resolvePlant(app.gardenData, command.plant, target) : undefined;
                if (command.kind === 'move' && plant) command.plant = plant.seed || plant.name;
                return run([{ label: text, apply: () => manage(command, current) }], plant);
            } catch (e) {
                return status.setText(e instanceof Error ? e.message : 'Could not apply that change.');
            }
        }
        if (typeof example === 'object') {
            if (app.requirePlantSignIn?.()) return close();
            return preview([{ ...example, title: nextTitle(example.title, titles()) }], { direct: true });
        }
        const recipe = example === 'recipe';
        const instant = !attached && (calendarReply(text, app.visibleProjects) || quickAnswer(text));
        if (instant) {
            showReply(instant);
            field.value = '';
            update();
            return;
        }
        if (/^(?:\/web|search the web|use the internet|bruk nettet|søk på nettet)$/i.test(text)) return status.setText('Type a search after /web.');
        if (attached && /^(?:\/web|search the web|bruk nettet|søk på nettet)\s/i.test(text)) return status.setText('Remove attachments to search the web.');
        const web = !attached && !suggested && webQuery(text);
        const page = !!web && linkOnly(text);
        const controls = !attached && !web && controlRequest(text);
        if (controls) {
            if (controls.some(a => a.kind === 'create_garden' || a.kind === 'switch_garden') && !app.account) {
                if (app.signInForPip) app.signInForPip();
                else app.requirePlantSignIn?.();
                return close();
            }
            if (series && controls.length === 1 && (controls[0].kind.startsWith('set_') || controls[0].kind === 'create_garden')) {
                const plan = controlOption(app, controls[0], current, true);
                if (plan) return run([plan]);
            }
            suggest(target, controls, 'local');
            if (choices.childElementCount || status.textContent) {
                field.value = '';
                update();
                return;
            }
            if (!ask) return status.setText('That option isn’t available here.');
        }
        const direct = !attached && !web && directAction(text);
        const parsed = recipe || page ? { kind: 'generate', count: 1 } as const : direct || web ? undefined : boardRequest(text);
        const board = !attached || parsed?.kind === 'generate' ? parsed : undefined;
        if (board?.kind === 'copy') return copyBoard();
        if (board?.kind === 'visit') {
            const matches = findPlant(app.visibleProjects, board.title);
            if (matches.length !== 1) return status.setText(matches.length ? 'Several plants have that name.' : 'No visible project called “' + board.title + '”.');
            const p = matches[0];
            applying = true;
            try {
                if (await visit(p.seed, p.id) && app.visibleProjects.includes(p)) {
                    select(p);
                    await app.view?.showPipProject(p.id);
                    if (current()) showReply(localRequest('status', pipContext(p))?.reply ?? p.seed);
                }
            } finally {
                applying = false;
                update();
            }
            return;
        }
        if (board?.kind === 'list' || board?.kind === 'summary' || board?.kind === 'help') {
            const rows = app.visibleProjects.map(p => board.kind === 'summary'
                ? localRequest('status', pipContext(p))?.reply : p.seed || p.name);
            showReply(board.kind === 'help'
                ? 'Try “Split the tasks” or /web followed by a search.' + (notion ? ' Connect a database with /notion.' : '')
                : rows.join('\n') || 'No projects.');
            if (board.kind === 'help') prompts(['Show examples', 'Make a plant']);
            field.value = '';
            update();
            return;
        }
        if (board && app.requirePlantSignIn?.()) return close();
        if (board?.kind === 'named' || board?.kind === 'new') {
            const title = board.kind === 'named' ? board.title : nextTitle('New project', titles());
            const task = board.kind === 'named' ? board.task ?? '' : '';
            if (!title || title.length > 80 || task.length > 180 || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(title + task)) return status.setText('Use a short, single-line title and task.');
            return preview([{ title, task }], { direct: !suggested || board.kind === 'new', placeholders: board.kind === 'new', localTasks: !suggested });
        }
        const count = board?.kind === 'generate' ? board.count
            : attached && (parsed?.kind === 'named' || parsed?.kind === 'new') ? 1 : undefined;
        if (count !== undefined && (count < 1 || count > 10)) return status.setText('Choose 1–10 projects.');
        if (!target && !attached && !web && !suggested && !recipe) {
            const tasks = direct && direct.kind === 'add_task' ? [direct] : localRequest(text, { name: '', tasks: [], roots: [], flowers: [], finished: [] })?.actions;
            if (tasks?.length && tasks.every(a => a.kind === 'add_task')) {
                if (app.requirePlantSignIn?.()) return close();
                return preview([{ title: nextTitle('New project', titles()), minerals: tasks.map(a => a.text) }], { direct: true, localTasks: true });
            }
        }
        const local = attached || web || recipe || !target ? undefined : direct ? { actions: [direct], reply: undefined } : localRequest(text, pipContext(target));
        if (local && target) {
            // Never append a local result, its question, or its confirmation to online turns.
            if (local.reply) {
                showReply(local.reply);
                field.value = '';
            } else if (!suggested && (series || local.actions.length > 1 || local.actions.some(a => a.kind === 'add_task' && taskOwner(a.text)))
                && local.actions.every(a => a.kind !== 'press_flower')) {
                const plans = pipPlan(app, target, local.actions, 'local', true);
                if (!plans.length) return status.setText(unavailableReason(target, local.actions[0]));
                return run(plans, target);
            } else {
                if (suggest(target, local.actions, 'local') !== local.actions.length) {
                    choices.empty();
                    status.setText(unavailableReason(target, local.actions[0]));
                } else {
                    field.value = '';
                }
            }
            update();
            return;
        }
        if (!ask) {
            if (signIn) signIn.hidden = false;
            if (target) status.setText('Try “list tasks” offline.');
            else if (!signIn) status.setText('Open a project first.');
            return;
        }
        const shared = !web && !!target && include.checked;
        const snapshot = target && scopeOf(target, shared);
        const question: PipTurn = { role: 'user', text };
        const controller = new AbortController();
        pending = controller;
        if (web) status.setText('Searching the web…');
        timer = window.setTimeout(() => {
            stopPending();
            status.setText('No reply yet. Try again.');
        }, attached ? 240000 : 65000);
        update();
        try {
            const attachments = attached ? await prepareFiles(files, controller.signal) : undefined;
            if (controller.signal.aborted || !current()) return;
            const answer = await ask(web ? {
                web: true, messages: [{ role: 'user', text: web }],
                ...(recipe ? { recipe: true, projectCount: 1 } : page ? { page: true, projectCount: 1 } : {}),
            } : {
                messages: [...messages, question],
                ...(attachments ? { attachments } : {}),
                ...(count ? { projectCount: count } : {}),
                ...(recipe ? { recipe: true } : {}),
                ...(shared && target ? { project: pipContext(target) } : {}),
            }, controller.signal, text => {
                if (pending === controller && current()) { status.setText(text); update(); }
            });
            if (controller.signal.aborted || !current()) return;
            const live = liveProject();
            if (target && (!live || scopeOf(live, shared) !== snapshot)) {
                status.setText('The project changed. Try again.');
                return;
            }
            const reply: PipTurn = { role: 'model', text: answer.reply.slice(0, limit) };
            sentProject ||= shared;
            messages.push(question, reply);
            // Four complete turns plus the next question fit in nine messages.
            if (messages.length > 8) messages.splice(0, 2);
            files.length = 0;
            tray.empty();
            field.value = '';
            status.empty();
            if (web && (!count || !answer.projects || !answer.sources?.length)) {
                showReply(answer.reply, answer.sources);
            } else if (count) {
                if (!validIdeas(answer.projects, count, recipe ? 'recipe' : page ? 'page' : undefined)) return status.setText('Try a different brief.');
                const auto = count === 1 && !attached && !suggested;
                if (auto) {
                    window.clearTimeout(timer);
                    pending = undefined;
                }
                return await preview(answer.projects.map(p => ({
                    title: recipe || page ? nextTitle(p.title.trim(), titles()) : p.title.trim(), task: p.task?.trim(),
                    minerals: p.minerals?.map(step => step.trim()), method: p.method?.map(step => step.trim()),
                })), { reply, direct: auto, sources: answer.sources });
            } else {
                const work = live && !attached && !suggested && (series || answer.actions.length > 1)
                    && /^(?:please )?(?:add|create|make|plan|organize|complete|highlight|prioritize|set|legg til|lag|planlegg|fullfør)\b/i.test(text)
                    && answer.actions.every(a => ['add_task', 'add_root', 'add_flower', 'complete_task', 'prioritize_task',
                        'highlight_task', 'reopen_task', 'rename_task', 'add_tag', 'set_description'].includes(a?.kind));
                if (live && work) {
                    const plans = pipPlan(app, live, answer.actions, shared, true);
                    if (plans.length && (plans[0].items?.length ?? plans.length) === answer.actions.length) {
                        window.clearTimeout(timer);
                        pending = undefined;
                        return await run(plans, live);
                    }
                }
                const idea = answer.actions.find(a => a?.kind === 'create_project' && a.index === 0 && typeof a.text === 'string');
                if (idea && idea.text.trim() && idea.text.length <= 80 && !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(idea.text)) {
                    return preview([{ title: idea.text.trim(), task: '' }], { reply, placeholders: true });
                }
                showReply(reply.text);
                suggest(live, answer.actions, shared, reply);
                if (!choices.childElementCount && answer.choices) prompts(answer.choices);
            }
        } catch (error) {
            if (controller.signal.aborted || !current()) return;

            if (!attached && count && error instanceof Error && (error instanceof TypeError || /offline|out of credits/i.test(error.message))) {
                const ideas = surpriseIdeas(text, count, app.gardenData.map(p => p.seed || p.name));
                if (ideas) return preview(ideas);
            }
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
    clear.onclick = () => { queue.length = 0; reset(); focus(); };
    if (notion) notion.onclick = () => openNotion();
    examples.onclick = () => {
        field.value = 'Show examples';
        void send();
    };
    if (webSearch) webSearch.onclick = () => {
        options.hidden = true;
        field.value = '/web ';
        update();
        focus();
    };
    include.onchange = () => {
        if (!include.checked && sentProject) reset();
        field.value = '';
        options.hidden = true;
        update();
        focus();
    };
    function closeOptions() {
        if (options.hidden) return false;
        if (field.value.trim() === '/') field.value = '';
        options.hidden = true;
        update();
        focus();
        return true;
    }
    more.onclick = event => {
        if (closeOptions()) return;
        options.hidden = false;
        results.scrollTop = 0;
        update();
        if (!event.detail) {
            const first = !picker.hidden ? picker : !label.hidden ? include : examples;
            first.focus();
        }
    };
    field.oninput = () => {
        options.hidden = field.value !== '/';
        if (options.hidden && field.value) {
            choices.empty();
            status.empty();
            if (signIn) signIn.hidden = true;
        }
        update();
    };
    host.onkeydown = event => {
        event.stopPropagation();
        if (event.defaultPrevented || isComposing(event) || event.key !== 'Enter' || event.shiftKey
            || event.altKey || event.ctrlKey || event.metaKey || event.target !== field) return;
        event.preventDefault();
        if (!event.repeat && !pending && !flight && !processing && !button.disabled && !button.hidden) composer.requestSubmit();
    };
    composer.onsubmit = event => {
        event.preventDefault();
        if (pending || flight || processing) { cancelWork(); return; }
        focus();
        void send();
    };
    update();
    return {
        focus, status, stopPending: cancelWork, openNotion, closeOptions, pickingFiles: () => picking,
        transcript(text: string) {
            if (!current()) return;
            field.value = text.trim();
            update();
            if (field.value.length > limit) status.setText('Shorten your message to send it.');
            else void send();
        },
        dispose: () => { queue.length = 0; reset(); activity.clear(); },
    };
}
