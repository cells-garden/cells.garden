# cells.garden

**Give your projects a place to grow.**

Turn a task board into a pixel-art garden inside Obsidian. Each project is a plant, each task is a cell, and every step forward changes the scene. Keep the board open to work through the details, or tuck it away and see your progress in the garden.

Start with one idea. Add what it needs. Watch it take shape.

Your first garden includes the original tutorial plant. Its cells explain the garden as you explore it. To practice without changing your own plants, open the separate [tutorial garden](https://cells.garden/tutorial), from the garden menu while signed out or at any time by its address.

[Open the web app](https://cells.garden/) · [How it works](https://cells.garden/guide/) · [Chrome extension](https://cells.garden/chrome-extension/) · [Obsidian plugin](https://cells.garden/obsidian/)

## A garden that works like a board

The seed holds your project's name or goal. Around it, four layers give your work a home:

- **Minerals** hold the raw material: ideas, notes and things to explore.
- **Roots** hold your motivations and reasons for doing the project.
- **Stem** holds tasks you have completed.
- **Flowers** hold results and moments to celebrate.

Drag cells between layers as your project moves forward. The plant changes with them. Use the layers your own way, from a small personal checklist to a shared project with many moving parts.

Choose **Pin to garden** to keep a note on the canvas. Drag its left corner just above or below another note and line up their left edges to snap them together. Click the title to fold a note. Right-click or hold the title to rename the cell everywhere. Drag its grip away to separate it. Pinned notes zoom with the garden.

Expand **Gardens** to switch gardens or create a space. Each garden’s **⋯** menu holds its own actions. Find **Friends** under **Profile** on the web.

In **Settings → Sky details**, drag a colour along the day or edit its time. Nodes stay numbered as the list sorts by time. Arrow keys move a focused colour by one minute. Hold Shift to move by fifteen minutes.

Choose a plant shape, change its colours and make the garden your own. Click a piece of the plant to find the task behind it. Pan and zoom to explore, then return to the board when you want to write.

## Start on desktop

[Download the desktop app](https://cells.garden/desktop/), extract the archive and open cells.garden. Close the window to keep the garden in the tray. Click its icon by the clock to pick a plant, type a task and press **Enter**. Choose **Kanban** to work on that plant or use the arrow in the top corner for the full garden. Right-click the tray icon to quit.

The window and popup share a local garden. Sign in with an existing password, Google or an email link to sync it with other devices. With Google or email, copy the one-time desktop code from your browser back into the app. Each plant keeps its own unfinished draft here.

In the Windows dev build, right-click the app on the taskbar and choose **Add a task** to open the widget directly. **Escape** hides the widget and keeps your draft. The dev build has its own local garden and sign-in. If you connect both builds to the same online garden, edits sync between them.

## Start in Obsidian

1. Open **Settings → Community plugins → Browse**, search for **cells.garden**, then install and enable it.
2. Select the sprout in the ribbon, or run **cells.garden: Open garden** from the command palette.
3. Choose **Practice** to try a separate reading-list garden. Select **Back to my garden** when you are ready to start your own project.
4. Convert a finished task from Minerals to Stem, and add a Flower to celebrate a result.

Work locally in the vault or run **Sync garden** from the command palette to sign in or refresh. See the [Obsidian guide](docs/obsidian.md) for offline work and installation from a build.

## The same garden, wherever you work

Open [cells.garden](https://cells.garden) in your browser, add it to your phone's Home Screen, or use the Chrome extension on a new tab, in the side panel or from its toolbar popup. Sign in with the same account to sync your garden across these places and Obsidian.

On the web, choose **Settings → Appearance** to preview a theme. Before sign-in, choose **Appearance** directly in the garden menu. Choose **Merry Christmas** for a dark green board with serif text, or import an Obsidian `theme.css` and add CSS snippets. **Save** keeps these choices in this browser. [See which theme settings work](docs/obsidian.md#themes-and-appearance).

In Chrome, use **Alt+Shift+G** to open the toolbar. Select a plant, type a task, choose a layer and press **Enter**. Each plant keeps its own unfinished draft on this device. See the [extension guide](ext/README.md) for installation and shortcuts.

Share a whole garden or an individual plant. Assign a cell to someone who shares it; their tiny avatar stays beside the task, and the assignment appears in their notification inbox. Right-click a cell, or press and hold on touch, to find **Assign**.

On the web, open **Profile → My profile** in the account menu to change your picture, name, bio or website. Choose **Edit profile** to start. Only people who share a garden or plant with you can see your profile. Clear the bio or website and choose **Save profile** to remove it.

Optional phone notifications can alert you when someone assigns you a cell. On iPhone and iPad, use iOS 16.4 or later, add the website to the Home Screen and open it from there. In the web app, open **Settings → Notifications → Turn on**. Tapping a notification takes you to the cell. Obsidian and the extension have the in-app inbox; phone alerts are enabled separately in the web app.

## Grow a garden in Notion

The [Notion block](notion/README.md) connects a database title and a Done checkbox. Open a row by clicking its plant part. Completing a task in the list updates the checkbox and grows the stem. The block keeps its data in Notion.

If your workspace cannot create Workers, [open a connected garden on your computer](notion/README.md#local-garden). It reads tasks through the Notion CLI and writes the **Done** checkbox when you change it.

To copy tasks into an existing cells.garden project, use the [file connector](notion/README.md#file-import), then choose **Export or import → Files…**. Review the counts before importing. A refresh keeps local edits and tasks missing from the new list.

## Your work stays yours

On the web, expand **Profile** and choose **Export or import** to download a backup or bring a garden back. In the apps, choose **Export or import** directly. Markdown export gives you one file per plant.

Already using Max's original **Garden Cells** plugin? The command **Import this vault's garden** brings plants from its `Garden-Cells/` folder into cells.garden. Turn the original plugin off before enabling this one, as their styles can conflict.

## Privacy and account information

- **Local by default.** Without signing in, your garden stays on your device. In Obsidian, the garden, preferences and account session use the plugin's data file in your vault.
- **Optional online features.** Signing in connects to the cells.garden service, hosted on Supabase, for account access, sync, sharing and the notification inbox. Shared garden and plant members can see and edit what you share.
- **Optional push.** Turning on phone or browser notifications stores a push subscription with the service. Assignment text may appear on your lock screen. Turn notifications off in settings or sign out to stop them on that device.
- **Your notes are left alone.** The plugin reads `Garden-Cells/` only when you run the import command. It does not scan or edit the rest of your notes. Garden changes are saved in plugin data rather than written into your Markdown notes automatically.
- **Free and open source.** No paid features, ads, analytics or telemetry. Read the [privacy policy](https://cells.garden/privacy.html).

## Help and credits

Found a problem or have an idea? Choose **Report issue** in the garden menu to open GitHub or email [cells.garden@proton.me](mailto:cells.garden@proton.me).

Read [About cells.garden](https://cells.garden/about/) for credits and project information. [Support the project](https://buymeacoffee.com/cells.garden) is optional; all features remain free.

**Version 0.3.1** for the web, desktop, Chrome extension, Obsidian plugin and Notion block.

Based on Max's **Garden Cells**, whose garden design, pixel art and original plugin made this project possible. The original is preserved on the [`original` branch](https://github.com/cells-garden/cells.garden/tree/original). Licensed under [Apache-2.0](LICENSE).

For development, see [Contributing](CONTRIBUTING.md), the [architecture notes](docs/architecture.md), and [live Figma artwork setup](docs/design-handoff.md#setup-for-contributors).
