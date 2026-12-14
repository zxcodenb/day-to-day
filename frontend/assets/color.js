// Colour for the skies: the app's palettes (Sky.swift), OKLab mixing and the
// daylight tone, ported so the web skies match the app's.

const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

export const FEELINGS = ["sunny", "clear", "cloudy", "hazy", "snowy", "rainy", "stormy"];

export const MEANING = {
  sunny: "bright, energised", clear: "steady, settled", cloudy: "neutral, meh", hazy: "foggy, tired",
  snowy: "slow, still", rainy: "low, sad", stormy: "overwhelmed",
};

export const FEELING_GLYPH = {
  sunny: "sun", clear: "clear", cloudy: "cloud", hazy: "haze", snowy: "snowflake", rainy: "umbrella", stormy: "bolt",
};

// from, to, left, leftDeep, right, rightDeep, glow, isDark
const P = {
  sunny: [0xFFD766, 0xFFAE7A, 0xFFAE7A, 0xFF9E6E, 0xFFD766, 0xFFC94D, 0xFFE596],
  clear: [0xBFE2F6, 0xBCEBD4, 0xBFE2F6, 0x9FD8F5, 0xBCEBD4, 0xA2E6C6, 0xDDF3F5],
  cloudy: [0xD9DAE2, 0xCBC2E4, 0xD9DAE2, 0xC9CBD6, 0xCBC2E4, 0xBDB0E0, 0xECEAF1],
  hazy: [0xEEDFCB, 0xDDB1AD, 0xDDB1AD, 0xD9A6A4, 0xEEDFCB, 0xE8D3B8, 0xF5EBDD],
  snowy: [0xE4EEFA, 0xC6D2F2, 0xD3E3F6, 0xADC7EC, 0xDCE2F7, 0xB7C2EC, 0xF3F7FD],
  rainy: [0x2F7A82, 0x53719C, 0x3A848C, 0x2A727B, 0x5A78A2, 0x4C6B98, 0x9CC2CA, true],
  stormy: [0x3B3A8F, 0x7A4BE0, 0x46449C, 0x36348A, 0x7D52DE, 0x6A45D0, 0x9F97E4, true],
};

const TINTS = {
  lagoon: [0x63C7CC, 0x65A9EB, 0xB6F0D3].map(hex),
  dusk: [0xB98EE6, 0xFA926E, 0xFFBDBF].map(hex),
};

export function palette(f, style) {
  const p = P[f], tint = TINTS[style];
  const shade = (i, side) => {
    const rgb = hex(p[i]);
    if (!tint) return rgb;
    const amount = p[7] ? .22 : .44;
    return rgb.map((value, channel) => value + (tint[side][channel] - value) * amount);
  };
  return {
    from: shade(0, 0), to: shade(1, 1), left: shade(2, 0), leftDeep: shade(3, 0),
    right: shade(4, 1), rightDeep: shade(5, 1), glow: shade(6, 2), isDark: !!p[7],
  };
}

export const isDark = (f) => !!P[f]?.[7];

// The sweep band's brighter colours.
export const BAND = {
  sunny: [0xFFCC33, 0xFF9A4D, 0xFF6F91], clear: [0x33C8EC, 0x4FD98A, 0x5AA8FF],
  cloudy: [0xA9B4F0, 0xC9A8F0, 0x9CC6E8], hazy: [0xFFB38A, 0xF59AB5, 0xFFD28A],
  snowy: [0x8FD3FF, 0x8AA6FF, 0xC9B5FF], rainy: [0x2FA8E0, 0x34C2B4, 0x6F86F0],
  stormy: [0x00C0E8, 0x7A6CF7, 0xD24FE6],
};
export const bandColors = (f) => BAND[f].map(hex);

// --- OKLab ----------------------------------------------------------------

const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const gam = (c) => Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));

export function toLab([r, g, b]) {
  const lr = lin(r), lg = lin(g), lb = lin(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function fromLab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export function blend(a, b, t) {
  const x = toLab(a), y = toLab(b);
  return fromLab([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

export const css = ([r, g, b], a = 1) =>
  a === 1 ? `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`
          : `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)} / ${a})`;

// --- The mesh's 4 × 3 colours (SkyView.colors) -------------------------------

function profile(p) {
  return [
    [p.left, blend(p.left, p.leftDeep, 0.55), p.leftDeep],
    [blend(p.left, p.right, 0.33), p.glow, blend(blend(p.leftDeep, p.rightDeep, 0.33), p.glow, 0.3)],
    [blend(p.left, p.right, 0.66), p.glow, blend(blend(p.leftDeep, p.rightDeep, 0.66), p.glow, 0.3)],
    [p.right, blend(p.right, p.rightDeep, 0.55), p.rightDeep],
  ];
}

/** Twelve colours, row by row (top, middle, bottom), each row four columns. */
export function meshColors(leading, trailing = leading, style) {
  const a = profile(palette(leading, style));
  let cols = a;
  if (trailing !== leading) {
    const b = profile(palette(trailing, style));
    const w = [0, 0.3, 0.7, 1];
    cols = a.map((col, i) => col.map((c, r) => blend(c, b[i][r], w[i])));
  }
  const out = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out.push(cols[c][r]);
  return out;
}

// --- Daylight tone (Daylight.tone) -----------------------------------------

const KEYS = [
  [0, 0.78, -0.07, 4], [5, 0.84, -0.03, 6], [8, 0.96, 0.01, 2], [12, 1.06, 0, 0],
  [16, 1.04, 0, -2], [19, 1.0, -0.02, -7], [22, 0.82, -0.06, 0], [24, 0.78, -0.07, 4],
];

export function toneAt(hour) {
  const i = Math.max(1, KEYS.findIndex((k) => k[0] >= hour));
  const lo = KEYS[i - 1], hi = KEYS[i];
  const t = (hour - lo[0]) / (hi[0] - lo[0]);
  return [1, 2, 3].map((j) => lo[j] + (hi[j] - lo[j]) * t);
}

export function toned([r, g, b], [sat, bri, hue]) {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const R = luma + (r - luma) * sat + bri, G = luma + (g - luma) * sat + bri, B = luma + (b - luma) * sat + bri;
  const a = (hue * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cl = (v) => Math.min(1, Math.max(0, v));
  return [
    cl((0.213 + c * 0.787 - s * 0.213) * R + (0.715 - c * 0.715 - s * 0.715) * G + (0.072 - c * 0.072 + s * 0.928) * B),
    cl((0.213 - c * 0.213 + s * 0.143) * R + (0.715 + c * 0.285 + s * 0.14) * G + (0.072 - c * 0.072 - s * 0.283) * B),
    cl((0.213 - c * 0.213 - s * 0.787) * R + (0.715 - c * 0.715 + s * 0.715) * G + (0.072 + c * 0.928 + s * 0.072) * B),
  ];
}

// --- Calendar swatches (Day.swatch) -----------------------------------------

function stops(from, to, start, end) {
  const out = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, e = t * t * (3 - 2 * t);
    out.push(`${css(blend(from, to, e))} ${((start + (end - start) * t) * 100).toFixed(1)}%`);
  }
  return out;
}

/** A 155° CSS gradient for a day's small sky. */
export function swatch(morning, evening, style) {
  const m = palette(morning, style);
  if (evening && evening !== morning) {
    const e = palette(evening, style);
    const from = blend(m.from, m.to, 0.35), to = blend(e.to, e.from, 0.2);
    return `linear-gradient(155deg, ${css(m.from)} 0%, ${stops(from, to, 0.2, 1).join(", ")})`;
  }
  return `linear-gradient(155deg, ${stops(m.from, m.to, 0, 1).join(", ")})`;
}
