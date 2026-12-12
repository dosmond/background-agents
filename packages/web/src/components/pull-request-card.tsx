"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import {
  rollUpPullRequestChecks,
  toDisplayStatus,
  type PullRequestCheck,
  type PullRequestCheckState,
  type SessionPullRequestStatus,
  type SessionPullRequestStatusResponse,
} from "@open-inspect/shared/types/artifacts";
import { PullRequestStateIcon } from "@/components/pr-state-icon";
import { browserApiFetch, type BrowserApiPath } from "@/lib/browser-api-fetch";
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
import { CheckIcon, ChevronDownIcon, XIcon } from "@/components/ui/icons";

/** How often to re-read while checks run or GitHub is still computing mergeability. */
export const PULL_REQUEST_ACTIVE_REFRESH_MS = 10_000;
/** How often to re-read a settled pull request (someone may merge or push elsewhere). */
export const PULL_REQUEST_IDLE_REFRESH_MS = 60_000;

async function fetchStatus(url: BrowserApiPath): Promise<SessionPullRequestStatus[]> {
  const response = await browserApiFetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Failed to load pull requests (${response.status})`);
  const body = (await response.json()) as SessionPullRequestStatusResponse;
  return body.pullRequests;
}

function isSettled(pr: SessionPullRequestStatus): boolean {
  if (pr.status.lifecycleState !== "open") return true;
  if (pr.mergeable === null) return false;
  return !(pr.checks ?? []).some((check) => check.state === "pending");
}

/**
 * The session's pull requests with their live status, re-read while checks run.
 * Asks for nothing until the session has a PR artifact.
 */
export function useSessionPullRequests(
  sessionId: string,
  artifacts: ReadonlyArray<{ id: string; type: string; metadata?: unknown }>
) {
  // Re-read when a PR artifact appears or its stored state changes (a push, a merge elsewhere).
  const prSignature = useMemo(
    () =>
      artifacts
        .filter((artifact) => artifact.type === "pr")
        .map((artifact) => `${artifact.id}:${JSON.stringify(artifact.metadata ?? null)}`)
        .join("|"),
    [artifacts]
  );
  const url: BrowserApiPath = `/api/sessions/${encodeURIComponent(sessionId)}/pull-requests/status`;
  const { data, mutate } = useSWR(
    prSignature ? [url, prSignature] : null,
    ([key]) => fetchStatus(key),
    {
      refreshInterval: (latest) =>
        latest?.every(isSettled) ? PULL_REQUEST_IDLE_REFRESH_MS : PULL_REQUEST_ACTIVE_REFRESH_MS,
      keepPreviousData: true,
    }
  );
  return { pullRequests: data ?? [], refresh: () => void mutate() };
}

/**
 * Live cards for the session's pull requests, above the composer: state, size,
 * CI checks, and a Merge button. Shown only once the session has a PR. Wide
 * screens show them in the details sidebar instead (`PullRequestsSection`).
 */
export function PullRequestCards({
  sessionId,
  artifacts,
  canMerge,
}: {
  sessionId: string;
  artifacts: ReadonlyArray<{ id: string; type: string; metadata?: unknown }>;
  canMerge: boolean;
}) {
  const { pullRequests, refresh } = useSessionPullRequests(sessionId, artifacts);
  if (pullRequests.length === 0) return null;
  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-1.5 px-3 pt-2 sm:px-6">
      {pullRequests.map((pr) => (
        <PullRequestCard
          key={pr.artifactId}
          sessionId={sessionId}
          pr={pr}
          canMerge={canMerge}
          onChanged={refresh}
        />
      ))}
    </div>
  );
}

const CHECK_TONE: Record<PullRequestCheckState, string> = {
  success: "text-success",
  failure: "text-destructive",
  pending: "text-warning",
  neutral: "text-muted-foreground",
};

function CheckStateIcon({
  state,
  className = "h-3.5 w-3.5",
}: {
  state: PullRequestCheckState;
  className?: string;
}) {
  if (state === "success") return <CheckIcon className={`${className} ${CHECK_TONE.success}`} />;
  if (state === "failure") return <XIcon className={`${className} ${CHECK_TONE.failure}`} />;
  if (state === "pending") {
    return (
      <span className={`relative flex ${className} items-center justify-center`} aria-hidden>
        <span className="absolute size-2 animate-ping rounded-full bg-warning/50" />
        <span className="size-1.5 rounded-full bg-warning" />
      </span>
    );
  }
  return (
    <span className={`flex ${className} items-center justify-center`} aria-hidden>
      <span className="size-1.5 rounded-full bg-muted-foreground/60" />
    </span>
  );
}

/** "3 of 4 checks passed", "1 check failed", "2 checks running". */
export function summarizeChecks(checks: PullRequestCheck[] | null): {
  state: PullRequestCheckState;
  label: string;
} {
  if (checks === null) return { state: "neutral", label: "Checks unavailable" };
  if (checks.length === 0) return { state: "neutral", label: "No checks" };
  const count = (state: PullRequestCheckState) => checks.filter((c) => c.state === state).length;
  const plural = (n: number) => (n === 1 ? "check" : "checks");
  const state = rollUpPullRequestChecks(checks);
  if (state === "failure") {
    const failed = count("failure");
    return { state, label: `${failed} ${plural(failed)} failed` };
  }
  if (state === "pending") {
    const running = count("pending");
    return { state, label: `${running} ${plural(running)} running` };
  }
  const passed = count("success");
  return { state, label: `${passed} of ${checks.length} ${plural(checks.length)} passed` };
}

type MergeState =
  { kind: "idle" } | { kind: "merging" } | { kind: "merged" } | { kind: "error"; message: string };

export function PullRequestCard({
  sessionId,
  pr,
  canMerge,
  onChanged,
  compact = false,
}: {
  sessionId: string;
  pr: SessionPullRequestStatus;
  canMerge: boolean;
  onChanged: () => void;
  /** Stack the status and Merge button under the title, for a narrow column. */
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [merge, setMerge] = useState<MergeState>({ kind: "idle" });
  const display = toDisplayStatus(pr.status);
  const checks = summarizeChecks(pr.checks);
  const isOpen = display === "open";

  const blockedReason = !canMerge
    ? "You can't merge from this session"
    : display === "draft"
      ? "Draft pull requests can't be merged"
      : pr.mergeable === false
        ? "This branch has conflicts that must be resolved"
        : checks.state === "failure"
          ? "Checks are failing"
          : !pr.headSha
            ? "The head commit is unknown"
            : null;
  const showMerge = (isOpen || display === "draft") && canMerge;
  const mergeDisabled = blockedReason !== null || merge.kind === "merging";

  async function doMerge() {
    setMerge({ kind: "merging" });
    try {
      const response = await browserApiFetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/pull-requests/${encodeURIComponent(pr.artifactId)}/merge`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedHeadSha: pr.headSha }),
        }
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setMerge({ kind: "error", message: body.error ?? "The merge failed." });
        return;
      }
      setMerge({ kind: "merged" });
    } catch {
      setMerge({ kind: "error", message: "Couldn't reach the server. Try again." });
    } finally {
      onChanged();
    }
  }

  const hasCheckList = (pr.checks?.length ?? 0) > 0;
  const sizeLabel =
    pr.additions !== null && pr.deletions !== null ? (
      <span className="shrink-0 font-mono text-[11px] tabular-nums">
        <span className="text-success">+{pr.additions}</span>{" "}
        <span className="text-destructive">−{pr.deletions}</span>
      </span>
    ) : null;

  const stateIcon = <PullRequestStateIcon state={display} label={display} />;
  const branchRow = (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span className="truncate font-mono text-[11px]">
        {pr.headBranch} → {pr.baseBranch}
      </span>
      {sizeLabel}
    </div>
  );
  const statusControl =
    isOpen || display === "draft" ? (
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        disabled={!hasCheckList}
        aria-expanded={expanded}
        className={`flex shrink-0 items-center gap-1.5 rounded-md py-1 text-xs text-muted-foreground transition-colors enabled:hover:bg-foreground/[0.06] enabled:hover:text-foreground ${compact ? "-ml-1 px-1" : "px-2"}`}
      >
        <CheckStateIcon state={checks.state} />
        <span>{checks.label}</span>
        {hasCheckList && (
          <ChevronDownIcon
            className={`h-3 w-3 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        )}
      </button>
    ) : (
      <span className="shrink-0 text-xs capitalize text-muted-foreground">{display}</span>
    );
  const mergeButton = showMerge ? (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      disabled={mergeDisabled}
      title={blockedReason ?? `Merge into ${pr.baseBranch}`}
      className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
    >
      {merge.kind === "merging" ? "Merging…" : "Merge"}
    </button>
  ) : null;

  return (
    <section
      aria-label={`Pull request #${pr.number}`}
      className="overflow-hidden rounded-xl bg-card ring-1 ring-border animate-in fade-in-0 slide-in-from-bottom-1"
    >
      {compact ? (
        <div className="px-3 py-2">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 shrink-0">{stateIcon}</span>
            <div className="min-w-0 flex-1">
              <a
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                className="line-clamp-2 text-sm text-foreground hover:underline"
              >
                <span className="font-medium">{pr.title || "Pull request"}</span>{" "}
                <span className="text-muted-foreground">#{pr.number}</span>
              </a>
              {branchRow}
            </div>
          </div>
          <div className="mt-1 flex min-w-0 items-center justify-between gap-2 pl-5">
            {statusControl}
            {mergeButton}
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2.5 px-3 py-2">
          {stateIcon}
          <div className="min-w-0 flex-1">
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-baseline gap-1.5 text-sm text-foreground hover:underline"
            >
              <span className="truncate font-medium">{pr.title || "Pull request"}</span>
              <span className="shrink-0 text-muted-foreground">#{pr.number}</span>
            </a>
            {branchRow}
          </div>
          {statusControl}
          {mergeButton}
        </div>
      )}

      {expanded && hasCheckList && (
        <ul className="max-h-48 overflow-y-auto border-t border-border-muted px-1.5 py-1">
          {pr.checks!.map((check, index) => (
            <li
              key={`${check.name}-${index}`}
              className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-foreground/[0.04]"
            >
              <CheckStateIcon state={check.state} />
              <span className="min-w-0 flex-1 truncate text-secondary-foreground">
                {check.name}
              </span>
              {check.url && (
                <a
                  href={check.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-muted-foreground hover:text-foreground hover:underline"
                >
                  Details
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {merge.kind === "error" && (
        <p
          role="alert"
          className="border-t border-destructive-border px-3 py-1.5 text-xs text-destructive"
        >
          {merge.message}
        </p>
      )}
      {merge.kind === "merged" && (
        <p role="status" className="border-t border-border-muted px-3 py-1.5 text-xs text-success">
          Merged into {pr.baseBranch}.
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Merge #{pr.number} into {pr.baseBranch}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {`${pr.headBranch} will be merged into ${pr.baseBranch} in ${pr.repoOwner}/${pr.repoName}.`}
              {checks.state === "pending" && " Some checks are still running."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doMerge()}>Merge</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
