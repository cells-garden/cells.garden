import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { beginSpeech } from './pip-speech';

// Stub both entry points before every capture. No browser permission, microphone
// or network is involved in these tests.
function setup(t: TestContext, mode: 'standard' | 'prefixed' | 'unsupported' | 'blocked' = 'standard') {
    const status: string[] = [];
    const errors: string[] = [];
    const transcripts: string[] = [];
    let recognition!: FakeRecognition;
    class FakeRecognition {
        lang = '';
        continuous = false;
        interimResults = false;
        stops = 0;
        aborts = 0;
        onstart!: () => void;
        onend!: () => void;
        onerror!: (event: { error: string }) => void;
        onresult!: (event: { results: unknown }) => void;
        start() {
            recognition = this;
            if (mode === 'blocked') throw new DOMException('Denied', 'NotAllowedError');
        }
        stop() { this.stops++; }
        abort() { this.aborts++; }
        result(final: boolean, ...phrases: string[]) {
            this.onresult({ results: phrases.map(transcript => Object.assign([{ transcript }], { isFinal: final })) });
        }
    }
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const api = {
        setTimeout, clearTimeout,
        SpeechRecognition: mode === 'standard' || mode === 'blocked' ? FakeRecognition : undefined,
        webkitSpeechRecognition: mode === 'prefixed' ? FakeRecognition : undefined,
    };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: api });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    });
    const capture = beginSpeech({
        onStatus: message => status.push(message),
        onError: message => errors.push(message),
        onTranscript: text => transcripts.push(text),
    });
    t.after(capture.cancel);
    return { capture, recognition, status, errors, transcripts };
}

for (const mode of ['standard', 'prefixed'] as const) {
    test(mode + ' recognition waits for release and the corrected final result', t => {
        const { capture, recognition, status, errors, transcripts } = setup(t, mode);
        assert.equal(recognition.lang, navigator.language);
        assert.ok(recognition.continuous && recognition.interimResults);
        assert.deepEqual(status, ['Starting microphone…']);
        recognition.onstart();
        recognition.result(false, 'Draw', 'a black cloud');
        assert.deepEqual(transcripts, []);
        capture.release();
        capture.release();
        assert.equal(recognition.stops, 1);
        assert.deepEqual(status, ['Starting microphone…', 'Listening…', 'Finishing…']);
        recognition.result(true, 'Draw ', ' a black crow.');
        recognition.onend();
        recognition.onend();
        capture.cancel();
        assert.deepEqual(transcripts, ['Draw a black crow.']);
        assert.deepEqual(errors, []);
        assert.equal(recognition.aborts, 0);
    });
}

test('a completed utterance while held is never delivered until release', t => {
    const { capture, recognition, transcripts } = setup(t);
    recognition.onstart();
    recognition.result(true, 'First sketch');
    recognition.onend();
    assert.deepEqual(transcripts, []);
    capture.release();
    assert.deepEqual(transcripts, ['First sketch']);
    assert.equal(recognition.stops, 0);
});

test('a missing end event falls back to the last interim result once after release', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { capture, recognition, transcripts } = setup(t);
    recognition.onstart();
    recognition.result(false, 'First sketch');
    recognition.result(false, 'Final sketch');
    capture.release();
    t.mock.timers.tick(2500);
    assert.equal(recognition.aborts, 1);
    recognition.result(true, 'Too late');
    recognition.onend();
    assert.deepEqual(transcripts, ['Final sketch']);
});

for (const afterRelease of [false, true]) {
    test('cancel ' + (afterRelease ? 'while finishing' : 'while recording') + ' drops all callbacks', t => {
        const { capture, recognition, errors, transcripts } = setup(t);
        recognition.onstart();
        recognition.result(false, 'Discard this');
        if (afterRelease) capture.release();
        capture.cancel();
        capture.cancel();
        capture.release();
        recognition.result(true, 'Late transcript');
        recognition.onerror({ error: 'aborted' });
        recognition.onend();
        assert.equal(recognition.aborts, 1);
        assert.deepEqual(transcripts, []);
        assert.deepEqual(errors, []);
    });
}

test('letting go during the permission prompt also stops a late start', t => {
    const { capture, recognition, status, transcripts, errors } = setup(t);
    capture.release();
    assert.equal(recognition.aborts, 1);
    recognition.onstart();
    recognition.result(true, 'Must not be heard');
    recognition.onend();
    assert.equal(recognition.aborts, 2);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /microphone access/);
    assert.deepEqual(status, ['Starting microphone…']);
    assert.deepEqual(transcripts, []);
});

for (const mode of ['unsupported', 'blocked'] as const) {
    test(mode + ' speech offers typing immediately', t => {
        const { capture, errors, transcripts } = setup(t, mode);
        assert.equal(errors.length, 1);
        assert.match(errors[0], mode === 'blocked' ? /microphone access/ : /Voice input/);
        assert.match(errors[0], /type/);
        capture.release();
        assert.deepEqual(transcripts, []);
    });
}

test('permission denial discards any interim words and reports a single actionable error', t => {
    const { capture, recognition, errors, transcripts } = setup(t);
    recognition.result(false, 'Never send');
    recognition.onerror({ error: 'not-allowed' });
    recognition.onend();
    capture.release();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /microphone access/);
    assert.deepEqual(transcripts, []);
});

test('silence produces feedback without an empty transcript', t => {
    const { capture, recognition, errors, transcripts } = setup(t);
    recognition.onstart();
    recognition.result(false, '   ');
    capture.release();
    recognition.onend();
    assert.match(errors[0], /No speech/);
    assert.deepEqual(transcripts, []);
});
