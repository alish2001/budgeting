import { FileProblem, type Picture } from "@/lib/assistant/files";

/** The longest side. Small print on a page stays readable, and no provider looks any closer. */
export const PICTURE_SIDE = 1_568;
/** Of base64. Four of these fit in what the server takes at once. */
const MOST_CHARACTERS = 900_000;

/** Drawn afresh, so where and when a photo was taken doesn't go along. */
export function toPicture(canvas: HTMLCanvasElement): Picture {
  for (const quality of [0.72, 0.5, 0.3]) {
    const [start, data = ""] = canvas.toDataURL("image/jpeg", quality).split(",");
    if (!start.startsWith("data:image/jpeg")) break;
    if (data.length <= MOST_CHARACTERS) return { data };
  }
  throw new FileProblem("This picture can’t be read. Try a smaller one.");
}

export async function takePicture(file: Blob): Promise<Picture> {
  const image = await createImageBitmap(file).catch(() => {
    throw new FileProblem("This picture can’t be opened here. Save it as a JPEG or PNG first.");
  });
  const scale = Math.min(1, PICTURE_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new FileProblem("This picture can’t be read on this device.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return toPicture(canvas);
}
