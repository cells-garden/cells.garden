# Supabase (M1)

Free tier. Sign in with Google or a one-time email link or code. Existing password accounts still work. Each garden has a row in `gardens.data` (jsonb) protected by row-level security.

## Set up

1. Create a project at supabase.com.
2. SQL editor → run every file in `migrations/` in order. Each one is re-runnable.
3. Authentication → URL configuration: **Site URL** `https://cells.garden/`; **Redirect URLs** `https://cells.garden/**`, `https://dev.cells.garden/**` the Chrome Web Store build's `chrome-extension://cighiofbnmdgppphnofkgfoneldalbbf/newtab.html`, Obsidian's `obsidian://cells-garden`, and `http://localhost:5173/**` and `5174` for development. **Google** is on under Sign In / Providers, with the OAuth client of the Google Cloud project `cells-garden` (consent screen in production, basic scopes only); its secret lives only in the Supabase dashboard. Magic links land on `/` and the client picks the session out of the URL.
4. In Authentication → Email keep **Confirm email on**. New accounts must prove control of their address through Google or the email link or code. Set up both [email templates](#sign-in-email) below.
5. Give the web build the two public values (never the secret key):

   | Vercel env var             | Supabase → Project settings → API |
   |----------------------------|-----------------------------------|
   | `VITE_SUPABASE_URL`        | Project URL                       |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_…`) or the legacy anon key |

   The public browser defaults in `config/public-supabase.json` work in a clean checkout. To use another project, set both values in the environment or an ignored local `.env` file. `vite.config.ts` also accepts `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` without the `VITE_` prefix. Only use publishable values in the client.

   For local sign-in, also add `http://localhost:5173` to the Redirect URLs.

Without these two values the app builds and runs exactly as M0: localStorage only, no sign-in button.

## Sign-in email

The [Magic link and Confirm sign up templates](https://supabase.com/docs/guides/auth/auth-email-passwordless) both use [sign-in.html](templates/sign-in.html). Returning users get **Sign in to cells.garden**. New users get **Confirm your email for cells.garden**. Keep the link (`{{ .ConfirmationURL }}`) and selectable code (`{{ .Token }}`) together. Never put either in the subject, preview text or image URL. The code works where the request began, even if a different device or browser opens the inbox.

1. Run `npm run build:web` and `npm run test:web`. The mail test checks the original forest bytes, the button and code, and mobile layouts with images enabled and blocked. Deploy the site before changing hosted templates so `https://cells.garden/mail/forest.png` is available.
2. With the Supabase CLI signed in, run `npx supabase@3.6.0 config diff --remote=<project-ref>` from the repository root. Check that the only changes are the two subjects and bodies in [config.toml](config.toml).
3. Use `npx supabase@3.6.0 config push --remote=<project-ref>` and check the diff again. A website deployment alone leaves hosted email settings unchanged. The same subjects and HTML can be pasted in Authentication → Emails.

Supabase's [built-in sender](https://supabase.com/docs/guides/auth/auth-smtp) restricts delivery to team addresses and has low rate limits. Configure a verified custom sender in the dashboard for public email delivery. Keep its credentials outside this repository.

## Migrations

Run them in order in the SQL editor. Each one is safe to run more than once.

| File | What it does |
|------|--------------|
| `migrations/0001_init.sql` | `profiles`, `gardens`, RLS, `updated_at` trigger, realtime publication |
| `migrations/0002_gardens_unique_user.sql` | removes duplicate garden rows and adds a unique index on `gardens(user_id)` |
| `migrations/0003_garden_assets_bucket.sql` | private `garden-assets` Storage bucket plus per-user RLS, for custom cell art (the app does not use it yet) |
| `migrations/0004_harden_functions.sql` | keeps `handle_new_user` off the REST surface and pins both trigger functions to an empty `search_path` |
| `migrations/0005_shared_gardens.sql` | `gardens.rev` bumped by a trigger that also freezes `user_id`, `garden_members`, `garden_invites`, `join_garden(token)`, member policies |
| `migrations/0006_private_policy_helpers.sql` | moves the policy helpers to a `private` schema so they are not API endpoints; `(select auth.uid())` in the older owner policies |
| `migrations/0007_shared_plants.sql` | `plants` (one shared plant, server revision), `plant_members`, `plant_invites`, `join_plant(token)`, policies, realtime |
| `migrations/0008_owner_rows_visible_on_insert.sql` | lets an owner read back a garden or plant row inside the insert that creates it |
| `migrations/0009_friends.sql` | `profiles.avatar_seed`, `friends()`, plant offers to friends |
| `migrations/0010_garden_spaces.sql` | garden spaces: rows with `owner_id` instead of `user_id`; ownership is `coalesce(user_id, owner_id)` everywhere |
| `migrations/0011_avatar_drawing.sql` | `profiles.avatar_drawing` (a drawn picture, format checked by a constraint); `friends()` and `plant_offers_for_me()` send it in place of the seed |
| `migrations/0012_notifications.sql` | Private notification inboxes, device subscriptions, account-aware registration and realtime |
| `migrations/0013_push_keys.sql` | Persistent VAPID signing keys accessible only through a service-only RPC |
| `migrations/0014_avatar_drawing_12.sql` | Accepts both 7×7 and 12×12 profile pictures |
| `migrations/0015_notification_dismissal.sql` | Lets recipients dismiss their own notifications while preserving sender rate limits |
| `migrations/0016_profile_details.sql` | Optional bio and website for the gardener page, covered by the existing profile policies |

## Shared gardens (M4)

An owner shares their one garden by link. The link is `https://cells.garden/#join=<token>`; the token is a uuid stored in `garden_invites`, one per garden. `join_garden(token)` is the only way to become a member; it refuses a bad token, caps a garden at 20 members, and is a no-op for the owner.

- Members read and update the owner's row. Only the owner inserts or deletes it, makes or turns off the link, and removes people. A member can leave.
- `user_id` cannot change and `rev` cannot be forged: the update trigger sets both.
- People who share a garden or plant can read each other's profiles, including the picture, display name, optional bio and website. Only the owner can edit a profile.
- Checked with simulated users against the live project: outsiders and anon see nothing, direct membership inserts and ownership changes are refused, members never see invite tokens.

In the app: the pill menu lists the user's gardens, and the ⋯ on each one's row offers Share garden (owner) or Leave garden (member) for that garden. The chosen garden is remembered per account on each device. A garden that is no longer reachable falls back to the user's own with a notice.

Garden spaces are gardens that belong to nobody's own account: the + after Gardens in the pill menu makes one (`owner_id` set, `user_id` null), and its owner shares, renames or deletes it like any garden. Deleting takes its members and link with it.

Saves are compare-and-swap on `rev`. When someone wrote first, the client fetches their version and merges by plant and cell id (`src/core/merge.ts`), then retries. Still lost: the same field of the same cell changed by two people at once (the later save wins), and two different reorders of the same list.

## Collaborative plants

One plant shared by link (`https://cells.garden/#plant=<token>`) into other people's own gardens. The plant keeps its cells in a `plants` row; each garden that holds it keeps a copy in its blob, marked with `sharedPlantId`, so it still works offline. Everyone who has it edits the same row: compare-and-swap on `rev`, merged by cell id, pushed to the others over realtime. Where the plant stands is each garden's own.

In the app: the share icon on a plant's card. The owner gets a link, sees who has the plant, can remove people or stop sharing. Someone who joined can leave. Leaving or stopping keeps every copy.

## Assigning people and notifications

A cell can be assigned to anyone who can see it: the owner and members of its garden, and for a shared plant everyone who has the plant. Their ids sit on the cell (`assignees`) in the garden blob and the plant row, so they sync and merge like any field; their pictures show at the cell's edge. Nothing new in the database is needed for that.

Being assigned by someone else notifies you. The app saves the cell, then calls the Edge Function `notify` (`functions/notify/index.ts`) with the user's token. The function trusts nothing in the request: with the service role it checks that the caller can open the garden, that the saved cell names each recipient, and that each recipient can see the cell (garden owner or member, or on the shared plant). It takes the text from the saved garden and the name from the caller's profile, writes one `notifications` row per person, and sends a Web Push to each of their devices (VAPID, aes128gcm, WebCrypto only, no dependencies). A device whose push service answers 404 or 410 is forgotten. At most 30 notifications per sender per minute, and the same cell from the same person once per ten minutes.

The bell opens the inbox whether the board is visible or hidden. Opening it leaves unread assignments alone. Tap a notification to read it and open its cell, or use ✓ to mark it as read without leaving the list. **Mark all read** keeps the notifications in the inbox. Swipe left or use × to dismiss one, or choose **Clear all** to empty the inbox. Both bulk actions include older pages and leave newer assignments alone.

Clearing marks notifications read and sets `dismissed_at`. Other devices receive the change over realtime. The rows stay in the table for the sender's rate limit and duplicate checks. Until 0015 is applied, the bell still lists notifications and lets recipients mark them read.

Only the web app and installed PWA get pushes. On iPhone and iPad that needs iOS 16.4 or later and the app added to the Home Screen and opened from there. Tapping a notification opens the app on that cell (`#cell=...&project=...&garden=...`).

Until the function is deployed, assigning still works and nobody is notified; until 0012 is run, the app shows no Notifications at all.

### Set up (once)

1. Apply the migrations in order, including `0012_notifications.sql`, `0013_push_keys.sql` and `0015_notification_dismissal.sql`.
2. Deploy `functions/notify/index.ts` as the `notify` Edge Function. It has no imports. Keep JWT verification on; the handler also validates the user token against Supabase Auth before accessing data.
3. No keys need copying. Supabase provides its server credentials. On first use the function creates a VAPID pair and stores it in `private.push_keys` through a service-only RPC. Concurrent first calls use the same persistent pair. The app requests only the public key before showing the Turn on button. Never delete the stored pair unless intentionally rotating it: existing devices must subscribe again after a rotation.
4. **Try it on an iPhone** (iOS 16.4+). Open `https://cells.garden` (or `dev.cells.garden`) in Safari, Share, Add to Home Screen, open it from the Home Screen and sign in (the Home Screen app keeps its own sign-in). Settings, Notifications, Turn on, Allow. From another account in a garden you both share, right-click (or hold) a cell, Assign, pick the iPhone's account. Lock the phone. The notification arrives with the cell's text, the icon shows the unread count, and tapping it opens the app on the cell. Open the bell and choose **Mark all read** to clear the count.

If nothing arrives: Edge Functions, `notify`, Logs shows what the function did (`push refused` with the push service's status). `select * from push_subscriptions` shows the devices; `select * from notifications order by created_at desc` the rows.

## Sync model

The main README's Storage and sync covers the stores. On top of that:

- On sign-in the mirror (`cells.garden/v1/user/<uid>`) wins over the cloud only when this device edited offline, and is then merged over the last base it synced. `cells.garden/v1/claimedBy` remembers which account took the anonymous garden.
- Two pages signing in at the same moment (new tab + side panel) are serialised with `navigator.locks`; the store also re-checks for an existing row before inserting and follows the newest row per user in realtime.
- Sign-out shows the anonymous garden again and never writes the account's data into it.
