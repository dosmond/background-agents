import { describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import { createSessionErrorMessage } from "./sandbox-backend";

vi.mock("expo-secure-store", () => ({}));

describe("createSessionErrorMessage", () => {
  const refused = new ApiError(
    "You do not have permission to start sessions on your computer",
    403,
    "local_start_not_allowed"
  );

  it("says to sign in again when the sign-in cannot start sessions on the Mac", () => {
    expect(createSessionErrorMessage(refused, "local")).toMatch(/sign in again/);
  });

  it("otherwise keeps the server's reason", () => {
    expect(createSessionErrorMessage(refused, "cloud")).toBe(refused.message);
    expect(createSessionErrorMessage(new ApiError("Not a team member", 403), "local")).toBe(
      "Not a team member"
    );
  });
});
