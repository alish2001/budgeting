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
const WELL = 0.73;
const BLADES = 7;
const SHUTTER = 0.335;
/** Where the opal lets go, and how far each layer may slide without touching the next one out. */
const SLIDE = { outer: 0.065, orbit: 0.115 };
/** The middle grows as the ball shrinks, and under 44px it's only the plates and the pupil. */
const LENS = { large: { slide: 0.225, grow: 1 }, small: { slide: 0.165, grow: 1.12 }, tiny: { slide: 0.11, grow: 1.42 } };

const PLATES = {
  outer: { from: 0.535, to: 0.655, parts: [0.36, 0.17, 0.27, 0.2] },
  orbit: { from: 0.452, to: 0.492, parts: [0.46, 0.09, 0.45] },
};

interface Pose {
  /** Radius of the opening. */
  open: number;
  /** 0 is all the way out, 1 pulled in close. */
  zoom: number;
  /** Space between plates, as a share of a turn. */
  gap: number;
  /** Seconds between two clicks of the plates, and how far each goes. */
  beat: number;
  step: number;
  /** How fast the orbit tumbles, in turns a second. */
  tumble: number;
  /** How quickly data falls in. */
  pull: number;
}

const POSES: Record<EyeMood, Pose> = {
  resting: { open: 0.235, zoom: 0.12, gap: 0.016, beat: 3.4, step: 0.09, tumble: 0, pull: 0.16 },
  listening: { open: 0.255, zoom: 0, gap: 0.02, beat: 2.6, step: 0.06, tumble: 0, pull: 0.25 },
  thinking: { open: 0.2, zoom: 0.4, gap: 0.03, beat: 0.95, step: 0.17, tumble: 0.34, pull: 0.5 },
  working: { open: 0.165, zoom: 1, gap: 0.038, beat: 0.5, step: 0.14, tumble: 0, pull: 0.95 },
  asking: { open: 0.29, zoom: 0, gap: 0.024, beat: 2.2, step: 0.05, tumble: 0, pull: 0.12 },
};

type Rgb = [number, number, number];
const RAINBOW: Rgb[] = [[255, 84, 124], [255, 146, 66], [255, 214, 82], [72, 226, 158], [44, 200, 255], [98, 122, 255], [188, 98, 255], [255, 98, 196]];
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

const css = (color: Rgb, alpha = 1) => `rgb(${color.map(Math.round).join(" ")} / ${alpha})`;
const lerp = (from: number, to: number, share: number) => from + (to - from) * share;
const hue = (turn: number): Rgb => {
  const at = (((turn % 1) + 1) % 1) * RAINBOW.length;
  const next = RAINBOW[(Math.floor(at) + 1) % RAINBOW.length];
  return RAINBOW[Math.floor(at)].map((channel, index) => lerp(channel, next[index], at % 1)) as Rgb;
};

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
  let nextBlink = 2.4;
  let blinkAt = -1;
  let nextClick = 0;
  let nextGlance = 0;
  let clicks = 0;
  let fall = 0;
  let tumble = 0;

  const open = new Spring(0.02, 260, 21);
  const gap = new Spring(POSES[state.mood].gap, 90, 17);
  const pull = new Spring(POSES[state.mood].pull, 30, 11);
  // Outer to inner, each a little later, like the barrel of a lens
  const zooms = [new Spring(0.5, 190, 19), new Spring(0.7, 130, 16), new Spring(0.9, 90, 13)];
  const turns = [new Spring(0, 120, 15), new Spring(0.3, 150, 15), new Spring(0, 90, 13)];
  const gaze = [new Spring(0, 170, 21), new Spring(0, 170, 21)];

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
    const isThinking = state.mood === "thinking";
    // Hunting for focus: past it, back, and closer
    const hunt = isThinking ? Math.sin(clock * 3.1) * 0.6 + Math.sin(clock * 5.3) * 0.4 : 0;
    open.goal = pose.open + hunt * 0.05 + (state.mood === "listening" ? state.level * 0.06 : Math.sin(clock * 1.1) * 0.006);
    gap.goal = pose.gap;
    pull.goal = pose.pull;
    zooms.forEach((zoom, index) => (zoom.goal = Math.max(0, Math.min(1, pose.zoom + (isThinking ? Math.sin(clock * 3.1 - index * 0.8) * 0.4 : 0)))));

    if (clock > nextClick) {
      nextClick = clock + pose.beat * (0.75 + hash(clicks, 3) * 0.5);
      clicks += 1;
      // Never all at once: one layer clicks round, then another
      const layer = clicks % 3;
      turns[layer].goal += (layer === 1 ? -1 : 1) * pose.step * (0.6 + hash(clicks, 5) * 0.8);
    }
    const drift = seconds * (0.012 + pose.pull * 0.03);
    turns[0].goal += drift;
    turns[1].goal -= drift * 1.6;

    // The orbit finishes its turn before it lies flat again
    if (pose.tumble > 0) tumble += seconds * pose.tumble;
    else tumble += Math.min((Math.ceil(tumble * 2 - 0.001) / 2 - tumble) * 6 * seconds, seconds * 0.8);
    fall += seconds * pull.value;

    if (!aim() && clock > nextGlance) {
      const pick = Math.floor(clock * 10);
      const isBusy = state.mood === "working";
      nextGlance = clock + (isBusy ? 0.45 : isThinking ? 1 : 1.6) * (0.7 + hash(pick, 1));
      const angle = isThinking ? -0.25 - (hash(pick, 2) - 0.5) * 0.3 : hash(pick, 2);
      const far = state.mood === "asking" || state.mood === "listening" ? 0.15 : isBusy ? 0.95 : isThinking ? 0.8 : hash(pick, 4) * 0.7;
      gaze[0].goal = Math.cos(angle * TURN) * far;
      gaze[1].goal = Math.sin(angle * TURN) * far * 0.8;
    }

    if (clock > nextBlink) {
      blinkAt = clock;
      nextBlink = clock + 2.8 + hash(Math.floor(clock * 7), 9) * 4;
    }
    for (const spring of [open, gap, pull, ...zooms, ...turns, ...gaze]) {
      const parts = Math.ceil(seconds / 0.009);
      for (let part = 0; part < parts; part += 1) spring.move(seconds / parts);
    }
  };

  const disc = (x: number, y: number, radius: number) => {
    context.beginPath();
    context.arc(x, y, Math.max(0, radius), 0, TURN);
  };

  const drawOpal = () => {
    context.save();
    disc(0, 0, 0.995);
    context.clip();
    context.fillStyle = "#8f83ff";
    context.fillRect(-1, -1, 2, 2);
    SWIRLS.forEach((swirl, layer) => {
      context.save();
      context.rotate((layer ? -1 : 1) * (clock * 0.3 + fall * 0.9));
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

  /** Lab's Blackwall, wrapped round: strands closing in on the pupil, light hanging from the rim. */
  const drawWall = (x: number, y: number, pixel: number, isSmall: boolean) => {
    const depth = context.createRadialGradient(x, y, 0.1, 0, 0, WELL);
    depth.addColorStop(0, "#030308");
    depth.addColorStop(0.6, "#070816");
    depth.addColorStop(1, "#16226b");
    context.fillStyle = depth;
    context.fillRect(-1, -1, 2, 2);

    const threads = isSmall ? 40 : 120;
    context.lineWidth = Math.max(pixel, 0.004);
    for (let index = 0; index < threads; index += 1) {
      const long = hash(index, 21);
      if (long < 0.3) continue;
      const angle = (index / threads) * TURN;
      const pulse = 0.6 + 0.4 * Math.sin(clock * (0.8 + long * 1.6) + index * 2.4);
      const reach = WELL - (0.05 + 0.4 * long ** 3) * pulse;
      const color = hue(0.6 + 0.12 * Math.sin(index * 0.35 + clock * 0.3));
      context.strokeStyle = css(color, 0.3 + 0.35 * pulse);
      context.beginPath();
      context.moveTo(Math.cos(angle) * WELL, Math.sin(angle) * WELL);
      context.lineTo(Math.cos(angle) * reach + x * 0.3, Math.sin(angle) * reach + y * 0.3);
      context.stroke();
    }

    const strands = isSmall ? 4 : 15;
    for (let index = 0; index < strands; index += 1) {
      const share = (index / strands + fall * 0.22) % 1;
      const radius = lerp(WELL, 0.2, share);
      context.strokeStyle = css(hue(0.52 + share * 0.2 + 0.06 * Math.sin(clock * 0.4 + index)), Math.sin(share * Math.PI) * (isSmall ? 0.55 : 0.75));
      context.lineWidth = Math.max(pixel, 0.0055);
      context.beginPath();
      context.ellipse(x * share, y * share, radius, radius * (0.94 + 0.05 * Math.sin(index * 1.7)), index * 0.5 + clock * 0.12, 0, TURN);
      context.stroke();
    }
  };

  /** Square flecks falling from the rim towards the pupil, each with a short tail. */
  const drawFlecks = (x: number, y: number, unit: number, isSmall: boolean) => {
    const cell = (isSmall ? 1.35 : Math.max(2, Math.min(CELL + 1, unit / 48))) / unit;
    const count = isSmall ? 9 : 46;
    for (let index = 0; index < count; index += 1) {
      const life = (clock * 0.12 + fall) * (0.6 + hash(index, 1) * 0.7) + hash(index, 2);
      const turn = Math.floor(life);
      const age = life - turn;
      const angle = hash(index, turn + 7) * TURN;
      const glow = Math.sin(age * Math.PI);
      context.fillStyle = css(index % 3 === 0 ? [255, 255, 255] : hue(0.54 + 0.2 * hash(index, 6)).map((channel) => channel * 0.8 + 51) as Rgb);
      for (let tail = 0; tail < (isSmall ? 2 : 4); tail += 1) {
        const radius = lerp(WELL - 0.02, 0.28, age) + tail * cell * 1.15;
        if (radius > WELL - cell) continue;
        const left = Math.cos(angle) * radius + x * age;
        const top = Math.sin(angle) * radius + y * age;
        context.globalAlpha = glow * 0.55 ** tail;
        context.fillRect(Math.round(left / cell) * cell, Math.round(top / cell) * cell, cell * 0.86, cell * 0.86);
      }
    }
    context.globalAlpha = 1;
  };

  /** One ring of plates with square-cut ends, like the segments of the O. */
  const drawPlates = (ring: { from: number; to: number; parts: number[] }, turn: number, space: number, shift: number, pixel: number, isSmall: boolean) => {
    const wide = ring.to - ring.from;
    const colors = context.createConicGradient(clock * 0.12, 0, 0);
    for (let stop = 0; stop <= RAINBOW.length; stop += 1) colors.addColorStop(stop / RAINBOW.length, css(RAINBOW[(stop + shift) % RAINBOW.length]));
    let at = turn;
    for (const part of ring.parts) {
      const from = (at + space / 2) * TURN;
      const to = (at + part - space / 2) * TURN;
      at += part;
      const plate = () => {
        context.beginPath();
        context.arc(0, 0, ring.to, from, to);
        context.arc(0, 0, ring.from, to, from, true);
        context.closePath();
      };
      plate();
      context.fillStyle = colors;
      context.fill();
      if (wide < 0.06) continue;
      // Light hangs from the outer edge of each plate, as it does from Lab's line
      const fade = context.createRadialGradient(0, 0, ring.from, 0, 0, ring.to);
      fade.addColorStop(0, "rgb(5 6 20 / 0.72)");
      fade.addColorStop(isSmall ? 0.5 : 0.8, "rgb(5 6 20 / 0.08)");
      fade.addColorStop(1, "rgb(5 6 20 / 0)");
      context.fillStyle = fade;
      context.fill();
      if (isSmall) continue;
      context.lineWidth = Math.max(pixel, 0.004);
      for (let line = 1; line < 6; line += 1) {
        context.strokeStyle = `rgb(5 6 20 / ${0.5 - line * 0.06})`;
        context.beginPath();
        context.arc(0, 0, lerp(ring.from, ring.to, line / 6.5), from, to);
        context.stroke();
      }
      const ticks = Math.round(part * 90);
      for (let tick = 1; tick < ticks; tick += 1) {
        const long = hash(tick, Math.round(part * 100));
        if (long < 0.45) continue;
        const angle = lerp(from, to, tick / ticks);
        const end = ring.to - wide * long * (0.75 + 0.25 * Math.sin(clock * 2 + tick));
        context.strokeStyle = `rgb(255 255 255 / ${0.55 * long})`;
        context.beginPath();
        context.moveTo(Math.cos(angle) * ring.to, Math.sin(angle) * ring.to);
        context.lineTo(Math.cos(angle) * end, Math.sin(angle) * end);
        context.stroke();
      }
      context.strokeStyle = "rgb(255 255 255 / 0.75)";
      context.lineWidth = Math.max(pixel, 0.007);
      context.beginPath();
      context.arc(0, 0, ring.to - 0.004, from, to);
      context.stroke();
    }
  };

  /** Blades that slide over each other, as in a camera, leaving a round-ish hole. */
  const drawShutter = (hole: number, turn: number, pixel: number, isSmall: boolean) => {
    const spin = turn * TURN - (hole / SHUTTER) * 1.5;
    const each = TURN / BLADES;
    // Where the edge of a blade meets the rim, seen from the blade's own angle
    const rim = Math.acos(Math.min(1, hole / SHUTTER));
    const corner = hole / Math.cos(each / 2);
    for (let blade = 0; blade < BLADES; blade += 1) {
      const angle = spin + blade * each;
      const next = angle + each;
      context.beginPath();
      context.moveTo(Math.cos(angle + each / 2) * corner, Math.sin(angle + each / 2) * corner);
      context.lineTo(Math.cos(angle + rim) * SHUTTER, Math.sin(angle + rim) * SHUTTER);
      context.arc(0, 0, SHUTTER, angle + rim, next + rim);
      context.lineTo(Math.cos(next + each / 2) * corner, Math.sin(next + each / 2) * corner);
      context.closePath();
      const color = hue(0.5 + 0.56 * (0.5 + 0.5 * Math.cos(blade * each + clock * 0.3)));
      const light = 0.76 + 0.24 * Math.cos(angle + rim + 2.2);
      const shade = context.createLinearGradient(Math.cos(angle) * hole, Math.sin(angle) * hole, Math.cos(angle + rim + each) * SHUTTER, Math.sin(angle + rim + each) * SHUTTER);
      shade.addColorStop(0, css(color.map((channel) => channel * light) as Rgb));
      shade.addColorStop(1, css(color.map((channel) => channel * light * 0.42) as Rgb));
      context.fillStyle = shade;
      context.fill();
      context.strokeStyle = isSmall ? "rgb(5 6 20 / 0.8)" : "rgb(5 6 20 / 0.9)";
      context.lineWidth = Math.max(pixel * 0.8, 0.007);
      context.stroke();
      if (isSmall) continue;
      context.beginPath();
      context.moveTo(Math.cos(angle + each / 2) * corner, Math.sin(angle + each / 2) * corner);
      context.lineTo(Math.cos(angle + rim) * SHUTTER, Math.sin(angle + rim) * SHUTTER);
      context.strokeStyle = "rgb(255 255 255 / 0.5)";
      context.lineWidth = Math.max(pixel, 0.005);
      context.stroke();
    }
  };

  const drawPupil = (radius: number) => {
    const ball = context.createRadialGradient(-0.08, -0.1, 0, 0, 0, SHUTTER);
    ball.addColorStop(0, "#39335a");
    ball.addColorStop(0.75, "#0c0a18");
    ball.addColorStop(1, "#06050d");
    disc(0, 0, radius);
    context.fillStyle = ball;
    context.fill();
  };

  const drawGlints = (hole: number) => {
    context.fillStyle = "#fff";
    disc(-hole * 0.38, -hole * 0.4, hole * 0.27);
    context.fill();
    context.globalAlpha = 0.8;
    disc(hole * 0.42, hole * 0.42, hole * 0.12);
    context.fill();
    context.globalAlpha = 1;
  };

  const draw = () => {
    const unit = size / 2;
    const density = canvas.width / size;
    const pixel = 1 / unit / Math.min(density, 1.5);
    const isSmall = size < 110;
    const isTiny = size < 44;
    const lens = LENS[isTiny ? "tiny" : isSmall ? "small" : "large"];
    context.setTransform(unit * density, 0, 0, unit * density, unit * density, unit * density);
    context.clearRect(-1, -1, 2, 2);
    drawOpal();

    const far = Math.max(1, Math.hypot(gaze[0].value, gaze[1].value));
    const x = gaze[0].value / far;
    const y = gaze[1].value / far;
    const toward = Math.atan2(y, x);
    const lean = Math.hypot(x, y);
    /** Slides a layer towards what it looks at and turns its face that way. */
    const layer = (slide: number, scale: number, paint: () => void) => {
      context.save();
      context.translate(x * slide, y * slide);
      context.rotate(toward);
      context.scale(scale * (1 - lean * slide * 0.35), scale);
      context.rotate(-toward);
      paint();
      context.restore();
    };

    context.save();
    disc(0, 0, WELL);
    context.clip();
    const deepX = x * lens.slide;
    const deepY = y * lens.slide;
    drawWall(deepX, deepY, pixel, isSmall);

    layer(SLIDE.outer, 1 - clamp(zooms[0].value) * 0.09, () => {
      if (!isSmall) {
        // Dotted, like the plan in Lab's chart
        context.strokeStyle = "rgb(255 255 255 / 0.55)";
        context.lineWidth = 0.007;
        context.setLineDash([0.007, 0.028]);
        disc(0, 0, 0.513);
        context.stroke();
        context.setLineDash([]);
      }
      drawPlates(PLATES.outer, turns[0].value, gap.value, 0, pixel, isSmall);
    });

    // Swings well over but never quite edge on, where it would be a scratch across the lens
    const flat = 1 - 0.68 * Math.sin(tumble * TURN) ** 2;
    const axis = 0.6 + clock * 0.25;
    const isFlat = flat > 0.985;
    /** The orbit leans over: far side behind the lens, near side in front. */
    const orbit = (side: -1 | 1) =>
      layer(SLIDE.orbit, 1 - clamp(zooms[1].value) * 0.17, () => {
        context.rotate(axis);
        context.beginPath();
        context.rect(-1, side < 0 ? -1 : 0, 2, 1);
        if (!isFlat) context.clip();
        context.scale(1, flat);
        context.rotate(-axis);
        const ring = isSmall ? { ...PLATES.orbit, from: 0.435 } : PLATES.orbit;
        drawPlates(ring, turns[1].value, gap.value * 1.5, 4, pixel, isSmall);
      });
    if (!isTiny) orbit(-1);

    const since = clock - blinkAt;
    const blink = blinkAt < 0 || since > 0.3 ? 1 : Math.abs(since / 0.15 - 1) ** 1.6;
    const hole = Math.max(0.004, Math.min(SHUTTER * 0.93, open.value) * blink);
    layer(lens.slide, lens.grow * (1 - clamp(zooms[2].value) * 0.12), () => {
      drawPupil(SHUTTER * 0.98);
      context.save();
      disc(0, 0, SHUTTER);
      context.clip();
      drawGlints(hole);
      drawShutter(hole, turns[2].value, pixel, isSmall);
      context.restore();
    });
    if (!isFlat && !isTiny) orbit(1);
    if (!isStill) drawFlecks(deepX, deepY, unit, isSmall);

    // The glass over it all
    const glass = context.createLinearGradient(-0.26, -0.7, -0.08, -0.24);
    glass.addColorStop(0, "rgb(255 255 255 / 0.26)");
    glass.addColorStop(1, "rgb(255 255 255 / 0)");
    context.fillStyle = glass;
    context.beginPath();
    context.ellipse(-0.14, -0.42, 0.42, 0.24, -0.32, 0, TURN);
    context.fill();
    context.restore();

    disc(0, 0, WELL);
    context.strokeStyle = "rgb(255 255 255 / 0.7)";
    context.lineWidth = Math.max(pixel, 0.014);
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
    open.goal = pose.open;
    gap.goal = pose.gap;
    zooms.forEach((zoom) => (zoom.goal = pose.zoom));
    // At an angle that shows it's an orbit
    tumble = pose.tumble > 0 ? 0.15 : 0;
    for (const spring of [open, gap, ...zooms, ...gaze]) spring.settle();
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
      if (next.mood !== state.mood) {
        nextClick = clock;
        nextGlance = clock;
      }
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

const clamp = (value: number) => Math.min(1, Math.max(0, value));
