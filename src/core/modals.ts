import { Modal, Setting, isComposing } from './ui';
import { EXTRAS } from './extras';
import { drawControls } from './shortcuts';

// --- The Confirm Delete Modal ---

export class ConfirmDeleteModal extends Modal {
    constructor(private plantName: string, private onSubmit: () => unknown) {
        super();
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl("h2", { text: "Recycle plant?" });
        contentEl.createEl("p", {
            text: `Are you sure you want to recycle "${this.plantName}"? This will permanently delete the plant and all its tasks.`,
        });

        new Setting(contentEl)
            .addButton((btn) => {
                btn.setButtonText("Cancel").onClick(() => this.close());
            })
            .addButton((btn) => {
                btn.setButtonText("Recycle")
                    .setWarning()
                    .onClick(() => {
                        this.close();
                        this.onSubmit();
                    });
            });
    }
}

// --- The Create Project Modal ---

export class CreateProjectModal extends Modal {
    constructor(private onSubmit: (seed: string) => unknown) {
        super();
    }

    onOpen() {
        const { contentEl } = this;
        this.modalEl.addClass('garden-seed-modal');
        if (EXTRAS) {
            this.modalEl.addClass('compact-seed');
            this.modalEl.setAttribute('aria-label', 'Plant seed');
            const name = contentEl.createEl('textarea', {
                attr: { rows: '1', placeholder: 'Seed name', 'aria-label': 'Seed name', enterkeyhint: 'done' },
            });
            const plant = contentEl.createEl('button', { type: 'button', text: '↑', attr: { 'aria-label': 'Plant seed' } });
            plant.disabled = true;
            name.oninput = () => {
                plant.disabled = !name.value.trim();
                name.setCssStyles({ height: 'auto' });
                name.setCssStyles({ height: Math.min(96, name.scrollHeight) + 'px' });
            };
            plant.onclick = () => {
                if (!name.value.trim() || !this.modalEl.isConnected) return;
                this.close();
                this.onSubmit(name.value.trim());
            };
            name.onkeydown = e => {
                if (e.key !== 'Enter' || e.shiftKey || e.defaultPrevented || isComposing(e)) return;
                e.preventDefault();
                if (!e.repeat) plant.click();
            };
            name.focus({ preventScroll: true });
            return;
        }
        contentEl.createEl("h2", { text: "Plant a new seed" });
        contentEl.createEl('p', { text: 'Give an idea, project or goal a place to grow. Add its next steps as cells.' });

        let projectSeed = "";
        const submit = () => {
            if (projectSeed.trim()) {
                this.close();
                this.onSubmit(projectSeed);
            }
        };

        new Setting(contentEl)
            .setName("What would you like to grow?")
            .setDesc("A short name for your plant. You can change it later.")
            .addTextArea((text) => {
                text.onChange((value) => { projectSeed = value; });
                text.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
                    if (e.defaultPrevented || isComposing(e) || e.repeat) return;
                    if (e.key === 'Enter' && !e.shiftKey) { // Allow Shift+Enter for new lines!
                        e.preventDefault();
                        submit();
                    }
                });
                window.setTimeout(() => text.inputEl.focus(), 50);
            });

        new Setting(contentEl)
            .addButton((btn) => {
                btn.setButtonText("Cancel").onClick(() => this.close());
            })
            .addButton((btn) => {
                btn.setButtonText("Plant seed")
                    .setCta()
                    .onClick(submit);
            });
    }
}

/** The keyboard shortcuts, opened with ? or from the pill menu. */
export class ShortcutsModal extends Modal {
    onOpen() {
        if (EXTRAS) return drawControls(this);
        const { contentEl } = this;
        this.modalEl.addClass('garden-shortcuts-modal');
        contentEl.createEl('h2', { text: 'Keyboard shortcuts' });
        const rows: [string, string][] = [
            ['N', 'New plant'],
            ['F  S  R  M', 'New flower, stem, root, mineral'],
            ['Arrows', 'Move between cells'],
            ['Enter', 'Edit the selected cell'],
            ['Delete', 'Delete the selected cells'],
            ['Shift D', 'Duplicate'],
            ['Ctrl C  X  V', 'Copy, cut, paste'],
            ['Ctrl A', 'Select the whole zone'],
            ['B', 'Show or hide the board'],
            ['Esc', 'Deselect'],
            ['?', 'This list'],
        ];
        const table = contentEl.createDiv('garden-shortcuts');
        for (const [keys, what] of rows) {
            table.createEl('kbd', { text: keys });
            table.createSpan({ text: what });
        }
    }
}
