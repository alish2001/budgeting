/** A piece of text on a page, as pdf.js gives it: sideways and up are the last two of `transform`. */
export interface TextPiece {
  str: string;
  width: number;
  height: number;
  transform: number[];
}

/**
 * Puts the pieces of a page back into lines, the way someone reads them. Columns are kept
 * apart with " | ", and a number printed in groups stays one number, so it can be recognized.
 */
export function toLines(pieces: TextPiece[]): string[] {
  const placed = pieces
    .filter(({ str }) => str.trim() !== "")
    .map(({ str, width, height, transform }) => ({
      str, x: transform[4], y: transform[5], width, size: height || Math.hypot(transform[2], transform[3]) || 10,
    }))
    .sort((a, b) => b.y - a.y);
  const rows: (typeof placed)[] = [];
  for (const piece of placed) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].y - piece.y) <= Math.min(row[0].size, piece.size) * 0.5) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => {
    let line = "";
    let end = 0;
    for (const { str, x, width, size } of row.sort((a, b) => a.x - b.x)) {
      const gap = x - end;
      const isApart = /\s$/.test(line) || /^\s/.test(str) || gap > size * 0.15;
      line = line === "" ? str.trimStart() : gap > size * 1.5 ? `${line.trimEnd()} | ${str.trimStart()}` : isApart ? `${line.trimEnd()} ${str.trimStart()}` : line + str;
      end = x + width;
    }
    return line.replace(/\s+/g, " ").trim();
  });
}
