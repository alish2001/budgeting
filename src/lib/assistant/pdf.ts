import { GlobalWorkerOptions, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { FileProblem, type FileContent } from "@/lib/assistant/files";
import { toLines, type TextPiece } from "@/lib/assistant/pdf-lines";
import { PICTURE_SIDE, toPicture } from "@/lib/assistant/pictures";

const MOST_PAGES = 100;
/** Pictures cost far more to read than text. */
const MOST_SCANNED_PAGES = 10;
/** Fewer characters than this is a page number on a scan, not a page of text. */
const LEAST_TEXT = 20;

/** What scanners pack pages with. pdf.js asks for these by name, and only when it needs them. */
const DECODERS: Record<string, () => URL> = {
  "jbig2.wasm": () => new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url),
  "openjpeg.wasm": () => new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url),
  "qcms_bg.wasm": () => new URL("pdfjs-dist/wasm/qcms_bg.wasm", import.meta.url),
};
class Decoders {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = DECODERS[filename]?.();
    const response = url && await fetch(url);
    if (!response?.ok) throw new Error(`Not here: ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** Reads a PDF on this device. Its text, or pictures of the pages when it's a scan. */
export async function readPdf(bytes: ArrayBuffer): Promise<FileContent> {
  GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const loading = getDocument({ data: new Uint8Array(bytes), BinaryDataFactory: Decoders, useWorkerFetch: false, enableXfa: false });
  try {
    const document = await loading.promise;
    if (document.numPages > MOST_PAGES) throw new FileProblem(`It has ${document.numPages} pages. ${MOST_PAGES} is the most.`);
    const pages: string[][] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      pages.push(toLines(items.filter((item) => "str" in item) as TextPiece[]));
    }
    const isText = pages.map((lines) => lines.join("").length >= LEAST_TEXT);
    if (isText.some(Boolean)) {
      return {
        kind: "pdf", pages: pages.length, scans: isText.flatMap((has, index) => (has ? [] : [index + 1])),
        lines: pages.flatMap((lines, index) => (isText[index] ? [`Page ${index + 1}`, ...lines] : [])),
      };
    }
    const pictures = [];
    for (let number = 1; number <= Math.min(document.numPages, MOST_SCANNED_PAGES); number += 1) {
      const page = await document.getPage(number);
      const plain = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PICTURE_SIDE / Math.max(plain.width, plain.height) });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pictures.push(toPicture(canvas));
      page.cleanup();
    }
    return { kind: "pictures", pictures, pages: document.numPages };
  } catch (error) {
    if (error instanceof FileProblem) throw error;
    if (error instanceof Error && error.name === "PasswordException") throw new FileProblem("It’s locked with a password. Open it, save or print it as a PDF without one, and attach that.");
    throw new FileProblem("This PDF can’t be opened. It may be damaged.");
  } finally {
    void loading.destroy();
  }
}
