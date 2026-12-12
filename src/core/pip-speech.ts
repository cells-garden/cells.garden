export interface SpeechCapture {
    release: () => void;
    cancel: () => void;
}

interface SpeechCallbacks {
    onStatus: (text: string) => void;
    onError: (message: string) => void;
    onTranscript: (text: string) => void;
}

interface Recognition {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onstart: () => void;
    onresult: (event: { results: SpeechRecognitionResultList }) => void;
    onerror: (event: { error: string }) => void;
    onend: () => void;
    start(): void;
    stop(): void;
    abort(): void;
}

const unavailable = 'Voice input is unavailable here. You can type instead.';
const denied = 'Allow microphone access, then hold Pip again or type.';
const silence = 'No speech detected. Hold Pip again or type.';

/** One press, one recognition session. Never publish a partial phrase while
 * the pointer is down or let a late permission grant start a new capture. */
export function beginSpeech({ onStatus, onTranscript, onError }: SpeechCallbacks): SpeechCapture {
    const api = window as Window & {
        SpeechRecognition?: new () => Recognition;
        webkitSpeechRecognition?: new () => Recognition;
    };
    const Constructor = api.SpeechRecognition ?? api.webkitSpeechRecognition;
    let speech: Recognition;
    let started = false;
    let released = false;
    let ended = false;
    let done = false;
    let words = '';
    let timer: number | undefined;

    function abort() {
        try { speech?.abort(); } catch { /* The browser may already have stopped. */ }
    }
    function cancel() {
        if (done) return;
        done = true;
        words = '';
        window.clearTimeout(timer);
        if (!ended) abort();
    }
    function fail(message: string) {
        if (done) return;
        cancel();
        onError(message);
    }
    function finish() {
        if (done || !released) return;
        if (!words) return fail(silence);
        const text = words;
        cancel();
        onTranscript(text);
    }
    function release() {
        if (done || released) return;
        released = true;
        if (ended) return finish();
        if (!started && !words) return fail('After allowing microphone access, hold Pip again or type.');
        onStatus('Finishing…');
        // stop() can still deliver a corrected final result. Fall back to the
        // latest interim phrase if the browser never delivers the end event.
        timer = window.setTimeout(finish, 2000);
        try { speech.stop(); } catch { fail(unavailable); }
    }

    const capture = { cancel, release };
    if (!Constructor) {
        fail(unavailable);
        return capture;
    }
    try {
        speech = new Constructor();
        speech.lang = navigator.language;
        speech.continuous = true;
        speech.interimResults = true;
        speech.onstart = () => {
            if (done || released) return abort();
            started = true;
            onStatus('Listening…');
        };
        speech.onresult = ({ results }) => {
            if (done || ended) return;
            // Results are cumulative. Each update can replace previous guesses.
            words = Array.from(results, row => row[0]?.transcript.trim()).filter(Boolean).join(' ');
        };
        speech.onerror = ({ error }) => {
            if (error === 'not-allowed' || error === 'service-not-allowed') fail(denied);
            else fail(error === 'no-speech' ? silence : unavailable);
        };
        speech.onend = () => {
            if (done || ended) return;
            ended = true;
            if (released) finish();
            else if (!words) fail(silence);
            else onStatus('Release to send.');
        };
        onStatus('Starting microphone…');
        speech.start();
    } catch (error) {
        fail(error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name) ? denied : unavailable);
    }
    return capture;
}
