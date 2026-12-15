import { SparkleIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/**
 * Marks what one of Budget's agents decided: a category the categoriser chose, or a recurring
 * payment Claude reviewed. Its reason shows on hover here and in full in the detail, which a tap
 * on the row opens.
 */
export function ClaudeMarker({
  reason,
  className,
  decided = "chose this category",
}: {
  reason: string | null;
  className?: string;
  /** What Claude did, for screen readers: "Claude {decided}". */
  decided?: string;
}) {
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
      <span className="sr-only"> {decided}</span>
    </span>
  );
}
