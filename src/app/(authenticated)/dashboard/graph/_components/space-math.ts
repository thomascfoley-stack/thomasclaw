// Camera maths for the 3D graph: a first-person camera (position, yaw, pitch)
// and the matrices WebGL needs. Yaw 0 looks down -Z, pitch up is positive.
export type Vec3 = readonly [number, number, number];

export interface Camera {
  position: Vec3;
  yaw: number;
  pitch: number;
}

export const FIELD_OF_VIEW = (60 * Math.PI) / 180;
export const MAX_PITCH = 1.5;

export function forwardOf(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

export function rightOf(yaw: number): Vec3 {
  return [Math.cos(yaw), 0, Math.sin(yaw)];
}

export function upOf(yaw: number, pitch: number): Vec3 {
  const sp = Math.sin(pitch);
  return [-Math.sin(yaw) * sp, Math.cos(pitch), Math.cos(yaw) * sp];
}

export function add(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function clampPitch(pitch: number): number {
  return Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
}

// The yaw and pitch that look from one point at another.
export function aim(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return { yaw: 0, pitch: 0 };
  return {
    yaw: Math.atan2(dx, -dz),
    pitch: clampPitch(Math.asin(dy / length)),
  };
}

// b brought to within half a turn of a, so a turn takes the short way round.
export function nearestAngle(a: number, b: number): number {
  const turn = Math.PI * 2;
  return a + ((((b - a + Math.PI) % turn) + turn) % turn) - Math.PI;
}

// Turning by (dyaw, dpitch) while keeping the point `pivot` ahead in view:
// with pivot 0 the camera looks around, further out it orbits that point.
export function orbit(
  camera: Camera,
  dyaw: number,
  dpitch: number,
  pivot: number,
): Camera {
  const centre = add(
    camera.position,
    forwardOf(camera.yaw, camera.pitch),
    pivot,
  );
  const yaw = camera.yaw + dyaw;
  const pitch = clampPitch(camera.pitch + dpitch);
  return { yaw, pitch, position: add(centre, forwardOf(yaw, pitch), -pivot) };
}

// Column-major projection * view, as WebGL takes it.
export function viewProjection(
  camera: Camera,
  aspect: number,
  near: number,
  far: number,
): Float32Array {
  const f = forwardOf(camera.yaw, camera.pitch);
  const r = rightOf(camera.yaw);
  const u = upOf(camera.yaw, camera.pitch);
  const p = camera.position;
  const focal = 1 / Math.tan(FIELD_OF_VIEW / 2);
  const sx = focal / aspect;
  const sz = (far + near) / (near - far);
  const tz = (2 * far * near) / (near - far);
  // Rows of the view matrix are right, up and -forward; depth (w) is the
  // distance along forward.
  const vz = (a: number) => -a;
  return new Float32Array([
    sx * r[0],
    focal * u[0],
    sz * vz(f[0]),
    f[0],
    sx * r[1],
    focal * u[1],
    sz * vz(f[1]),
    f[1],
    sx * r[2],
    focal * u[2],
    sz * vz(f[2]),
    f[2],
    -sx * dot(r, p),
    -focal * dot(u, p),
    sz * dot(f, p) + tz,
    -dot(f, p),
  ]);
}

export interface Projected {
  x: number;
  y: number;
  // Distance along the view direction; what sizes and fades a point.
  depth: number;
}

// Where a world point lands on a width x height canvas, or null behind the
// camera.
export function project(
  matrix: Float32Array,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): Projected | null {
  const w = matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!;
  if (w <= 0.01) return null;
  const cx = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!;
  const cy = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
  return {
    x: (cx / w / 2 + 0.5) * width,
    y: (0.5 - cy / w / 2) * height,
    depth: w,
  };
}

// The world direction under a canvas point, for flying toward the cursor.
export function rayThrough(
  camera: Camera,
  x: number,
  y: number,
  width: number,
  height: number,
): Vec3 {
  const tan = Math.tan(FIELD_OF_VIEW / 2);
  const nx = ((x / width) * 2 - 1) * tan * (width / height);
  const ny = (1 - (y / height) * 2) * tan;
  const f = forwardOf(camera.yaw, camera.pitch);
  const r = rightOf(camera.yaw);
  const u = upOf(camera.yaw, camera.pitch);
  const dir = add(add(f, r, nx), u, ny);
  const length = Math.hypot(dir[0], dir[1], dir[2]);
  return [dir[0] / length, dir[1] / length, dir[2] / length];
}

// Screen pixels per world unit at depth 1.
export function pixelScale(height: number): number {
  return height / (2 * Math.tan(FIELD_OF_VIEW / 2));
}
