# cells.garden for Notion

| Goal | Start here |
| --- | --- |
| Connect a task database from your browser | [Notion connection](#notion-connection) |
| Grow a live garden inside a Notion page and check off tasks there | [Native block](#native-block) |
| Work with live tasks on a computer without publishing a Worker | [Local garden](#local-garden) |
| Copy Notion tasks into a garden in the web app, extension or Obsidian | [File import](#file-import) |
| Try a sample without signing in | [Example file](fixtures/tasks.notion.json) |

## Notion connection

Open [cells.garden for Notion](https://dev.cells.garden/notion/) to try the sample or connect a database. Checking off a sample task changes only the preview.

On a phone, open the garden in Safari or Chrome. You can save the link as a bookmark on a Notion page. [Notion mobile cannot sign in to an embedded website](https://www.notion.com/help/embed-and-connect-other-apps). Use the same browser when you return to your connected garden.

1. Select **Connect Notion** and choose the workspace. Share the task database itself. Selecting a parent page also grants access to its children.
2. Pick the database and its completion checkbox. If it has no checkbox, add one in Notion and select **Refresh databases**.
3. Select **Open garden**. Open a row from its title or plant part. The checkbox changes the original row, including for people who share it. The list refreshes when the window regains focus and every 30 seconds while visible.
4. Choose **Change database** to switch sources. Use **Disconnect** to revoke this authorization and clear its cookies. You can also manage access in Notion under **Settings → Connections**.

The browser connection runs without a Worker or a separate garden account. One plant holds up to ten tasks. Use **Show more tasks** to load up to 999 rows. See the [privacy policy](https://dev.cells.garden/notion/privacy/) and [terms of use](https://dev.cells.garden/notion/terms/).

### Connection development

The [public connection](https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview) uses OAuth with read and update content capabilities. Its registered callback is `https://dev.cells.garden/api/notion/callback`. The server entry point accepts only the `dev` preview on that host. Set `NOTION_CLIENT_ID` and the private `NOTION_CLIENT_SECRET` and `NOTION_SESSION_KEY` values on that branch. The session key is 32 random bytes encoded in hexadecimal. Use Vercel’s Secret type for both private values. Never expose them through a browser environment variable. Rotating the session key signs browsers out.

Run `npm ci`, `npm run build:connection`, `npx playwright install chromium webkit` and `npm run test:connection` from the repository root. Tests use the real callback and encrypted cookies on loopback with a simulated Notion API. They require no credentials. `npm run build:web` also builds the connection into `dist/notion`. The Notion app and the regular garden have separate builds and neither precaches Notion task data.

## Native block

The block uses the viewer’s Notion permissions. It reads a **Tasks** database and writes only the mapped **Done** checkbox when someone changes it in the task list. Open a task by selecting its title or its part of the plant. The garden follows the live rows, with up to ten tasks per plant. Incomplete tasks appear as minerals and checked tasks become stems.

The list loads up to 100 active rows in title order. **Show more tasks** increases the limit in groups of 100 up to 999. Rows with inaccessible task fields are omitted. Each block instance can use a different data source. The block needs no API token, external network grants or cells.garden account. It keeps its data in Notion.

### Build and preview

Use Node.js 24 and a current npm. From the repository root, install both sets of dependencies. The block imports the same renderer and artwork used by the app.

```sh
npm ci
npm ci --prefix notion/block
npm run build:notion
npx playwright install chromium
npm run test:notion
```

The browser check loads the built block and its SDK in an iframe. A local test host supplies sample rows, exercises task clicks and checkbox changes, then denies editing and reading. Set `SCREENSHOTS` to an output folder to save desktop and phone captures.

Install the [Notion CLI](https://developers.notion.com/cli/get-started/installation) and run `npm run dev:notion` from the repository root. Open the local dev shell link it prints. The first run adds six example tasks if no local task file exists. Check off **Water the seedlings** and watch the plant change. The examples stay on this computer.

Use **Workspace** to add rows and **Bindings → Data access** to map a different local source. From a Notion page, you can also use the block URL under **Develop locally** while the server is running. Opening the built HTML on its own cannot provide the Notion host.

### Add to a workspace

You need a workspace where you can create Workers and edit the target page. The following commands publish the block definition to the selected workspace. Run them from `notion/block` when you are ready to publish.

```sh
ntn login
ntn workers availability
ntn workers deploy --local-build --name cells-garden
```

1. On a Notion page, type `/cells-garden` and select **cells.garden**.
2. Open **Data access** in the block settings and connect **Tasks** to your database. Map **Task name** to its title and **Done** to a checkbox. The actual column names can differ.
3. Give viewers access to the page and its task source. People who can view but cannot edit a row can still open it. A failed checkbox update shows an error and restores the most recent value.

For subsequent updates use `ntn workers deploy --local-build` in the same project. Build locally so the block can include the shared renderer and artwork from the repository root. Keep the Worker’s `garden` key stable. See Notion’s [Worker reference](https://developers.notion.com/workers/reference/sdk) and [custom block permissions](https://developers.notion.com/custom-blocks/guides/security).

## Local garden

The local garden opens in your browser and uses your signed-in [Notion CLI](https://developers.notion.com/cli/get-started/authentication). You can use it even when the workspace cannot create a Worker. Task changes go to the connected database. Select a title to open its page in Notion.

1. Follow the [build steps](#build-and-preview) and install the Notion CLI.
2. Run `ntn login` and choose the workspace that holds your database. On Windows, if the CLI cannot find its configuration directory, set `$env:NOTION_HOME = "$HOME/.config/notion"` in PowerShell first.
3. Use a database with a title called **Task name** and a checkbox called **Done**. Run `ntn datasources resolve <database-id>` and copy the hyphenated data source ID.
4. From the repository root, run `npm run notion:desktop -- --data-source <data-source-id> --open`. Omit `--open` to print the local URL instead.

The garden refreshes when you return to its window and every 20 seconds while visible. Use **Refresh** to read changes sooner. It loads 100 rows at a time, up to 999. Each check or uncheck changes only **Done** on that row. The garden checks that the row still belongs to the source before writing.

The server listens on this computer only. The CLI keeps the sign-in outside the browser. The browser receives task titles, completion states and IDs for links. Keep the local URL private. Stop the process with Ctrl+C or close the tab and the server exits after an hour without requests.

## File import

The local command creates a snapshot. It never writes to Notion. To refresh the garden, run it again and import the new file into the same garden. Each source and task carries a stable Notion ID, even when titles change. This path has no background process or live connection.

For a quick trial, use [the example snapshot](fixtures/tasks.notion.json) directly. In the signed-in web app, Chrome extension or Obsidian, choose **Export or import → Files…**, select the file, review the preview and choose **Import Notion tasks**. The chosen garden’s usual sharing and sync rules apply.

The first import creates one plant per data source. A later import updates the same page IDs and keeps your notes and assignments. A task you edited or moved in the garden stays as you left it. The preview counts those protected tasks. Missing rows remain in the garden. Share a garden only with people who should see the imported titles and links.

### Read a database

1. Create a [Notion internal connection](https://developers.notion.com/guides/notion-api/quick-start) with read content access and share the original database with it.
2. Set `NOTION_TOKEN` or `NOTION_API_KEY` in your environment or the repository’s ignored `.env.local`. Keep it out of `.env`, shell arguments, browser code and all `VITE_` variables. Environment variables take precedence.
3. From the repository root, run one of these commands with your own database link or data source ID.

```sh
npm run notion -- --database "https://app.notion.com/p/77777777000040008000000000000001"
npm run notion -- --data-source 88888888-0000-4000-8000-000000000001
```

A database can hold several [data sources](https://developers.notion.com/reference/database). The command lists choices and stops when the database has more than one. Run it again with `--data-source` and the desired ID. A link’s view filter does not restrict the export. The command queries all active task pages the connection can read in the selected source.

A new `.notion.json` file is saved in your home folder. To select a different location, add `--out "path/to/tasks.notion.json"`. Choose a private folder outside the repository. Existing files are never overwritten. The file contains the source ID and name, task IDs and titles, layers and completion flags. Page bodies, other columns and credentials stay out of it.

### Choose task properties

| Option | Behavior |
| --- | --- |
| `--name "Herbs"` | Set the plant name. Online reads use the source name by default. |
| `--status "Workflow"` | Pick a Status, Select or Checkbox column. By default the command looks for a single Status property, then a supported column named Status, Done, Completed or Complete. |
| `--done "Shipped" --done "Closed"` | Set the full list of completed labels, ignoring case. By default a native Status uses Notion’s Complete group. Select and CSV values use Done, Complete, Completed, True or Yes. Checkboxes use their actual state. |
| `--layer "Garden layer"` | Map a Select or Status column to Minerals, Roots, Stem or Flowers. Blank layers follow the default of Minerals for open tasks and Stem for completed ones. |

### Convert a CSV offline

Use a UTF-8 table export with a **Page ID** column containing stable page UUIDs. In Notion, an `id()` [formula](https://www.notion.com/help/formula-syntax) can supply the column. This prevents a title edit or a second task with the same name from creating a new identity. The default task columns are **Name** and **Status**. Change the header names with `--id`, `--title` and `--status`. Use the source’s own ID consistently, including when switching between CSV and API exports. CSV mode never reads a token or contacts Notion.

Try the included [CSV](fixtures/tasks.csv) from the repository root.

```sh
npm run notion -- --csv notion/fixtures/tasks.csv --data-source 88888888-0000-4000-8000-000000000001 --name Herbs --layer Layer
```

### Limits and checks

The command uses the [data source query API](https://developers.notion.com/reference/query-a-data-source) with version `2026-12-01`. It requests the title and mapped properties, follows pagination and respects temporary [rate limits](https://developers.notion.com/reference/request-limits). The export stops on duplicate IDs, empty titles, unknown layers, missing columns and incomplete API results. Limits are 10,000 tasks, 5 MiB per output file, 200 characters per plant name and 2,000 per task title. Split larger lists into separate sources.

Run `npm run notion -- --help` for all options. Run `node --test notion/sync.test.mjs` to check the file converter and API adapter with offline fixtures.
