import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};

/** For pictures that have to fit above a bar on short windows, like an unfolded phone. */
export function useWindowHeight(): number {
  return useSyncExternalStore(subscribe, () => window.innerHeight, () => 900);
}
