/** Inside the dashboard, the chart runs to the edges of the screen on a phone. */
export const REWIND_EDGES = "-mx-4 -mt-6 sm:-mx-6 sm:-mt-8";

/** Rewind's own outline, for as long as signing in and reading the history take. */
export function RewindLoading() {
  return (
    <div role="status">
      <div className="mx-auto max-w-6xl px-4 pb-4 pt-6 sm:px-6 sm:pt-10 [@media(max-height:500px)]:pb-2 [@media(max-height:500px)]:pt-0">
        <p className="text-sm text-muted-foreground">Opening your net worth history</p>
        <div aria-hidden className="mt-1 h-[clamp(2.5rem,9vw,5.5rem)] w-3/5 max-w-sm animate-pulse rounded-lg bg-muted motion-reduce:animate-none [@media(max-height:500px)]:h-[2.75rem]" />
        <div aria-hidden className="mt-3 h-5 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none [@media(max-height:500px)]:mt-1" />
      </div>
      <div aria-hidden className="mx-auto h-[42svh] min-h-52 w-full max-w-6xl sm:px-6 [@media(max-height:500px)]:min-h-44">
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="size-full animate-pulse text-muted motion-reduce:animate-none">
          <path d="M0 36C18 34 26 29 42 27S66 17 78 15 92 8 100 6V40H0Z" fill="currentColor" />
        </svg>
      </div>
    </div>
  );
}
