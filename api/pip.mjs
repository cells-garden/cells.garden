import { createPipService } from '../server/pip-service.mjs';

const origin = 'https://dev.cells.garden';
const enabled = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'dev';
const handle = createPipService({
    origin,
    endpoint: process.env.PIP_ENDPOINT,
    key: process.env.PIP_KEY,
    keyHeader: process.env.PIP_KEY_HEADER,
    authUrl: process.env.PIP_AUTH_URL,
    publicKey: process.env.PIP_PUBLIC_KEY,
});

export default {
    fetch(request) {
        if (!enabled || new URL(request.url).origin !== origin) {
            return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        }
        return handle(request);
    },
};
