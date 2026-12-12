"use client";

import { useState, type FormEvent } from "react";
import {
  formatAskUserAnswer,
  isAskUserAnswered,
  parseAskUserQuestions,
  pickAskUserOption,
  typeAskUserAnswer,
  type AskUserAnswer,
  type AskUserQuestion,
} from "@open-inspect/shared/ask-user-tool";
import type { SandboxEvent } from "@/types/session";
import { useSessionQuestions } from "@/lib/session-questions";
import { CheckIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type ToolCallEvent = Extract<SandboxEvent, { type: "tool_call" }>;

const NO_ANSWER: AskUserAnswer = { selected: [], other: "" };

/**
 * The agent's questions, answered with a click or typed text. A lone single-choice question sends
 * on the click; otherwise the user picks for each question and sends them together.
 */
export function AskUserEvent({ event }: { event: ToolCallEvent }) {
  const questions = parseAskUserQuestions(event.args) ?? [];
  const session = useSessionQuestions();
  const [answers, setAnswers] = useState<AskUserAnswer[]>(() => questions.map(() => NO_ANSWER));
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answeredLater =
    session?.latestMessageId != null && session.latestMessageId !== event.messageId;
  const answered = sent || answeredLater;
  const answer = session?.answer ?? null;
  const interactive = !answered && answer !== null && !sending;
  const oneClick = questions.length === 1 && !questions[0].multiSelect;
  const complete = answers.every(isAskUserAnswered);

  const send = async (nextAnswers: AskUserAnswer[]) => {
    if (!answer || !nextAnswers.every(isAskUserAnswered)) return;
    setSending(true);
    setError(null);
    const failure = await answer(formatAskUserAnswer(questions, nextAnswers));
    setSending(false);
    if (failure) setError(failure);
    else setSent(true);
  };

  const updateAnswer = (index: number, update: (answer: AskUserAnswer) => AskUserAnswer) => {
    const next = answers.map((current, i) => (i === index ? update(current) : current));
    setAnswers(next);
    return next;
  };

  const pickOption = (index: number, question: AskUserQuestion, label: string) => {
    if (!interactive) return;
    if (oneClick) {
      void send(updateAnswer(index, () => ({ selected: [label], other: "" })));
      return;
    }
    updateAnswer(index, (current) => pickAskUserOption(question, current, label));
  };

  const typeOther = (index: number, question: AskUserQuestion, other: string) => {
    updateAnswer(index, (current) => typeAskUserAnswer(question, current, other));
  };

  const handleSubmit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (interactive && complete) void send(answers);
  };

  const status = answered ? "Answered" : answer ? "Waiting for your answer" : "Question";

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="Question from the agent"
      className="my-2 overflow-hidden rounded-md border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border-muted bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {questions.length === 1 ? "The agent has a question" : "The agent has questions"}
        </span>
        <span className={cn("flex items-center gap-1", answered && "text-success")}>
          {answered && <CheckIcon className="h-3.5 w-3.5" />}
          {status}
        </span>
      </div>

      <div className="flex flex-col gap-4 p-4">
        {questions.map((question, index) => {
          const current = answers[index] ?? NO_ANSWER;
          const otherId = `${event.callId}-other-${index}`;
          return (
            <fieldset key={index} className="min-w-0" disabled={!interactive}>
              <legend className="text-sm font-medium whitespace-pre-wrap wrap-anywhere text-foreground">
                {question.question}
              </legend>
              {question.multiSelect && (
                <p className="mt-0.5 text-xs text-muted-foreground">Choose any that apply.</p>
              )}
              <div className="mt-2 flex flex-col gap-1.5">
                {question.options.map((option) => {
                  const picked = current.selected.includes(option.label);
                  return (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={oneClick ? undefined : picked}
                      onClick={() => pickOption(index, question, option.label)}
                      className={cn(
                        "rounded-sm border px-3 py-2 text-left text-sm transition disabled:cursor-default",
                        picked
                          ? "border-accent bg-accent-muted text-foreground"
                          : "border-border text-foreground enabled:hover:border-foreground/30 enabled:hover:bg-muted",
                        !interactive && !picked && "opacity-60"
                      )}
                    >
                      <span className="font-medium">{option.label}</span>
                      {option.description && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {option.description}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {interactive && (
                <div className="mt-2 flex gap-2">
                  <label htmlFor={otherId} className="sr-only">
                    Your own answer
                  </label>
                  <Input
                    id={otherId}
                    value={current.other}
                    onChange={(changeEvent) => typeOther(index, question, changeEvent.target.value)}
                    placeholder="Or type your own answer"
                    className="h-8 text-sm"
                  />
                  {oneClick && (
                    <Button type="submit" size="sm" disabled={!complete}>
                      Send
                    </Button>
                  )}
                </div>
              )}
            </fieldset>
          );
        })}

        {interactive && !oneClick && (
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!complete}>
              Send answers
            </Button>
          </div>
        )}
        {sending && <p className="text-xs text-muted-foreground">Sending…</p>}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
