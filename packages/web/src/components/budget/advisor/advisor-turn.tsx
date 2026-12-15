"use client";

import { useState } from "react";
import type { ApiAdvisorTurn } from "@open-inspect/budget-advisor/api-types";
import { buttonVariants } from "@/components/ui/button-variants";
import { CheckIcon, ChevronRightIcon, CopyIcon } from "@/components/ui/icons";
import { Shimmer } from "@/components/ui/shimmer";
import { answerParts, isOpenTurn, stepsSummary, turnErrorMessage } from "@/lib/budget-advisor";
import { cn } from "@/lib/utils";
import { AdvisorBlockView } from "./advisor-blocks";
import { AdvisorMarkdown } from "./advisor-markdown";

function Steps({ turn }: { turn: ApiAdvisorTurn }) {
  const summary = stepsSummary(turn.steps);
  if (!summary) return null;
  return (
    <details className="group text-sm/6 text-muted-foreground">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="size-4 transition-transform group-open:rotate-90" />
        {summary}
      </summary>
      <ul role="list" className="flex flex-col gap-1 pt-2 pl-5.5">
        {turn.steps.map((step, index) => (
          <li key={index}>{step.summary}</li>
        ))}
      </ul>
    </details>
  );
}

function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy answer"}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className={buttonVariants({ variant: "ghost", size: "icon" })}
    >
      {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
    </button>
  );
}

/** One question and the advisor's answer to it, or its progress while it works. */
export function AdvisorTurn({
  turn,
  isLatest,
  busy,
  onAsk,
  showQuestion = true,
}: {
  turn: ApiAdvisorTurn;
  /** False for a brief's opening turn, whose question Budget wrote, not the owner. */
  showQuestion?: boolean;
  /** The chat's last turn: the only one that offers follow-ups or a retry. */
  isLatest: boolean;
  /** Whether a question cannot be sent just now. */
  busy: boolean;
  onAsk: (question: string) => void;
}) {
  const parts = turn.answer ? answerParts(turn.answer, turn.blocks) : [];
  const plainAnswer = parts
    .filter((part) => part.kind === "markdown")
    .map((part) => part.text)
    .join("\n\n");

  return (
    <>
      {showQuestion ? (
        <div className="flex justify-end">
          <p className="max-w-[85%] rounded-lg bg-muted px-4 py-2.5 text-sm/6 whitespace-pre-wrap text-foreground">
            {turn.question}
          </p>
        </div>
      ) : null}
      <div className="flex flex-col gap-5 text-sm/6 text-foreground" aria-live="polite">
        {isOpenTurn(turn) ? (
          <div className="flex flex-col gap-2 text-sm/6 text-muted-foreground">
            <Shimmer>
              {turn.steps.length === 0 ? "Looking at your ledger…" : "Working it out…"}
            </Shimmer>
            {turn.steps.length > 0 ? (
              <ul role="list" className="flex flex-col gap-1">
                {turn.steps.map((step, index) => (
                  <li key={index}>{step.summary}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : turn.status === "failed" ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-pretty text-muted-foreground">
              {turnErrorMessage(turn.errorCode)}
            </p>
            {isLatest ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAsk(turn.question)}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Ask again
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <Steps turn={turn} />
            {parts.map((part, index) =>
              part.kind === "markdown" ? (
                <AdvisorMarkdown key={index} text={part.text} />
              ) : (
                <AdvisorBlockView key={index} block={part.block} />
              )
            )}
            <div className="-ml-1.5 flex items-center gap-1">
              <CopyAnswer text={plainAnswer} />
            </div>
            {isLatest && turn.followUps.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {turn.followUps.map((followUp) => (
                  <button
                    key={followUp}
                    type="button"
                    disabled={busy}
                    onClick={() => onAsk(followUp)}
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "h-auto text-left whitespace-normal"
                    )}
                  >
                    {followUp}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
