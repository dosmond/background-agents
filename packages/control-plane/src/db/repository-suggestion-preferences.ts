import {
  suggestedRepositoriesSchema,
  type SuggestedRepository,
} from "@open-inspect/shared/types/repository-suggestions";
import type { SqlDatabase } from "./sql-database";

/** A person's suggested repositories, keyed by their user id. */
export class RepositorySuggestionPreferencesStore {
  constructor(private readonly db: SqlDatabase) {}

  /** The saved suggestions in order; none when nothing is saved or what is saved can't be read. */
  async get(userId: string): Promise<SuggestedRepository[]> {
    const row = await this.db
      .prepare("SELECT repositories FROM repository_suggestion_preferences WHERE user_id = ?")
      .bind(userId)
      .first<{ repositories: string }>();
    if (!row) return [];
    let stored: unknown;
    try {
      stored = JSON.parse(row.repositories);
    } catch {
      return [];
    }
    const parsed = suggestedRepositoriesSchema.safeParse(stored);
    return parsed.success ? parsed.data : [];
  }

  /** Replace the suggestions; returns them as stored (trimmed, without duplicates). */
  async set(
    userId: string,
    repositories: readonly SuggestedRepository[]
  ): Promise<SuggestedRepository[]> {
    const validated = suggestedRepositoriesSchema.parse(repositories);
    await this.db
      .prepare(
        `INSERT INTO repository_suggestion_preferences (user_id, repositories, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET repositories = excluded.repositories, updated_at = excluded.updated_at`
      )
      .bind(userId, JSON.stringify(validated), Date.now())
      .run();
    return validated;
  }
}
