"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A merchant's logo from Plaid, or the first letter of its name when Plaid has no logo or the
 * image does not load. Decorative: the merchant's name is always written beside it.
 */
export function MerchantLogo({
  name,
  logoUrl,
  className,
}: {
  name: string;
  logoUrl: string | null;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const frame = cn("size-8 shrink-0 rounded-full border border-border-muted", className);
  if (logoUrl && failedUrl !== logoUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(logoUrl)}
        className={cn(frame, "bg-card object-cover")}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        frame,
        "flex items-center justify-center bg-muted text-xs font-semibold text-muted-foreground"
      )}
    >
      {initial(name)}
    </span>
  );
}

function initial(name: string): string {
  const letter = name.trim().match(/[\p{L}\p{N}]/u)?.[0];
  return letter ? letter.toUpperCase() : "·";
}
