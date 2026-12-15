// The registered OAuth redirect is deliberately limited to the dev deployment.
import { handle } from '../../notion/connection/server.mjs';
import { gardenPositions } from '../../notion/connection/placement.mjs';

let positions;

export default function notion(request, response) {
    const env = process.env;
    if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'dev' || request.headers.host !== 'dev.cells.garden') {
        response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
        return;
    }
    // The existing private Notion store is connected to Preview only.
    positions ??= gardenPositions(env.PIP_NOTION_READ_WRITE_TOKEN, env.NOTION_SESSION_KEY);
    return handle(request, response, {
        origin: 'https://dev.cells.garden',
        client: env.NOTION_CLIENT_ID,
        secret: env.NOTION_CLIENT_SECRET,
        key: env.NOTION_SESSION_KEY,
        positions,
    });
}
