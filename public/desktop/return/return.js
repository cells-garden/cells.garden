(() => {
    const params = new URLSearchParams(location.search);
    const fragment = location.hash;
    history.replaceState(null, '', location.pathname);

    const code = params.get('code');
    const valid = !fragment && params.size === 1 && code !== null &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code);
    document.addEventListener('DOMContentLoaded', () => {
        const error = document.getElementById('error');
        if (!valid) {
            error.hidden = false;
            return;
        }
        const handoff = document.getElementById('handoff');
        const field = document.getElementById('code');
        field.value = code;
        field.addEventListener('focus', () => field.select());
        field.addEventListener('click', () => field.select());
        handoff.hidden = false;
        // A trip through browser history must not restore a previous sign-in.
        window.addEventListener('pagehide', () => {
            field.value = '';
            handoff.hidden = true;
            error.hidden = false;
        }, { once: true });
    }, { once: true });
})();
