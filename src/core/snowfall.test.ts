import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flakeCounts, startSnowfall, windAt } from './snowfall';

test('a bigger sky holds more flakes, far ones the most and near ones the fewest', () => {
    const [far, mid, near] = flakeCounts(100, 180);
    assert(far > mid && mid > near && near > 0, `${far} ${mid} ${near}`);
    const twice = flakeCounts(200, 180);
    assert(Math.abs(twice[0] - far * 2) <= 1);
});

test('the wind gusts both ways and stays a breeze', () => {
    const winds = Array.from({ length: 600 }, (_, s) => windAt(s));
    assert(Math.min(...winds) < -1 && Math.max(...winds) > 1);
    assert(winds.every(w => Math.abs(w) <= 2.4));
});

test('one frame splits the original one-pixel flakes across both sides of the plants', () => {
    let tick: FrameRequestCallback;
    let frame = 0;
    const win = {
        requestAnimationFrame(callback: FrameRequestCallback) { tick = callback; return ++frame; },
        cancelAnimationFrame(id: number) { assert.equal(id, frame); },
    };
    const layer = () => {
        const flakes: number[] = [];
        const context = {
            globalAlpha: 1,
            clearRect() { flakes.length = 0; },
            fillRect(_x: number, _y: number, w: number, h: number) {
                assert.equal(w, 1);
                assert.equal(h, 1);
                flakes.push(this.globalAlpha);
            },
        };
        const canvas = {
            ownerDocument: { defaultView: win }, isConnected: true,
            clientWidth: 400, clientHeight: 720, getContext: () => context,
        } as unknown as HTMLCanvasElement;
        return { canvas, flakes };
    };
    const back = layer(), front = layer();
    const stop = startSnowfall(back.canvas, front.canvas, 4);
    assert.equal(frame, 1);
    tick!(1000);
    const [far, mid, near] = flakeCounts(100, 180);
    assert.equal(back.flakes.length, far + mid);
    assert.equal(front.flakes.length, near);
    assert(back.flakes.every(opacity => opacity < 1));
    assert(front.flakes.every(opacity => opacity === 1));
    stop();
    tick!(1100);
    assert.equal(frame, 2);
});
