import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Test real HTML with synthetic values. No requests to the email or auth service. */
export async function checkEmail(browser, base, shot) {
    const read = path => readFileSync(new URL('../' + path, import.meta.url));
    const body = read('supabase/templates/sign-in.html').toString();
    const settings = read('supabase/config.toml').toString();
    assert.deepEqual([...settings.matchAll(/^\[auth\.email\.template\.(.+)\]$/gm)].map(m => m[1]), ['magic_link', 'confirmation']);
    assert.equal(settings.match(/content_path = "\.\/supabase\/templates\/sign-in\.html"/g)?.length, 2);
    assert.deepEqual(body.match(/\{\{.*?\}\}/g), ['{{ .ConfirmationURL }}', '{{ .Token }}']);
    assert.doesNotMatch(body, /<script|<form|<iframe|on(?:load|error)=/i);
    const forest = await fetch(new URL('mail/forest.png', base));
    assert.equal(forest.status, 200);
    assert.equal(forest.headers.get('content-type')?.split(';')[0], 'image/png');
    assert.deepEqual(Buffer.from(await forest.arrayBuffer()), read('src/assets/bg_image.png'));
    for (const [width, colorScheme, blocked, token] of [
        [390, 'dark', false, '014725'], [461, 'light', false, '01472583'], [290, 'dark', true, '0147258369'],
    ]) {
        const page = await browser.newPage({ viewport: { width, height: 640 }, colorScheme });
        const link = 'https://example.test/verify?token=sample&type=email';
        const requests = [];
        await page.route('**/*', route => {
            requests.push(route.request().url());
            return blocked ? route.abort() : route.fulfill({ contentType: 'image/png', body: read('src/assets/bg_image.png') });
        });
        await page.setContent(body.replace('{{ .ConfirmationURL }}', link.replace('&', '&amp;')).replace('{{ .Token }}', token));
        assert.deepEqual(requests, ['https://cells.garden/mail/forest.png']);
        assert.equal(await page.locator('a').getAttribute('href'), link);
        assert.equal(await page.locator('div.garden-code').innerText(), token);
        assert.ok((await page.locator('a').boundingBox()).height >= 44);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
            && document.querySelector('.garden-code').getBoundingClientRect().bottom < innerHeight));
        await shot(page, 'sign-in-' + width + '.png');
        await page.close();
    }
}
