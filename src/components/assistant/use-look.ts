import { useEffect, useState } from "react";
import { useStage } from "@/lib/assistant/stage";

/** Where the thing that's being changed is, for the eye to look at. Null leaves it to glance around. */
export function useLook(): { x: number; y: number } | null {
  const target = useStage("target");
  const [look, setLook] = useState<{ target: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    const find = () => {
      const box = document.querySelector(target)?.getBoundingClientRect();
      if (!box) return;
      const x = Math.round(box.left + box.width / 2);
      const y = Math.round(box.top + box.height / 2);
      setLook((now) => (now?.target === target && Math.abs(now.x - x) + Math.abs(now.y - y) < 8 ? now : { target, x, y }));
    };
    const first = requestAnimationFrame(find);
    // It moves while the page scrolls to it
    const timer = window.setInterval(find, 120);
    return () => {
      cancelAnimationFrame(first);
      window.clearInterval(timer);
    };
  }, [target]);
  return look && look.target === target ? look : null;
}
