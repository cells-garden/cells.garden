import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';

/** Match the browser build in local, hosted and clean test checkouts. */
export function publicConfig(mode, root) {
    const defaults = JSON.parse(readFileSync(join(root, 'config/public-supabase.json'), 'utf8'));
    const env = loadEnv(mode, root, ['VITE_SUPABASE_', 'SUPABASE_']);
    const url = (env.VITE_SUPABASE_URL ?? env.SUPABASE_URL ?? defaults.url).trim();
    const key = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_PUBLISHABLE_KEY ?? defaults.publishableKey).trim();
    if (key.startsWith('sb_secret_')) throw new Error('Use a publishable key for browser builds.');
    return { url, key };
}
