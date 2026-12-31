"use client";

import { CalendarClock, Car, ChartLine, House, Repeat, ShoppingBag, TrendingUp } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ScenarioTemplate } from "@/lib/lab";

/** Everything Lab can try, in the order it's offered. */
export const LAB_KINDS: { id: ScenarioTemplate; title: string; Icon: typeof Car }[] = [
  { id: "car", title: "Buy a car", Icon: Car },
  { id: "home", title: "Buy a home", Icon: House },
  { id: "purchase", title: "Buy something", Icon: ShoppingBag },
  { id: "pay", title: "A raise or a pay cut", Icon: TrendingUp },
  { id: "monthly", title: "New monthly cost", Icon: Repeat },
  { id: "shares", title: "Company stock", Icon: ChartLine },
  { id: "grant", title: "More stock that vests", Icon: CalendarClock },
];

/** Picks what to try. Its child is the button that opens it. */
export function LabKindMenu({
  align,
  onOpenChange,
  onPick,
  children,
}: {
  align: "start" | "end";
  onOpenChange?: (isOpen: boolean) => void;
  onPick: (kind: ScenarioTemplate) => void;
  children: React.ReactNode;
}) {
  return (
    // Not modal, which would hold on to focus that the flow's first field needs
    <DropdownMenu modal={false} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align={align} onCloseAutoFocus={(event) => event.preventDefault()}>
        {LAB_KINDS.map(({ id, title, Icon }) => (
          <DropdownMenuItem key={id} onSelect={() => onPick(id)} className="pointer-coarse:min-h-11">
            <Icon className="size-4" /> {title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
