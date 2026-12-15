import Link from "next/link";
import { buttonVariants } from "@/components/ui/button-variants";
import type { AttentionItem } from "@/lib/budget-overview";

function AttentionIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className="mt-0.5 size-5 shrink-0 text-warning"
    >
      <path
        fillRule="evenodd"
        d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export function NeedsAttention({ items }: { items: AttentionItem[] }) {
  return (
    <section aria-labelledby="attention-heading">
      <h2 id="attention-heading" className="text-base/7 font-semibold text-foreground">
        Needs attention
      </h2>
      {items.length === 0 ? (
        <p className="pt-2 text-sm/6 text-muted-foreground">Nothing needs you right now.</p>
      ) : (
        <ul role="list" className="divide-y divide-border-muted pt-1 text-sm/6">
          {items.map((item) => (
            <li key={item.key} className="flex items-start gap-3 py-4">
              <AttentionIcon />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{item.title}</p>
                <p className="text-pretty text-muted-foreground">{item.detail}</p>
              </div>
              <Link
                href={item.action.href}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                {item.action.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
