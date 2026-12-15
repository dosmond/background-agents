import { SparkleIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/**
 * Marks a category the categoriser chose. Its reason shows on hover here and in full in the
 * transaction's detail, which a tap on the row opens.
 */
export function ClaudeMarker({ reason, className }: { reason: string | null; className?: string }) {
  return (
    <span
      title={reason ?? undefined}
      className={cn(
        "inline-flex items-center gap-1 rounded-sm bg-accent-muted px-1.5 py-0.5 text-xs font-medium text-accent",
        className
      )}
    >
      <SparkleIcon className="size-3" />
      Claude
      <span className="sr-only"> chose this category</span>
    </span>
  );
}
