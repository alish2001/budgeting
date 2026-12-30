import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getCategoryPalette } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getWrappedHref } from "@/lib/url-state";

const SQUARES = [0, 1, 2, 3, 1, 0, 4, 2, 3];

/** The way into your year, at the end of looking ahead. */
export function PlayYear() {
  const { designLanguage } = useDesignLanguage();
  const palette = getCategoryPalette(designLanguage);
  return (
    <div className="mt-14 flex justify-center">
      <Link
        href={getWrappedHref("future")}
        className="group inline-flex h-12 items-center gap-3 rounded-full border border-border pl-4 pr-5 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className="grid grid-cols-3 gap-[3px] transition-[gap] duration-300 group-hover:gap-[5px]">
          {SQUARES.map((color, index) => (
            <span key={index} className="size-[5px] rounded-[1px]" style={{ backgroundColor: palette[color % palette.length] }} />
          ))}
        </span>
        Look back on your year
        <ArrowRight aria-hidden className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
    </div>
  );
}
