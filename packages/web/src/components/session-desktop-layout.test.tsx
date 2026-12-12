// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionDesktopLayout } from "./session-desktop-layout";

beforeEach(() => {
  // The resizable panels measure themselves with ResizeObserver, which jsdom lacks.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SessionDesktopLayout", () => {
  it("shows an open diff in the main column and keeps the details sidebar beside it", () => {
    render(
      <SessionDesktopLayout
        workspace={<main>timeline and terminal</main>}
        sidebar={<aside>details</aside>}
        changes={<section>changes</section>}
      />
    );

    expect(screen.getByText("changes")).toBeVisible();
    expect(screen.getByText("details")).toBeVisible();
    expect(screen.getByText("timeline and terminal")).not.toBeVisible();
  });

  it("puts the header above the main column, leaving the sidebar its full height", () => {
    render(
      <SessionDesktopLayout
        header={<header>session title</header>}
        workspace={<main>timeline and terminal</main>}
        sidebar={<aside>details</aside>}
        changes={null}
      />
    );

    const column = screen.getByText("session title").parentElement;
    expect(column).toContainElement(screen.getByText("timeline and terminal"));
    expect(column).not.toContainElement(screen.getByText("details"));
  });

  it("shows the session workspace when no diff is open", () => {
    render(
      <SessionDesktopLayout
        workspace={<main>timeline and terminal</main>}
        sidebar={<aside>details</aside>}
        changes={null}
      />
    );

    expect(screen.getByText("timeline and terminal")).toBeVisible();
    expect(screen.getByText("details")).toBeVisible();
  });

  it("keeps the session workspace and sidebar mounted when a diff opens and closes", () => {
    const mounted = vi.fn();
    const unmounted = vi.fn();
    const sidebarMounted = vi.fn();
    const sidebarUnmounted = vi.fn();

    function Workspace() {
      useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return <div>timeline and terminal</div>;
    }

    function Sidebar() {
      useEffect(() => {
        sidebarMounted();
        return sidebarUnmounted;
      }, []);
      return <aside>details</aside>;
    }

    const { rerender } = render(
      <SessionDesktopLayout workspace={<Workspace />} sidebar={<Sidebar />} changes={null} />
    );

    rerender(
      <SessionDesktopLayout
        workspace={<Workspace />}
        sidebar={<Sidebar />}
        changes={<section>changes</section>}
      />
    );
    expect(screen.getByText("timeline and terminal")).not.toBeVisible();
    rerender(
      <SessionDesktopLayout workspace={<Workspace />} sidebar={<Sidebar />} changes={null} />
    );
    expect(screen.getByText("timeline and terminal")).toBeVisible();

    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
    expect(sidebarMounted).toHaveBeenCalledTimes(1);
    expect(sidebarUnmounted).not.toHaveBeenCalled();
  });

  it("puts an open canvas beside the main column, behind a handle that resizes the two", () => {
    render(
      <SessionDesktopLayout
        header={<header>session title</header>}
        workspace={<main>timeline and terminal</main>}
        sidebar={<aside>details</aside>}
        changes={null}
        canvas={{ pane: <section>canvas</section>, sizePercent: 40, onResize: vi.fn() }}
      />
    );

    expect(screen.getByText("canvas")).toBeVisible();
    expect(screen.getByText("timeline and terminal")).toBeVisible();
    expect(screen.getByRole("separator", { name: "Resize the canvas" })).toBeInTheDocument();
    // The header stays over the conversation only.
    const column = screen.getByText("session title").parentElement;
    expect(column).not.toContainElement(screen.getByText("canvas"));
  });

  it("keeps the session workspace mounted when the canvas opens and closes", () => {
    const mounted = vi.fn();
    const unmounted = vi.fn();

    function Workspace() {
      useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return <div>timeline and terminal</div>;
    }

    const closed = (
      <SessionDesktopLayout workspace={<Workspace />} sidebar={<aside />} changes={null} />
    );
    const { rerender } = render(closed);
    rerender(
      <SessionDesktopLayout
        workspace={<Workspace />}
        sidebar={<aside />}
        changes={null}
        canvas={{ pane: <section>canvas</section>, sizePercent: 40, onResize: vi.fn() }}
      />
    );
    expect(screen.getByText("canvas")).toBeVisible();
    rerender(closed);
    expect(screen.queryByText("canvas")).not.toBeInTheDocument();

    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });
});
