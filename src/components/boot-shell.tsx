import { REWIND_EDGES, RewindLoading } from "@/components/rewind/rewind-loading";
import { HAS_BACKEND } from "@/lib/has-backend";
import { cn } from "@/lib/utils";

/**
 * The first screen without its numbers, sent with the page so there is
 * something to see while the app loads. `boot-script.ts` works out what is
 * about to open, and `data-boot-in` lists the cases each part belongs to
 * (see globals.css). Sizes match the real thing, so nothing moves.
 */
export function BootShell() {
  return (
    <div className="boot-shell min-h-dvh bg-background">
      <p role="status" className="sr-only">
        Loading…
      </p>
      <div aria-hidden="true">
        <div data-boot-in="plan empty future lab bare rewind" className="border-b border-transparent pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:px-6 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
            <div className="flex flex-1 items-center">
              {/* The logo draws itself in here */}
              <div className="-ml-2.5 mr-0.5 h-11 w-11 shrink-0" />
              <Wordmark className="boot-wordmark" />
              <div className="boot-plan-name h-3.5 w-24 rounded bg-muted" />
            </div>
            <Pill
              className="max-md:hidden"
              optionClassName="h-8 px-4 text-sm"
              options={[
                ["view", "overview", "Overview"],
                ["view", "plan", "Plan"],
                ["view", "flow", "Flow"],
                ["view", "future", "Future"],
                ["view", "lab", "Lab"],
              ]}
            />
          </div>
        </div>
        <div data-boot-in="shared shared-lab">
          <div className="mx-auto flex h-14 max-w-6xl items-center px-4 sm:px-6">
            <Wordmark />
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-12">
          <div className="boot-sample mb-8 h-12 rounded-xl bg-muted pointer-coarse:h-15" />
          <Block data-boot-in="shared" className="mb-6 h-7 w-40" />

          <div
            data-boot-in="plan empty shared"
            className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"
          >
            <div>
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <p data-boot-in="plan empty">You spend</p>
                <p data-boot-in="shared">Spending</p>
                <Pill
                  optionClassName="h-7 px-3 text-xs"
                  options={[
                    ["period", "month", "a month"],
                    ["period", "year", "a year"],
                  ]}
                />
              </div>
              <Figure className="mt-3 w-[2.2em] text-[clamp(3.5rem,15vw,6.5rem)]" />
            </div>
            <div className="grid grid-cols-3 divide-x divide-border lg:pb-2">
              {["Coming in", "Saving", "Left over"].map((label, index) => (
                <div
                  key={label}
                  className={cn("min-w-0 px-3 sm:px-6", index === 0 && "pl-0 sm:pl-0", index === 2 && "pr-0 sm:pr-0")}
                >
                  <p className="truncate text-xs text-muted-foreground sm:text-sm">{label}</p>
                  <Figure className="mt-1 h-8 max-w-20 text-xl sm:h-9 sm:text-2xl" />
                  <div className="mt-0.5 h-4 whitespace-nowrap text-xs">
                    {index > 0 && (
                      <span data-boot-in="plan shared" className="invisible">
                        20% of income
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div data-boot-in="plan shared" className="mt-8 h-6 rounded-[7px] bg-muted" />
          <p
            data-boot-in="empty"
            className="mt-8 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground sm:p-5"
          >
            Type a name and an amount below, press Enter, repeat. Or look around with made-up
            numbers first.
          </p>

          <div data-boot-in="future">
            <Figure className="w-[4.4em] text-[clamp(1.75rem,8vw,4.5rem)]" />
            <Figure className="w-[3.6em] text-[clamp(3.25rem,16vw,9rem)] sm:-mt-4" />
          </div>
          {HAS_BACKEND && (
            <div data-boot-in="rewind" className={REWIND_EDGES}>
              <RewindLoading />
            </div>
          )}
          <div data-boot-in="shared-lab">
            <Block className="h-5 w-48" />
            <Figure className="mt-3 w-[2.6em] text-[clamp(3rem,13vw,6.5rem)]" />
          </div>
        </div>
      </div>
    </div>
  );
}

function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("delight-serif-display text-lg font-semibold tracking-tight", className)}>
      Oversight
    </span>
  );
}

/** Stands in for an amount. `Money` is half as tall again as its text. */
function Figure({ className }: { className?: string }) {
  return (
    <div className={cn("flex h-[calc(1em+2*round(down,0.25em,1px))] items-center", className)}>
      <div className="h-[0.8em] w-full rounded-[0.15em] bg-muted" />
    </div>
  );
}

/** Stands in for text, one line high at whatever size it is given. */
function Block({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("rounded-lg bg-muted", className)} {...props}>
      &nbsp;
    </div>
  );
}

function Pill({
  options,
  className,
  optionClassName,
}: {
  options: ["view" | "period", string, string][];
  className?: string;
  optionClassName: string;
}) {
  return (
    <div className={cn("inline-flex rounded-full bg-muted p-1 text-muted-foreground", className)}>
      {options.map(([kind, value, label]) => (
        <span
          key={value}
          data-boot-option={`${kind}-${value}`}
          className={cn(
            "flex flex-1 items-center justify-center whitespace-nowrap rounded-full font-medium",
            optionClassName,
            "pointer-coarse:h-10",
          )}
        >
          {label}
        </span>
      ))}
    </div>
  );
}
