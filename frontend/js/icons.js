// Custom architectural SVG icon system — square caps, miter joins, zero fillets.
// Built strictly with createElementNS (no raw HTML injection).

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_SHAPES = {
  plan: [
    ["rect", { x: 3, y: 3, width: 18, height: 18 }],
    ["line", { x1: 9, y1: 3, x2: 9, y2: 21 }],
    ["line", { x1: 15, y1: 3, x2: 15, y2: 21 }],
    ["rect", { x: 5, y: 6, width: 2, height: 6, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 11, y: 6, width: 2, height: 9, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 17, y: 6, width: 2, height: 4, fill: "currentColor", stroke: "none" }],
  ],
  file: [
    ["polygon", { points: "3,4 10,4 12,7 21,7 21,20 3,20" }],
    ["line", { x1: 3, y1: 11, x2: 21, y2: 11 }],
  ],
  data: [
    ["rect", { x: 3, y: 3, width: 18, height: 18 }],
    ["line", { x1: 3, y1: 9, x2: 21, y2: 9 }],
    ["line", { x1: 9, y1: 9, x2: 9, y2: 21 }],
    ["line", { x1: 13, y1: 13, x2: 18, y2: 13 }],
    ["line", { x1: 13, y1: 17, x2: 16, y2: 17 }],
  ],
  storage: [
    ["rect", { x: 3, y: 4, width: 18, height: 5 }],
    ["rect", { x: 3, y: 10, width: 18, height: 5 }],
    ["rect", { x: 3, y: 16, width: 18, height: 4 }],
    ["rect", { x: 6, y: 6, width: 2, height: 1, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 6, y: 12, width: 2, height: 1, fill: "currentColor", stroke: "none" }],
  ],
  plus: [
    ["line", { x1: 12, y1: 4, x2: 12, y2: 20 }],
    ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }],
  ],
  close: [
    ["line", { x1: 5, y1: 5, x2: 19, y2: 19 }],
    ["line", { x1: 19, y1: 5, x2: 5, y2: 19 }],
  ],
  search: [
    ["rect", { x: 4, y: 4, width: 11, height: 11 }],
    ["line", { x1: 15, y1: 15, x2: 20, y2: 20 }],
  ],
  menu: [
    ["line", { x1: 3, y1: 6, x2: 21, y2: 6 }],
    ["line", { x1: 3, y1: 12, x2: 21, y2: 12 }],
    ["line", { x1: 3, y1: 18, x2: 21, y2: 18 }],
  ],
  lock: [
    ["rect", { x: 5, y: 10, width: 14, height: 11 }],
    ["path", { d: "M8 10 V6 H16 V10" }],
    ["rect", { x: 11, y: 14, width: 2, height: 3, fill: "currentColor", stroke: "none" }],
  ],
  unlock: [
    ["rect", { x: 5, y: 10, width: 14, height: 11 }],
    ["path", { d: "M8 10 V6 H16" }],
    ["rect", { x: 11, y: 14, width: 2, height: 3, fill: "currentColor", stroke: "none" }],
  ],
  upload: [
    ["line", { x1: 12, y1: 16, x2: 12, y2: 4 }],
    ["polyline", { points: "7,9 12,4 17,9" }],
    ["polyline", { points: "4,16 4,20 20,20 20,16" }],
  ],
  download: [
    ["line", { x1: 12, y1: 4, x2: 12, y2: 16 }],
    ["polyline", { points: "7,11 12,16 17,11" }],
    ["polyline", { points: "4,16 4,20 20,20 20,16" }],
  ],
  link: [
    ["path", { d: "M10 14 L14 10" }],
    ["path", { d: "M8 16 H5 V19 H9 V16" }],
    ["path", { d: "M16 8 H19 V5 H15 V8" }],
    ["rect", { x: 3, y: 11, width: 9, height: 9 }],
    ["rect", { x: 12, y: 4, width: 9, height: 9 }],
  ],
  external: [
    ["polyline", { points: "14,4 20,4 20,10" }],
    ["line", { x1: 10, y1: 14, x2: 20, y2: 4 }],
    ["polyline", { points: "17,13 17,20 4,20 4,7 11,7" }],
  ],
  copy: [
    ["rect", { x: 8, y: 8, width: 12, height: 12 }],
    ["polyline", { points: "4,16 4,4 16,4" }],
  ],
  check: [
    ["polyline", { points: "4,13 9,18 20,6" }],
  ],
  trash: [
    ["line", { x1: 4, y1: 6, x2: 20, y2: 6 }],
    ["rect", { x: 9, y: 3, width: 6, height: 3 }],
    ["polygon", { points: "6,6 18,6 17,21 7,21" }],
    ["line", { x1: 10, y1: 10, x2: 10, y2: 17 }],
    ["line", { x1: 14, y1: 10, x2: 14, y2: 17 }],
  ],
  eye: [
    ["polygon", { points: "2,12 8,6 16,6 22,12 16,18 8,18" }],
    ["rect", { x: 10, y: 10, width: 4, height: 4, fill: "currentColor", stroke: "none" }],
  ],
  video: [
    ["rect", { x: 3, y: 6, width: 13, height: 12 }],
    ["polygon", { points: "16,9 21,6 21,18 16,15" }],
  ],
  audio: [
    ["rect", { x: 3, y: 9, width: 3, height: 6, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 8, y: 5, width: 3, height: 14, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 13, y: 7, width: 3, height: 10, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 18, y: 10, width: 3, height: 4, fill: "currentColor", stroke: "none" }],
  ],
  image: [
    ["rect", { x: 3, y: 4, width: 18, height: 16 }],
    ["polyline", { points: "3,16 9,10 14,15 17,12 21,16" }],
    ["rect", { x: 15, y: 7, width: 3, height: 3 }],
  ],
  script: [
    ["rect", { x: 4, y: 3, width: 16, height: 18 }],
    ["line", { x1: 8, y1: 8, x2: 16, y2: 8 }],
    ["line", { x1: 8, y1: 12, x2: 16, y2: 12 }],
    ["line", { x1: 8, y1: 16, x2: 13, y2: 16 }],
  ],
  calendar: [
    ["rect", { x: 3, y: 5, width: 18, height: 16 }],
    ["line", { x1: 3, y1: 10, x2: 21, y2: 10 }],
    ["line", { x1: 8, y1: 3, x2: 8, y2: 6 }],
    ["line", { x1: 16, y1: 3, x2: 16, y2: 6 }],
  ],
  sample: [
    ["rect", { x: 3, y: 3, width: 8, height: 8 }],
    ["rect", { x: 13, y: 3, width: 8, height: 8 }],
    ["rect", { x: 3, y: 13, width: 8, height: 8 }],
    ["rect", { x: 13, y: 13, width: 8, height: 8, fill: "currentColor", stroke: "none" }],
  ],
  command: [
    ["rect", { x: 3, y: 4, width: 18, height: 16 }],
    ["polyline", { points: "7,9 11,12 7,15" }],
    ["line", { x1: 13, y1: 15, x2: 17, y2: 15 }],
  ],
  cloud: [
    ["polygon", { points: "4,18 4,11 8,11 8,7 16,7 16,11 20,11 20,18" }],
  ],
  server: [
    ["rect", { x: 4, y: 3, width: 16, height: 8 }],
    ["rect", { x: 4, y: 13, width: 16, height: 8 }],
    ["rect", { x: 7, y: 6, width: 2, height: 2, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 7, y: 16, width: 2, height: 2, fill: "currentColor", stroke: "none" }],
  ],
  device: [
    ["rect", { x: 3, y: 4, width: 18, height: 13 }],
    ["line", { x1: 8, y1: 20, x2: 16, y2: 20 }],
    ["line", { x1: 12, y1: 17, x2: 12, y2: 20 }],
  ],
  aspect169: [
    ["rect", { x: 2, y: 6, width: 20, height: 12 }],
  ],
  aspect916: [
    ["rect", { x: 6, y: 2, width: 12, height: 20 }],
  ],
  grid: [
    ["rect", { x: 3, y: 3, width: 18, height: 18 }],
    ["line", { x1: 9, y1: 3, x2: 9, y2: 21 }],
    ["line", { x1: 15, y1: 3, x2: 15, y2: 21 }],
    ["line", { x1: 3, y1: 9, x2: 21, y2: 9 }],
    ["line", { x1: 3, y1: 15, x2: 21, y2: 15 }],
  ],
  refresh: [
    ["polyline", { points: "19,4 19,10 13,10" }],
    ["path", { d: "M19 10 H7 V14" }],
    ["polyline", { points: "5,20 5,14 11,14" }],
    ["path", { d: "M5 14 H17 V10" }],
  ],
  shield: [
    ["polygon", { points: "12,3 20,6 20,13 12,21 4,13 4,6" }],
    ["polyline", { points: "9,12 11,14 15,10" }],
  ],
  alert: [
    ["polygon", { points: "12,3 22,20 2,20" }],
    ["line", { x1: 12, y1: 9, x2: 12, y2: 14 }],
    ["rect", { x: 11, y: 16, width: 2, height: 2, fill: "currentColor", stroke: "none" }],
  ],
  chevronLeft: [
    ["polyline", { points: "15,5 8,12 15,19" }],
  ],
  chevronRight: [
    ["polyline", { points: "9,5 16,12 9,19" }],
  ],
  idea: [
    ["rect", { x: 7, y: 4, width: 10, height: 11 }],
    ["line", { x1: 9, y1: 18, x2: 15, y2: 18 }],
    ["line", { x1: 10, y1: 21, x2: 14, y2: 21 }],
  ],
  film: [
    ["rect", { x: 3, y: 5, width: 18, height: 14 }],
    ["line", { x1: 7, y1: 5, x2: 7, y2: 19 }],
    ["line", { x1: 17, y1: 5, x2: 17, y2: 19 }],
    ["line", { x1: 3, y1: 12, x2: 21, y2: 12 }],
  ],
  edit: [
    ["polygon", { points: "4,20 4,16 16,4 20,8 8,20" }],
    ["line", { x1: 13, y1: 7, x2: 17, y2: 11 }],
  ],
  publish: [
    ["polygon", { points: "5,4 20,12 5,20" }],
  ],
  tag: [
    ["polygon", { points: "3,4 13,4 21,12 13,20 3,10" }],
    ["rect", { x: 7, y: 7, width: 2, height: 2, fill: "currentColor", stroke: "none" }],
  ],
  chapter: [
    ["line", { x1: 4, y1: 6, x2: 6, y2: 6 }],
    ["line", { x1: 9, y1: 6, x2: 20, y2: 6 }],
    ["line", { x1: 4, y1: 12, x2: 6, y2: 12 }],
    ["line", { x1: 9, y1: 12, x2: 20, y2: 12 }],
    ["line", { x1: 4, y1: 18, x2: 6, y2: 18 }],
    ["line", { x1: 9, y1: 18, x2: 20, y2: 18 }],
  ],
  logout: [
    ["polyline", { points: "10,4 4,4 4,20 10,20" }],
    ["line", { x1: 9, y1: 12, x2: 20, y2: 12 }],
    ["polyline", { points: "15,7 20,12 15,17" }],
  ],
  clean: [
    ["rect", { x: 4, y: 14, width: 16, height: 6 }],
    ["line", { x1: 12, y1: 4, x2: 12, y2: 14 }],
    ["line", { x1: 8, y1: 20, x2: 8, y2: 17 }],
    ["line", { x1: 16, y1: 20, x2: 16, y2: 17 }],
  ],
  prompter: [
    ["rect", { x: 2, y: 4, width: 20, height: 14 }],
    ["line", { x1: 6, y1: 8, x2: 18, y2: 8 }],
    ["line", { x1: 6, y1: 12, x2: 15, y2: 12 }],
    ["line", { x1: 8, y1: 21, x2: 16, y2: 21 }],
    ["line", { x1: 12, y1: 18, x2: 12, y2: 21 }],
  ],
  play: [
    ["polygon", { points: "6,4 20,12 6,20" }],
  ],
  pause: [
    ["rect", { x: 6, y: 4, width: 4, height: 16, fill: "currentColor", stroke: "none" }],
    ["rect", { x: 14, y: 4, width: 4, height: 16, fill: "currentColor", stroke: "none" }],
  ],
  reset: [
    ["line", { x1: 4, y1: 5, x2: 20, y2: 5 }],
    ["line", { x1: 12, y1: 9, x2: 12, y2: 20 }],
    ["polyline", { points: "7,14 12,9 17,14" }],
  ],
  mirror: [
    ["line", { x1: 12, y1: 3, x2: 12, y2: 21 }],
    ["polygon", { points: "3,17 9,7 9,17" }],
    ["polygon", { points: "21,17 15,7 15,17" }],
  ],
  fullscreen: [
    ["polyline", { points: "4,9 4,4 9,4" }],
    ["polyline", { points: "15,4 20,4 20,9" }],
    ["polyline", { points: "20,15 20,20 15,20" }],
    ["polyline", { points: "9,20 4,20 4,15" }],
  ],
  minus: [
    ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
  ],
};

export function createIcon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "square");
  svg.setAttribute("stroke-linejoin", "miter");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");

  const shapes = ICON_SHAPES[name] || ICON_SHAPES.sample;
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}
