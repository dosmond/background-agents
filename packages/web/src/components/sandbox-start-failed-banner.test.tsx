// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SandboxStartFailedBanner } from "./sandbox-start-failed-banner";

expect.extend(matchers);

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SandboxStartFailedBanner", () => {
  it("retries the start for the session", async () => {
    fetchMock.mockResolvedValue(Response.json({ retried: true, sandboxStatus: "spawning" }));
    render(<SandboxStartFailedBanner sessionId="s1" error="Timed out" canRetry />);

    expect(screen.getByText("Timed out")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/sessions/s1/sandbox-retry");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
  });

  it("says so when the sandbox was already starting", async () => {
    fetchMock.mockResolvedValue(Response.json({ retried: false, sandboxStatus: "spawning" }));
    render(<SandboxStartFailedBanner sessionId="s1" error={null} canRetry />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("The sandbox is already starting.")).toBeInTheDocument();
  });

  it("offers no retry without permission to manage the session", () => {
    render(<SandboxStartFailedBanner sessionId="s1" error={null} canRetry={false} />);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
