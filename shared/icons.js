/**
 * Local-only SVG icons and deterministic domain monogram generator.
 * Makes zero network requests and constructs all SVG nodes via DOM APIs
 * (zero innerHTML sinks).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_SHAPES = {
  folder: [
    ["path", { d: "M2 4.5A1.5 1.5 0 0 1 3.5 3h3.17a1.5 1.5 0 0 1 1.06.44l.83.83c.14.14.33.23.53.23H12.5A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5Z", fill: "currentColor", opacity: "0.2" }],
    ["path", { d: "M2 4.5A1.5 1.5 0 0 1 3.5 3h3.17a1.5 1.5 0 0 1 1.06.44l.83.83c.14.14.33.23.53.23H12.5A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5Z", fill: "none", stroke: "currentColor", "stroke-width": "1.3", "stroke-linejoin": "round" }],
  ],
  folderOpen: [
    ["path", { d: "M2 4.5A1.5 1.5 0 0 1 3.5 3h3.17a1.5 1.5 0 0 1 1.06.44l.83.83c.14.14.33.23.53.23H12.5A1.5 1.5 0 0 1 14 6v1H3.2a1 1 0 0 0-.97.76L2 8.7V4.5Z", fill: "currentColor", opacity: "0.2" }],
    ["path", { d: "M2 12V4.5A1.5 1.5 0 0 1 3.5 3h3.17a1.5 1.5 0 0 1 1.06.44l.83.83c.14.14.33.23.53.23H12.5A1.5 1.5 0 0 1 14 6v1m-11.2 6.5h9.4a1 1 0 0 0 .97-.76l.95-3.8A1 1 0 0 0 13.15 7.7H3.75a1 1 0 0 0-.97.76L2 12a1.2 1.2 0 0 0 .8 1.5Z", fill: "none", stroke: "currentColor", "stroke-width": "1.25", "stroke-linejoin": "round" }],
  ],
  chevronRight: [
    ["path", { d: "M6 3.5 L10.5 8 L6 12.5", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  chevronDown: [
    ["path", { d: "M3.5 6 L8 10.5 L12.5 6", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  chevronLeft: [
    ["path", { d: "M10 3.5 L5.5 8 L10 12.5", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  globe: [
    ["circle", { cx: "8", cy: "8", r: "5.5", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }],
    ["ellipse", { cx: "8", cy: "8", rx: "2.5", ry: "5.5", fill: "none", stroke: "currentColor", "stroke-width": "1.15" }],
    ["path", { d: "M2.8 8h10.4", stroke: "currentColor", "stroke-width": "1.15" }],
  ],
  search: [
    ["circle", { cx: "7", cy: "7", r: "4.5", fill: "none", stroke: "currentColor", "stroke-width": "1.4" }],
    ["path", { d: "M10.5 10.5 L14 14", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }],
  ],
  settings: [
    ["path", { d: "M6.8 1.7h2.4l.4 1.7 1.4.8 1.7-.5 1.2 2.1-1.3 1.2v2l1.3 1.2-1.2 2.1-1.7-.5-1.4.8-.4 1.7H6.8l-.4-1.7-1.4-.8-1.7.5-1.2-2.1L3.4 9V7L2.1 5.8l1.2-2.1 1.7.5 1.4-.8.4-1.7Z", fill: "none", stroke: "currentColor", "stroke-width": "1.25", "stroke-linejoin": "round" }],
    ["circle", { cx: "8", cy: "8", r: "2.1", fill: "none", stroke: "currentColor", "stroke-width": "1.25" }],
  ],
  import: [
    ["path", { d: "M8 2.5v7.5m0 0L5.2 7.2M8 10l2.8-2.8M3 12.5h10", fill: "none", stroke: "currentColor", "stroke-width": "1.45", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  sidebar: [
    ["rect", { x: "2", y: "2.5", width: "12", height: "11", rx: "1.8", fill: "none", stroke: "currentColor", "stroke-width": "1.35" }],
    ["path", { d: "M6 2.5v11", stroke: "currentColor", "stroke-width": "1.35" }],
  ],
  flyout: [
    ["rect", { x: "1.8", y: "2.5", width: "5.5", height: "11", rx: "1.2", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }],
    ["rect", { x: "8.8", y: "4.5", width: "5.4", height: "7", rx: "1.2", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }],
  ],
  tree: [
    ["path", { d: "M3 3h10M5.5 7.5h7.5M5.5 12h7.5M3 5v7h2", fill: "none", stroke: "currentColor", "stroke-width": "1.35", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  drilldown: [
    ["path", { d: "M3 4h10M3 8h7M3 12h10M11.5 6.5 L13.5 8 L11.5 9.5", fill: "none", stroke: "currentColor", "stroke-width": "1.35", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ],
  close: [
    ["path", { d: "M4.5 4.5 L11.5 11.5 M11.5 4.5 L4.5 11.5", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }],
  ],
  plus: [
    ["path", { d: "M8 3.5v9M3.5 8h9", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }],
  ],
  openAll: [
    ["rect", { x: "2.5", y: "4.5", width: "8.5", height: "8.5", rx: "1.5", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }],
    ["path", { d: "M5.5 4.5V3.5A1.5 1.5 0 0 1 7 2h5.5A1.5 1.5 0 0 1 14 3.5V9a1.5 1.5 0 0 1-1.5 1.5H11", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }],
  ],
  sun: [
    ["circle", { cx: "8", cy: "8", r: "3", fill: "none", stroke: "currentColor", "stroke-width": "1.4" }],
    ["path", { d: "M8 1.8v1.5m0 9.4v1.5M1.8 8h1.5m9.4 0h1.5M3.6 3.6l1.1 1.1m6.6 6.6 1.1 1.1m0-8.8-1.1 1.1m-6.6 6.6-1.1 1.1", stroke: "currentColor", "stroke-width": "1.35", "stroke-linecap": "round" }],
  ],
  moon: [
    ["path", { d: "M12.6 9.8A5.2 5.2 0 0 1 6.2 3.4a5.4 5.4 0 1 0 6.4 6.4Z", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linejoin": "round" }],
  ],
  contrast: [
    ["circle", { cx: "8", cy: "8", r: "5.5", fill: "none", stroke: "currentColor", "stroke-width": "1.4" }],
    ["path", { d: "M8 2.5a5.5 5.5 0 0 1 0 11Z", fill: "currentColor" }],
  ],
  bookmarkAdd: [
    ["path", { d: "M4 2.5h8a1 1 0 0 1 1 1v10.2l-5-3-5 3V3.5a1 1 0 0 1 1-1Z", fill: "none", stroke: "currentColor", "stroke-width": "1.35", "stroke-linejoin": "round" }],
    ["path", { d: "M8 5v3.5M6.25 6.75h3.5", stroke: "currentColor", "stroke-width": "1.35", "stroke-linecap": "round" }],
  ],
  bookmarkSaved: [
    ["path", { d: "M4 2.5h8a1 1 0 0 1 1 1v10.2l-5-3-5 3V3.5a1 1 0 0 1 1-1Z", fill: "currentColor", stroke: "currentColor", "stroke-width": "1.35", "stroke-linejoin": "round" }],
  ],
};

/**
 * Create an inline SVG element for a named icon using pure DOM APIs.
 */
export function createSvgIcon(name, className = "vm-icon") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);

  const shapes = ICON_SHAPES[name] || ICON_SHAPES.globe;
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

const BADGE_PALETTE = [
  { bg: "#dbeafe", fg: "#1d4ed8", darkBg: "#1e3a5f", darkFg: "#93c5fd" },
  { bg: "#dcfce7", fg: "#15803d", darkBg: "#14532d", darkFg: "#86efac" },
  { bg: "#fef3c7", fg: "#b45309", darkBg: "#451a03", darkFg: "#fcd34d" },
  { bg: "#fce7f3", fg: "#be185d", darkBg: "#500724", darkFg: "#f9a8d4" },
  { bg: "#ede9fe", fg: "#6d28d9", darkBg: "#2e1065", darkFg: "#c4b5fd" },
  { bg: "#ffedd5", fg: "#c2410c", darkBg: "#431407", darkFg: "#fdba74" },
  { bg: "#e0f2fe", fg: "#0369a1", darkBg: "#0c4a6e", darkFg: "#7dd3fc" },
  { bg: "#f1f5f9", fg: "#334155", darkBg: "#334155", darkFg: "#cbd5e1" },
];

function hashString(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Extract a clean hostname and 1-letter monogram from a bookmark URL.
 */
export function extractDomainInfo(url) {
  if (!url) return { host: "", letter: "?" };
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "about:" || parsed.protocol === "moz-extension:") {
      const token = (parsed.pathname || parsed.hostname || "F").replace(/^\/+/, "");
      return { host: parsed.protocol + token, letter: (token[0] || "F").toUpperCase() };
    }
    const host = parsed.hostname.replace(/^www\./i, "");
    const letter = (host[0] || parsed.protocol[0] || "?").toUpperCase();
    return { host, letter };
  } catch {
    return { host: "", letter: "?" };
  }
}

/**
 * Create a local-only bookmark icon (either a deterministic monogram badge or globe SVG).
 * Zero network requests are ever made.
 */
export function createBookmarkBadge(url, style = "monogram") {
  if (style === "globe" || !url) {
    return createSvgIcon("globe", "vm-icon vm-icon-bookmark");
  }
  const { host, letter } = extractDomainInfo(url);
  if (!host) {
    return createSvgIcon("globe", "vm-icon vm-icon-bookmark");
  }
  const color = BADGE_PALETTE[hashString(host) % BADGE_PALETTE.length];
  const badge = document.createElement("span");
  badge.className = "vm-monogram";
  badge.textContent = letter;
  badge.style.setProperty("--badge-bg", color.bg);
  badge.style.setProperty("--badge-fg", color.fg);
  badge.style.setProperty("--badge-dark-bg", color.darkBg);
  badge.style.setProperty("--badge-dark-fg", color.darkFg);
  badge.setAttribute("aria-hidden", "true");
  return badge;
}
