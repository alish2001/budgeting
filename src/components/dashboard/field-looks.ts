/** Draws one frame of the simulation. Samples to choose between: see getLook. */
export interface FieldFrame {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  time: number;
  rgb: [number, number, number];
  ink: [number, number, number];
  certainty: number;
  isDark: boolean;
  isStill: boolean;
  /** Where a path is, in pixels from the top. 0 is the plan and 1 the what-if. */
  pathAt: (x: number, blend: number) => number;
}

export type Look = "now" | "light" | "wall";

/** Temporary, while the look is being chosen: ?look=light or ?look=wall. */
export function getLook(): Look {
  if (typeof window === "undefined") return "now";
  const asked = new URLSearchParams(window.location.search).get("look");
  if (asked) window.sessionStorage.setItem("lab-look", asked);
  const look = asked ?? window.sessionStorage.getItem("lab-look");
  return look === "light" || look === "wall" ? look : "now";
}

// An 8 by 8 Bayer matrix: which cells of a shade light up first
const BAYER = (() => {
  let matrix = [[0]];
  while (matrix.length < 8) {
    const size = matrix.length;
    matrix = Array.from({ length: size * 2 }, (_, y) =>
      Array.from({ length: size * 2 }, (_, x) => {
        const base = matrix[y % size][x % size] * 4;
        return base + [[0, 2], [3, 1]][y < size ? 0 : 1][x < size ? 0 : 1];
      }),
    );
  }
  return Float32Array.from(matrix.flat(), (value) => (value + 0.5) / 64);
})();

/** From 0 to 1, always the same for the same pair. */
function hash(a: number, b: number): number {
  let value = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/** A coarse picture, scaled up without smoothing. */
class Cells {
  private canvas = document.createElement("canvas");
  private context = this.canvas.getContext("2d")!;
  private image: ImageData | null = null;
  columns = 0;
  rows = 0;

  start(width: number, height: number, size: number): Uint32Array {
    const columns = Math.ceil(width / size);
    const rows = Math.ceil(height / size);
    if (!this.image || columns !== this.columns || rows !== this.rows) {
      this.canvas.width = this.columns = columns;
      this.canvas.height = this.rows = rows;
      this.image = this.context.createImageData(columns, rows);
    }
    const pixels = new Uint32Array(this.image.data.buffer);
    pixels.fill(0);
    return pixels;
  }

  paint(target: CanvasRenderingContext2D, size: number) {
    if (!this.image) return;
    this.context.putImageData(this.image, 0, 0);
    target.imageSmoothingEnabled = false;
    target.drawImage(this.canvas, 0, 0, this.columns * size, this.rows * size);
  }
}

function pack([red, green, blue]: number[], alpha: number): number {
  return ((Math.round(alpha * 255) << 24) | (Math.round(blue) << 16) | (Math.round(green) << 8) | Math.round(red)) >>> 0;
}

function mix(from: number[], to: number[], share: number): number[] {
  return from.map((channel, index) => channel + (to[index] - channel) * share);
}

const css = (rgb: number[], alpha = 1) => `rgb(${rgb.map(Math.round).join(" ")} / ${alpha})`;

/** Fine lines, with light that breaks up into grain instead of a blur. */
export function createLightLook() {
  const cells = new Cells();
  const size = 2;
  const strands = 16;
  return ({ context, width, height, time, rgb, ink, certainty, isDark, isStill, pathAt }: FieldFrame) => {
    context.clearRect(0, 0, width, height);
    const pixels = cells.start(width, height, size);
    const { columns, rows } = cells;
    const grain = pack(rgb, isDark ? 0.62 : 0.5);
    const reach = (64 - certainty * 26) / size;
    for (let column = 0; column < columns; column += 1) {
      const x = column / columns;
      const line = pathAt(x, 1) / size;
      const plan = pathAt(x, 0) / size;
      const strength = (0.3 + certainty * 0.32) * Math.min(1, x * 3);
      const top = Math.max(0, Math.floor(Math.min(line - reach * 2, plan)));
      const bottom = Math.min(rows, Math.ceil(Math.max(line + reach * 4, plan)));
      for (let row = top; row < bottom; row += 1) {
        const away = row - line;
        // Light falls below the line, and thins out over the gap to the plan
        const glow = strength * Math.min(1, (rows - row) / 36) * Math.exp(-Math.abs(away) / (away > 0 ? reach * 1.2 : reach * 0.5));
        const isBetween = (row > plan && row < line) || (row < plan && row > line);
        const between = isBetween ? 0.09 * x : 0;
        if (glow + between > BAYER[(row & 7) * 8 + (column & 7)]) pixels[row * columns + column] = grain;
      }
    }
    cells.paint(context, size);

    const fade = (color: number[], from: number, to: number) => {
      const gradient = context.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, css(color, from));
      gradient.addColorStop(0.45, css(color, from + (to - from) * 0.5));
      gradient.addColorStop(1, css(color, to));
      return gradient;
    };
    const trace = (blend: number, start = 0, end = 1) => {
      context.beginPath();
      for (let step = 0; step <= 90; step += 1) {
        const x = start + ((end - start) * step) / 90;
        context.lineTo(x * width, pathAt(x, blend));
      }
    };
    context.lineCap = "round";
    context.lineWidth = 0.75;
    context.strokeStyle = fade(rgb, 0, isDark ? 0.55 : 0.6);
    for (let strand = 1; strand < strands; strand += 1) {
      trace(strand / strands);
      context.stroke();
    }
    context.strokeStyle = css(ink, 0.5);
    context.lineWidth = 1.25;
    context.setLineDash([1, 6]);
    trace(0);
    context.stroke();
    context.setLineDash([]);
    context.strokeStyle = fade(rgb, 0.25, 1);
    context.lineWidth = 2.25;
    trace(1);
    context.stroke();
    if (isStill) return;
    // One glint runs along the line now and then, in place of dots
    const at = ((time / 5200) % 1) * 1.5 - 0.25;
    const from = Math.max(0, at - 0.14);
    const to = Math.min(1, at + 0.02);
    if (to <= from) return;
    const glint = context.createLinearGradient(from * width, 0, to * width, 0);
    const bright = mix(rgb, ink, isDark ? 0.85 : 0.6);
    glint.addColorStop(0, css(bright, 0));
    glint.addColorStop(0.85, css(bright, 1));
    glint.addColorStop(1, css(bright, 0));
    context.strokeStyle = glint;
    trace(1, from, to);
    context.stroke();
  };
}

/** The future as a wall of data hanging from your path, breaking up at the edges. */
export function createWallLook() {
  const cells = new Cells();
  let drawnAt = -Infinity;
  return ({ context, width, height, time, rgb, ink, certainty, isDark, isStill, pathAt }: FieldFrame) => {
    // Steps instead of gliding, like something being computed
    if (!isStill && time - drawnAt < 40) return;
    drawnAt = time;
    const size = 3;
    const pixels = cells.start(width, height, size);
    const { columns, rows } = cells;
    const shades = [
      pack(rgb, isDark ? 0.24 : 0.2),
      pack(rgb, isDark ? 0.5 : 0.42),
      pack(rgb, isDark ? 0.85 : 0.75),
      pack(mix(rgb, ink, isDark ? 0.6 : 0.35), 1),
    ];
    const edge = pack(mix(rgb, ink, isDark ? 0.75 : 0.25), 1);
    const planned = pack(ink, 0.6);
    const seconds = time / 1000;
    const flicker = Math.floor(time / 120);
    const doubt = 1 - certainty;

    const line = new Float32Array(columns);
    const depth = new Float32Array(columns);
    const speed = new Float32Array(columns);
    for (let column = 0; column < columns; column += 1) {
      const x = column / columns;
      line[column] = Math.round(pathAt(x, 1) / size);
      // Curtains: neighbours hang together, with a few that run long
      const curtain = hash(Math.floor(column / 7), 3) * 0.55 + hash(column, 5) * 0.45;
      depth[column] = rows * (0.16 + 1.1 * curtain ** 1.7) * (0.35 + 0.65 * x) * (0.55 + certainty * 0.45);
      speed[column] = 3 + hash(column, 9) * 16;
    }

    // Every few seconds a handful of rows slip sideways for a moment
    const shift = new Int16Array(rows);
    const beat = Math.floor(seconds / 2.4);
    const into = seconds / 2.4 - beat;
    if (!isStill && into < 0.07 + doubt * 0.06) {
      for (let band = 0; band < 5; band += 1) {
        const top = Math.floor(hash(beat, band + 20) * rows);
        const tall = 1 + Math.floor(hash(beat, band + 40) * 7);
        const slip = Math.round((hash(flicker, band + 60) - 0.5) * 26);
        for (let row = top; row < Math.min(rows, top + tall); row += 1) shift[row] = slip;
      }
    }

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const from = Math.min(columns - 1, Math.max(0, column + shift[row]));
        const away = row - line[from];
        let value = 0;
        if (away >= 0) {
          const deep = away / depth[from];
          if (deep >= 1) continue;
          // Lets go before the bottom, where there are words
          const floor = Math.min(1, ((rows - row) / Math.min(rows * 0.3, Math.max(1, rows - line[from]))) * 1.1);
          const long = 3 + Math.floor(hash(from, 11) * 9);
          const block = hash(from, Math.floor((row - seconds * speed[from]) / long) + 100);
          value = ((1 - deep) ** 1.1 * (0.12 + block ** 1.6 * 1.1) + Math.exp(-away / 5) * 0.55) * floor;
          if (hash(row * 977 + column, flicker) > 0.985) value += 0.35 * (1 - deep);
        } else {
          // Embers above the line, further out the less is known
          const far = -away / (rows * (0.03 + doubt * 0.32));
          if (far > 3) continue;
          const run = hash(Math.floor((column + seconds * (4 + (row % 5) * 3)) / (2 + (row % 3))), row);
          value = run > 0.8 ? Math.exp(-far) * 0.5 * Math.min(1, (column / columns) * 2.5) : 0;
        }
        if (value > BAYER[(row & 7) * 8 + (column & 7)]) {
          pixels[row * columns + column] = shades[value > 0.86 ? 3 : value > 0.55 ? 2 : value > 0.26 ? 1 : 0];
        }
      }
    }

    const put = (column: number, row: number, shade: number) => {
      const to = column - (shift[row] ?? 0);
      if (row >= 0 && row < rows && to >= 0 && to < columns) pixels[row * columns + to] = shade;
    };
    for (let column = 0; column < columns; column += 1) {
      const x = column / columns;
      for (let strand = 1; strand < 9; strand += 1) {
        const dash = hash(Math.floor((column - seconds * 14) / 5), strand);
        if (dash > 0.5) put(column, Math.round(pathAt(x, strand / 9) / size), shades[dash > 0.85 ? 2 : 1]);
      }
      if (column % 4 < 2) put(column, Math.round(pathAt(x, 0) / size), planned);
      // Fills the steps, so the edge has no holes
      const next = line[Math.min(columns - 1, column + 1)];
      for (let row = Math.min(line[column], next); row <= Math.max(line[column], next); row += 1) put(column, row, edge);
    }
    context.clearRect(0, 0, width, height);
    cells.paint(context, size);
  };
}
