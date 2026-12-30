import type { ReactNode } from "react";

function readBold(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((part, index) =>
    index % 2 === 1 ? <strong key={index} className="font-semibold">{part}</strong> : part);
}

/**
 * What the assistant says: paragraphs, short lists and bold. Nothing else is understood, on
 * purpose. A link or an image could carry someone's figures to another site.
 */
export function Words({ text }: { text: string }) {
  const blocks: { isList: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*(?:[-•*]|\d+\.)\s+(.*)$/);
    const last = blocks.at(-1);
    if (item) {
      if (last?.isList) last.lines.push(item[1]);
      else blocks.push({ isList: true, lines: [item[1]] });
    } else if (!line.trim()) blocks.push({ isList: false, lines: [] });
    else if (last && !last.isList && last.lines.length > 0) last.lines.push(line);
    else blocks.push({ isList: false, lines: [line] });
  }
  return (
    <div className="space-y-2 text-pretty">
      {blocks.filter(({ lines }) => lines.length > 0).map(({ isList, lines }, index) =>
        isList ? (
          <ul key={index} className="space-y-1">
            {lines.map((line, position) => (
              <li key={position} className="flex gap-2">
                <span aria-hidden="true" className="mt-[0.6em] size-1 shrink-0 rounded-full bg-muted-foreground" />
                <span className="min-w-0">{readBold(line)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={index}>{readBold(lines.join(" "))}</p>
        ))}
    </div>
  );
}
