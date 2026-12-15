"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type {
  ApiCategory,
  TransactionDetailResponse,
  TransactionPatch,
} from "@open-inspect/budget-advisor/api-types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorBanner } from "@/components/ui/error-banner";
import { XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BudgetRequestError, useBudgetActions, useBudgetTransaction } from "@/hooks/use-budget";
import { formatDayMonth, formatSignedCents, formatWholeCents } from "@/lib/budget-format";
import { transactionTitle } from "@/lib/budget-transactions";
import { MerchantLogo } from "../merchant-logo";
import { ClaudeMarker } from "./claude-marker";

/** One transaction: what it was, its category, note and transfer marking, and its merchant's year. */
export function TransactionDetail({
  id,
  categories,
  onClose,
}: {
  id: string;
  categories: ApiCategory[];
  onClose: () => void;
}) {
  const { data, error } = useBudgetTransaction(id);

  // On a phone the open transaction takes the list's place, so show it from the top.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.matchMedia?.("(min-width: 64rem)").matches) return;
    asideRef.current?.scrollIntoView?.({ block: "start" });
  }, [id]);

  return (
    <aside
      ref={asideRef}
      id="transaction-detail"
      aria-labelledby="detail-heading"
      className="min-w-0 max-lg:w-full lg:sticky lg:top-26 lg:w-88 lg:shrink-0 lg:border-l lg:border-border lg:pl-10"
    >
      {data ? (
        // A fresh form for each transaction, so nothing typed for one carries over to the next.
        <DetailBody
          key={data.transaction.id}
          detail={data}
          categories={categories}
          onClose={onClose}
        />
      ) : (
        <div className="flex items-start justify-between gap-4">
          <h2 id="detail-heading" className="text-xl/8 font-semibold text-foreground">
            {error ? "Transaction not found" : <span className="sr-only">Loading transaction</span>}
          </h2>
          <CloseButton onClose={onClose} />
        </div>
      )}
      {!data && error ? (
        <p className="pt-2 text-sm/6 text-muted-foreground">
          It may have been removed by the bank. Choose another from the list.
        </p>
      ) : null}
    </aside>
  );
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Close"
      onClick={onClose}
      className="relative"
    >
      <XIcon className="size-5" />
      <span
        aria-hidden="true"
        className="absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </Button>
  );
}

function DetailBody({
  detail,
  categories,
  onClose,
}: {
  detail: TransactionDetailResponse;
  categories: ApiCategory[];
  onClose: () => void;
}) {
  const { transaction, merchant, accountMask } = detail;
  const { updateTransaction } = useBudgetActions();
  const [categoryId, setCategoryId] = useState(transaction.categoryId);
  const [saveRule, setSaveRule] = useState(false);
  const [note, setNote] = useState(transaction.notes ?? "");
  const [isTransfer, setIsTransfer] = useState(transaction.isTransfer);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /** Any edit after a save takes the "Saved." away. */
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSaved(false);
      set(value);
    };

  const patch: TransactionPatch = {};
  if (categoryId !== transaction.categoryId || saveRule) {
    patch.categoryId = categoryId;
    if (saveRule) patch.saveRule = true;
  }
  const trimmedNote = note.trim();
  if (trimmedNote !== (transaction.notes ?? "")) patch.notes = trimmedNote || null;
  if (isTransfer !== transaction.isTransfer) patch.isTransfer = isTransfer;
  const changed = Object.keys(patch).length > 0;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      await updateTransaction(transaction.id, patch);
      setSaveRule(false);
      setSaved(true);
    } catch (caught) {
      setSaveError(
        caught instanceof BudgetRequestError ? caught.message : "Budget could not save that"
      );
    } finally {
      setSaving(false);
    }
  }

  const title = transactionTitle(transaction);
  const account = accountMask
    ? `${transaction.accountName} ${accountMask}`
    : transaction.accountName;

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <MerchantLogo name={title} logoUrl={transaction.logoUrl} className="mt-0.5 size-10" />
        <div className="min-w-0 flex-1">
          <h2 id="detail-heading" className="truncate text-xl/8 font-semibold text-foreground">
            {title}
          </h2>
          <p className="text-sm/6 text-muted-foreground">
            {[
              formatDayMonth(transaction.postedDate),
              account,
              transaction.isPending ? "Pending" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <p className="pt-4 text-4xl font-semibold tracking-tight text-foreground tabular-nums">
        {formatSignedCents(transaction.amountCents)}
      </p>
      {transaction.merchantName && transaction.merchantName !== transaction.description ? (
        <p className="pt-1 text-sm/6 text-muted-foreground">
          On your statement as {transaction.description}.
        </p>
      ) : null}

      <form onSubmit={save} className="flex flex-col gap-6 pt-8 text-sm/6">
        <div className="flex flex-col gap-2">
          <label htmlFor="detail-category" className="font-medium text-foreground">
            Category
          </label>
          <Select value={categoryId} onValueChange={edit(setCategoryId)} disabled={isTransfer}>
            <SelectTrigger id="detail-category" aria-label="Category" className="h-9 py-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {transaction.categorySource === "agent" && categoryId === transaction.categoryId ? (
            <p className="flex items-start gap-2 text-pretty text-muted-foreground">
              <ClaudeMarker reason={null} className="mt-0.5 shrink-0" />
              <span>{transaction.categoryReason ?? "Claude chose this category."}</span>
            </p>
          ) : null}
          <div className="flex gap-3 pt-1">
            <div className="flex h-lh items-center">
              <Checkbox
                id="detail-rule"
                checked={saveRule}
                disabled={isTransfer}
                onCheckedChange={(checked) => edit(setSaveRule)(checked === true)}
              />
            </div>
            <label htmlFor="detail-rule" className="text-muted-foreground">
              Use this for everything from {merchant.name}
            </label>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="detail-note" className="font-medium text-foreground">
            Note
          </label>
          <Input
            id="detail-note"
            type="text"
            placeholder="Add a note"
            value={note}
            onChange={(event) => edit(setNote)(event.target.value)}
          />
        </div>
        <div className="flex items-start justify-between gap-6">
          <div>
            <p id="detail-transfer" className="font-medium text-foreground">
              Transfer between my accounts
            </p>
            <p className="text-pretty text-muted-foreground">
              Transfers are left out of every total.
            </p>
          </div>
          <div className="flex h-lh items-center">
            <Switch
              aria-labelledby="detail-transfer"
              checked={isTransfer}
              onCheckedChange={edit(setIsTransfer)}
            />
          </div>
        </div>
        {saveError ? <ErrorBanner role="alert">{saveError}</ErrorBanner> : null}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!changed || saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
          {saved ? (
            <p role="status" className="text-muted-foreground">
              Saved.
            </p>
          ) : null}
        </div>
      </form>

      <section
        aria-labelledby="merchant-heading"
        className="mt-8 border-t border-border pt-6 text-sm/6"
      >
        <h3 id="merchant-heading" className="font-medium text-foreground">
          {merchant.name} this year
        </h3>
        <dl className="grid grid-cols-3 gap-4 pt-3">
          <MerchantStat label="Visits" value={String(merchant.visits)} />
          <MerchantStat label="Total" value={formatWholeCents(merchant.spentCents)} />
          <MerchantStat label="A month" value={formatWholeCents(merchant.monthlyAverageCents)} />
        </dl>
      </section>
    </>
  );
}

function MerchantStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="truncate font-medium text-foreground">{label}</dt>
      <dd className="text-muted-foreground tabular-nums">{value}</dd>
    </div>
  );
}
