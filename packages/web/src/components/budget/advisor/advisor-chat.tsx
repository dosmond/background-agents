"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button-variants";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useBudgetActions, useBudgetAdvisorChat, useBudgetAdvisorChats } from "@/hooks/use-budget";
import { isOpenTurn } from "@/lib/budget-advisor";
import { AdvisorComposer } from "./advisor-composer";
import { AdvisorLayout } from "./advisor-layout";
import { ADVISOR_UNAVAILABLE_NOTE } from "./advisor-new-chat";
import { AdvisorTurn } from "./advisor-turn";

export function AdvisorChat({ id, today }: { id: string; today: string }) {
  const router = useRouter();
  const { askFollowUp, deleteAdvisorChat } = useBudgetActions();
  const { data, error, loading } = useBudgetAdvisorChat(id);
  const { data: chats } = useBudgetAdvisorChats();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [sending, setSending] = useState(false);
  const turns = data?.turns ?? [];
  const answering = turns.some(isOpenTurn);
  const unavailable = chats?.unavailable != null;
  const busy = answering || sending || unavailable;
  const kind = data?.chat.kind === "brief" ? "brief" : "chat";

  // Keep the newest turn in view as it arrives.
  const end = useRef<HTMLDivElement>(null);
  const lastTurn = turns.at(-1);
  const lastKey = lastTurn ? `${lastTurn.id}:${lastTurn.status}` : "";
  useEffect(() => {
    if (lastKey) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [lastKey]);

  const ask = async (question: string) => {
    setSending(true);
    try {
      await askFollowUp(id, question, today);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The advisor could not take that");
      throw cause;
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    try {
      await deleteAdvisorChat(id);
      router.push("/budget/advisor");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not delete that");
    }
  };

  return (
    <AdvisorLayout
      currentId={id}
      title={data?.chat.title ?? ""}
      today={today}
      actions={
        data ? (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Delete
          </button>
        ) : null
      }
    >
      {error && !data ? (
        <div className="flex flex-col items-start gap-4">
          <ErrorBanner role="alert">
            This chat could not be loaded. It may have been deleted.
          </ErrorBanner>
          <Link
            href="/budget/advisor"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Start a new chat
          </Link>
        </div>
      ) : loading ? null : (
        <>
          <div className="flex flex-1 flex-col gap-8 pb-10">
            {turns.map((turn, index) => (
              <AdvisorTurn
                key={turn.id}
                turn={turn}
                isLatest={index === turns.length - 1}
                showQuestion={!(kind === "brief" && index === 0)}
                busy={busy}
                onAsk={(question) => void ask(question).catch(() => undefined)}
              />
            ))}
            <div ref={end} className="scroll-mb-48" />
          </div>
          <div className="sticky bottom-0 bg-background pt-2 pb-4">
            <AdvisorComposer
              placeholder={kind === "brief" ? "Ask about this week" : "Ask a follow-up"}
              disabled={busy}
              disabledReason={unavailable ? ADVISOR_UNAVAILABLE_NOTE : null}
              onAsk={ask}
            />
          </div>
        </>
      )}
      <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this {kind}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its questions and answers are deleted. Your transactions are not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdvisorLayout>
  );
}
