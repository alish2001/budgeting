import { hash } from "@/lib/hash";

/** The inside of the assistant's eye, drawn within one circle that nothing ever leaves. */
export interface LensLook {
  /** Where it looks, -1 to 1. */
  x: number;
  y: number;
  /** 0 is wide open, 1 is zoomed all the way in. */
  zoom: number;
  /** How far the plates have turned, in radians. */
  turn: number;
  /** 0 to 1: how much is going on behind the glass. */
  energy: number;
}

type Context = CanvasRenderingContext2D;
const TURN = Math.PI * 2;

/** The O's own segments, on three orbits: how far out, how thick, and the plates as [from, length] in turns. */
const ORBITS: { radius: number; thick: number; speed: number; depth: number; plates: [number, number][]; colors: [string, string] }[] = [
  { radius: 0.875, thick: 0.17, speed: 0.5, depth: 0.05, plates: [[0, 0.56], [0.6, 0.12], [0.76, 0.2]], colors: ["#3aa8ff", "#a463ff"] },
  { radius: 0.68, thick: 0.1, speed: -0.85, depth: 0.09, plates: [[0, 0.3], [0.34, 0.36], [0.8, 0.09]], colors: ["#ff5f8f", "#ffb14a"] },
  { radius: 0.545, thick: 0.055, speed: 1.4, depth: 0.12, plates: [[0, 0.62], [0.7, 0.2]], colors: ["#4ee3a1", "#2cc4ff"] },
];
const BLADES = 7;

/** The wall of light from Lab: strands bending past, threads hanging from them, data breaking off. */
function drawWall(context: Context, radius: number, cell: number, time: number, { energy }: LensLook): void {
  const isSmall = radius < 34;
  const seconds = time / 1000;
  const crest = (x: number, strand: number) =>
    radius * (-0.62 + strand * 0.2 - 0.34 * x + 0.2 * x * x + 0.04 * Math.sin(seconds * 0.9 + x * 3 + strand * 2));
  const strands = isSmall ? 4 : 9;
  for (let strand = 0; strand < strands; strand += 1) {
    context.beginPath();
    for (let step = 0; step <= 16; step += 1) {
      const x = -1 + step / 8;
      context.lineTo(x * radius, crest(x, (strand / strands) * 6.4));
    }
    context.strokeStyle = strand === 0 ? "rgb(122 176 255 / 0.95)" : `rgb(${strand % 3 === 1 ? "150 120 255" : "84 140 255"} / ${0.55 - strand * 0.035})`;
    context.lineWidth = Math.max(0.6, radius * (strand === 0 ? 0.02 : 0.009));
    context.stroke();
  }
  // Threads of light hanging down
  for (let column = Math.floor(-radius / cell); column * cell < radius; column += 1) {
    const size = hash(column, 21);
    if (size < (isSmall ? 0.62 : 0.5)) continue;
    const x = (column * cell) / radius;
    const top = crest(x, 0);
    const long = radius * (0.2 + 1.3 * size ** 4) * (0.8 + 0.2 * Math.sin(seconds * 2 + column));
    const light = context.createLinearGradient(0, top, 0, top + long);
    light.addColorStop(0, `rgb(110 165 255 / ${0.35 + 0.35 * size})`);
    light.addColorStop(1, "rgb(90 110 255 / 0)");
    context.fillStyle = light;
    context.fillRect(column * cell, top, Math.max(0.6, cell * 0.36), long);
  }
  // Square flecks falling, each with a short tail
  const count = Math.round((isSmall ? 9 : 34) * (0.6 + energy));
  for (let index = 0; index < count; index += 1) {
    const life = (seconds * (1 + energy * 1.6)) / (1.8 + hash(index, 1) * 2.4) + hash(index, 2);
    const turn = Math.floor(life);
    const age = life - turn;
    const x = hash(index, turn + 10) * 2 - 1;
    const y = crest(x, 0) + age * radius * 1.3;
    const glow = Math.sin(age * Math.PI) * (hash(index, Math.floor(seconds * 9)) > 0.15 ? 1 : 0.35);
    context.fillStyle = index % 3 === 0 ? "#f2f6ff" : index % 3 === 1 ? "#7fb2ff" : "#b79bff";
    for (let tail = 0; tail < 3; tail += 1) {
      context.globalAlpha = Math.max(0, glow * 0.95 * 0.5 ** tail);
      context.fillRect(Math.floor((x * radius) / cell) * cell, Math.floor(y / cell) * cell - tail * cell, cell * 0.86, cell * 0.86);
    }
  }
  context.globalAlpha = 1;
}

/** One hard-edged piece of a ring. */
function tracePlate(context: Context, inner: number, outer: number, from: number, to: number): void {
  context.beginPath();
  context.arc(0, 0, outer, from, to);
  context.arc(0, 0, inner, to, from, true);
  context.closePath();
}

function drawPlates(context: Context, radius: number, cell: number, time: number, look: LensLook): void {
  const isSmall = radius < 34;
  ORBITS.forEach(({ radius: far, thick, speed, depth, plates, colors }, orbit) => {
    // Telescoping: each barrel slides in a little further than the one around it
    const middle = radius * far * (1.04 - look.zoom * (0.16 + orbit * 0.05));
    const half = (radius * thick * (1 - look.zoom * 0.18)) / 2;
    context.save();
    context.translate(look.x * depth * radius, look.y * depth * radius);
    const turned = look.turn * speed + orbit * 1.9;
    plates.forEach(([start, length], index) => {
      // Now and then a plate clicks on a notch by itself, the way an orrery does
      const notch = Math.sin(time / (2600 + index * 700) + orbit * 2 + index * 3);
      const from = start * TURN + turned + Math.sign(notch) * Math.abs(notch) ** 6 * 0.12;
      const to = from + length * TURN;
      const metal = context.createLinearGradient(-middle, -middle, middle, middle);
      metal.addColorStop(0, colors[0]);
      metal.addColorStop(1, colors[1]);
      tracePlate(context, middle - half, middle + half, from, to);
      context.fillStyle = metal;
      context.fill();
      if (isSmall && orbit > 0) return;
      context.save();
      context.clip();
      // Lit from above, dark underneath, with the wall's light running through it
      const shade = context.createLinearGradient(0, -middle, 0, middle);
      shade.addColorStop(0, "rgb(255 255 255 / 0.3)");
      shade.addColorStop(0.4, "rgb(8 10 30 / 0.05)");
      shade.addColorStop(1, "rgb(8 10 30 / 0.55)");
      context.fillStyle = shade;
      context.fillRect(-radius, -radius, radius * 2, radius * 2);
      const marks = Math.round(length * (isSmall ? 26 : 64));
      for (let mark = 0; mark < marks; mark += 1) {
        const seed = hash(mark + index * 40, orbit + 5);
        if (seed < 0.45) continue;
        const angle = from + (mark / marks) * (to - from);
        const pulse = 0.5 + 0.5 * Math.sin(time / (300 + seed * 900) + mark * 1.7);
        context.strokeStyle = seed > 0.8 ? `rgb(255 255 255 / ${0.25 + pulse * 0.6})` : `rgb(6 8 28 / ${0.22 + pulse * 0.3})`;
        context.lineWidth = Math.max(0.5, cell * 0.4);
        const deep = middle + half - half * 2 * (0.35 + 0.65 * seed);
        context.beginPath();
        context.moveTo(Math.cos(angle) * (middle + half), Math.sin(angle) * (middle + half));
        context.lineTo(Math.cos(angle) * deep, Math.sin(angle) * deep);
        context.stroke();
      }
      context.restore();
      tracePlate(context, middle - half, middle + half, from, to);
      context.strokeStyle = "rgb(255 255 255 / 0.35)";
      context.lineWidth = Math.max(0.4, radius * 0.006);
      context.stroke();
    });
    context.restore();
  });
}

/** Overlapping blades that leave a hole for the pupil, wider or tighter. */
function drawAperture(context: Context, radius: number, look: LensLook): number {
  const outer = radius * 0.5 * (1.02 - look.zoom * 0.22);
  const hole = outer * (0.88 - look.zoom * 0.36);
  const twist = look.zoom * 1.1 + look.turn * 0.06;
  context.save();
  context.beginPath();
  context.arc(0, 0, outer, 0, TURN);
  context.clip();
  for (let blade = 0; blade < BLADES; blade += 1) {
    const at = twist + (blade / BLADES) * TURN;
    const next = at + TURN / BLADES;
    context.beginPath();
    context.moveTo(Math.cos(at) * hole, Math.sin(at) * hole);
    context.lineTo(Math.cos(next) * hole, Math.sin(next) * hole);
    context.lineTo(Math.cos(next + 0.75) * outer * 1.5, Math.sin(next + 0.75) * outer * 1.5);
    context.lineTo(Math.cos(at + 0.75) * outer * 1.5, Math.sin(at + 0.75) * outer * 1.5);
    context.closePath();
    const lit = 0.5 - 0.5 * Math.sin(at + 0.8);
    context.fillStyle = `rgb(${24 + lit * 52} ${26 + lit * 54} ${52 + lit * 92})`;
    context.fill();
    context.strokeStyle = `rgb(150 180 255 / ${0.35 + lit * 0.5})`;
    context.lineWidth = Math.max(0.5, radius * 0.01);
    context.stroke();
  }
  context.restore();
  return hole * Math.cos(Math.PI / BLADES);
}

function drawPupil(context: Context, size: number): void {
  const glass = context.createRadialGradient(-size * 0.2, -size * 0.3, 0, 0, 0, size);
  glass.addColorStop(0, "#38325a");
  glass.addColorStop(0.72, "#0b0817");
  glass.addColorStop(1, "#05040c");
  const circle = (x: number, y: number, across: number, fill: string | CanvasGradient) => {
    context.beginPath();
    context.arc(x, y, across, 0, TURN);
    context.fillStyle = fill;
    context.fill();
  };
  circle(0, 0, size, glass);
  circle(-size * 0.36, -size * 0.4, size * 0.3, "#fff");
  circle(size * 0.36, size * 0.38, size * 0.14, "rgb(255 255 255 / 0.75)");
}

/** `size` is the width of the canvas in the units it's drawn in. */
export function drawLens(context: Context, size: number, look: LensLook, time: number): void {
  const radius = size / 2;
  // The flecks of the wall sit on a grid, coarser when the eye is small
  const cell = Math.max(1.3, radius / 34);
  context.clearRect(0, 0, size, size);
  context.save();
  context.translate(radius, radius);
  context.beginPath();
  context.arc(0, 0, radius, 0, TURN);
  context.clip();
  const dark = context.createRadialGradient(0, -radius * 0.3, 0, 0, 0, radius);
  dark.addColorStop(0, "#101a3c");
  dark.addColorStop(0.6, "#070a1a");
  dark.addColorStop(1, "#020308");
  context.fillStyle = dark;
  context.fillRect(-radius, -radius, size, size);
  drawWall(context, radius, cell, time, look);
  drawPlates(context, radius, cell, time, look);
  context.translate(look.x * radius * 0.15, look.y * radius * 0.15);
  // The barrel behind the blades
  context.beginPath();
  context.arc(0, 0, radius * 0.5 * (1.02 - look.zoom * 0.22), 0, TURN);
  context.fillStyle = "#05050d";
  context.fill();
  const hole = drawAperture(context, radius, look);
  drawPupil(context, Math.max(hole, radius * 0.2));
  context.restore();
}
