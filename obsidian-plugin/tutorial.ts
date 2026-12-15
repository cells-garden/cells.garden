import { followDocument } from '../src/core/host-document';
import { applyScene } from '../src/core/scene';
import { GardenApp } from '../src/core/app';
import { LOCAL_KEY, LocalStore } from '../src/core/store';
import { installTouchAdapter } from '../src/core/touch';
import { tutorialGarden } from '../src/core/tutorial';
import { Modal, Setting } from '../src/core/ui';

/** Reuse the garden's sprites and interactions in a small, editable practice project. */
function practiceGarden() {
    const garden = tutorialGarden();
    const plant = garden.projects[0];
    plant.name = plant.seed = 'Plan a reading list';
    const lessons = {
        flowers: [
            'Welcome to the Obsidian tutorial. Practice here without changing your garden.',
            'Add a flower to celebrate finishing a book.',
        ],
        stem: [
            'Drag a finished task here from Minerals to grow the stem.',
            'You can also right-click a mineral or press and hold it, then choose Convert to stem.',
        ],
        roots: [
            'Why read more? Double-click this root or tap it twice to write your reason.',
            'Rename the seed above to make this project your own.',
        ],
        minerals: [
            'Pick a book and edit this task to include its title.',
            'Use + to add a task. Open its menu and choose Pin to garden to add a note.',
            'Choose Back to my garden when ready. Practice stays in this vault.',
            'Run Sync garden from the command palette to sign in or refresh your real garden.',
        ],
    };
    for (const zone of Object.keys(lessons) as (keyof typeof lessons)[]) {
        plant[zone] = lessons[zone].map((content, index) => ({ ...plant[zone][index], content }));
    }
    return garden;
}

/** Never attach a cloud client, even when the owner is signed in. */
export async function openPractice(host: HTMLElement, back: () => void, signal: AbortSignal) {
    const store = new LocalStore(`${LOCAL_KEY}/tutorial`, practiceGarden);
    const garden = new GardenApp(store);
    const stop = followDocument(host, (doc, onPage) => {
        applyScene(doc, onPage);
        doc.documentElement.dataset.board = 'shown';
    });
    signal.addEventListener('abort', stop, { once: true });
    await garden.mount(host);
    if (!garden.gardenData.length) await garden.replaceGarden(practiceGarden());
    installTouchAdapter(host);
    const button = host.createEl('button', { type: 'button', cls: 'auth-pill', text: 'Back to my garden' });
    button.onclick = back;
    return garden;
}

export class GardenWelcome extends Modal {
    constructor(private readonly practice: () => void, private readonly sync: (() => void) | null) {
        super();
    }

    onOpen() {
        const content = this.contentEl;
        this.modalEl.setAttribute('role', 'dialog');
        this.modalEl.setAttribute('aria-label', 'Welcome to cells.garden');
        content.createEl('h2', { text: 'Welcome to cells.garden' });
        content.createEl('p', { text: 'Each plant is a project. Add a task as a mineral, then move it to the stem when you finish it.' });
        new Setting(content).setName('Try the tutorial').setDesc('Practice in a separate garden. Reopen it anytime from the command palette.')
            .addButton(button => button.setButtonText('Practice').setCta().onClick(() => {
                this.close();
                this.practice();
            }));
        const sync = this.sync;
        if (sync) new Setting(content).setName('Sync across devices').setDesc('Use the same account as the website or extension. You can retry from the command palette.')
            .addButton(button => button.setButtonText('Sign in').onClick(() => {
                this.close();
                sync();
            }));
        new Setting(content).setName('Work locally').setDesc('Save in this vault’s plugin data. Your notes stay untouched.')
            .addButton(button => button.setButtonText('Start locally').onClick(() => this.close()));
        content.querySelector('button')?.focus();
    }
}
