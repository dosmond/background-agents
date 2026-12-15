import type { Context } from "hono";

/** Thrown for input the caller can fix. Turned into a 400 response. */
export class BadRequest extends Error {}

/** Thrown when the addressed thing does not exist. Turned into a 404 response. */
export class NotFound extends Error {}

/** Thrown when the request cannot be carried out in the current state. Turned into a 409. */
export class Conflict extends Error {}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new BadRequest("Request body must be JSON");
  }
  if (!isRecord(body)) throw new BadRequest("Request body must be a JSON object");
  return body;
}

export function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new BadRequest(`${name} must be a non-empty string`);
  }
  return value;
}

export function optionalBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new BadRequest(`${name} must be true or false`);
  return value;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function requireIsoDate(value: unknown, name: string): string {
  if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new BadRequest(`${name} must be a date in YYYY-MM-DD form`);
  }
  return value;
}

export function optionalIsoDate(value: unknown, name: string): string | undefined {
  return value === undefined ? undefined : requireIsoDate(value, name);
}
