"use client";

import type { ApiCategory, ApiInstitution } from "@open-inspect/budget-advisor/api-types";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  customRangeLabel,
  DATE_PRESETS,
  presetLabel,
  type DatePreset,
  type TransactionView,
} from "@/lib/budget-transactions";

/** Radix Select cannot hold an empty value, so "everything" has its own. */
export const ALL = "all";

const TRIGGER_CLASS = "h-9 py-0";

export function TransactionFilters({
  view,
  searchText,
  onSearchTextChange,
  onChange,
  institutions,
  categories,
  uncategorisedCount,
  today,
}: {
  view: TransactionView;
  searchText: string;
  onSearchTextChange: (text: string) => void;
  onChange: (patch: Partial<TransactionView>) => void;
  institutions: ApiInstitution[];
  categories: ApiCategory[];
  /** How many this month still need a category, when that is what the list shows. */
  uncategorisedCount: number | null;
  today: string;
}) {
  const accounts = institutions.flatMap((institution) => institution.accounts);
  return (
    <form
      role="search"
      aria-label="Filter transactions"
      onSubmit={(event) => event.preventDefault()}
      className="grid grid-cols-2 gap-3 pt-4 sm:grid-cols-[1.2fr_1fr_1fr_0.9fr]"
    >
      <div className="col-span-full grid grid-cols-1 sm:col-span-1">
        <Input
          type="search"
          aria-label="Search"
          placeholder="Search merchants"
          value={searchText}
          onChange={(event) => onSearchTextChange(event.target.value)}
          className="col-start-1 row-start-1 pl-9"
        />
        <span className="pointer-events-none col-start-1 row-start-1 flex items-center pl-3 text-muted-foreground">
          <SearchIcon className="size-4" />
        </span>
      </div>
      <Select
        value={view.accountId ?? ALL}
        onValueChange={(value) => onChange({ accountId: value === ALL ? null : value })}
      >
        <SelectTrigger aria-label="Account" className={TRIGGER_CLASS}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All accounts</SelectItem>
          {accounts.map((account) => (
            <SelectItem key={account.id} value={account.id}>
              {account.mask ? `${account.name} ${account.mask}` : account.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={view.categoryId ?? ALL}
        onValueChange={(value) => onChange({ categoryId: value === ALL ? null : value })}
      >
        <SelectTrigger aria-label="Category" className={TRIGGER_CLASS}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All categories</SelectItem>
          {categories.map((category) => (
            <SelectItem key={category.id} value={category.id}>
              {category.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="max-sm:col-span-full">
        <Select
          value={view.dates}
          onValueChange={(value) => onChange({ dates: value as DatePreset, from: null, to: null })}
        >
          <SelectTrigger aria-label="Dates" className={TRIGGER_CLASS}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATE_PRESETS.map((preset) => (
              <SelectItem key={preset} value={preset}>
                {presetLabel(preset, today)}
              </SelectItem>
            ))}
            {view.dates === "custom" ? (
              <SelectItem value="custom">{customRangeLabel(view.from, view.to)}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>
      <div className="col-span-full flex gap-3 text-sm/6">
        <div className="flex h-lh items-center">
          <Checkbox
            id="filter-uncategorised"
            checked={view.uncategorised}
            onCheckedChange={(checked) => onChange({ uncategorised: checked === true })}
          />
        </div>
        <label htmlFor="filter-uncategorised" className="text-foreground">
          Only those with no category
          {uncategorisedCount !== null ? (
            <span className="text-muted-foreground"> ({uncategorisedCount})</span>
          ) : null}
        </label>
      </div>
    </form>
  );
}
