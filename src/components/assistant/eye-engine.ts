import { CELL, hash } from "@/components/dashboard/simulation-field";

export type EyeMood = "resting" | "listening" | "thinking" | "working" | "asking";

export interface EyeState {
  mood: EyeMood;
  /** What to look at, in viewport pixels. With nothing to look at, it glances around by itself. */
  look: { x: number; y: number } | null;
  /** How loud it is, from 0 to 1. Only used while listening. */
  level: number;
}

const TURN = Math.PI * 2;
/** Everything below is a share of the ball's radius. */
const WELL = 0.68;
/** Kept clear between the outer ring and the opal, however far it looks or opens. */
const MARGIN = 0.03;
const PUPIL = 0.25;

/** The O's rings around the pupil, thinner towards the middle: flat, cut off square, and always centred on it. */
const RINGS = [
  { radius: 0.492, width: 0.116, gaps: [0, 0.62], speed: 1, colors: ["#2cc4ff", "#6f7bff", "#c86bff", "#ff5f9f", "#2cc4ff"] },
  { radius: 0.373, width: 0.062, gaps: [0.3], speed: -1.5, colors: ["#ff5f8f", "#ff9a45", "#ffd95a", "#ff9a45", "#ff5f8f"] },
  { radius: 0.3, width: 0.026, gaps: [0.75], speed: 2, colors: ["#4ee3a1", "#2cc4ff", "#4ee3a1"] },
];
const GAP = 0.05;

/** How far apart the rings stand, how big the pupil is, and how fast it all turns (in turns a second). */
const POSES: Record<EyeMood, { zoom: number; pupil: number; speed: number }> = {
  resting: { zoom: 1, pupil: 1, speed: 0.035 },
  listening: { zoom: 1.06, pupil: 1.06, speed: 0.05 },
  thinking: { zoom: 0.98, pupil: 0.94, speed: 0.2 },
  working: { zoom: 0.86, pupil: 0.86, speed: 0.4 },
  asking: { zoom: 1.1, pupil: 1.14, speed: 0.03 },
};

type Rgb = [number, number, number];
const SWIRLS: { x: number; y: number; reach: number; color: Rgb }[][] = [
  [
    { x: -0.58, y: -0.66, reach: 1.1, color: [255, 95, 168] },
    { x: 0.66, y: -0.58, reach: 1.05, color: [255, 182, 72] },
    { x: 0.54, y: 0.72, reach: 1.15, color: [31, 214, 234] },
  ],
  [
    { x: -0.72, y: 0.58, reach: 1.1, color: [118, 80, 255] },
    { x: 0.84, y: 0.08, reach: 0.8, color: [88, 232, 172] },
    { x: -0.08, y: -0.98, reach: 0.62, color: [255, 233, 245] },
  ],
];

const css = (color: Rgb, alpha = 1) => `rgb(${color.join(" ")} / ${alpha})`;

/** A weight on a spring, so parts arrive with a little snap. */
class Spring {
  speed = 0;
  goal: number;
  constructor(public value: number, private stiffness: number, private damping: number) {
    this.goal = value;
  }
  move(seconds: number) {
    this.speed += ((this.goal - this.value) * this.stiffness - this.speed * this.damping) * seconds;
    this.value += this.speed * seconds;
  }
  settle() {
    this.value = this.goal;
    this.speed = 0;
  }
}

/** Draws the eye on a square canvas until stopped. `isStill` shows one calm frame per state. */
export function startEye(canvas: HTMLCanvasElement, isStill: boolean, initial: EyeState) {
  const context = canvas.getContext("2d")!;
  let state = initial;
  let size = 0;
  let frame = 0;
  let isVisible = true;
  let last = 0;
  let clock = 0;
  let turn = 0;
  let nextGlance = 0;
  let nextBlink = 2.4;
  let blinkAt = -1;

  const zoom = new Spring(POSES[state.mood].zoom, 70, 14);
  const pupil = new Spring(POSES[state.mood].pupil, 110, 15);
  const speed = new Spring(POSES[state.mood].speed, 20, 9);
  const gaze = [new Spring(0, 150, 22), new Spring(0, 150, 22)];

  const aim = () => {
    if (!state.look) return false;
    const box = canvas.getBoundingClientRect();
    const x = state.look.x - box.x - box.width / 2;
    const y = state.look.y - box.y - box.height / 2;
    const far = Math.hypot(x, y) || 1;
    const share = Math.min(1, far / Math.max(90, box.width * 0.8));
    gaze[0].goal = (x / far) * share;
    gaze[1].goal = (y / far) * share;
    return true;
  };

  const plan = (seconds: number) => {
    const pose = POSES[state.mood];
    // Hunting for focus: a slow pull in and out
    zoom.goal = pose.zoom + (state.mood === "thinking" ? Math.sin(clock * 2.6) * 0.1 : 0);
    pupil.goal = pose.pupil + (state.mood === "listening" ? state.level * 0.12 : 0);
    speed.goal = pose.speed;

    if (!aim() && clock > nextGlance) {
      const pick = Math.floor(clock * 10);
      const isWorking = state.mood === "working";
      nextGlance = clock + (isWorking ? 0.7 : 1.7) * (0.7 + hash(pick, 1));
      const angle = state.mood === "thinking" ? -0.25 + (hash(pick, 2) - 0.5) * 0.3 : hash(pick, 2);
      const far = state.mood === "asking" || state.mood === "listening" ? 0.1 : isWorking || state.mood === "thinking" ? 0.8 : hash(pick, 4) * 0.7;
      gaze[0].goal = Math.cos(angle * TURN) * far;
      gaze[1].goal = Math.sin(angle * TURN) * far * 0.8;
    }
    if (clock > nextBlink) {
      blinkAt = clock;
      nextBlink = clock + 3 + hash(Math.floor(clock * 7), 9) * 4;
    }

    const steps = Math.ceil(seconds / 0.009);
    for (const spring of [zoom, pupil, speed, ...gaze]) {
      for (let step = 0; step < steps; step += 1) spring.move(seconds / steps);
    }
    turn += speed.value * seconds;
  };

  const disc = (x: number, y: number, radius: number) => {
    context.beginPath();
    context.arc(x, y, radius, 0, TURN);
  };

  const drawOpal = () => {
    context.save();
    disc(0, 0, 0.995);
    context.clip();
    context.fillStyle = "#8f83ff";
    context.fillRect(-1, -1, 2, 2);
    SWIRLS.forEach((swirl, layer) => {
      context.save();
      context.rotate((layer ? -1 : 1) * (turn * 0.35));
      for (const { x, y, reach, color } of swirl) {
        const glow = context.createRadialGradient(x, y, 0, x, y, reach);
        glow.addColorStop(0, css(color));
        glow.addColorStop(1, css(color, 0));
        context.fillStyle = glow;
        context.fillRect(-1.5, -1.5, 3, 3);
      }
      context.restore();
    });
    const edge = context.createRadialGradient(0, 0, 0.7, 0, 0, 1);
    edge.addColorStop(0, "rgb(50 16 110 / 0.3)");
    edge.addColorStop(0.35, "rgb(50 16 110 / 0)");
    edge.addColorStop(0.7, "rgb(50 16 110 / 0)");
    edge.addColorStop(1, "rgb(50 16 110 / 0.38)");
    context.fillStyle = edge;
    context.fillRect(-1, -1, 2, 2);
    const shine = context.createRadialGradient(-0.42, -0.7, 0, -0.42, -0.7, 0.55);
    shine.addColorStop(0, "rgb(255 255 255 / 0.9)");
    shine.addColorStop(1, "rgb(255 255 255 / 0)");
    context.fillStyle = shine;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  };

  /** A trace of Lab's Blackwall: a few faint squares sinking through the dark glass. */
  const drawFlecks = (unit: number) => {
    const isSmall = size < 110;
    const cell = Math.max(isSmall ? 1.2 : 2, Math.min(CELL + 1, unit / 36)) / unit;
    const count = isSmall ? 5 : 12;
    for (let index = 0; index < count; index += 1) {
      const life = (clock * 0.1 + turn * 0.4) * (0.7 + hash(index, 1) * 0.6) + hash(index, 2);
      const round = Math.floor(life);
      const age = life - round;
      const angle = ((index + hash(index, round + 7) * 0.8) / count) * TURN;
      const x = Math.cos(angle) * (WELL - 0.05 - hash(index, 3) * 0.2);
      const y = Math.sin(angle) * (WELL - 0.05 - hash(index, 3) * 0.2) + age * 0.12;
      for (let tail = 0; tail < 3; tail += 1) {
        context.fillStyle = `rgb(120 160 255 / ${Math.sin(age * Math.PI) * 0.8 * 0.45 ** tail})`;
        context.fillRect(Math.round(x / cell) * cell, (Math.round(y / cell) - tail) * cell, cell * 0.85, cell * 0.85);
      }
    }
  };

  const drawRing = ({ radius, width, gaps, speed: way, colors }: (typeof RINGS)[number]) => {
    context.save();
    context.rotate(turn * way * TURN);
    const color = context.createConicGradient(0, 0, 0);
    colors.forEach((stop, index) => color.addColorStop(index / (colors.length - 1), stop));
    context.strokeStyle = color;
    context.lineWidth = Math.max(width, 1.1 / (size / 2));
    context.lineCap = "butt";
    // The same width of gap on every ring, so the inner one doesn't look closed
    const gap = (GAP * RINGS[0].radius) / radius;
    gaps.forEach((start, index) => {
      const end = gaps[index + 1] ?? gaps[0] + 1;
      context.beginPath();
      context.arc(0, 0, radius, (start + gap / 2) * TURN, (end - gap / 2) * TURN);
      context.stroke();
    });
    context.restore();
  };

  const drawPupil = () => {
    const radius = PUPIL * pupil.value;
    const ball = context.createRadialGradient(-radius * 0.2, -radius * 0.35, 0, 0, 0, radius);
    ball.addColorStop(0, "#3a3458");
    ball.addColorStop(0.75, "#0f0c1c");
    ball.addColorStop(1, "#0a0814");
    context.fillStyle = ball;
    disc(0, 0, radius);
    context.fill();
    context.fillStyle = "#fff";
    disc(-radius * 0.4, -radius * 0.42, radius * 0.29);
    context.fill();
    context.fillStyle = "rgb(255 255 255 / 0.75)";
    disc(radius * 0.4, radius * 0.4, radius * 0.13);
    context.fill();
  };

  const draw = () => {
    const unit = size / 2;
    const density = canvas.width / size;
    context.setTransform(unit * density, 0, 0, unit * density, unit * density, unit * density);
    context.clearRect(-1, -1, 2, 2);
    drawOpal();

    context.save();
    disc(0, 0, WELL);
    context.clip();
    const glass = context.createRadialGradient(-0.16, -0.33, 0, 0, 0, WELL * 1.1);
    glass.addColorStop(0, "#2c3150");
    glass.addColorStop(0.55, "#10121f");
    glass.addColorStop(1, "#06070c");
    context.fillStyle = glass;
    context.fillRect(-1, -1, 2, 2);
    if (!isStill) drawFlecks(unit);

    // The rings and the pupil move as one, as far as the glass has room
    const outer = (RINGS[0].radius + RINGS[0].width / 2) * zoom.value;
    const room = Math.max(0, WELL - MARGIN - outer);
    const far = Math.max(1, Math.hypot(gaze[0].value, gaze[1].value));
    context.translate((gaze[0].value / far) * room, (gaze[1].value / far) * room);
    const since = clock - blinkAt;
    const lid = blinkAt < 0 || since > 0.24 ? 1 : Math.max(0.05, Math.abs(since / 0.12 - 1));
    context.scale(zoom.value, zoom.value * lid);
    RINGS.forEach(drawRing);
    context.scale(1 / zoom.value, 1 / zoom.value);
    drawPupil();
    context.restore();

    disc(0, 0, WELL);
    context.strokeStyle = "rgb(255 255 255 / 0.6)";
    context.lineWidth = Math.max(1 / unit, 0.014);
    context.stroke();
  };

  const tick = (time: number) => {
    frame = requestAnimationFrame(tick);
    const passed = time - last;
    // Nothing to hurry for while it rests
    if (state.mood === "resting" && !state.look && passed < 30) return;
    last = time;
    const seconds = Math.min(0.05, passed / 1000);
    clock += seconds;
    plan(seconds);
    draw();
  };

  const still = () => {
    const pose = POSES[state.mood];
    if (!aim()) gaze[0].goal = gaze[1].goal = 0;
    zoom.goal = pose.zoom;
    pupil.goal = pose.pupil;
    for (const spring of [zoom, pupil, ...gaze]) spring.settle();
    draw();
  };

  const run = () => {
    cancelAnimationFrame(frame);
    if (!isVisible || size === 0) return;
    if (isStill) return still();
    last = performance.now();
    draw();
    frame = requestAnimationFrame(tick);
  };

  const resizing = new ResizeObserver(([{ contentRect }]) => {
    size = Math.min(contentRect.width, contentRect.height);
    // Small on a phone it needs every pixel; large, two are plenty
    const density = Math.min(size < 110 ? 3 : 2, Math.max(size < 110 ? 2 : 1, window.devicePixelRatio || 1));
    canvas.width = canvas.height = Math.round(size * density);
    run();
  });
  const watching = new IntersectionObserver(([entry]) => {
    isVisible = entry.isIntersecting;
    run();
  });
  resizing.observe(canvas);
  watching.observe(canvas);

  return {
    set(next: EyeState) {
      if (next.mood !== state.mood) nextGlance = clock;
      state = next;
      if (isStill && size > 0) still();
    },
    stop() {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      watching.disconnect();
    },
  };
}
