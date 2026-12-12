/** A half-spread grid in the native 126 × 67 artwork's coordinate system.
 * At rest both halves include the binding. Only the paper inside it can turn.
 */
const columns = 63;
const rows = 67;

export function bookWidth(w: number, h: number, rise = 0) {
    return 0.89 * Math.min(w, 2 * h / (rows / columns + rise));
}

const vertex = `
attribute vec2 grid;
uniform vec2 scale;
uniform vec2 tilt;
uniform float roll;
uniform vec3 pan;
uniform vec2 turns;
uniform float turn;
uniform float side;
uniform bool leaf;
varying vec2 uv;
varying float light;

const float pi = 3.14159265;
const float width = 56.0 / 63.0;

// The bend travels from the lower outside corner towards the hinge.
float angle(float u, float v, float t) {
    float bend = smoothstep(0.0, 1.0, u + 0.62 * (t - 0.5));
    float twist = (v - 0.5) * (0.18 + 0.48 * u);
    float corner = smoothstep(0.42, 1.0, v) * smoothstep(0.52, 1.0, u);
    float lift = sin(pi * t);
    return pi * t + lift * (1.36 * (bend - 0.5) + twist + 0.42 * lift * corner);
}

// Integrate unit tangents along the paper so the curl preserves its length.
vec2 curl(float u, float v, float t) {
    vec2 pos = vec2(0.0);
    for (int i = 0; i < 10; ++i) {
        float a = angle((float(i) + 0.5) * u / 10.0, v, t);
        pos += vec2(cos(a), sin(a));
    }
    return pos * (width * u / 10.0);
}

// Project the raised edge onto another sheet or the block below it.
// As the gap grows, the shadow softens and spreads away from the hinge.
float shadow(float t, float x, float v, float height) {
    if (t <= 0.0 || t >= 1.0) return 0.0;
    vec2 tip = curl(1.0, v, t);
    float gap = max(0.0, tip.y - height);
    float start = tip.x * height / max(tip.y, 0.001);
    float end = tip.x + 0.36 * gap;
    float blur = 0.022 + 0.19 * gap;
    float shade = smoothstep(-blur, blur, x - min(start, end))
                * smoothstep(-blur, blur, max(start, end) - x);
    return shade * (0.46 - 0.24 * abs(x) * gap) * smoothstep(0.0, 0.1, gap);
}

void main() {
    float u = grid.x;
    float v = grid.y;
    float r = leaf ? u * width : u;
    float groove = exp(-20.0 * r);
    float line = v * (leaf ? 56.0 : 67.0);
    float y = (33.5 - line) / 63.0;
    float z = 0.035 * sin(pi * r) - 0.046 * groove;
    float x = side * r;
    light = 1.0 - 0.34 * groove - 0.055 * pow(r, 4.0);
    if (leaf) {
        vec2 arc = curl(u, v, turn);
        x = arc.x;
        // The top corner lags behind the lifted lower corner. Let the
        // paper bow across its height while keeping the spine attached.
        y -= 0.22 * arc.y * (1.0 - v) * (1.0 - v);
        z += 0.002 + arc.y;
        float a = angle(u, v, turn);
        light *= 0.64 + 0.36 * abs(cos(a)) + 0.13 * sin(2.0 * a);
        light *= 1.0 - shadow(turn == turns.x ? turns.y : turns.x, x, v, arc.y);
    } else {
        // Fold the artwork's edge bands down to form the page block and boards.
        float edge = max(r * 63.0 - 56.0, line - 56.0);
        z -= 0.085 * smoothstep(0.0, 5.0, edge);
        light *= 1.0 - 0.18 * smoothstep(0.0, 3.0, edge);
        float a = shadow(turns.x, x, line / 56.0, 0.0);
        float b = shadow(turns.y, x, line / 56.0, 0.0);
        light *= 1.0 - (max(a, b) + 0.26 * min(a, b)) * (1.0 - smoothstep(56.0, 65.0, line));
    }
    uv = vec2(0.5 + 0.5 * side * r, line / 67.0);

    vec3 p = vec3(x, y, z);
    vec2 c = cos(tilt), s = sin(tilt);
    p.xz = vec2(c.y * p.x + s.y * p.z, c.y * p.z - s.y * p.x);
    p.yz = vec2(c.x * p.y + s.x * p.z, c.x * p.z - s.x * p.y);
    p.xy = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * p.xy;
    p.y -= pan.z;
    gl_Position = vec4(scale * p.xy, -0.5 * p.z, 1.0 - p.z / 5.8);
    // Pan after projection so the point between two fingers stays under them
    // regardless of perspective or the local curvature of the paper.
    gl_Position.xy += gl_Position.w * scale * vec2(-2.0, 2.0) * pan.xy;
}
`;

const fragment = `
precision mediump float;
uniform sampler2D before;
uniform sampler2D after;
uniform bool leaf;
varying vec2 uv;
varying float light;
void main() {
    bool back = leaf && !gl_FrontFacing;
    vec4 texel = back
        ? texture2D(after, vec2(1.0 - uv.x, uv.y))
        : texture2D(before, uv);
    if (texel.a == 0.0) discard;
    gl_FragColor = vec4(texel.rgb * light, texel.a);
}
`;

function gridData() {
    const points: number[] = [];
    const indices: number[] = [];
    for (let y = 0; y <= rows; y++) {
        for (let x = 0; x <= columns; x++) {
            const i = points.length / 2;
            points.push(x / columns, y / rows);
            if (x === columns || y === rows) continue;
            const below = i + columns + 1;
            indices.push(i, below, i + 1, i + 1, below, below + 1);
        }
    }
    return { points: new Float32Array(points), indices: new Uint16Array(indices) };
}

export function createBookMesh(canvas: HTMLCanvasElement) {
    const cleanup: (() => void)[] = [];
    const dispose = () => {
        for (const release of cleanup) release();
        cleanup.length = 0;
    };
    try {
        const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
        if (!gl) return null;
        const program = gl.createProgram();
        if (!program) return null;
        cleanup.push(() => {
            gl.useProgram(null);
            gl.deleteProgram(program);
        });
        for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
            const shader = gl.createShader(type);
            if (!shader) throw new Error('Shader unavailable');
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Cannot link book shaders');
        gl.useProgram(program);

        const { points, indices } = gridData();
        const count = indices.length;
        for (const [target, data] of [[gl.ARRAY_BUFFER, points], [gl.ELEMENT_ARRAY_BUFFER, indices]] as const) {
            const buffer = gl.createBuffer();
            if (!buffer) throw new Error('Buffer unavailable');
            cleanup.push(() => gl.deleteBuffer(buffer));
            gl.bindBuffer(target, buffer);
            gl.bufferData(target, data, gl.STATIC_DRAW);
        }
        const grid = gl.getAttribLocation(program, 'grid');
        gl.enableVertexAttribArray(grid);
        gl.vertexAttribPointer(grid, 2, gl.FLOAT, false, 0, 0);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

        const uniform = (name: string) => gl.getUniformLocation(program, name);
        const scale = uniform('scale'), tilt = uniform('tilt'), pan = uniform('pan');
        const turns = uniform('turns'), turn = uniform('turn'), side = uniform('side'), leaf = uniform('leaf');
        const before = uniform('before'), after = uniform('after'), cameraRoll = uniform('roll');
        // A trailing page becomes the leading page during a burst. Reuse its
        // texture in place, uploading only newly visible sheets.
        const resident = new Array<HTMLCanvasElement | undefined>(3);
        let units: number[] = [];
        for (let i = 0; i < 3; i++) {
            const texture = gl.createTexture();
            if (!texture) throw new Error('Texture unavailable');
            cleanup.push(() => gl.deleteTexture(texture));
            gl.activeTexture(gl.TEXTURE0 + i);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        }
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('WebGL unavailable');

        return {
            setPages(from: HTMLCanvasElement, to: HTMLCanvasElement, middle?: HTMLCanvasElement) {
                if (!cleanup.length || gl.isContextLost()) return;
                const sheets = middle ? [from, to, middle] : [from, to];
                units = sheets.map(page => {
                    const existing = resident.indexOf(page);
                    if (existing !== -1) return existing;
                    const slot = resident.findIndex(old => !old || !sheets.includes(old));
                    gl.activeTexture(gl.TEXTURE0 + slot);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
                    if (gl.getError() !== gl.NO_ERROR) throw new Error('Cannot upload book texture');
                    resident[slot] = page;
                    return slot;
                });
            },
            draw(progress: number, direction: 1 | -1, tiltX: number, tiltY: number, zoom: number,
                panX: number, panY = 0, secondProgress?: number, roll = 0) {
                const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
                if (!w || !h || !cleanup.length || gl.isContextLost()) return;
                gl.viewport(0, 0, w, h);
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
                // The binding stays put during an ordinary turn. Only a steep
                // camera angle needs extra room, independent of the leaf count.
                const rise = Math.max(0, Math.sin(tiltX) - .17) * .85 +
                    Math.max(0, Math.abs(roll) - .045) * 2 + Math.max(0, Math.abs(tiltY) - .09) * .6;
                const size = zoom * bookWidth(w, h, rise);
                gl.uniform2f(scale, size / w, size / h);
                gl.uniform2f(tilt, tiltX, tiltY);
                gl.uniform1f(cameraRoll, roll);
                gl.uniform3f(pan, panX, panY, 0.17 * rise);

                // Both directions use the same physical leaves. Going back
                // reverses time, the order of the leaves and the outer textures.
                const pair = units.length === 3 && secondProgress !== undefined;
                const from = units[direction === 1 ? 0 : 1];
                const to = units[direction === 1 ? 1 : 0];
                const middle = pair ? units[2] : to;
                const first = direction === 1 ? progress : 1 - (pair ? secondProgress : progress);
                const trailing = pair ? (direction === 1 ? secondProgress : 1 - progress) : 0;
                // Leave a sliver of air when the two clocks coincide, fading
                // it out at either end so the paper settles on the blocks.
                const second = trailing - Math.max(0, .016 - (first - trailing)) * Math.sin(Math.PI * trailing);
                gl.uniform2f(turns, first, second);
                const surface = (sign: number, front: number, back = front, t = 0) => {
                    gl.uniform1f(side, sign);
                    gl.uniform1f(turn, t);
                    gl.uniform1i(before, front);
                    gl.uniform1i(after, back);
                    gl.uniform1i(leaf, Number(t > 0));
                    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
                };
                surface(-1, second >= 1 ? to : first >= 1 ? middle : from);
                surface(1, second > 0 ? to : first > 0 ? middle : from);
                if (first > 0 && first < 1) surface(1, from, middle, first);
                if (second > 0 && second < 1) surface(1, middle, to, second);
            },
            dispose,
        };
    } catch {
        dispose();
        return null;
    }
}
