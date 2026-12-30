import { paintMark, type Rgb } from "@/components/wrapped/wrapped-field";
import { arrangeYou } from "@/lib/wrapped/layout";
import type { WrappedStory } from "@/lib/wrapped/story";
import { formatWholeMoney } from "@/lib/utils";

const WIDTH = 1080;
const HEIGHT = 1920;
const EDGE = 84;

/** The year as a picture to keep or send. It's made here and never uploaded. */
export async function drawPicture(
  story: WrappedStory,
  { colors, ink, paper, name, showAmounts }: { colors: Rgb[]; ink: Rgb; paper: string; name: string; showAmounts: boolean },
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d")!;
  const sans = getComputedStyle(document.body).fontFamily;
  await Promise.all([document.fonts.load(`600 100px ${sans}`), document.fonts.load("700 40px 'Libre Baskerville'")]);

  context.fillStyle = paper;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  const ring = { x: EDGE, y: 210, width: WIDTH - EDGE * 2, height: WIDTH - EDGE * 2 };
  arrangeYou(story, { area: ring, screen: { width: WIDTH, height: HEIGHT }, time: 0 }).marks.forEach((given, index) =>
    paintMark(context, given, colors[index], ink, index),
  );

  const text = (words: string, x: number, y: number, size: number, options: { weight?: number; alpha?: number; align?: CanvasTextAlign; font?: string; most?: number } = {}) => {
    const { weight = 600, alpha = 1, align = "left", font = sans, most = WIDTH - EDGE * 2 } = options;
    context.globalAlpha = alpha;
    context.fillStyle = `rgb(${ink.join(" ")})`;
    context.textAlign = align;
    let fitted = size;
    do context.font = `${weight} ${fitted}px ${font}`;
    while (context.measureText(words).width > most && (fitted -= 2) > 20);
    context.fillText(words, x, y);
  };
  text("Oversight", EDGE, 130, 44, { weight: 700, font: "'Libre Baskerville', serif" });
  const middle = ring.y + ring.height / 2;
  if (story.isCalendarYear) text(story.title, WIDTH / 2, middle + 42, 124, { align: "center", most: 400 });
  else text(`My ${story.title}`, WIDTH / 2, middle + 16, 48, { align: "center", most: 400 });
  text(name, EDGE, 1310, 128);

  const facts: [string, string][] = [
    ["Purchases", story.purchases.length.toLocaleString("en-US")],
    ["Places", story.placeCount.toLocaleString("en-US")],
  ];
  if (story.favourite) {
    const { name: place, visits } = story.places[story.favourite.place];
    facts.push([`Favourite, ${visits} times`, place]);
  }
  if (showAmounts) facts.push(["Spent", formatWholeMoney(story.total)]);
  facts.forEach(([label, value], index) => {
    const y = 1440 + index * 110;
    context.globalAlpha = 0.18;
    context.fillStyle = `rgb(${ink.join(" ")})`;
    context.fillRect(EDGE, y - 66, WIDTH - EDGE * 2, 2);
    text(label, EDGE, y, 40, { weight: 400, alpha: 0.7, most: 440 });
    text(value, WIDTH - EDGE, y, 48, { align: "right", most: 440 });
  });

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"),
  );
}
