# Chrome Web Store submission

Canonical submission notes for the cells.garden Chrome extension.

- Item ID: `cighiofbnmdgppphnofkgfoneldalbbf`
- Publisher: `iverfinne`
- Current replacement release: `0.3.1`
- Privacy policy: `https://cells.garden/privacy.html`
- Homepage: `https://cells.garden/about/`
- Support: `https://github.com/cells-garden/cells.garden/issues`

## Beta update submission

Version 0.3.0 was submitted for automatic publication on approval. The desktop sign-in patch does not require cancelling that review. Check the current item status before uploading a new version.

1. Open the item in the Chrome Web Store Developer Dashboard.
2. Check the current package and review state. Only cancel a pending review if it must be replaced; do not cancel a published release.
3. On **Package**, upload the new ZIP. `manifest.json` must be at the ZIP root.
4. Re-check Store listing and Privacy practices against the copy below.
5. Submit the new revision for review.

Do not create a second store item. A built ZIP is not a published store update: confirm the review and publication state in the dashboard.

## Single purpose

> Turn tasks into a pixel-art garden that is available on Chrome's New Tab page, in the Side Panel and in the toolbar popup, with optional account sync and sharing across the user's cells.garden devices.

## Short description

> Your tasks grow into a pixel-art garden: a board on every new tab, in the side panel and the toolbar, synced across devices.

## Store listing description

cells.garden turns a project board into a living pixel-art garden.

Each plant is a project. Its cells become stems, flowers, roots and minerals as the project grows. The same garden is available in three Chrome surfaces:

- New Tab: the full garden and project board.
- Side Panel: keep the garden open beside the page you are working on.
- Toolbar popup: add a task to the plant in front of you or jump to the full garden or side panel.

Press Alt+Shift+G or click the toolbar icon, type your task and press Enter. Choose a layer to save a note, motivation, completed task or result. Each plant keeps its own unfinished draft on your device if you close the popup early.

An account is optional. Without signing in, the garden stays on the device. Sign in only if you want the same garden on other devices or want to share gardens and plants with other people.

cells.garden has no ads, analytics or behavioural tracking. It does not read the pages you visit or your browsing history.

## Permissions justification

### sidePanel

> Required to provide the user-requested cells.garden Side Panel view.

### storage

> Used only by the extension service worker to temporarily store a short-lived OAuth intent nonce and the OAuth return result while optional Google sign-in moves between the extension and a browser tab. Garden content itself is not stored through this permission.

There are no host permissions and no content scripts.

## Remote code

Select:

> No, I am not using remote code.

All executable extension code is packaged in the Manifest V3 extension. The extension makes HTTPS/WSS requests to Supabase for optional authentication and sync, but does not download or execute remote JavaScript.

## Data disclosures

The extension handles user data because it has optional login and sync.

Disclose the categories that correspond to:

- **Personally identifiable information**: email address and, for Google sign-in, name/profile picture.
- **Authentication information**: Supabase session/authentication information required to keep the user signed in.
- **User-generated content**: garden names, plant/project names, task/cell text, layout and sharing metadata.

The extension does **not** collect browsing history, website content from pages the user visits, location, health information, financial/payment information or advertising identifiers.

Data is used only to provide, secure, sync and share the cells.garden features requested by the user. It is not sold or used for personalised advertising.

## Limited Use certification

The extension's use of user data is limited to its disclosed single purpose and related operational/security needs. User data is not sold or transferred for advertising. Humans do not read private user data except with the user's specific consent for support, when necessary for security, or when legally required.

## Reviewer notes

- Manifest V3.
- Chrome 116+.
- New Tab override, Side Panel and toolbar popup all run the same bundled core.
- No host permissions.
- No content scripts.
- No browsing-history access.
- No remote code.
- Optional account sync uses Supabase over HTTPS/WSS.
- Google sign-in uses a nonce-gated cells.garden web return bridge and `externally_connectable` restricted to `https://cells.garden/*`.
- The extension works locally without an account.
- Test toolbar entry by typing a task, choosing **Minerals** and pressing **Enter**. Open a New Tab to see the saved task. The shortcut opens the same popup. Drafts use local app storage and are never synced before submission.

## About and optional support

The shared garden menu includes **About** with credits, privacy and optional support links. The extension homepage is `https://cells.garden/about/`.

Support: `https://buymeacoffee.com/cells.garden` (optional; no paid features).
Email: `cells.garden@proton.me`.
