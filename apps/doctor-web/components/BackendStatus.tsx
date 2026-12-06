"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, FlaskConical } from "lucide-react";
import { API_BASE_URL, onBackendStatus } from "@/lib/session";
import { cn } from "@/lib/utils";

/** Global banner shown whenever the last backend call failed at the network level. */
export function BackendUnreachableBanner() {
  const [down, setDown] = useState(false);
  useEffect(() => onBackendStatus(setDown), []);
  if (!down) return null;
  return (
    <div
      role="alert"
      data-testid="backend-unreachable"
      className="flex items-center gap-2 bg-red-600 text-white px-4 py-2 text-sm font-semibold"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" />
      Backend unreachable ({API_BASE_URL}). Live data is unavailable; nothing shown here is a silent fallback.
    </div>
  );
}

/** Visible marker for screens (or sections) still rendering mock data. */
export function DemoDataBadge({ className, label = "Demo data" }: { className?: string; label?: string }) {
  return (
    <span
      data-testid="demo-data-badge"
      title="This screen uses mock data, not the backend"
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-800",
        className
      )}
    >
      <FlaskConical className="h-3 w-3" />
      {label}
    </span>
  );
}

/** Inline error panel for a failed request. */
export function ApiErrorPanel({ message, className }: { message: string; className?: string }) {
  return (
    <div role="alert" className={cn("rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700", className)}>
      {message}
    </div>
  );
}
