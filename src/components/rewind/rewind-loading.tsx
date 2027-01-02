/** Rewind's own outline, for as long as signing in and reading the history take. */
export function RewindLoading() {
  return (
    <main role="status" className="pb-24">
      <div className="mx-auto max-w-5xl px-5 pb-4 pt-6 sm:px-8 sm:pt-10 [@media(max-height:500px)]:pb-2 [@media(max-height:500px)]:pt-0">
        <p className="text-sm text-muted-foreground">Opening your net worth history</p>
        <div aria-hidden className="mt-1 h-[clamp(2.5rem,9vw,5.5rem)] w-3/5 max-w-sm animate-pulse rounded-lg bg-muted motion-reduce:animate-none [@media(max-height:500px)]:h-[2.75rem]" />
        <div aria-hidden className="mt-3 h-5 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none [@media(max-height:500px)]:mt-1" />
      </div>
      <div aria-hidden className="h-[42svh] min-h-52 w-full [@media(max-height:500px)]:min-h-44">
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="size-full animate-pulse text-muted motion-reduce:animate-none">
          <path d="M0 36C18 34 26 29 42 27S66 17 78 15 92 8 100 6V40H0Z" fill="currentColor" />
        </svg>
      </div>
    </main>
  );
}
