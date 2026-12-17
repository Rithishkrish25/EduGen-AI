"use client";

import { useSyncExternalStore } from "react";
import { getDemoUser } from "@/lib/demo";

function subscribe() {
  return () => {};
}

function getRoleSnapshot(): string | null {
  const user = getDemoUser();
  if (!user) return null;
  return user.role === "staff" ? "Faculty" : user.role;
}

export default function DemoBanner() {
  const role = useSyncExternalStore(subscribe, getRoleSnapshot, () => null);

  if (!role) return null;

  return (
    <div className="border-b border-accent/30 bg-[#fbf7ec] px-4 py-2.5 text-center text-xs leading-relaxed text-foreground sm:px-6 sm:text-sm">
      <span className="font-bold text-primary">Demo Mode</span>
      <span className="text-muted">
        {" "}
        — you are exploring the {role} workspace with sample academic data.
        Changes are not saved to a server. Sign out to exit the demo.
      </span>
    </div>
  );
}
