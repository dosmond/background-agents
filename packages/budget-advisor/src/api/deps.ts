import type { Hono } from "hono";
import type { BudgetDeps } from "../deps";

export type AppEnv = { Bindings: BudgetDeps };
export type App = Hono<AppEnv>;
