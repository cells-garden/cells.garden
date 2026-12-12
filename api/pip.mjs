import { createPipService } from '../server/pip-service.mjs';
import { notionAccounts } from '../server/pip-notion-auth.mjs';

const origin = 'https://dev.cells.garden';
const enabled = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'dev';
const accounts = notionAccounts({ origin, secret: process.env.PIP_NOTION_KEY, token: process.env.PIP_NOTION_READ_WRITE_TOKEN });
const handle = createPipService({
    origin, accounts,
    endpoint: process.env.PIP_ENDPOINT,
    key: process.env.PIP_KEY,
    model: process.env.PIP_MODEL,
    agentEndpoint: process.env.PIP_AGENT_ENDPOINT,
    agentKey: process.env.PIP_AGENT_KEY,
    authUrl: process.env.PIP_AUTH_URL,
    publicKey: process.env.PIP_PUBLIC_KEY,
});

export default {
    fetch(request) {
        if (!enabled || new URL(request.url).origin !== origin) {
            return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        }
        if (request.method === 'GET' && accounts && new URL(request.url).searchParams.has('state')) return accounts.callback(request);
        return handle(request);
    },
};
