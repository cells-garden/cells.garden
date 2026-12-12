type Command = { action: 'status' | 'disconnect' } | { action: 'authorize'; path: string }
    | { action: 'lookup'; link: string } | { action: 'select'; source: string };
type Result = { url?: string; connected?: boolean; name?: string; sources?: { source: string; name: string }[] };
export type NotionConnection = (command: Command, signal: AbortSignal) => Promise<Result>;

export function notionRequest(text: string) {
    return !/^(?:\/web|search the web|web search|search online)\b/i.test(text.trim())
        && /\bnotion\b/i.test(text.replace(/https?:\/\/\S+/gi, ''));
}

export function notionPanel(host: HTMLElement, connection: NotionConnection, onClose: () => void, notice?: string) {
    const controller = new AbortController();
    const panel = host.createDiv({ cls: 'pip-notion', attr: { 'aria-label': 'Notion connection' } });
    const heading = panel.createDiv('pip-notion-heading');
    heading.createEl('strong', { text: 'Notion' });
    const done = heading.createEl('button', { type: 'button', text: 'Done' });
    done.onclick = onClose;
    const body = panel.createDiv('pip-notion-body');
    const status = panel.createDiv({ cls: 'pip-status', attr: { role: 'status' } });
    const createButton = (text: string, command: () => Command) => {
        const button = body.createEl('button', { text, type: 'button' });
        button.onclick = () => void run(command());
        return button;
    };
    const live = () => panel.isConnected && !controller.signal.aborted;

    function show(result: Result) {
        body.empty();
        if (!result.connected) {
            body.createEl('p', { text: 'Pip reads the database you choose and edits rows when you ask.' });
            createButton('Connect Notion', () => ({ action: 'authorize', path: location.pathname })).addClass('is-primary');
            body.createEl('small', { text: 'Sign in to your workspace, then pick one database. This works across your gardens and devices.' });
            return;
        }
        if (result.sources?.length) {
            body.createEl('p', { text: 'Choose a database' });
            for (const item of result.sources) createButton(item.name, () => ({ action: 'select', source: item.source }));
            createButton('Use another link', () => ({ action: 'status' }));
            return;
        }
        if (result.name) {
            body.createEl('strong', { text: result.name });
            body.createEl('p', { text: 'Ask what’s due in Notion or name a row and say what to change.' });
            const change = body.createEl('button', { type: 'button', text: 'Change database' });
            change.onclick = () => {
                show({ connected: true });
                body.querySelector('input')?.focus();
            };
            createButton('Disconnect', () => ({ action: 'disconnect' }));
            return;
        }
        body.createEl('p', { text: 'Paste a database link or a page containing databases.' });
        const link = body.createEl('input', { type: 'url', attr: { 'aria-label': 'Notion link', placeholder: 'Paste a Notion link', autocomplete: 'off', maxlength: '2048' } });
        const find = createButton('Find databases', () => ({ action: 'lookup', link: link.value.trim() }));
        find.addClass('is-primary');
        link.oninput = () => { find.disabled = !link.value.trim(); };
        find.disabled = true;
        link.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                find.click();
            }
        };
        createButton('Disconnect', () => ({ action: 'disconnect' }));
    }

    async function run(command: Command) {
        if (!live()) return;
        const controls = Array.from(body.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button:enabled, input:enabled'));
        for (const control of controls) control.disabled = true;
        status.setText(command.action === 'lookup' ? 'Finding databases…' : command.action === 'disconnect' ? 'Disconnecting…' : 'Connecting…');
        try {
            const result = await connection(command, controller.signal);
            if (!live()) return;
            if (command.action === 'authorize') {
                if (!result.url?.startsWith('https://mcp.notion.com/authorize?')) throw new Error('Could not open Notion.');
                location.assign(result.url);
                return;
            }
            if (result.connected === undefined) throw new Error('Could not check the connection.');
            if (result.sources && !result.sources.length) throw new Error('No databases found. Try a direct database link.');
            status.empty();
            show(result);
            host.scrollTop = 0;
            if (notice === 'failed') status.setText('Notion sign-in failed. Try again.');
            if (notice === 'cancelled') status.setText('Sign-in cancelled.');
            notice = undefined;
        } catch (error) {
            if (!live()) return;
            for (const control of controls) control.disabled = false;
            status.setText(error instanceof Error && error.name === 'Error' ? error.message : 'Can’t reach Notion. Try again.');
            if (!body.childElementCount) createButton('Retry', () => ({ action: 'status' }));
            host.scrollTop = host.scrollHeight;
        }
    }
    void run({ action: 'status' });
    done.focus({ preventScroll: true });
    return () => { controller.abort(); panel.remove(); };
}
