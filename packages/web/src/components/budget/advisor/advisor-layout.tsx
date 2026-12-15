"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { ApiAdvisorChatSummary } from "@open-inspect/budget-advisor/api-types";
import { buttonVariants } from "@/components/ui/button-variants";
import { PlusIcon } from "@/components/ui/icons";
import { useBudgetAdvisorChats } from "@/hooks/use-budget";
import { groupChats } from "@/lib/budget-advisor";
import { cn } from "@/lib/utils";

/** The page's main area fills the screen, so a new chat can centre and a chat's box can stick. */
export const ADVISOR_MAIN_CLASS = "flex min-h-[calc(100dvh-6.5rem)] flex-col pb-0";

function ChatList({
  chats,
  currentId,
  today,
  className,
}: {
  chats: ApiAdvisorChatSummary[];
  currentId: string | null;
  today: string;
  className?: string;
}) {
  return (
    <nav aria-label="Chats and briefs" className={cn("flex flex-col gap-6 text-sm/6", className)}>
      <Link
        href="/budget/advisor"
        aria-current={currentId === null ? "page" : undefined}
        className="flex items-center gap-2 rounded-md px-3 py-1.5 font-medium text-foreground hover:bg-muted"
      >
        <PlusIcon className="size-4" />
        New chat
      </Link>
      {groupChats(chats, today).map((group) => (
        <div key={group.label}>
          <h2 className="px-3 text-muted-foreground">{group.label}</h2>
          <ul role="list" className="flex flex-col gap-0.5 pt-1">
            {group.chats.map((chat) => {
              const current = chat.id === currentId;
              return (
                <li key={chat.id}>
                  <Link
                    href={`/budget/advisor/${encodeURIComponent(chat.id)}`}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2 rounded-md px-3 py-1.5",
                      current
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                    {chat.answering ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-accent">
                        <span className="sr-only">Answering</span>
                      </span>
                    ) : null}
                    {chat.kind === "brief" ? (
                      <span className="inline-flex items-center rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                        Brief
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The Advisor page: chats and briefs down the side on wide screens, and the chat (or a new one)
 * beside them. On narrow screens "Chats" swaps the list in for the chat.
 */
export function AdvisorLayout({
  currentId,
  title,
  today,
  actions,
  children,
}: {
  currentId: string | null;
  title: string;
  today: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { data } = useBudgetAdvisorChats();
  const [showingList, setShowingList] = useState(false);
  const chats = data?.chats ?? [];

  return (
    <div className="flex flex-1 gap-12">
      <ChatList
        chats={chats}
        currentId={currentId}
        today={today}
        className="sticky top-26 -ml-3 w-60 shrink-0 self-start max-lg:hidden"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
          <div className="flex items-center justify-between gap-4 pb-6">
            <h2 className="min-w-0 truncate text-sm/6 font-semibold text-foreground">
              {showingList ? "Chats and briefs" : title}
            </h2>
            <div className="flex shrink-0 items-center gap-2">
              {actions}
              <button
                type="button"
                aria-expanded={showingList}
                onClick={() => setShowingList((showing) => !showing)}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "lg:hidden")}
              >
                {showingList ? "Back" : "Chats"}
              </button>
              {currentId !== null ? (
                <Link
                  href="/budget/advisor"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "lg:hidden")}
                >
                  New
                </Link>
              ) : null}
            </div>
          </div>
          {showingList ? (
            <ChatList
              chats={chats}
              currentId={currentId}
              today={today}
              className="-mx-3 lg:hidden"
            />
          ) : null}
          <div className={cn("flex flex-1 flex-col", showingList && "max-lg:hidden")}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
