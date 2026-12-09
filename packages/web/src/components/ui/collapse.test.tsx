// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Collapse } from "./collapse";

expect.extend(matchers);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Collapse", () => {
  it("keeps content through the closing slide, then removes it", () => {
    vi.useFakeTimers();
    const { rerender } = render(<Collapse open>content</Collapse>);
    act(() => vi.advanceTimersByTime(1000));

    rerender(<Collapse open={false}>content</Collapse>);
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(screen.getByText("content")).toHaveAttribute("inert");

    act(() => vi.advanceTimersByTime(250));
    expect(screen.queryByText("content")).not.toBeInTheDocument();
  });

  it("closes at once when restoring a saved state right after mounting", () => {
    const { rerender } = render(<Collapse open>content</Collapse>);

    rerender(<Collapse open={false}>content</Collapse>);

    expect(screen.queryByText("content")).not.toBeInTheDocument();
  });

  it("renders nothing while starting closed", () => {
    render(<Collapse open={false}>content</Collapse>);

    expect(screen.queryByText("content")).not.toBeInTheDocument();
  });
});
