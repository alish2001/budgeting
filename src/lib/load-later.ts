import type { ComponentType } from "react";
import dynamic from "next/dynamic";

/**
 * A component the first screen can do without. It starts downloading as soon as
 * it is first rendered, which doesn't hold up painting, and shows nothing until
 * then. A dropped connection is retried rather than taking the page down.
 */
export function loadLater<Props>(load: () => Promise<ComponentType<Props>>) {
  const loadWithRetry = (): Promise<ComponentType<Props>> =>
    load().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return loadWithRetry();
    });
  return dynamic(loadWithRetry, { ssr: false });
}
