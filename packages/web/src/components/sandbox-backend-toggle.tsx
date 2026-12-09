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
      className="flex items-center gap-0.5 border border-border p-0.5 text-sm"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={`px-2 py-0.5 transition disabled:cursor-not-allowed disabled:opacity-50 ${
            value === option.value
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
