/**
 * Sign-in UI (M1): a small pill in the corner and a sign-in modal.
 * Only mounted when the build has Supabase config.
 *
 * Existing password accounts can sign in with email + password. New accounts
 * are created only through Google or the emailed link/OTP, so the person must
 * prove control of the identity before the account can hold garden data.
 *
 * The emailed link is also the passwordless way back in. It finishes
 * either by:
 *  1. Clicking the link. It lands on `redirectTo` (the web app by default,
 *     the extension's own page inside Chrome) and the session is picked up
 *     from the URL.
 *  2. Typing the emailed code. Works anywhere, no redirect needed. Needs
 *     `{{ .Token }}` in the Supabase "Magic Link" email template.
 */
import type { SyncState } from './app';
import { avatarEl } from './avatar';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { ICONS, setIcon } from './icons';
import { openMenu, type MenuItem } from './menu';
import { Modal, Setting } from './ui';

export interface AuthOptions {
    /** Complete the PKCE exchange on the device that opened the browser. */
    desktopReturn?: boolean;
    /** Where email links land. Defaults to the current page. */
    redirectTo?: string;
    /** Optional Google-specific return URL. Falls back to redirectTo. */
    oauthRedirectTo?: string;
    /** How to open Google's sign-in page. Defaults to going there in this page. */
    openOAuth?: (url: string) => void;
    /** Handed the client once it exists, for hosts that finish sign-in themselves (Obsidian). */
    onClient?: (client: SupabaseClient) => void;
    /** One extra line under the heading, e.g. why sign-in is being asked for. */
    note?: string;
    hideHeading?: boolean;
}

/** The typed address trimmed, or null after saying on `status` that it is not one. */
function validEmail(value: string, status: HTMLElement): string | null {
    const email = value.trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email;
    status.setText('That does not look like an email address.');
    return null;
}

/** Enter in a field does what the step's main button does. */
function onEnter(input: HTMLInputElement, run: () => void) {
    input.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            run();
        }
    });
}

class SignInModal extends Modal {
    constructor(private readonly client: SupabaseClient, private readonly options: AuthOptions, private readonly onClosed: () => void) {
        super();
    }

    close() {
        if (!this.containerEl.isConnected) return;
        super.close();
        this.onClosed();
    }

    onOpen() {
        new SignInForm(this.contentEl, this.client, this.options, () => this.close()).showPasswordStep();
    }
}

export class SignInForm {
    private email = '';

    constructor(
        private readonly contentEl: HTMLElement,
        private readonly client: SupabaseClient,
        private readonly options: AuthOptions,
        private readonly close: () => void,
    ) {}

    /** The Email field of both ways in; Enter runs `submit`. */
    private emailField(submit: () => void, focus = true) {
        new Setting(this.contentEl)
            .setName('Email')
            .addText((text) => {
                text.setPlaceholder('you@example.com');
                text.setValue(this.email);
                text.inputEl.type = 'email';
                text.inputEl.setAttribute('aria-label', 'Email');
                text.inputEl.autocomplete = 'email';
                text.onChange((v) => { this.email = v; });
                onEnter(text.inputEl, submit);
                if (focus) window.setTimeout(() => text.inputEl.focus(), 50);
            });
    }

    /** The default way in: email and password, no message sent either way. */
    showPasswordStep(focus = true) {
        const { contentEl } = this;
        contentEl.empty();
        const note = this.options.note;
        if (note?.startsWith('Sign in to ')) contentEl.createEl('h2', { cls: 'auth-note', text: note });
        else if (!this.options.hideHeading) {
            contentEl.createEl('h2', { text: 'Sign in' });
            if (note) contentEl.createEl('p', { cls: 'auth-note', text: note });
        }

        const status = contentEl.createDiv({ cls: 'auth-status', attr: { role: 'status' } });
        const google = contentEl.createEl('button', { type: 'button', cls: 'auth-google' });
        setIcon(google.createSpan('auth-google-mark'), ICONS.google);
        google.createSpan({ text: 'Continue with Google' });
        google.addEventListener('click', () => void this.continueWithGoogle(status));
        contentEl.createDiv({
            cls: 'auth-or',
            text: 'or use email',
        });
        contentEl.appendChild(status);

        let password = '';

        const submit = async () => {
            const email = validEmail(this.email, status);
            if (!email) return;
            if (!password) {
                status.setText('Type a password too.');
                return;
            }
            status.setText('Signing in…');
            const { error } = await this.client.auth.signInWithPassword({ email, password });
            if (!error) {
                this.close();
                return;
            }
            status.setText(/invalid login credentials/i.test(error.message)
                ? 'Wrong password, or this account has no password. Use Google or the emailed link.'
                : `Could not sign in: ${error.message}`);
        };

        this.emailField(() => void submit(), focus);
        new Setting(contentEl)
            .setName('Password')
            .addText((text) => {
                text.setPlaceholder('••••••••');
                text.inputEl.type = 'password';
                text.inputEl.setAttribute('aria-label', 'Password');
                text.inputEl.autocomplete = 'current-password';
                text.onChange((v) => { password = v; });
                onEnter(text.inputEl, () => void submit());
            });

        new Setting(contentEl)
            .addButton((btn) => btn.setButtonText('Sign in').setCta().onClick(() => void submit()));

        const alt = contentEl.createDiv('auth-alt');
        alt.createEl('button', { type: 'button', cls: 'auth-link', text: 'Email me a link instead' })
            .addEventListener('click', () => this.showLinkStep());
        if (this.options.desktopReturn) {
            alt.createEl('button', { type: 'button', cls: 'auth-link', text: 'Enter desktop code' })
                .addEventListener('click', () => this.showCodeStep(''));
        }
    }

    private async continueWithGoogle(status: HTMLElement) {
        status.setText('Opening Google…');
        const redirectTo = this.options.oauthRedirectTo
            ?? this.options.redirectTo
            ?? (window.location.origin + window.location.pathname);
        const { data, error } = await this.client.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo, skipBrowserRedirect: true },
        });
        if (error || !data.url) {
            status.setText(`Could not reach Google: ${error?.message ?? 'no address to go to'}`);
            return;
        }
        (this.options.openOAuth ?? ((url: string) => window.location.assign(url)))(data.url);
        if (this.options.desktopReturn) this.showCodeStep('');
    }

    /** The second way in, for anyone without a password, or who lost theirs. */
    private showLinkStep() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Sign in by email' });
        contentEl.createEl('p', { text: 'We send a sign-in link. No password needed.' });

        const status = contentEl.createDiv({ cls: 'auth-status', attr: { role: 'status' } });

        const submit = async () => {
            const value = validEmail(this.email, status);
            if (!value) return;
            status.setText('Sending…');
            const redirectTo = this.options.redirectTo ?? (window.location.origin + window.location.pathname);
            const { error } = await this.client.auth.signInWithOtp({
                email: value,
                options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
            });
            if (error) {
                status.setText(`Could not send the email: ${error.message}`);
                return;
            }
            this.showCodeStep(value);
        };

        this.emailField(() => void submit());
        new Setting(contentEl)
            .addButton((btn) => btn.setButtonText('Back').onClick(() => this.showPasswordStep()))
            .addButton((btn) => btn.setButtonText('Send link').setCta().onClick(() => void submit()));
    }

    private showCodeStep(email: string) {
        const { contentEl } = this;
        contentEl.empty();
        const desktop = this.options.desktopReturn;
        contentEl.createEl('h2', { text: desktop ? 'Finish desktop sign-in' : 'Check your email' });
        const link = email ? `Open the link we sent to ${email}. ` : '';
        contentEl.createEl('p', { text: desktop
            ? link + 'Copy the desktop code from cells.garden in your browser and paste it here.'
            : `Open the link we sent to ${email} on this device. If the email includes a numeric code, you can also enter it here.` });

        let code = '';
        const status = contentEl.createDiv({ cls: 'auth-status', attr: { role: 'status' } });

        let checking = false;
        const verify = async () => {
            if (checking) return;
            const token = code.replace(/\s+/g, '');
            const exchange = desktop && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(token);
            if (!exchange && (!email || !/^\d{6,10}$/.test(token))) {
                status.setText(desktop ? 'Paste the full desktop code from your browser.' : 'Enter all the digits from the code in your email.');
                return;
            }
            checking = true;
            status.setText('Checking…');
            const { error } = exchange
                ? await this.client.auth.exchangeCodeForSession(token)
                : await this.client.auth.verifyOtp({ email, token, type: 'email' });
            checking = false;
            if (error) {
                status.setText(exchange ? 'Start sign-in again on this device and use the latest desktop code.' : `That code did not work: ${error.message}`);
                return;
            }
            this.close();
        };

        new Setting(contentEl)
            .setName('Code')
            .addText((text) => {
                text.setPlaceholder(desktop ? 'Desktop code' : 'Email code');
                text.inputEl.setAttribute('aria-label', 'Code');
                if (!desktop) text.inputEl.inputMode = 'numeric';
                text.inputEl.autocomplete = 'one-time-code';
                text.onChange((v) => { code = v; });
                onEnter(text.inputEl, () => void verify());
                window.setTimeout(() => text.inputEl.focus(), 50);
            });

        new Setting(contentEl)
            .addButton((btn) => btn.setButtonText('Close').onClick(() => this.close()))
            .addButton((btn) => btn.setButtonText('Verify code').setCta().onClick(() => void verify()));
    }
}

export class AuthPill {
    el: HTMLElement;
    private dialog: SignInModal | null = null;
    private session: Session | null = null;
    private label: string | null = null;
    private buildMenu: (() => MenuItem[] | Promise<MenuItem[]>) | null = null;

    constructor(private readonly client: SupabaseClient, host: HTMLElement, private readonly options: AuthOptions = {}) {
        this.el = host.createEl('button', { cls: 'auth-pill', attr: { type: 'button', title: 'Sign in to sync your garden' } });
        this.el.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.showMenu();
        });
        this.render();
    }

    setSession(session: Session | null) {
        if (session) this.closeSignIn();
        this.session = session;
        this.render();
    }

    /** Open the sign-in modal, with an optional line explaining why. */
    signIn(note?: string) {
        if (this.dialog) return;
        this.dialog = new SignInModal(this.client, { ...this.options, note }, () => { this.dialog = null; });
        this.dialog.open();
    }

    /** A sign-in completed outside the tab, or the host is closing. */
    closeSignIn() {
        this.dialog?.close();
    }

    /** Rows shown above Sign out. Built each time the menu opens. */
    setMenu(build: () => MenuItem[] | Promise<MenuItem[]>) {
        this.buildMenu = build;
    }

    private avatar: string | null = null;
    /** Runs before signing out, while the account can still tidy up after itself (web-push.ts). */
    beforeSignOut: (() => Promise<void>) | null = null;

    /** The signed-in user's picture, a drawing or a seed, once the profile is loaded. */
    setAvatar(avatar: string | null) {
        this.avatar = avatar;
        this.render();
    }

    private async signOut() {
        try {
            await this.beforeSignOut?.();
        } catch (e) {
            console.warn('Garden Cells: could not tidy up before signing out', e);
        }
        await this.client.auth.signOut();
    }

    /** The garden's name. Account details stay inside the menu. */
    setLabel(label: string | null) {
        this.label = label;
        this.render();
    }

    setSyncState(state: SyncState) {
        this.el.dataset.sync = state;
        this.el.title = {
            local: 'Sign in to sync your garden',
            syncing: 'Syncing…',
            synced: 'Synced',
            error: 'Sync failed, changes are kept on this device',
        }[state];
    }

    private render() {
        this.el.empty();
        if (this.session) {
            const name = this.label || 'My garden';
            this.el.appendChild(avatarEl(this.avatar ?? this.session.user.id, 18, 'auth-pill-avatar'));
            this.el.createSpan({ cls: 'auth-pill-label', text: name });
            this.el.toggleClass('is-shared', this.label !== null);
        } else {
            this.el.createSpan({ cls: 'auth-pill-label', text: 'Sign in' });
        }
    }

    private async showMenu() {
        let items: MenuItem[] = [];
        try {
            items = this.buildMenu ? await this.buildMenu() : [];
        } catch (e) {
            console.error('Garden Cells: could not build the menu', e);
        }
        if (!this.session) {
            openMenu([{ label: 'Sign in', onClick: () => this.signIn() }, ...items], this.el);
            return;
        }
        openMenu([...items, { label: 'Sign out', sub: this.session.user.email, onClick: () => void this.signOut() }], this.el);
    }
}
