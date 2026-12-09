"use client";

import type { SandboxBackend } from "@open-inspect/shared/types/session-api";

const OPTIONS: Array<{ value: SandboxBackend; label: string }> = [
  { value: "cloud", label: "Cloud" },
  { value: "local", label: "This computer" },
];

/** Where a new session runs: the deployment's sandboxes, or the computer running the desktop app. */
export function SandboxBackendToggle({
  value,
  onChange,
  disabled,
}: {
  value: SandboxBackend;
  onChange: (value: SandboxBackend) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Where this session runs"
      className="flex items-center gap-0.5 text-[12px]"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={`h-7 rounded-lg px-2 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            value === option.value
              ? "bg-foreground/10 text-foreground"
              : "text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
