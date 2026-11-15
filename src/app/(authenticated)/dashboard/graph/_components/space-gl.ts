// The WebGL side of the 3D graph: soft round points (entities and the dust
// that gives the space depth) and thin lines (links), both faded with
// distance. No library: two small shader programs.
const POINT_VERTEX = `
attribute vec3 a_position;
attribute vec4 a_color;
attribute float a_size;
uniform mat4 u_matrix;
uniform float u_scale;
uniform float u_maxSize;
uniform vec2 u_fog;
varying vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);
  float depth = max(gl_Position.w, 0.001);
  gl_PointSize = clamp(a_size * u_scale / depth, 1.5, u_maxSize);
  float fog = 1.0 - smoothstep(u_fog.x, u_fog.y, depth);
  v_color = vec4(a_color.rgb, a_color.a * (0.12 + 0.88 * fog));
}`;

const POINT_FRAGMENT = `
precision mediump float;
uniform float u_occlude;
uniform float u_glow;
varying vec4 v_color;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = 1.0 - smoothstep(0.38, 0.46, d);
  float halo = (1.0 - d) * (1.0 - d) * u_glow;
  float alpha = max(core, halo) * v_color.a;
  float rim = d / 0.46;
  vec3 lit = v_color.rgb * (1.0 - 0.38 * rim * rim * core)
    + vec3(0.2) * core * (1.0 - smoothstep(0.0, 0.3, d));
  gl_FragColor = vec4(lit * alpha, alpha * mix(u_occlude, 1.0, core * u_occlude));
}`;

const LINE_VERTEX = `
attribute vec3 a_position;
attribute vec4 a_color;
uniform mat4 u_matrix;
uniform vec2 u_fog;
varying vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);
  float fog = 1.0 - smoothstep(u_fog.x, u_fog.y, max(gl_Position.w, 0.001));
  v_color = vec4(a_color.rgb, a_color.a * (0.1 + 0.9 * fog));
}`;

const LINE_FRAGMENT = `
precision mediump float;
uniform float u_occlude;
varying vec4 v_color;
void main() {
  gl_FragColor = vec4(v_color.rgb * v_color.a, v_color.a * u_occlude);
}`;

// position (3) + colour (4) + size (1) per point; position + colour per
// line end.
export const POINT_STRIDE = 8;
export const LINE_STRIDE = 7;

export interface SpaceFrame {
  matrix: Float32Array;
  // Pixels per world unit at depth 1, already in device pixels.
  scale: number;
  fogNear: number;
  fogFar: number;
  background: [number, number, number];
  // 0 on a dark page (light adds up into a glow), 1 on a light one (points
  // cover what is behind them).
  occlude: number;
  dust: Float32Array;
  dustCount: number;
  // Dust stays a speck however close the camera gets.
  dustMaxSize: number;
  lines: Float32Array;
  lineCount: number;
  points: Float32Array;
  pointCount: number;
}

export interface SpaceGl {
  resize: (width: number, height: number) => void;
  draw: (frame: SpaceFrame) => void;
  dispose: () => void;
}

function compile(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("WebGL shader could not be created");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "unknown error";
    gl.deleteShader(shader);
    throw new Error(`WebGL shader failed to compile: ${log}`);
  }
  return shader;
}

function link(
  gl: WebGLRenderingContext,
  vertex: string,
  fragment: string,
): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error("WebGL program could not be created");
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error("WebGL program failed to link");
  }
  return program;
}

// Returns null when the browser has no WebGL, so the caller can fall back.
export function createSpaceGl(canvas: HTMLCanvasElement): SpaceGl | null {
  const gl = canvas.getContext("webgl", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const pointProgram = link(gl, POINT_VERTEX, POINT_FRAGMENT);
  const lineProgram = link(gl, LINE_VERTEX, LINE_FRAGMENT);
  const buffer = gl.createBuffer();
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
  const maxPoint = Math.min(range[1] ?? 64, 512);

  const pointAt = {
    position: gl.getAttribLocation(pointProgram, "a_position"),
    color: gl.getAttribLocation(pointProgram, "a_color"),
    size: gl.getAttribLocation(pointProgram, "a_size"),
    matrix: gl.getUniformLocation(pointProgram, "u_matrix"),
    scale: gl.getUniformLocation(pointProgram, "u_scale"),
    maxSize: gl.getUniformLocation(pointProgram, "u_maxSize"),
    fog: gl.getUniformLocation(pointProgram, "u_fog"),
    occlude: gl.getUniformLocation(pointProgram, "u_occlude"),
    glow: gl.getUniformLocation(pointProgram, "u_glow"),
  };
  const lineAt = {
    position: gl.getAttribLocation(lineProgram, "a_position"),
    color: gl.getAttribLocation(lineProgram, "a_color"),
    matrix: gl.getUniformLocation(lineProgram, "u_matrix"),
    fog: gl.getUniformLocation(lineProgram, "u_fog"),
    occlude: gl.getUniformLocation(lineProgram, "u_occlude"),
  };

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  // Premultiplied colour: with alpha 0 it adds light, with alpha 1 it covers.
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const bytes = Float32Array.BYTES_PER_ELEMENT;
  const drawPoints = (
    frame: SpaceFrame,
    data: Float32Array,
    count: number,
    glow: number,
    maxSize: number,
  ) => {
    if (count === 0) return;
    gl.bufferData(
      gl.ARRAY_BUFFER,
      data.subarray(0, count * POINT_STRIDE),
      gl.DYNAMIC_DRAW,
    );
    gl.vertexAttribPointer(
      pointAt.position,
      3,
      gl.FLOAT,
      false,
      POINT_STRIDE * bytes,
      0,
    );
    gl.vertexAttribPointer(
      pointAt.color,
      4,
      gl.FLOAT,
      false,
      POINT_STRIDE * bytes,
      3 * bytes,
    );
    gl.vertexAttribPointer(
      pointAt.size,
      1,
      gl.FLOAT,
      false,
      POINT_STRIDE * bytes,
      7 * bytes,
    );
    gl.uniform1f(pointAt.glow, glow);
    gl.uniform1f(pointAt.maxSize, maxSize);
    gl.drawArrays(gl.POINTS, 0, count);
  };

  return {
    resize: (width, height) => {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.viewport(0, 0, width, height);
    },
    draw: (frame) => {
      const [r, g, b] = frame.background;
      gl.clearColor(r, g, b, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

      if (frame.lineCount > 0) {
        gl.useProgram(lineProgram);
        gl.enableVertexAttribArray(lineAt.position);
        gl.enableVertexAttribArray(lineAt.color);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          frame.lines.subarray(0, frame.lineCount * 2 * LINE_STRIDE),
          gl.DYNAMIC_DRAW,
        );
        gl.vertexAttribPointer(
          lineAt.position,
          3,
          gl.FLOAT,
          false,
          LINE_STRIDE * bytes,
          0,
        );
        gl.vertexAttribPointer(
          lineAt.color,
          4,
          gl.FLOAT,
          false,
          LINE_STRIDE * bytes,
          3 * bytes,
        );
        gl.uniformMatrix4fv(lineAt.matrix, false, frame.matrix);
        gl.uniform2f(lineAt.fog, frame.fogNear, frame.fogFar);
        gl.uniform1f(lineAt.occlude, frame.occlude);
        gl.drawArrays(gl.LINES, 0, frame.lineCount * 2);
      }

      gl.useProgram(pointProgram);
      gl.enableVertexAttribArray(pointAt.position);
      gl.enableVertexAttribArray(pointAt.color);
      gl.enableVertexAttribArray(pointAt.size);
      gl.uniformMatrix4fv(pointAt.matrix, false, frame.matrix);
      gl.uniform1f(pointAt.scale, frame.scale);
      gl.uniform2f(pointAt.fog, frame.fogNear, frame.fogFar);
      gl.uniform1f(pointAt.occlude, frame.occlude);
      drawPoints(frame, frame.dust, frame.dustCount, 0.6, frame.dustMaxSize);
      drawPoints(frame, frame.points, frame.pointCount, 0.55, maxPoint);
    },
    dispose: () => {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(pointProgram);
      gl.deleteProgram(lineProgram);
    },
  };
}
