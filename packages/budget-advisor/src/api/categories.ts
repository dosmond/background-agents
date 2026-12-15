import type { ApiCategory, ApiRule, Stance } from "../api-types";
import {
  createCategory,
  deleteRule,
  listCategories,
  listRules,
  updateCategory,
} from "../ledger/categorize";
import type { App } from "./deps";
import { BadRequest, NotFound, optionalBoolean, readJsonObject, requireString } from "./validation";

const STANCES: readonly Stance[] = ["protected", "flexible", "minimise"];
const MAX_CATEGORY_NAME_LENGTH = 60;

function categoryName(value: unknown): string {
  const name = requireString(value, "name").trim();
  if (name.length > MAX_CATEGORY_NAME_LENGTH) {
    throw new BadRequest(`name must be at most ${MAX_CATEGORY_NAME_LENGTH} characters`);
  }
  return name;
}

export function registerCategoryRoutes(app: App): void {
  app.get("/budget/categories", async (c) => {
    const categories: ApiCategory[] = await listCategories(c.env.db);
    return c.json({ categories });
  });

  app.post("/budget/categories", async (c) => {
    const body = await readJsonObject(c);
    const category: ApiCategory = await createCategory(c.env.db, {
      name: categoryName(body.name),
      isIncome: optionalBoolean(body.isIncome, "isIncome") ?? false,
      parentId:
        body.parentId === undefined || body.parentId === null
          ? null
          : requireString(body.parentId, "parentId"),
    });
    return c.json({ category }, 201);
  });

  app.patch("/budget/categories/:id", async (c) => {
    const body = await readJsonObject(c);
    if (body.stance !== undefined && !STANCES.includes(body.stance as Stance)) {
      throw new BadRequest(`stance must be one of ${STANCES.join(", ")}`);
    }
    const category = await updateCategory(c.env.db, c.req.param("id"), {
      name: body.name === undefined ? undefined : categoryName(body.name),
      stance: body.stance as Stance | undefined,
      isIncome: optionalBoolean(body.isIncome, "isIncome"),
    });
    if (!category) throw new NotFound("No such category");
    return c.json({ category: category satisfies ApiCategory });
  });

  app.get("/budget/rules", async (c) => {
    const rules: ApiRule[] = await listRules(c.env.db);
    return c.json({ rules });
  });

  app.delete("/budget/rules/:id", async (c) => {
    if (!(await deleteRule(c.env.db, c.req.param("id")))) throw new NotFound("No such rule");
    return c.json({ ok: true });
  });
}
