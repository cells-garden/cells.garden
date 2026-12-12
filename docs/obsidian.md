# Getting started in Obsidian

## Install a development build

Close Obsidian and extract the plugin ZIP into `.obsidian/plugins/cells-garden/` inside the vault. The folder should contain `manifest.json`, `main.js` and `styles.css` directly. Keep any existing `data.json` in place when updating. Reopen Obsidian, enable **cells.garden** under **Settings → Community plugins**, and select the sprout.

## First visit

Select the sprout in the ribbon or run **cells.garden: Open garden** from the command palette. On your first visit, choose **Practice**, **Sign in**, or **Start locally**. You can change how you work later.

## Try a project

Run **cells.garden: Open tutorial garden**. The reading list is a separate practice project saved in this vault. You can also choose **Tutorial garden** from the garden menu, including while signed in.

1. Double-click the seed **Plan a reading list** to give your project a name. On a phone, tap it twice.
2. Add a book with **+** in **Minerals**. Right-click or press and hold its cell and select **Pin to garden** to add a note.
3. Drag a completed task to **Stem** or select **Convert to stem** from its menu.
4. Add a **Flower** for a result you want to remember. Use **Roots** for the reasons behind your project.
5. Select **Back to my garden**. Your practice changes stay separate from the garden you use for your work.

## Sync your garden

Run **cells.garden: Sync garden**. Sign in with the same account you use on the web or in the Chrome extension. For Google, finish in your browser and open Obsidian when prompted. For email sign-in, you can enter the code from your message.

Once connected, edits sync automatically. Run **Sync garden** again or select **Sync now** from the garden menu to refresh manually. When signing in to an existing account, your account garden opens. Sign out to return to the local garden in this vault.

If the service is unreachable, **Offline garden** shows the last saved copy of your personal garden when available. You can keep editing it. The plugin retries when your device reconnects. A shared garden requires an online access check before it can reopen.

## Vault files

The plugin stores the garden, preferences, and account session in Obsidian’s plugin data. Avoid sharing that data file. The sync command syncs your garden only. It does not upload your vault notes.

If you used the original Garden Cells plugin, turn it off first to avoid conflicting styles. Use **Import this vault’s garden** to bring projects from `Garden-Cells/` into the open garden. For a backup, choose **Export or import** in the garden menu.
