// The WebGL side of the 3D graph: a field of stars far behind everything,
// entities as matte spheres and links as hairlines, the last two melting
// into the page colour with distance. No library: three small shader
// programs.
const STAR_VERTEX = `
attribute vec3 a_direction;
attribute float a_brightness;
attribute float a_size;
uniform mat4 u_matrix;
uniform float u_ratio;
varying float v_brightness;
void main() {
  // Stars sit at infinity: the matrix only turns with the camera, so flying
  // never moves them.
  vec4 at = u_matrix * vec4(a_direction, 1.0);
  gl_Position = vec4(at.xy, at.w, at.w);
  gl_PointSize = a_size * u_ratio;
  v_brightness = a_brightness;
}`;

const STAR_FRAGMENT = `
precision mediump float;
uniform vec3 u_color;
varying float v_brightness;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float alpha = (1.0 - smoothstep(0.35, 1.0, d)) * v_brightness;
  gl_FragColor = vec4(u_color * alpha, alpha);
}`;

const POINT_VERTEX = `
attribute vec3 a_position;
attribute vec4 a_color;
attribute float a_size;
uniform mat4 u_matrix;
uniform float u_scale;
uniform float u_maxSize;
uniform vec2 u_fog;
varying vec4 v_color;
varying float v_fog;
varying float v_pixels;
void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);
  float depth = max(gl_Position.w, 0.001);
  v_pixels = clamp(a_size * u_scale / depth, 2.0, u_maxSize);
  gl_PointSize = v_pixels;
  v_fog = 1.0 - 0.8 * smoothstep(u_fog.x, u_fog.y, depth);
  v_color = a_color;
}`;

// A sphere from a square: the normal comes from the point's own coordinates
// and a wrapped diffuse term from the upper left gives it its roundness.
// Matte: no highlight. Small points drop the shading so far entities stay
// clean.
const POINT_FRAGMENT = `
precision mediump float;
uniform vec3 u_background;
varying vec4 v_color;
varying float v_fog;
varying float v_pixels;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  p.y = -p.y;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  vec3 normal = vec3(p, sqrt(1.0 - r2));
  vec3 light = normalize(vec3(-0.45, 0.65, 0.62));
  float diffuse = 0.5 + 0.5 * dot(normal, light);
  vec3 lit = v_color.rgb * (0.62 + 0.42 * diffuse);
  float detail = smoothstep(5.0, 16.0, v_pixels);
  vec3 surface = mix(v_color.rgb, lit, detail);
  // v_color.a is how much this entity matters right now: the rest sink
  // toward the page instead of going see-through.
  float presence = v_fog * (0.2 + 0.8 * v_color.a);
  vec3 color = mix(u_background, surface, presence);
  float edge = 1.0 - smoothstep(1.0 - 2.5 / v_pixels, 1.0, sqrt(r2));
  float alpha = edge * (0.4 + 0.6 * v_color.a);
  gl_FragColor = vec4(color * alpha, alpha);
}`;

const LINE_VERTEX = `
attribute vec3 a_position;
attribute vec4 a_color;
uniform mat4 u_matrix;
uniform vec2 u_fog;
varying vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);
  float fog = 1.0 - 0.85 * smoothstep(u_fog.x, u_fog.y, max(gl_Position.w, 0.001));
  v_color = vec4(a_color.rgb, a_color.a * fog);
}`;

const LINE_FRAGMENT = `
precision mediump float;
varying vec4 v_color;
void main() {
  gl_FragColor = vec4(v_color.rgb * v_color.a, v_color.a);
}`;

// position (3) + colour (3) + presence (1) + diameter (1) per point;
// position + colour + alpha per line end; direction (3) + brightness (1) +
// size in pixels (1) per star.
export const STAR_STRIDE = 5;
export const POINT_STRIDE = 8;
export const LINE_STRIDE = 7;

export interface SpaceFrame {
  matrix: Float32Array;
  // Pixels per world unit at depth 1, already in device pixels.
  scale: number;
  fogNear: number;
  fogFar: number;
  background: [number, number, number];
  // The camera's turn alone (no position), and the stars' colour.
  starMatrix: Float32Array;
  starColor: [number, number, number];
  // Device pixels per CSS pixel.
  ratio: number;
  lines: Float32Array;
  lineCount: number;
  // Farthest first, so nearer spheres cover the ones behind.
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
// `stars` never changes, so it is uploaded once.
export function createSpaceGl(
  canvas: HTMLCanvasElement,
  stars: Float32Array,
): SpaceGl | null {
  const gl = canvas.getContext("webgl", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const pointProgram = link(gl, POINT_VERTEX, POINT_FRAGMENT);
  const lineProgram = link(gl, LINE_VERTEX, LINE_FRAGMENT);
  const starProgram = link(gl, STAR_VERTEX, STAR_FRAGMENT);
  const buffer = gl.createBuffer();
  const starBuffer = gl.createBuffer();
  const starCount = Math.floor(stars.length / STAR_STRIDE);
  gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW);
  const starAt = {
    direction: gl.getAttribLocation(starProgram, "a_direction"),
    brightness: gl.getAttribLocation(starProgram, "a_brightness"),
    size: gl.getAttribLocation(starProgram, "a_size"),
    matrix: gl.getUniformLocation(starProgram, "u_matrix"),
    ratio: gl.getUniformLocation(starProgram, "u_ratio"),
    color: gl.getUniformLocation(starProgram, "u_color"),
  };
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
    background: gl.getUniformLocation(pointProgram, "u_background"),
  };
  const lineAt = {
    position: gl.getAttribLocation(lineProgram, "a_position"),
    color: gl.getAttribLocation(lineProgram, "a_color"),
    matrix: gl.getUniformLocation(lineProgram, "u_matrix"),
    fog: gl.getUniformLocation(lineProgram, "u_fog"),
  };

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  // Premultiplied colour over what is already drawn.
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const bytes = Float32Array.BYTES_PER_ELEMENT;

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

      if (starCount > 0) {
        gl.useProgram(starProgram);
        gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
        gl.enableVertexAttribArray(starAt.direction);
        gl.enableVertexAttribArray(starAt.brightness);
        gl.enableVertexAttribArray(starAt.size);
        gl.vertexAttribPointer(
          starAt.direction,
          3,
          gl.FLOAT,
          false,
          STAR_STRIDE * bytes,
          0,
        );
        gl.vertexAttribPointer(
          starAt.brightness,
          1,
          gl.FLOAT,
          false,
          STAR_STRIDE * bytes,
          3 * bytes,
        );
        gl.vertexAttribPointer(
          starAt.size,
          1,
          gl.FLOAT,
          false,
          STAR_STRIDE * bytes,
          4 * bytes,
        );
        gl.uniformMatrix4fv(starAt.matrix, false, frame.starMatrix);
        gl.uniform1f(starAt.ratio, frame.ratio);
        gl.uniform3f(
          starAt.color,
          frame.starColor[0],
          frame.starColor[1],
          frame.starColor[2],
        );
        gl.drawArrays(gl.POINTS, 0, starCount);
        gl.disableVertexAttribArray(starAt.brightness);
      }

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
        gl.drawArrays(gl.LINES, 0, frame.lineCount * 2);
      }

      if (frame.pointCount === 0) return;
      gl.useProgram(pointProgram);
      gl.enableVertexAttribArray(pointAt.position);
      gl.enableVertexAttribArray(pointAt.color);
      gl.enableVertexAttribArray(pointAt.size);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        frame.points.subarray(0, frame.pointCount * POINT_STRIDE),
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
      gl.uniformMatrix4fv(pointAt.matrix, false, frame.matrix);
      gl.uniform1f(pointAt.scale, frame.scale);
      gl.uniform1f(pointAt.maxSize, maxPoint);
      gl.uniform2f(pointAt.fog, frame.fogNear, frame.fogFar);
      gl.uniform3f(pointAt.background, r, g, b);
      gl.drawArrays(gl.POINTS, 0, frame.pointCount);
    },
    dispose: () => {
      gl.deleteBuffer(buffer);
      gl.deleteBuffer(starBuffer);
      gl.deleteProgram(starProgram);
      gl.deleteProgram(pointProgram);
      gl.deleteProgram(lineProgram);
    },
  };
}
