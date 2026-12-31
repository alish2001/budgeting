import { useOwner } from "@/lib/account";

/**
 * What the one plan on screen is called. There is only one for now, so the name
 * stored with it (`state.name`) isn't shown; saved plans still carry theirs.
 */
export function usePlanTitle(): string {
  const owner = useOwner();
  return owner ? `${owner.name.split(/\s+/)[0]}’s life` : "Your plan";
}
