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
uniform vec3 pan;
uniform float turn;
uniform float side;
uniform bool leaf;
varying vec2 uv;
varying float light;

const float pi = 3.14159265;
const float width = 56.0 / 63.0;

// The bend travels from the lower outside corner towards the hinge.
float angle(float u, float v) {
    float bend = smoothstep(0.0, 1.0, u + 0.62 * (turn - 0.5));
    float twist = (v - 0.5) * (0.18 + 0.48 * u);
    return pi * turn + sin(pi * turn) * (1.36 * (bend - 0.5) + twist);
}

// Integrate unit tangents along the paper so the curl preserves its length.
vec2 curl(float u, float v) {
    vec2 pos = vec2(0.0);
    for (int i = 0; i < 10; ++i) {
        float a = angle((float(i) + 0.5) * u / 10.0, v);
        pos += vec2(cos(a), sin(a));
    }
    return pos * (width * u / 10.0);
}

void main() {
    float u = grid.x;
    float v = grid.y;
    float r = leaf ? u * width : u;
    float groove = exp(-20.0 * r);
    float line = v * (leaf ? 56.0 : 67.0);
    float z = 0.035 * sin(pi * r) - 0.046 * groove;
    float x = side * r;
    light = 1.0 - 0.34 * groove - 0.055 * pow(r, 4.0);
    if (leaf) {
        vec2 arc = curl(u, v);
        x = arc.x;
        z += 0.002 + arc.y;
        float a = angle(u, v);
        light *= 0.64 + 0.36 * abs(cos(a)) + 0.13 * sin(2.0 * a);
    } else {
        // Fold the artwork's edge bands down to form the page block and boards.
        float edge = max(r * 63.0 - 56.0, line - 56.0);
        z -= 0.085 * smoothstep(0.0, 5.0, edge);
        light *= 1.0 - 0.18 * smoothstep(0.0, 3.0, edge);
        if (turn > 0.0 && turn < 1.0) {
            // Project the outer edge onto this row. Penumbra grows with lift.
            vec2 tip = curl(1.0, line / 56.0);
            float reach = tip.x + 0.36 * tip.y;
            float blur = 0.025 + 0.16 * tip.y;
            float shadow = smoothstep(-blur, blur, x - min(0.0, reach))
                         * smoothstep(-blur, blur, max(0.0, reach) - x);
            light *= 1.0 - (0.49 - 0.23 * r * tip.y) * shadow
                         * smoothstep(0.0, 0.12, tip.y) * (1.0 - smoothstep(56.0, 65.0, line));
        }
    }
    uv = vec2(0.5 + 0.5 * side * r, line / 67.0);

    vec3 p = vec3(x, (33.5 - line) / 63.0, z);
    vec2 c = cos(tilt), s = sin(tilt);
    p.xz = vec2(c.y * p.x + s.y * p.z, c.y * p.z - s.y * p.x);
    p.yz = vec2(c.x * p.y + s.x * p.z, c.x * p.z - s.x * p.y);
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
uniform bool nextPage;
varying vec2 uv;
varying float light;
void main() {
    bool back = leaf && !gl_FrontFacing;
    vec4 texel = (back || nextPage)
        ? texture2D(after, vec2(back ? 1.0 - uv.x : uv.x, uv.y))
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
        const turn = uniform('turn'), side = uniform('side'), leaf = uniform('leaf');
        const before = uniform('before'), after = uniform('after'), nextPage = uniform('nextPage');
        for (let i = 0; i < 2; i++) {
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
            setPages(from: HTMLCanvasElement, to: HTMLCanvasElement) {
                if (!cleanup.length || gl.isContextLost()) return;
                for (const [i, page] of [from, to].entries()) {
                    gl.activeTexture(gl.TEXTURE0 + i);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
                }
                if (gl.getError() !== gl.NO_ERROR) throw new Error('Cannot upload book textures');
            },
            draw(progress: number, direction: 1 | -1, tiltX: number, tiltY: number, zoom: number, panX: number, panY = 0) {
                const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
                if (!w || !h || !cleanup.length || gl.isContextLost()) return;
                gl.viewport(0, 0, w, h);
                gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
                // Allow space above the binding as the raised corner approaches the camera.
                const rise = Math.sin(progress * Math.PI) * (0.15 + 0.7 * Math.sin(tiltX));
                const size = zoom * bookWidth(w, h, rise);
                gl.uniform2f(scale, size / w, size / h);
                gl.uniform2f(tilt, tiltX, tiltY);
                gl.uniform3f(pan, panX, panY, 0.38 * rise);

                // Reversing time and swapping spreads precisely retraces a forward turn.
                const t = direction === 1 ? progress : 1 - progress;
                gl.uniform1f(turn, t);
                gl.uniform1i(before, direction === 1 ? 0 : 1);
                gl.uniform1i(after, direction === 1 ? 1 : 0);
                const surface = (sign: number, next: boolean, turning: boolean) => {
                    gl.uniform1f(side, sign);
                    gl.uniform1i(nextPage, Number(next));
                    gl.uniform1i(leaf, Number(turning));
                    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
                };
                surface(-1, t >= 1, false);
                surface(1, t > 0, false);
                if (t > 0 && t < 1) surface(1, false, true);
            },
            dispose,
        };
    } catch {
        dispose();
        return null;
    }
}
