import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  categorize,
  createCategory,
  deleteRule,
  DuplicateCategoryError,
  listCategories,
  listRules,
  saveRule,
  setManualCategory,
  UnknownCategoryError,
  updateCategory,
} from "../../../src/ledger/categorize";
import {
  resetLedger,
  seedAccount,
  seedInstitution,
  seedTransaction,
  transactionRow,
} from "../helpers";

let accountId: string;
const now = new Date("2026-03-20T12:00:00Z");

beforeEach(async () => {
  await resetLedger();
  accountId = await seedAccount(await seedInstitution());
});

describe("categorize", () => {
  it("uses Plaid's detailed category before its primary", async () => {
    const groceries = await seedTransaction(accountId, {
      plaidCategory: "FOOD_AND_DRINK_GROCERIES",
      plaidCategoryPrimary: "FOOD_AND_DRINK",
    });
    const coffee = await seedTransaction(accountId, {
      plaidCategory: "FOOD_AND_DRINK_COFFEE",
      plaidCategoryPrimary: "FOOD_AND_DRINK",
    });
    await categorize(env.DB, [groceries, coffee]);
    expect(await transactionRow(groceries)).toMatchObject({
      category_id: "groceries",
      category_source: "plaid",
    });
    expect(await transactionRow(coffee)).toMatchObject({
      category_id: "dining",
      category_source: "plaid",
    });
  });

  it("puts a saved rule ahead of Plaid's category", async () => {
    await saveRule(env.DB, "acme", "shopping", now);
    const id = await seedTransaction(accountId, {
      plaidCategory: "FOOD_AND_DRINK_GROCERIES",
      plaidCategoryPrimary: "FOOD_AND_DRINK",
    });
    await categorize(env.DB, [id]);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "shopping",
      category_source: "rule",
    });
  });

  it("falls back to Uncategorised for a category Plaid adds later with an unknown primary", async () => {
    const id = await seedTransaction(accountId, {
      plaidCategory: "SPACE_TRAVEL_TICKETS",
      plaidCategoryPrimary: "SPACE_TRAVEL",
      categoryId: "dining",
      categorySource: "plaid",
    });
    await categorize(env.DB, [id]);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "uncategorised",
      category_source: "none",
    });
  });

  it("resolves a new detailed category through its known primary", async () => {
    const id = await seedTransaction(accountId, {
      plaidCategory: "TRAVEL_SPACE_FLIGHTS",
      plaidCategoryPrimary: "TRAVEL",
    });
    await categorize(env.DB, [id]);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "travel",
      category_source: "plaid",
    });
  });

  it("never overwrites a category the owner set", async () => {
    await saveRule(env.DB, "acme", "shopping", now);
    const id = await seedTransaction(accountId, {
      categoryId: "health",
      categorySource: "manual",
      plaidCategoryPrimary: "TRAVEL",
    });
    await categorize(env.DB, [id]);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "health",
      category_source: "manual",
    });
  });

  it("only touches the transactions it is given, across more ids than one statement holds", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 95; i++)
      ids.push(await seedTransaction(accountId, { plaidCategoryPrimary: "TRAVEL" }));
    const untouched = await seedTransaction(accountId, { plaidCategoryPrimary: "TRAVEL" });
    await categorize(env.DB, ids);
    expect(await transactionRow(ids[94]!)).toMatchObject({ category_id: "travel" });
    expect(await transactionRow(untouched)).toMatchObject({ category_id: "uncategorised" });
  });
});

describe("setManualCategory", () => {
  it("sets one transaction and leaves others with the same merchant alone", async () => {
    const mine = await seedTransaction(accountId);
    const other = await seedTransaction(accountId);
    expect(await setManualCategory(env.DB, mine, "groceries", { saveRule: false, now })).toBe(true);
    expect(await transactionRow(mine)).toMatchObject({
      category_id: "groceries",
      category_source: "manual",
    });
    expect(await transactionRow(other)).toMatchObject({ category_id: "uncategorised" });
    expect(await listRules(env.DB)).toEqual([]);
  });

  it("with a rule, updates other rows for that merchant but not hand-set ones", async () => {
    const mine = await seedTransaction(accountId);
    const sameMerchant = await seedTransaction(accountId, {
      plaidCategoryPrimary: "TRAVEL",
      categoryId: "travel",
      categorySource: "plaid",
    });
    const handSet = await seedTransaction(accountId, {
      categoryId: "health",
      categorySource: "manual",
    });
    const otherMerchant = await seedTransaction(accountId, { merchantName: "Zed" });

    await setManualCategory(env.DB, mine, "groceries", { saveRule: true, now });

    expect(await transactionRow(mine)).toMatchObject({
      category_id: "groceries",
      category_source: "manual",
    });
    expect(await transactionRow(sameMerchant)).toMatchObject({
      category_id: "groceries",
      category_source: "rule",
    });
    expect(await transactionRow(handSet)).toMatchObject({
      category_id: "health",
      category_source: "manual",
    });
    expect(await transactionRow(otherMerchant)).toMatchObject({ category_id: "uncategorised" });
    expect(await listRules(env.DB)).toMatchObject([
      { merchantKey: "acme", categoryId: "groceries", categoryName: "Groceries" },
    ]);
  });

  it("replaces an existing rule for the same merchant", async () => {
    await saveRule(env.DB, "acme", "shopping", now);
    await saveRule(env.DB, "acme", "groceries", now);
    expect(await listRules(env.DB)).toHaveLength(1);
    expect((await listRules(env.DB))[0]!.categoryId).toBe("groceries");
  });

  it("rejects an unknown category and reports a missing transaction", async () => {
    const id = await seedTransaction(accountId);
    await expect(
      setManualCategory(env.DB, id, "nope", { saveRule: false, now })
    ).rejects.toBeInstanceOf(UnknownCategoryError);
    expect(await setManualCategory(env.DB, "missing", "groceries", { saveRule: false, now })).toBe(
      false
    );
  });
});

describe("deleteRule", () => {
  it("re-categorises the rows it covered from Plaid's category", async () => {
    const id = await seedTransaction(accountId, { plaidCategoryPrimary: "TRAVEL" });
    await saveRule(env.DB, "acme", "shopping", now);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "shopping",
      category_source: "rule",
    });
    const [rule] = await listRules(env.DB);
    expect(await deleteRule(env.DB, rule!.id)).toBe(true);
    expect(await transactionRow(id)).toMatchObject({
      category_id: "travel",
      category_source: "plaid",
    });
    expect(await deleteRule(env.DB, rule!.id)).toBe(false);
  });
});

describe("categories", () => {
  it("lists the seeded categories", async () => {
    const categories = await listCategories(env.DB);
    expect(categories).toHaveLength(20);
    expect(categories.find((category) => category.id === "income")).toMatchObject({
      isIncome: true,
      stance: "flexible",
    });
  });

  it("creates and updates a category", async () => {
    const created = await createCategory(env.DB, { name: "Pets", isIncome: false, parentId: null });
    const updated = await updateCategory(env.DB, created.id, {
      name: "Pet care",
      stance: "protected",
    });
    expect(updated).toMatchObject({
      id: created.id,
      name: "Pet care",
      stance: "protected",
      isIncome: false,
    });
    expect(await updateCategory(env.DB, "missing", { name: "x" })).toBeNull();
  });

  it("rejects a duplicate name and an unknown parent", async () => {
    await expect(
      createCategory(env.DB, { name: "Groceries", isIncome: false, parentId: null })
    ).rejects.toBeInstanceOf(DuplicateCategoryError);
    await expect(
      createCategory(env.DB, { name: "Sub", isIncome: false, parentId: "nope" })
    ).rejects.toBeInstanceOf(UnknownCategoryError);
    const created = await createCategory(env.DB, { name: "Pets", isIncome: false, parentId: null });
    await expect(updateCategory(env.DB, created.id, { name: "Groceries" })).rejects.toBeInstanceOf(
      DuplicateCategoryError
    );
  });
});
