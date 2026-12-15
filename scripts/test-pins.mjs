import assert from 'node:assert/strict';

/** Folding a note or changing its content must never move its controls. */
export async function checkPinTitles(page, shot) {
    const item = page.locator('.garden-item.draggable-cell').first();
    const id = await item.getAttribute('data-id');
    await item.click({ button: 'right' });
    await page.getByText('Pin to garden', { exact: true }).click();
    const pin = page.locator('.garden-pin').first();
    const title = pin.locator('button.garden-pin-title');
    const editor = pin.getByRole('textbox', { name: 'Edit cell title' });
    await title.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const geometry = () => pin.evaluate(card =>
        ['.garden-pin-remove', '.garden-pin-title span', '.garden-pin-jump'].map(selector => {
            const box = card.querySelector(selector).getBoundingClientRect();
            return [box.x, box.y, box.width, box.height];
        }));
    await title.click({ button: 'right' });
    await editor.fill('Mineral name');
    await editor.press('Enter');
    assert.equal(await item.innerText(), 'Mineral name');
    assert.equal(await page.locator('.garden-context-menu').count(), 0);
    const original = await geometry();
    for (const [view, body] of [
        ['text', 'Click the pin to find the cell. Click the title to fold.'],
        ['checklist', '- [ ] Divide the task\n- [x] Add checkboxes\n- [ ] Bullet points'],
    ]) {
        assert.equal(await pin.locator('.garden-pin-edit').innerText(), '');
        await pin.locator('.garden-pin-paper').click();
        await pin.locator('textarea').fill(body);
        if (view === 'checklist') {
            // Obsidian handles this shortcut at the window before it reaches
            // the editor. Its keyup still goes to the focused textarea.
            await page.evaluate(() => {
                window.addEventListener('keydown', function handle(event) {
                    if (event.key !== 'Enter' || !event.ctrlKey) return;
                    window.removeEventListener('keydown', handle, true);
                    event.preventDefault();
                    event.stopPropagation();
                }, true);
            });
        }
        await pin.locator('textarea').press('Control+Enter');
        assert.equal(await pin.locator('textarea').count(), 0, 'the editing shortcut saves and closes the note');
        await page.mouse.move(350, 390);
        assert.deepEqual(await geometry(), original, view + ' keeps the header in place');
        await shot(page, 'note-' + view + '.png');
        // The dark lower edge is part of the title sprite. Painting the
        // translucent backing over it washes it out only on open notes.
        const head = await pin.locator('.garden-pin-head').boundingBox();
        const clip = { x: head.x + 70, y: head.y + head.height - 5, width: 100, height: 1 };
        const rim = await page.screenshot({ clip });
        await title.click();
        assert.deepEqual(await geometry(), original, view + ' folds in place');
        assert.equal(await pin.locator('.garden-pin-body').isVisible(), false);
        assert(rim.equals(await page.screenshot({ clip })), view + ' preserves the title edge when folded');
        await shot(page, 'note-' + view + '-folded.png');
        await title.click();
        assert.deepEqual(await geometry(), original, view + ' reopens in place');
    }
    await title.press('F2');
    await editor.fill('Discard this');
    await editor.press('Escape');
    assert.equal(await title.innerText(), 'Mineral name');
    await title.click();
    const cdp = await page.context().newCDPSession(page);
    const r = await title.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + 30, y: r.y + 12 }] });
    await page.waitForTimeout(600);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await editor.fill('Plant basil');
    await editor.press('Enter');
    assert.equal(await title.getAttribute('aria-expanded'), 'false', 'holding a title never toggles the note');
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await title.innerText(), 'Plant basil');
    assert.equal(await item.getAttribute('data-id'), id);
    assert.equal(await item.innerText(), 'Plant basil', 'the original cell keeps the new title');
    await title.click();
    assert(await pin.locator('input[type=checkbox]').nth(1).isChecked(), 'renaming preserves the note');
    await pin.locator('.garden-pin-jump').click();
    assert.equal(await page.locator('.garden-item.is-selected').first().getAttribute('data-id'), id);
    await pin.locator('.garden-pin-remove').click();
    await pin.waitFor({ state: 'detached' });
}

// Drag real notes by their grips. All tolerances are measured on screen,
// independently of the stored anchors and the gesture implementation.
export async function checkPinStacks(page, shot) {
    const items = page.locator('.kanban-scroll-container .garden-item[data-id]');
    const tabs = [];
    for (let i = 0; i < 3; i++) {
        const item = items.nth(i);
        const id = await item.getAttribute('data-id');
        await item.click({ button: 'right' });
        await page.getByText('Pin to garden', { exact: true }).click();
        const tab = page.locator('.garden-pin[data-id="' + id + '"]');
        await tab.waitFor();
        tabs.push(tab);
    }
    const [middle, upper, lower] = tabs;
    const stacks = page.locator('.garden-pin-stack:not(.is-dragging)');
    const grip = tab => tab.locator('.garden-pin-remove');
    const near = (a, b) => assert(Math.abs(a - b) < 1, 'Expected ' + a + ' near ' + b);
    const joined = async (a, b, gap = 2) => {
        const first = await a.boundingBox(), next = await b.boundingBox();
        near(first.x, next.x);
        near(first.y + first.height + gap, next.y);
        near(first.width, next.width);
    };
    const drag = async (tab, x, y, preview) => {
        const start = await tab.boundingBox(), g = await grip(tab).boundingBox();
        const sx = g.x + g.width / 2, sy = g.y + g.height / 2;
        await page.mouse.move(sx, sy);
        await page.mouse.down();
        await page.mouse.move(sx + x - start.x, sy + y - start.y, { steps: 6 });
        if (preview) await preview(page.locator('.garden-pin-stack.is-dragging'));
        await page.mouse.up();
    };
    await lower.locator('.garden-pin-title').click();
    await upper.locator('.garden-pin-title').click();
    await drag(lower, 360, 48);
    await drag(upper, 360, 180);
    assert.equal(await stacks.count(), 3);
    const base = await middle.boundingBox();
    const end = base.y + base.height;
    await drag(lower, base.x + 15, end + 2);
    assert.equal(await stacks.count(), 3, 'a vertical match alone must not snap');
    await drag(lower, base.x, end + 17);
    assert.equal(await stacks.count(), 3, 'aligned tabs with a gap stay independent');
    await drag(lower, base.x + 3, end + 4, async preview => {
        near((await preview.boundingBox()).x, base.x);
        near((await preview.boundingBox()).y, end + 2);
    });
    assert.equal(await stacks.count(), 2);
    await joined(middle, lower);
    const height = (await upper.boundingBox()).height;
    await drag(upper, base.x + 4, base.y - height - 4);
    assert.equal(await stacks.count(), 1);
    near((await middle.boundingBox()).y, base.y);
    await joined(upper, middle);
    await joined(middle, lower);
    await middle.locator('.garden-pin-title').click();
    assert((await lower.boundingBox()).y < end, 'folding closes the gap');
    await joined(middle, lower);
    await middle.locator('.garden-pin-title').click();
    await joined(middle, lower);
    await shot(page, '04e-stacked-tabs.png');

    await page.reload({ waitUntil: 'networkidle' });
    await middle.waitFor();
    assert.equal(await stacks.count(), 1);
    assert.equal(await upper.locator('.garden-pin-title').getAttribute('aria-expanded'), 'false');
    await joined(upper, middle);
    await joined(middle, lower);
    await drag(middle, 346, 138);
    assert.equal(await stacks.count(), 2, 'one tab can be pulled out');
    await joined(upper, lower);

    const column = await upper.boundingBox();
    await page.locator('.garden-canvas-viewport').evaluate((viewport, { x, y }) => {
        viewport.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -36, clientX: x, clientY: y, cancelable: true }));
    }, column);
    const scale = (await upper.boundingBox()).width / column.width;
    assert(scale > 1, 'the stack zooms with the canvas');
    await joined(upper, lower, 2 * scale);

    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchStart' || type === 'touchMove' ? [{ x, y }] : [],
    });
    const g = await grip(middle).boundingBox(), before = await middle.boundingBox();
    const last = await lower.boundingBox();
    const align = async (afterPress) => {
        await touch('touchStart', g.x + 10, g.y + 10);
        await afterPress?.();
        await touch('touchMove', g.x + 10 + last.x - before.x + 2, g.y + 10 + last.y + last.height - before.y + 4);
    };
    await align();
    const dragPreview = page.locator('.garden-pin-stack.is-dragging');
    await dragPreview.waitFor({ state: 'visible', timeout: 3000 });
    await touch('touchCancel');
    // The browser can acknowledge touchCancel before delivering pointercancel.
    // Require the temporary copy to disappear before measuring the real card.
    await dragPreview.waitFor({ state: 'detached', timeout: 3000 });
    assert.equal(await page.locator('.garden-pin.is-moving').count(), 0);
    assert.deepEqual(await middle.boundingBox(), before, 'a cancelled snap leaves the note alone');
    // A redraw queued at startup or by sync can land between pressing the
    // grip and the first move. The grip must keep its pointer until release.
    const heldWorld = await page.locator('.garden-world').elementHandle();
    await align(async () => {
        await page.evaluate(() => window.garden.view.scheduleRender());
        await page.waitForTimeout(140);
        assert(await heldWorld.evaluate(el => el.isConnected), 'a queued redraw must wait for the held grip');
    });
    await page.evaluate(() => window.garden.view.onOpen());
    assert(await page.locator('.is-dragging .garden-pin').isVisible(), 'a redraw must not interrupt a moving note');
    await touch('touchEnd');
    await page.waitForFunction(el => !el.isConnected, heldWorld);
    await heldWorld.dispose();
    assert.equal(await stacks.count(), 1, 'touch can snap the detached tab to the bottom');
    await joined(lower, middle, 2 * scale);
    await grip(upper).tap();
    await upper.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.garden-pin').count(), 2, 'tapping the grip still unpins only one tab');
    await joined(lower, middle, 2 * scale);
    await cdp.detach();

    // Restore legacy floating notes at different zoom levels. One stored
    // the header below the paper. Neither may invert after a reload.
    await page.evaluate(() => {
        const key = 'cells.garden/v1/pins';
        const world = document.querySelector('.garden-world');
        const rect = world.getBoundingClientRect();
        const zoom = rect.width / world.offsetWidth;
        const ground = document.querySelector('.garden-ground-layer').getBoundingClientRect().top;
        const pins = JSON.parse(localStorage.getItem(key));
        pins.forEach((pin, i) => {
            pin.anchor = { x: ((i ? 430 : 50) - rect.left) / zoom, y: ((i ? 262 : 84) - ground) / zoom };
            if (i) pin.anchor.placedAtZoom = zoom * 1.2;
            pin.frame = { width: i ? 220 : 206, height: 50, above: !!i };
            pin.collapsed = false;
        });
        localStorage.setItem(key, JSON.stringify(pins));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await middle.waitFor();
    assert.equal(await page.locator('.garden-pin.opens-above').count(), 0);
    const first = await lower.boundingBox(), lastTitle = await middle.boundingBox();
    const body = await lower.locator('.garden-pin-body').boundingBox();
    const paper = await middle.locator('.garden-pin-body').boundingBox();
    near(paper.y, lastTitle.y + lastTitle.height);
    near(lastTitle.y, 262 - (204 - 50) / 1.2);
    await drag(middle, first.x + 3, body.y + body.height + 3, async preview => {
        const head = await preview.locator('.garden-pin-head').boundingBox();
        const sheet = await preview.locator('.garden-pin-body').boundingBox();
        near(sheet.x, body.x);
        near(head.y, body.y + body.height + 2);
        near(sheet.y, head.y + head.height);
        near(sheet.width, body.width);
    });
    assert.equal(await stacks.count(), 1);
    await joined(lower, middle);
    near((await lower.boundingBox()).y, first.y);
    assert.equal(await stacks.locator('.garden-pin-body:visible').count(), 2);
    await shot(page, '04f-joined-previews.png');
    await drag(middle, 430, 180);
    assert.equal(await page.locator('.garden-pin.opens-above').count(), 0);
    const loose = await middle.boundingBox(), looseBody = await middle.locator('.garden-pin-body').boundingBox();
    near(loose.y, 180);
    near(looseBody.y, loose.y + loose.height);
}
