// The app's live sky (SkyView: a 4 × 3 mesh gradient that drifts, fades out
// towards the top and carries a fine grain) and the foil sweep band
// (Sweep.metal, itself a port of glimm's band: https://glimm.dev, MIT licence,
// Copyright (c) 2026 Noman Ijaz - iamnoman.com), as WebGL2 shaders.

import { meshColors, toLab, toned, toneAt, bandColors } from "./color.js";

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 size; uniform float time; uniform float reach; uniform float grain; uniform float alpha;
uniform vec3 lab[12];

vec3 toRgb(vec3 c) {
  float l = c.x + .3963377774 * c.y + .2158037573 * c.z;
  float m = c.x - .1055613458 * c.y - .0638541728 * c.z;
  float s = c.x - .0894841775 * c.y - 1.291485548 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lr = vec3(4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
                -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
                -.0041960863 * l - .7034186147 * m + 1.707614701 * s);
  lr = clamp(lr, 0., 1.);
  return mix(lr * 12.92, 1.055 * pow(lr, vec3(1. / 2.4)) - .055, step(.0031308, lr));
}

vec3 at(int c, int r) { return lab[clamp(r, 0, 2) * 4 + clamp(c, 0, 3)]; }

vec3 cr(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
  float t2 = t * t, t3 = t2 * t;
  return .5 * (2. * b + (c - a) * t + (2. * a - 5. * b + 4. * c - d) * t2 + (3. * b - a - 3. * c + d) * t3);
}

const float XS[4] = float[4](0., .34, .67, 1.);

vec3 row(int r, float u) {
  int i = u < XS[1] ? 0 : (u < XS[2] ? 1 : 2);
  float t = clamp((u - XS[i]) / (XS[i + 1] - XS[i]), 0., 1.);
  return cr(at(i - 1, r), at(i, r), at(i + 1, r), at(i + 2, r), t);
}

// The inner points wander slowly, like slow weather (SkyView.points).
vec2 wander(int c, int r) {
  float ph = float(r * 4 + c) * 1.7;
  float dx = (c > 0 && c < 3) ? sin(time * .31 + ph) * .07 : 0.;
  float dy = (r == 1) ? cos(time * .24 + ph * 1.3) * .09 : 0.;
  return vec2(dx, dy);
}

float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

const float FS[7] = float[7](0., .14, .32, .5, .64, .74, 1.);
const float FA[7] = float[7](0., .05, .22, .56, .88, 1., 1.);

void main() {
  float v = (uv.y - (1. - reach)) / max(reach, .0001);
  if (v < 0.) { o = vec4(0.); return; }
  float u = uv.x;
  // Bilinear displacement field from the wandering points, then sample the still mesh.
  int i = u < XS[1] ? 0 : (u < XS[2] ? 1 : 2);
  float tx = (u - XS[i]) / (XS[i + 1] - XS[i]);
  int j = v < .56 ? 0 : 1;
  float ty = j == 0 ? v / .56 : (v - .56) / .44;
  vec2 d = mix(mix(wander(i, j), wander(i + 1, j), tx), mix(wander(i, j + 1), wander(i + 1, j + 1), tx), ty);
  float su = clamp(u - d.x, 0., 1.), sv = clamp(v - d.y, 0., 1.);
  int k = sv < .56 ? 0 : 1;
  float t = k == 0 ? sv / .56 : (sv - .56) / .44;
  vec3 c = cr(row(k - 1, su), row(k, su), row(k + 1, su), row(k + 2, su), clamp(t, 0., 1.));
  vec3 rgb = toRgb(c);
  // Printed, not digital: a fine static grain.
  rgb += (hash(floor(gl_FragCoord.xy)) - .5) * grain;
  float a = 1.;
  for (int s = 1; s < 7; s++) {
    if (v <= FS[s]) { float f = (v - FS[s - 1]) / (FS[s] - FS[s - 1]); a = mix(FA[s - 1], FA[s], f); break; }
  }
  a *= alpha;
  o = vec4(clamp(rgb, 0., 1.) * a, a);
}`;

const BAND_FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform float time; uniform float crest; uniform float travel; uniform float direction; uniform float tight;
uniform vec3 c0; uniform vec3 c1; uniform vec3 c2;
vec3 chain(float t) {
  float x = fract(t) * 3.; float k = smoothstep(0., 1., fract(x));
  if (x < 1.) return mix(c0, c1, k);
  if (x < 2.) return mix(c1, c2, k);
  return mix(c2, c0, k);
}
void main() {
  float axis = uv.y, cross = uv.x;
  float d = (axis - crest) * direction;
  float band = exp(-d * d * tight);
  float slopeAlong = -2. * d * tight * band;
  vec2 slope = slopeAlong * vec2(0., -direction);
  vec3 N = normalize(vec3(-slope.x * .18, slope.y * .18, 1.));
  float behind = max(-d, 0.);
  float trail = smoothstep(0., .08, behind) * (1. - smoothstep(.12, .65, behind)) * .10;
  float focus = 4. * travel * (1. - travel);
  float halo = exp(-d * d * 2.5) * .05 * focus;
  float intensity = clamp(max(band, trail) + halo * (1. - band), 0., 1.);
  float hueAxis = 1. - axis;
  float wobble = sin(cross * 12. + hueAxis * 3. + time * .4) * .015;
  float t = N.x * .12 + N.y * .08 + hueAxis * .9 + cross * .16 + wobble + time * .04;
  vec3 col = chain(t) * .5 + chain(t - .18) * .25 + chain(t + .18) * .25;
  float fres = pow(1. - clamp(N.z, 0., 1.), 3.);
  float entry = mix(.6, 1., focus);
  float bodyA = intensity * entry;
  float hm = band * entry * .55;
  o = vec4(col * bodyA + col * fres * .55 * hm, min(bodyA + fres * .4 * hm, 1.));
}`;

function program(gl, frag) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name.replace("[0]", "");
    u[name] = gl.getUniformLocation(p, name);
  }
  return u;
}

// One animation loop for every surface on the page.
const surfaces = new Set();
let running = false;
function loop(now) {
  running = false;
  for (const s of surfaces) {
    if (!s.visible || s.held) continue;
    if (s.dirty(now)) s.draw(now);
    if (s.wantsFrames(now)) running = true;
  }
  if (running) requestAnimationFrame(loop);
}
export function wake() {
  if (!running) { running = true; requestAnimationFrame(loop); }
}

const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const s = e.target.__surface;
    if (s) { s.visible = e.isIntersecting; if (s.visible) { s.force = true; wake(); } }
  }
}, { rootMargin: "120px" });

class Surface {
  constructor(canvas, frag, opts = {}) {
    this.canvas = canvas;
    this.maxDpr = opts.maxDpr ?? 2;
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.u = program(gl, frag);
    this.visible = false;
    this.force = true;
    canvas.__surface = this;
    new ResizeObserver(() => { this.resize(); this.force = true; wake(); }).observe(canvas);
    io.observe(canvas);
    surfaces.add(this);
    this.resize();
  }
  resize() {
    const dpr = Math.min(devicePixelRatio || 1, this.maxDpr);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }
  }
  /** Stops drawing while on screen but covered or hidden (the hero sky once it's in the phone). */
  hold(on) {
    if (on === !!this.held) return;
    this.held = on;
    if (!on) { this.force = true; wake(); }
  }
  render() {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.force = false;
  }
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** A day's sky. `set({ leading, trailing, reach, hour })` changes it; colours fade over 600 ms. */
export class Sky extends Surface {
  constructor(canvas, { leading = "sunny", trailing, style = "", reach = 1, hour, live = true, grain = 0.045 } = {}) {
    super(canvas, SKY_FRAG, { maxDpr: 2 });
    this.style = style;
    this.live = live;
    this.grain = grain;
    this.leading = leading;
    this.trailing = trailing ?? leading;
    this.hour = hour;
    this.lab = new Float32Array(36);
    this.from = new Float32Array(36);
    this.to = new Float32Array(36);
    this.updateColors();
    this.lab.set(this.to);
    this.fadeStart = -1;
    this.reach = reach;
    this.reachFrom = reach;
    this.reachTo = reach;
    this.reachStart = -1;
    this.reachDur = 800;
    this.alpha = 1;
    this.t0 = performance.now() - Math.random() * 20000;
  }
  updateColors() {
    const tone = this.hour == null ? null : toneAt(this.hour);
    let offset = 0;
    for (const color of meshColors(this.leading, this.trailing, this.style)) {
      this.to.set(toLab(tone ? toned(color, tone) : color), offset);
      offset += 3;
    }
  }
  set({ leading, trailing, style, reach, hour, alpha, instant } = {}) {
    let colours = false;
    if (style !== undefined && style !== this.style) { this.style = style; colours = true; }
    if (leading && leading !== this.leading) { this.leading = leading; colours = true; }
    if (trailing !== undefined) {
      const t = trailing ?? this.leading;
      if (t !== this.trailing) { this.trailing = t; colours = true; }
    } else if (leading && this.trailingFollows) {
      this.trailing = this.leading;
    }
    if (hour !== undefined && hour !== this.hour) { this.hour = hour; colours = true; }
    if (colours) {
      this.from.set(this.lab);
      this.updateColors();
      this.fadeStart = performance.now();
    }
    if (reach !== undefined && reach !== this.reachTo) {
      this.reachFrom = this.reach;
      this.reachTo = reach;
      this.reachStart = performance.now();
    }
    if (instant) {
      this.lab.set(this.to);
      this.reach = this.reachTo;
      this.fadeStart = this.reachStart = -1;
    }
    if (alpha !== undefined) this.alpha = alpha;
    this.force = true;
    wake();
  }
  animatingColours(now) { return this.fadeStart >= 0 && now - this.fadeStart < 650; }
  animatingReach(now) { return this.reachStart >= 0 && now - this.reachStart < this.reachDur + 50; }
  wantsFrames(now) {
    return (this.live && !reduceMotion.matches) || this.animatingColours(now) || this.animatingReach(now) || this.force;
  }
  dirty(now) { return this.wantsFrames(now); }
  draw(now) {
    if (this.fadeStart >= 0) {
      const t = Math.min(1, (now - this.fadeStart) / 600);
      const e = ease(t);
      for (let i = 0; i < this.lab.length; i++) this.lab[i] = this.from[i] + (this.to[i] - this.from[i]) * e;
      if (t >= 1) this.fadeStart = -1;
    }
    if (this.reachStart >= 0) {
      // A soft spring-like ease-out, like the app's `.rise`.
      const t = Math.min(1, (now - this.reachStart) / this.reachDur);
      const e = 1 - Math.pow(1 - t, 3) * (1 - 0.18 * Math.sin(t * Math.PI));
      this.reach = this.reachFrom + (this.reachTo - this.reachFrom) * e;
      if (t >= 1) { this.reach = this.reachTo; this.reachStart = -1; }
    }
    const gl = this.gl, u = this.u;
    gl.uniform1f(u.time, reduceMotion.matches || !this.live ? 0 : (now - this.t0) / 1000);
    gl.uniform1f(u.reach, this.reach);
    gl.uniform1f(u.grain, this.grain);
    gl.uniform1f(u.alpha, this.alpha);
    gl.uniform3fv(u.lab, this.lab);
    this.render();
  }
}

/** The foil band that runs between Today and Before. Driven by `set({ crest, travel })`. */
export class Band extends Surface {
  constructor(canvas, feeling = "sunny", { tight = 14, direction = -1 } = {}) {
    super(canvas, BAND_FRAG, { maxDpr: 1.5 });
    this.crest = 0.5; this.travel = 0; this.direction = direction; this.tight = tight;
    this.colors = bandColors(feeling);
  }
  setFeeling(f) { this.colors = bandColors(f); this.force = true; wake(); }
  set({ crest, travel }) {
    if (crest !== undefined) this.crest = crest;
    if (travel !== undefined) this.travel = travel;
    this.force = true;
    wake();
  }
  wantsFrames() { return this.force; }
  dirty() { return this.force; }
  draw() {
    const gl = this.gl, u = this.u;
    gl.uniform1f(u.time, this.travel * 6);
    gl.uniform1f(u.crest, this.crest);
    gl.uniform1f(u.travel, this.travel);
    gl.uniform1f(u.direction, this.direction);
    gl.uniform1f(u.tight, this.tight);
    gl.uniform3fv(u.c0, this.colors[0]);
    gl.uniform3fv(u.c1, this.colors[1]);
    gl.uniform3fv(u.c2, this.colors[2]);
    this.render();
  }
}

export function makeSky(canvas, opts) {
  try { return new Sky(canvas, opts); } catch (e) { canvas.classList.add("no-gl"); console.warn(e); return null; }
}
export function makeBand(canvas, feeling, opts) {
  try { return new Band(canvas, feeling, opts); } catch (e) { console.warn(e); return null; }
}
