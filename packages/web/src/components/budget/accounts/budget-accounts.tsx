"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type {
  ApiInstitution,
  InstitutionsResponse,
  LinkKind,
} from "@open-inspect/budget-advisor/api-types";
import { BudgetPage } from "@/components/budget/budget-page";
import { StatStrip } from "@/components/budget/stat-strip";
import { ConfirmationDialog } from "@/components/confirmation-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ErrorBanner } from "@/components/ui/error-banner";
import { PlusIcon } from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";
import { BudgetRequestError, useBudgetActions, useBudgetInstitutions } from "@/hooks/use-budget";
import { useNow } from "@/hooks/use-now";
import {
  ACCOUNT_TYPE_NAMES,
  accountTotals,
  institutionsInOrder,
  signedBalanceCents,
  statusBadge,
  syncLine,
  type StatusBadge,
} from "@/lib/budget-accounts";
import { formatCents, formatWholeCents } from "@/lib/budget-format";
import {
  clearPendingLink,
  finishLink,
  savePendingLink,
  type PendingLink,
} from "@/lib/budget-pending-link";
import { cn } from "@/lib/utils";
import { PlaidLinkLauncher } from "./plaid-link-launcher";

/** How often, and for how long, the page refreshes after asking for a sync. */
const SYNC_POLL_INTERVAL_MS = 3000;
const SYNC_POLL_WINDOW_MS = 45_000;

export const PLAID_NOT_CONFIGURED_MESSAGE =
  "Plaid is not set up on this deployment, so accounts cannot be connected yet.";

const LINK_KINDS: { kind: LinkKind; label: string; detail: string }[] = [
  { kind: "bank", label: "Bank, card or loan", detail: "Transactions and balances." },
  { kind: "investment", label: "Investment account", detail: "Holdings and their value." },
];

const BADGE_TONES: Record<StatusBadge["tone"], string> = {
  warning: "bg-warning-muted text-foreground",
  destructive: "bg-destructive-muted text-foreground",
  muted: "bg-muted text-muted-foreground",
};

function failureMessage(caught: unknown): string {
  if (caught instanceof BudgetRequestError) {
    if (caught.code === "plaid_not_configured") return PLAID_NOT_CONFIGURED_MESSAGE;
    // Plaid's error code, such as INVALID_FIELD, is what its documentation is indexed by.
    return caught.code ? `${caught.message} (${caught.code}).` : caught.message;
  }
  return caught instanceof Error ? caught.message : "Budget could not do that";
}

/** Everything Budget reads from: connections, their accounts, and what counts towards totals. */
export function BudgetAccounts() {
  const { data, error } = useBudgetInstitutions();
  const actions = useBudgetActions();
  const [pending, setPending] = useState<PendingLink | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState<ApiInstitution | null>(null);
  const [pollUntilMs, setPollUntilMs] = useState(0);
  const { refresh } = actions;

  // A sync runs in the background; refresh for a while so its result appears.
  useEffect(() => {
    if (pollUntilMs <= Date.now()) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= pollUntilMs) window.clearInterval(timer);
      void refresh();
    }, SYNC_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [pollUntilMs, refresh]);

  /** Runs a write; a failure is shown rather than thrown. */
  const run = useCallback(
    async (action: () => Promise<unknown>, options: { poll?: boolean } = {}) => {
      setBusy(true);
      setFailure(null);
      try {
        await action();
        if (options.poll) setPollUntilMs(Date.now() + SYNC_POLL_WINDOW_MS);
      } catch (caught) {
        setFailure(failureMessage(caught));
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const startLink = (target: PendingLink["target"]) =>
    run(async () => {
      const { linkToken } = await actions.createLinkToken(target);
      const next = { linkToken, target };
      savePendingLink(next);
      setPending(next);
    });

  const closeLink = () => {
    clearPendingLink();
    setPending(null);
  };

  const slotsFull = data ? data.slotsUsed >= data.slotLimit : true;

  return (
    <BudgetPage
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" disabled={busy || slotsFull} className="gap-1.5">
              <PlusIcon className="size-4" />
              Add account
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {LINK_KINDS.map(({ kind, label, detail }) => (
              <DropdownMenuItem
                key={kind}
                onSelect={() => void startLink({ kind })}
                className="flex flex-col items-start gap-0 text-sm/6"
              >
                <span className="font-medium text-foreground">{label}</span>
                <span className="text-muted-foreground">{detail}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <p className="text-sm/6 text-pretty text-muted-foreground">
        Everything Budget reads from, and what counts towards your totals.
      </p>
      {failure ? (
        <ErrorBanner role="alert" className="mt-5">
          {failure}
        </ErrorBanner>
      ) : null}
      {data ? (
        <AccountsBody
          data={data}
          busy={busy}
          onRepair={(institution) => void startLink({ institutionId: institution.id })}
          onSync={(institution) =>
            void run(() => actions.syncInstitution(institution.id), { poll: true })
          }
          onDisconnect={setDisconnecting}
          onExpireSignIn={(institution) =>
            void run(() => actions.resetSandboxLogin(institution.id), { poll: true })
          }
          onCountChange={(accountId, counted) =>
            void run(() => actions.setAccountHidden(accountId, !counted))
          }
        />
      ) : error ? (
        <ErrorBanner role="alert" className="mt-5">
          Accounts could not load. Refresh the page to try again.
        </ErrorBanner>
      ) : (
        <div role="status" aria-label="Loading accounts" className="animate-pulse space-y-6 pt-5">
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-40 rounded-lg bg-muted" />
        </div>
      )}

      {pending ? (
        <PlaidLinkLauncher
          token={pending.linkToken}
          onSuccess={(publicToken, institutionName) => {
            const finished = pending;
            closeLink();
            void run(() => finishLink(finished, publicToken, institutionName, actions), {
              poll: true,
            });
          }}
          onExit={closeLink}
        />
      ) : null}

      <ConfirmationDialog
        open={disconnecting !== null}
        onOpenChange={(open) => {
          if (!open) setDisconnecting(null);
        }}
        title={`Disconnect ${disconnecting?.name ?? ""}?`}
        description={`Budget stops syncing its accounts and keeps the transactions it already has. The connection is not given back: ${
          data ? `${data.slotsUsed} of ${data.slotLimit}` : "every one"
        } used stays used. If its sign-in has stopped working, repair it instead.`}
        actionLabel="Disconnect"
        onConfirm={() => {
          const institution = disconnecting;
          setDisconnecting(null);
          if (institution) {
            void run(() => actions.disconnectInstitution(institution.id, { keepHistory: true }));
          }
        }}
      />
    </BudgetPage>
  );
}

function AccountsBody({
  data,
  busy,
  onRepair,
  onSync,
  onDisconnect,
  onExpireSignIn,
  onCountChange,
}: {
  data: InstitutionsResponse;
  busy: boolean;
  onRepair: (institution: ApiInstitution) => void;
  onSync: (institution: ApiInstitution) => void;
  onDisconnect: (institution: ApiInstitution) => void;
  onExpireSignIn: (institution: ApiInstitution) => void;
  onCountChange: (accountId: string, counted: boolean) => void;
}) {
  const now = new Date(useNow());
  const totals = accountTotals(data.institutions);
  const usedPercent = Math.min(100, Math.round((data.slotsUsed / data.slotLimit) * 100));

  return (
    <>
      <div className="pt-5">
        <StatStrip
          stats={[
            {
              label: "You own",
              value: formatWholeCents(totals.ownCents),
              detail: "Cash and investments.",
            },
            {
              label: "You owe",
              value: formatWholeCents(totals.oweCents),
              detail: "Cards and loans.",
            },
            {
              label: "Net worth",
              value: formatWholeCents(totals.netWorthCents),
              detail: `Across ${totals.count} ${totals.count === 1 ? "account" : "accounts"}.`,
            },
          ]}
        />
      </div>

      <div className="pt-8">
        {data.institutions.length === 0 ? (
          <p className="border-t border-border py-8 text-sm/6 text-muted-foreground">
            No accounts yet. Add one to start bringing in transactions.
          </p>
        ) : (
          institutionsInOrder(data.institutions).map((institution) => (
            <InstitutionSection
              key={institution.id}
              institution={institution}
              now={now}
              busy={busy}
              onRepair={() => onRepair(institution)}
              onSync={() => onSync(institution)}
              onDisconnect={() => onDisconnect(institution)}
              onExpireSignIn={
                data.plaidEnvironment === "sandbox" ? () => onExpireSignIn(institution) : undefined
              }
              onCountChange={onCountChange}
            />
          ))
        )}
      </div>

      <section aria-labelledby="slots-heading" className="border-t border-border pt-8 text-sm/6">
        <div className="flex max-w-xl flex-col gap-3">
          <h2 id="slots-heading" className="text-base/7 font-semibold text-foreground">
            Connections
          </h2>
          <div className="flex items-center gap-4">
            <div
              role="meter"
              aria-label="Connections used"
              aria-valuemin={0}
              aria-valuemax={data.slotLimit}
              aria-valuenow={data.slotsUsed}
              className="h-1.5 flex-1 rounded-full bg-muted"
            >
              <div
                className="h-1.5 w-(--used) rounded-full bg-accent"
                style={{ "--used": `${usedPercent}%` } as CSSProperties}
              />
            </div>
            <p className="font-medium whitespace-nowrap text-foreground tabular-nums">
              {data.slotsUsed} of {data.slotLimit} used
            </p>
          </div>
          <p className="text-pretty text-muted-foreground">
            The free Plaid plan allows {data.slotLimit} connections for the life of the account.
            Disconnecting does not give one back, so repair a sign-in that has stopped working
            instead of reconnecting.
          </p>
        </div>
      </section>
    </>
  );
}

function InstitutionSection({
  institution,
  now,
  busy,
  onRepair,
  onSync,
  onDisconnect,
  onExpireSignIn,
  onCountChange,
}: {
  institution: ApiInstitution;
  now: Date;
  busy: boolean;
  onRepair: () => void;
  onSync: () => void;
  onDisconnect: () => void;
  /** Given only against Plaid's sandbox, where a working sign-in can be expired on purpose. */
  onExpireSignIn?: () => void;
  onCountChange: (accountId: string, counted: boolean) => void;
}) {
  const badge = statusBadge(institution);
  const connected = institution.status !== "disconnected";
  const headingId = `institution-${institution.id}`;

  return (
    <section aria-labelledby={headingId} className="border-t border-border py-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id={headingId} className="text-base/7 font-semibold text-foreground">
              {institution.name}
            </h2>
            {badge ? (
              <span
                className={cn(
                  "rounded-sm px-1.5 py-0.5 text-xs font-medium",
                  BADGE_TONES[badge.tone]
                )}
              >
                {badge.label}
              </span>
            ) : null}
          </div>
          <p className="pt-1 text-sm/6 text-pretty text-muted-foreground">
            {syncLine(institution, now)}
          </p>
        </div>
        {connected ? (
          <div className="flex flex-wrap items-center gap-2">
            {institution.status === "needs_repair" ? (
              <Button type="button" size="sm" disabled={busy} onClick={onRepair}>
                Repair sign-in
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onSync}>
              Sync now
            </Button>
            {onExpireSignIn && institution.status === "ok" ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={onExpireSignIn}
              >
                Expire sign-in (test)
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDisconnect}>
              Disconnect
            </Button>
          </div>
        ) : null}
      </div>
      {institution.accounts.length > 0 ? (
        <table className="mt-4 w-full text-sm/6">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="py-2 pr-4 font-normal whitespace-nowrap">
                Account
              </th>
              <th
                scope="col"
                className="min-w-36 py-2 pr-8 font-normal whitespace-nowrap max-sm:hidden"
              >
                Type
              </th>
              <th
                scope="col"
                className="py-2 pr-4 text-right font-normal whitespace-nowrap sm:min-w-36 sm:pr-8"
              >
                Balance
              </th>
              <th scope="col" className="py-2 text-right font-normal whitespace-nowrap">
                In totals
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted">
            {institution.accounts.map((account) => {
              const balance = signedBalanceCents(account);
              const type = ACCOUNT_TYPE_NAMES[account.type];
              return (
                <tr key={account.id}>
                  <td className="w-full max-w-0 py-3 pr-4">
                    <p className="truncate font-medium text-foreground">{account.name}</p>
                    <p className="truncate text-muted-foreground">
                      <span className="sm:hidden">
                        {type}
                        {account.mask ? " · " : ""}
                      </span>
                      {account.mask ? `Ending ${account.mask}` : null}
                    </p>
                  </td>
                  <td className="py-3 pr-8 whitespace-nowrap text-muted-foreground max-sm:hidden">
                    {type}
                  </td>
                  <td
                    className={cn(
                      "py-3 pr-4 text-right whitespace-nowrap tabular-nums sm:pr-8",
                      account.isHidden ? "text-muted-foreground" : "text-foreground"
                    )}
                  >
                    {balance === null ? "—" : formatCents(balance)}
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex justify-end">
                      <Switch
                        aria-label={`Count ${account.name} in totals`}
                        checked={!account.isHidden}
                        disabled={busy}
                        onCheckedChange={(counted) => onCountChange(account.id, counted)}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
