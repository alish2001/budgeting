import type { Person } from "@/lib/account";
import { cn } from "@/lib/utils";

/** Someone's first letter, by code point so an emoji or accent stays whole. */
export function Avatar({ person, className }: { person: Person; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background",
        className,
      )}
    >
      {[...person.name][0]?.toUpperCase()}
    </span>
  );
}
