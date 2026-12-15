import {
  acceptRuleSuggestion,
  dismissRuleSuggestion,
  listRuleSuggestions,
} from "../agents/rule-suggestions";
import type { RuleSuggestionsResponse } from "../api-types";
import type { App } from "./deps";
import { NotFound } from "./validation";

export function registerRuleSuggestionRoutes(app: App): void {
  app.get("/budget/rule-suggestions", async (c) => {
    const response: RuleSuggestionsResponse = {
      suggestions: await listRuleSuggestions(c.env.db),
    };
    return c.json(response);
  });

  /** Saves the suggested rule and applies it to the merchant's other transactions. */
  app.post("/budget/rule-suggestions/:id/accept", async (c) => {
    if (!(await acceptRuleSuggestion(c.env.db, c.req.param("id"), c.env.now()))) {
      throw new NotFound("No such suggestion");
    }
    return c.json({ ok: true });
  });

  app.post("/budget/rule-suggestions/:id/dismiss", async (c) => {
    if (!(await dismissRuleSuggestion(c.env.db, c.req.param("id")))) {
      throw new NotFound("No such suggestion");
    }
    return c.json({ ok: true });
  });
}
