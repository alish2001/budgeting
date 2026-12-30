"use client";

import Link from "next/link";
import { History, LogOut, Settings } from "lucide-react";
import { Avatar } from "@/components/account/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOwner } from "@/lib/account";
import { setDashboardView } from "@/lib/url-state";
import { useSyncStatus } from "@/lib/sync-status";

/** Your name in the corner, or the way in. */
export function AccountMenu({ onSignOut }: { onSignOut: () => void }) {
  const person = useOwner();
  const status = useSyncStatus();

  if (!person) {
    // Someone signed in before this browser remembered names: don't offer to sign in for a moment
    if (status === "checking") return <span className="w-16" />;
    return (
      <Button asChild size="sm" variant="outline" className="ml-1 rounded-full px-4 pointer-coarse:h-10">
        <Link href="/sign-in">Sign in</Link>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${person.name}, account`}
          className="-mr-1 ml-0.5 flex h-9 items-center gap-2 rounded-full px-1 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent pointer-coarse:h-11 max-lg:pointer-coarse:w-11 max-lg:justify-center lg:pr-3"
        >
          <Avatar person={person} />
          <span className="max-w-24 truncate max-lg:hidden">{person.name.split(/\s+/)[0]}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 max-w-72">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate font-medium">{person.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{person.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setDashboardView("settings")}>
          <Settings className="size-4" /> Settings
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/rewind">
            <History className="size-4" /> Rewind net worth
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
