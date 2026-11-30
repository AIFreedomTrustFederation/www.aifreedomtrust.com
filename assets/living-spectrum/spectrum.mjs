// AIFT Living Spectrum — colour tokens and circulation spectrum.
// TOKENS mirrors tokens.json exactly (enforced by tests/living-spectrum.test.mjs)
// so browsers can import it without JSON module support.
// Symbolic presentation only: never authorization, health or runtime policy.

export const TOKENS = Object.freeze({
  "contract": "aift.living-spectrum.tokens.v1",
  "status": "proposed-design-system",
  "note": "Symbolic and artistic language only. No token may grant permission, express runtime health, or change admission. Phase ids match the Aetherion SpectralPhase enum (AIFT-Runtime PR #31/#37) so native and web surfaces can share one vocabulary.",
  "phases": [
    {
      "id": "blackshift",
      "name": "Blackshift",
      "role": "latent potential, depth, rest",
      "pigment": "#000000",
      "luminous": "#1B0A12",
      "surface": "#020305"
    },
    {
      "id": "redshift",
      "name": "Redshift",
      "role": "roots, foundation",
      "pigment": "#B00020",
      "luminous": "#E0213F"
    },
    {
      "id": "sacral",
      "name": "Sacral",
      "role": "generative formation",
      "pigment": "#D94A00",
      "luminous": "#E84212"
    },
    {
      "id": "solar",
      "name": "Solar",
      "role": "illumination, differentiation",
      "pigment": "#E5B900",
      "luminous": "#F5B700"
    },
    {
      "id": "greenshift",
      "name": "Greenshift",
      "role": "living equilibrium, origin and return",
      "pigment": "#00852C",
      "luminous": "#00C853"
    },
    {
      "id": "cyan",
      "name": "Cyan",
      "role": "transitional colour between Greenshift and Blueshift; not a canonical Movement",
      "transitional": true,
      "pigment": "#00838F",
      "luminous": "#00C9DF"
    },
    {
      "id": "blueshift",
      "name": "Blueshift",
      "role": "communication, expression",
      "pigment": "#0047CC",
      "luminous": "#2F6BFF"
    },
    {
      "id": "indigo",
      "name": "Indigo",
      "role": "understanding, discernment",
      "pigment": "#24118F",
      "luminous": "#5A3BE0"
    },
    {
      "id": "violet",
      "name": "Purpleshift",
      "role": "integration; always between blue and white",
      "pigment": "#800080",
      "luminous": "#A12BF0"
    },
    {
      "id": "whiteshift",
      "name": "Whiteshift",
      "role": "spectral integration, illumination, unity",
      "pigment": "#FFFFFF",
      "luminous": "#F5F8FF"
    }
  ],
  "circulation": {
    "description": "Cyclic stops along one toroidal field loop, u in [0,1). u=0 is the Greenshift equilibrium on the trunk axis; the loop rises through the trunk (convergence), arcs over the canopy to the Whiteshift seam at the outer equator, descends the outer root lobe to Blackshift at the root tip, and rises back through red, orange and yellow to Greenshift (expansion pathway reversed).",
    "stops": [
      [
        0.0,
        "greenshift"
      ],
      [
        0.05,
        "cyan"
      ],
      [
        0.11,
        "blueshift"
      ],
      [
        0.17,
        "indigo"
      ],
      [
        0.235,
        "violet"
      ],
      [
        0.33,
        "#B565F0"
      ],
      [
        0.5,
        "whiteshift"
      ],
      [
        0.57,
        "solar"
      ],
      [
        0.635,
        "sacral"
      ],
      [
        0.7,
        "redshift"
      ],
      [
        0.75,
        "blackshift"
      ],
      [
        0.79,
        "redshift"
      ],
      [
        0.86,
        "sacral"
      ],
      [
        0.93,
        "solar"
      ],
      [
        1.0,
        "greenshift"
      ]
    ],
    "interpolation": "oklab"
  },
  "surface": {
    "obsidian": "#020305",
    "night": "#070A12",
    "panel": "rgba(10, 14, 24, 0.72)",
    "hairline": "rgba(220, 230, 255, 0.14)",
    "ink": "#EEF2FF",
    "inkMuted": "#A9B3CC",
    "focus": "#62ED96"
  },
  "typography": {
    "display": "\"Iowan Old Style\", \"Palatino Linotype\", Palatino, \"Book Antiqua\", Georgia, serif",
    "text": "system-ui, -apple-system, \"Segoe UI\", Roboto, \"Noto Sans\", sans-serif",
    "mono": "ui-monospace, \"SF Mono\", \"Cascadia Mono\", \"Roboto Mono\", monospace",
    "labelTracking": "0.18em",
    "scale": [
      12,
      14,
      16,
      20,
      26,
      34,
      44
    ]
  },
  "spacing": [
    2,
    3,
    5,
    8,
    13,
    21,
    34,
    55,
    89
  ],
  "motion": {
    "circulationIdleLoopsPerMinute": 1.2,
    "circulationActiveLoopsPerMinute": 4.8,
    "easing": "cubic-bezier(0.22, 0.61, 0.36, 1)",
    "transitionMs": [
      144,
      233,
      377,
      610
    ],
    "reducedMotion": "static render, no rotation, no particles"
  },
  "quality": {
    "calm": {
      "fieldLines": 21,
      "trunkFibres": 8,
      "branches": 5,
      "roots": 5,
      "maxDepth": 3,
      "seeds": 89,
      "particles": 0
    },
    "standard": {
      "fieldLines": 34,
      "trunkFibres": 13,
      "branches": 8,
      "roots": 8,
      "maxDepth": 4,
      "seeds": 144,
      "particles": 89
    },
    "cinematic": {
      "fieldLines": 55,
      "trunkFibres": 21,
      "branches": 13,
      "roots": 13,
      "maxDepth": 5,
      "seeds": 233,
      "particles": 233
    }
  }
});

export const PHASES = Object.freeze(TOKENS.phases.map(p => Object.freeze({ ...p })));
export const PHASE = Object.freeze(Object.fromEntries(PHASES.map(p => [p.id, p])));

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
}

const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = c => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklab([r, g, b]) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return rgb.map(c => Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, c))))));
}

const stopColor = ref => (ref.startsWith('#') ? ref : PHASE[ref].luminous);
const STOPS = Object.freeze(TOKENS.circulation.stops.map(([u, ref]) => Object.freeze({ u, lab: rgbToOklab(hexToRgb(stopColor(ref))) })));

/** Cyclic circulation colour at loop phase u (any real; wrapped to [0,1)). Returns [r,g,b] in 0..1. */
export function spectrumAt(u) {
  const w = ((u % 1) + 1) % 1;
  for (let i = 1; i < STOPS.length; i++) {
    const a = STOPS[i - 1], b = STOPS[i];
    if (w <= b.u) {
      const t = (w - a.u) / (b.u - a.u || 1);
      return oklabToRgb(a.lab.map((v, k) => v + (b.lab[k] - v) * t));
    }
  }
  return oklabToRgb(STOPS[0].lab);
}

/** 256-entry lookup table of CSS rgb() strings for fast per-frame drawing. */
export function spectrumTable(size = 256) {
  return Array.from({ length: size }, (_, i) => {
    const [r, g, b] = spectrumAt(i / size);
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  });
}

export function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Awakening rank of a loop phase: 0 at Blackshift (root tip), rising through
 * red, orange, yellow, Greenshift, cyan, blue, indigo, violet to 1 at the
 * Whiteshift seam. The outer root lobe (white -> black) belongs to the final
 * stage, because it is the return path that closes the circulation.
 */
export function awakeningRank(u) {
  const w = ((u % 1) + 1) % 1;
  if (w >= 0.5 && w < 0.75) return 1;
  return (((w - 0.75) % 1) + 1) % 1 / 0.75;
}
