# Getting started in Obsidian

## Install the plugin

Open **Settings → Community plugins → Browse**, search for **cells.garden**, then select **Install** and **Enable**. If the download fails, use the three files from the same [plugin release](https://github.com/cells-garden/cells.garden/releases/latest). Keep your existing vault data when updating.

## Install a development build

Close Obsidian and extract the plugin ZIP into `.obsidian/plugins/cells-garden/` inside the vault. The folder should contain `manifest.json`, `main.js` and `styles.css` directly. Keep any existing `data.json` in place when updating. Reopen Obsidian, enable **cells.garden** under **Settings → Community plugins**, and select the sprout.

On iPhone, the vault's hidden `.obsidian` folder may be easier to reach on a computer. If you sync your vault, include the plugin files or copy them onto the phone. Disable the original Garden Cells plugin before using this build.

## Themes and appearance

In Obsidian, open **Settings → Appearance → Themes → Manage** and choose a theme. The board and settings use the vault's interface colors and fonts. If the theme supports [Style Settings](https://community.obsidian.md/plugins/obsidian-style-settings), install that community plugin to adjust its options in Obsidian.

On the web, choose **Settings → Appearance** from the garden menu. Before signing in, choose **Appearance** directly. The default is the familiar dark board. Choose **Merry Christmas** to try [Mack Chirinos' palette](../public/licenses/merry-christmas.txt), or use **Import theme** to open a local `theme.css` from `.obsidian/themes/<theme name>/`. Choose **Add CSS snippet** to layer colors or fonts from `.obsidian/snippets/` on top. Each snippet has its own switch.

The web app reads supported interface colors and font names from theme variables. Use **Style settings** for compatible color controls. Fonts need to be installed on the device. Layout rules, scripts, artwork and embedded or remote files are ignored. The pixel art stays the same.

**Save** keeps the palette and snippets in this browser, separate from your synced garden. **Cancel** or Escape discards the preview. **Restore defaults** switches back to the original board and turns off snippets while keeping your library.

## First visit

Select the sprout in the ribbon or run **cells.garden: Open garden** from the command palette. On your first visit, choose **Practice**, **Sign in**, or **Start locally**. You can change how you work later.

## Try a project

Run **cells.garden: Open tutorial garden**. The reading list is a separate practice project saved in this vault. You can also choose **Tutorial garden** from the garden menu, including while signed in.

1. Double-click the seed **Plan a reading list** to give your project a name. On a phone, tap it twice.
2. Add a book with **+** in **Minerals**. Right-click or press and hold its cell and select **Pin to garden** to add a note.
3. Drag a completed task to **Stem** or select **Convert to stem** from its menu.
4. Add a **Flower** for a result you want to remember. Use **Roots** for the reasons behind your project.
5. Select **Back to my garden**. Your practice changes stay separate from the garden you use for your work.

Tap the paper to write. Start a line with `- [ ] ` to add a checkbox or `- ` to add a bullet. Select **Done** to save. You can tick a checkbox directly on the note. Tap the blank strip below the paper to edit a full checklist.

To stack pinned notes, drag a tab by its left grip. Line up the left edges and bring it just above or below another note. Release when the tabs line up. Select a title to fold the note, or drag its grip away to separate it. Pinching the garden scales the whole stack.

Right-click or press and hold a pinned title to rename its cell on the board and in the garden. You can also focus the title and press **F2**. Press **Enter** to save or **Escape** to cancel. A blank title leaves the old one in place. The pin on the right takes you to the original cell.

## Sync your garden

Run **cells.garden: Sync garden**. Sign in with the same account you use on the web or in the Chrome extension. For Google, finish in your browser and open Obsidian when prompted. For email sign-in, you can enter the code from your message.

Once connected, edits sync automatically. Run **Sync garden** again or select **Sync now** from the garden menu to refresh manually. When signing in to an existing account, your account garden opens. Sign out to return to the local garden in this vault.

If the service is unreachable, **Offline garden** shows the last saved copy of your personal garden when available. You can keep editing it. The plugin retries when your device reconnects. A shared garden requires an online access check before it can reopen.

## Vault files

The plugin stores the garden, preferences, and account session in Obsidian’s plugin data. Avoid sharing that data file. The sync command syncs your garden only. It does not upload your vault notes.

If you used the original Garden Cells plugin, turn it off first to avoid conflicting styles. Use **Import this vault’s garden** to bring projects from `Garden-Cells/` into the open garden. For a backup, choose **Export or import** in the garden menu.
