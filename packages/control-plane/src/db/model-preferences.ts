import {
  DEFAULT_ENABLED_MODELS,
  applyModelPreferenceChanges,
  isValidModel,
  normalizeValidModels,
  normalizeModelId,
  type ModelPreferenceChange,
  type ValidModel,
} from "@open-inspect/shared/models";
import {
  HARNESS_IDS,
  applyHarnessPreferenceChanges,
  isValidHarness,
  normalizeEnabledHarnesses,
  type HarnessId,
  type HarnessPreferenceChange,
} from "@open-inspect/shared/harnesses";
import type { SqlDatabase } from "./sql-database";

const MAX_MODEL_PREFERENCE_WRITE_ATTEMPTS = 3;

export class ModelPreferencesValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelPreferencesValidationError";
  }
}

export class ModelPreferencesConflictError extends Error {
  constructor() {
    super("Model preferences changed too frequently; retry the update");
    this.name = "ModelPreferencesConflictError";
  }
}

interface ModelPreferencesRow {
  enabled_models: string;
  /** NULL until a harness is first turned off: every harness is enabled. */
  enabled_harnesses: string | null;
  revision: number;
}

export interface ModelPreferencesSnapshot {
  enabledModels: ValidModel[];
  /** Harnesses (agents) new sessions may run on, in HARNESS_IDS order; never empty. */
  enabledHarnesses: HarnessId[];
  revision: number;
}

const SELECT_PREFERENCES =
  "SELECT enabled_models, enabled_harnesses, revision FROM model_preferences WHERE id = 'global'";

export class ModelPreferencesStore {
  constructor(private readonly db: SqlDatabase) {}

  /** Resolve persisted preferences through the canonical decoding policy. */
  async getSnapshot(): Promise<ModelPreferencesSnapshot> {
    const row = await this.db.prepare(SELECT_PREFERENCES).first<ModelPreferencesRow>();
    return this.decodeSnapshot(row);
  }

  async getEnabledModels(): Promise<ValidModel[]> {
    return (await this.getSnapshot()).enabledModels;
  }

  /**
   * Apply set-membership changes to the enabled models and harnesses with compare-and-swap retries
   * across concurrent writers.
   */
  async applyChanges(
    changes: readonly ModelPreferenceChange[],
    harnessChanges: readonly HarnessPreferenceChange[] = []
  ): Promise<ModelPreferencesSnapshot> {
    this.validateChanges(changes, harnessChanges);

    for (let attempt = 0; attempt < MAX_MODEL_PREFERENCE_WRITE_ATTEMPTS; attempt += 1) {
      const row = await this.db.prepare(SELECT_PREFERENCES).first<ModelPreferencesRow>();
      const current = this.decodeSnapshot(row);
      const next = applyModelPreferenceChanges(current.enabledModels, changes);
      if (next.length === 0) {
        throw new ModelPreferencesValidationError("At least one model must be enabled");
      }
      const nextHarnesses = applyHarnessPreferenceChanges(current.enabledHarnesses, harnessChanges);
      if (nextHarnesses.length === 0) {
        throw new ModelPreferencesValidationError("At least one agent must be enabled");
      }
      // Every harness enabled is stored as NULL, so a harness added later starts enabled.
      const storedHarnesses =
        nextHarnesses.length === HARNESS_IDS.length ? null : JSON.stringify(nextHarnesses);

      const now = Date.now();
      const result = row
        ? await this.db
            .prepare(
              `UPDATE model_preferences
               SET enabled_models = ?, enabled_harnesses = ?, updated_at = ?,
                   revision = revision + 1
               WHERE id = 'global' AND revision = ?`
            )
            .bind(JSON.stringify(next), storedHarnesses, now, row.revision)
            .run()
        : await this.db
            .prepare(
              `INSERT INTO model_preferences
                 (id, enabled_models, enabled_harnesses, updated_at, revision)
               VALUES ('global', ?, ?, ?, 1)
               ON CONFLICT(id) DO NOTHING`
            )
            .bind(JSON.stringify(next), storedHarnesses, now)
            .run();

      if (result.meta.changes === 1) {
        return {
          enabledModels: next,
          enabledHarnesses: nextHarnesses,
          revision: row ? row.revision + 1 : 1,
        };
      }
    }

    throw new ModelPreferencesConflictError();
  }

  private validateChanges(
    changes: readonly ModelPreferenceChange[],
    harnessChanges: readonly HarnessPreferenceChange[]
  ): void {
    if (changes.length === 0 && harnessChanges.length === 0) {
      throw new ModelPreferencesValidationError("At least one model preference change is required");
    }

    const seenHarnesses = new Set<string>();
    for (const change of harnessChanges) {
      if (!isValidHarness(change.harness)) {
        throw new ModelPreferencesValidationError(`Invalid agent: ${String(change.harness)}`);
      }
      if (seenHarnesses.has(change.harness)) {
        throw new ModelPreferencesValidationError(`Duplicate agent preference: ${change.harness}`);
      }
      seenHarnesses.add(change.harness);
    }

    const seen = new Set<string>();
    for (const change of changes) {
      if (!isValidModel(change.modelId) || normalizeModelId(change.modelId) !== change.modelId) {
        throw new ModelPreferencesValidationError(`Invalid canonical model ID: ${change.modelId}`);
      }
      if (seen.has(change.modelId)) {
        throw new ModelPreferencesValidationError(`Duplicate model preference: ${change.modelId}`);
      }
      seen.add(change.modelId);
    }
  }

  private decodeSnapshot(row: ModelPreferencesRow | null): ModelPreferencesSnapshot {
    if (!row) {
      return {
        enabledModels: DEFAULT_ENABLED_MODELS,
        enabledHarnesses: [...HARNESS_IDS],
        revision: 0,
      };
    }

    let stored: string[] | null = null;
    try {
      const parsed: unknown = JSON.parse(row.enabled_models);
      if (Array.isArray(parsed) && parsed.every((id) => typeof id === "string")) {
        stored = parsed;
      }
    } catch {
      // Malformed persisted values use the same default snapshot as unusable arrays.
    }

    const normalized = normalizeValidModels(stored ?? []);
    const enabledModels = normalized.length > 0 ? normalized : DEFAULT_ENABLED_MODELS;
    return {
      enabledModels,
      enabledHarnesses: decodeEnabledHarnesses(row.enabled_harnesses),
      revision: row.revision,
    };
  }
}

/** Resolve the currently enabled catalog, using defaults only when no usable preferences exist. */
export async function getEffectiveEnabledModels(db: SqlDatabase): Promise<ValidModel[]> {
  return new ModelPreferencesStore(db).getEnabledModels();
}

/** A stored harness list; NULL or unusable values enable every harness. */
function decodeEnabledHarnesses(stored: string | null): HarnessId[] {
  if (stored === null) return [...HARNESS_IDS];
  try {
    return normalizeEnabledHarnesses(JSON.parse(stored));
  } catch {
    return [...HARNESS_IDS];
  }
}
