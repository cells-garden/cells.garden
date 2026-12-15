# Contributing

Thanks for helping the garden grow. The [README](README.md) introduces the app; the [architecture notes](docs/architecture.md) explain how it fits together.

## Setup

```sh
npm ci
npx playwright install chromium   # once, for the browser tests
npm run dev                       # http://localhost:5173
```

## Checks

Run these before opening a pull request:

```sh
npm run typecheck    # also typecheck:ext, typecheck:obsidian, typecheck:test
npm run lint         # Obsidian review rules, including the Notion sources
npm run test:unit
npm run build        # web (dist/), extension (dist-ext/) and Obsidian plugin (obsidian-plugin/)
npm run test:web     # uses port 4173
npm run test:iphone  # Home Screen regression, requires npx playwright install webkit
```

Also run `npm run test:ext` when you touch `ext/`, and `npm run test:obsidian` when you touch `obsidian-plugin/`. Commit the rebuilt `obsidian-plugin/main.js` and `styles.css`.

## Desktop

Install the packaging tools separately with `npm ci --prefix desktop --ignore-scripts`. Use `npm run dev:desktop` to open the tray app or `npm run build:desktop` to package it in `dist-desktop/`. Run `npm run test:desktop` on the built application. The test uses a temporary profile, exercises the native tray click handler and checks that a submitted task and a draft survive a restart.

For a separate dev profile, use `npm run build:desktop -- --dev` and `npm run test:desktop -- --dev`. On Windows, `cells.garden-dev.exe --quick-add` opens the taskbar widget, even when the app is closed. The Windows test exercises both startup paths.

The app loads the extension’s popup and full board from a local origin. The packaging script only stages the required UI and runtime files. Keep the desktop package version in step with the root package. The workflow tests the packaged app separately on Windows, macOS and Linux. It builds previews on `dev` and publishes desktop archives with the other apps on release.

## Where things live

For Figma artwork, start `npm run design:studio` and open its local review screen.
Choose artwork, preview it in the garden, approve it and submit a review request
to `dev`. See the [master design handoff](docs/design-handoff.md) and
[void background workflow](docs/void-tile.md) for setup and advanced commands.
`npm run test:design` checks the asset contracts without requiring Figma.
The current build is visually authoritative. The complete source index and
renderer references live in `design/asset-map.json` and `design/render-map.json`.
Different imports require an exact before/after approval. Stale placeholders
remain blocked; nothing is merged or deployed automatically.

- `src/core/`: the app itself, shared by every surface.
- `src/web/`: the web app and PWA shell.
- `ext/`: the Chrome extension, see `ext/README.md`.
- `obsidian-plugin/`: the Obsidian plugin source and its committed build.
- `supabase/`: migrations and backend notes.
- `scripts/`: icon generator, test runners and development/release helpers.

## Conventions

- English everywhere, short copy, no em-dashes.
- The garden view follows Max's original plugin (the `original` branch); keep its graphics, animation and layout as they are.
- No tool or assistant trailers in commit messages.
- Branch names are short and descriptive, e.g. `feat/extension`.

## Plugin review and release files

Run `npm run test:review` after building. The clean root install includes the Notion SDK types used by the repository-wide review. Keep those versions aligned with `notion/block/package.json`.

Check the build tools with `npm audit` and `npm audit --prefix notion/block`. The two dependency overrides in the root package select patched versions of the file matching libraries used by Workbox and the lint rules. Revisit them when upgrading those tools. Run the offline web check and lint after changing them.

An Obsidian release uses the exact manifest version as its tag. Attach only `main.js`, `manifest.json` and `styles.css`. The desktop and Chrome archives use a separate `apps-<version>` release. The desktop page keeps the existing 0.3.1 download working until the next release. Publishing is limited to the main branch.
