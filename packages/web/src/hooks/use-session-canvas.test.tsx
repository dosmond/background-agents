// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { SWRConfig } from "swr";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useCanvasBoardHtml,
  useCanvasComment,
  useCanvasUndo,
  useSessionCanvas,
} from "./use-session-canvas";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function board(id: string, x: number, version = 1) {
  return {
    id,
    name: `Board ${id}`,
    x,
    y: 0,
    width: 400,
    height: 300,
    version,
    hasPrevious: version > 1,
    starts: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

function withFetcher(fetcher: (key: string) => Promise<unknown>) {
  return function Wrapper({ children }: PropsWithChildren) {
    return (
      <SWRConfig value={{ fetcher, provider: () => new Map(), dedupingInterval: 0 }}>
        {children}
      </SWRConfig>
    );
  };
}

describe("useSessionCanvas", () => {
  it("reads the session's boards in reading order", async () => {
    const fetcher = vi.fn(async () => ({
      boards: [board("right", 500), board("left", 0)],
      comments: [],
    }));

    const { result } = renderHook(() => useSessionCanvas("session-1"), {
      wrapper: withFetcher(fetcher),
    });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetcher).toHaveBeenCalledWith("/api/sessions/session-1/canvas");
    expect(result.current.boards.map((candidate) => candidate.id)).toEqual(["left", "right"]);
    expect(result.current.error).toBeNull();
  });

  it("reports an answer that is not a canvas instead of showing an empty one", async () => {
    const { result } = renderHook(() => useSessionCanvas("session-1"), {
      wrapper: withFetcher(async () => ({ boards: "nope" })),
    });

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.loaded).toBe(false);
    expect(result.current.boards).toEqual([]);
  });
});

describe("useCanvasBoardHtml", () => {
  it("reads one version of a board's HTML, and again when the version counts up", async () => {
    const fetch = vi.fn(async (url: string) =>
      Response.json({ ...board("b1", 0), html: `<p>${url}</p>` })
    );
    vi.stubGlobal("fetch", fetch);

    const { result, rerender } = renderHook(
      ({ version }) => useCanvasBoardHtml("session-1", "b1", version),
      { wrapper: withFetcher(async () => null), initialProps: { version: 1 } }
    );
    await waitFor(() =>
      expect(result.current.html).toBe("<p>/api/sessions/session-1/canvas/boards/b1?v=1</p>")
    );

    rerender({ version: 2 });

    await waitFor(() =>
      expect(result.current.html).toBe("<p>/api/sessions/session-1/canvas/boards/b1?v=2</p>")
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not read a board that is not drawn", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const { result } = renderHook(() => useCanvasBoardHtml("session-1", "b1", 1, false), {
      wrapper: withFetcher(async () => null),
    });

    expect(result.current).toMatchObject({ html: null, failed: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says when the board could not be read, and reads it again on retry", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: "gone" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...board("b1", 0), html: "<p>back</p>" }));
    vi.stubGlobal("fetch", fetch);

    const { result } = renderHook(() => useCanvasBoardHtml("session-1", "b1", 1), {
      wrapper: withFetcher(async () => null),
    });
    await waitFor(() => expect(result.current.failed).toBe(true));

    act(() => result.current.retry());

    await waitFor(() => expect(result.current.html).toBe("<p>back</p>"));
    expect(result.current.failed).toBe(false);
  });
});

describe("useCanvasUndo", () => {
  it("asks for the undo and reports nothing when it worked", async () => {
    const fetch = vi.fn(async () => Response.json(board("b1", 0, 3)));
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useCanvasUndo("session-1"));

    let failure: string | null = "unset";
    await act(async () => {
      failure = await result.current.undo("b1");
    });

    expect(failure).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/session-1/canvas/boards/b1/undo",
      expect.objectContaining({ method: "POST" })
    );
    expect(result.current.undoingBoardId).toBeNull();
  });

  it("passes on the server's reason when there is nothing to undo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: "This board has no earlier version to go back to" }, { status: 409 })
      )
    );
    const { result } = renderHook(() => useCanvasUndo("session-1"));

    let failure: string | null = null;
    await act(async () => {
      failure = await result.current.undo("b1");
    });

    expect(failure).toBe("This board has no earlier version to go back to");
  });
});

describe("useCanvasComment", () => {
  const draft = {
    boardId: "b1",
    boardVersion: 2,
    anchor: { area: { x: 10, y: 20, w: 0, h: 0 } },
    body: "Make the button bigger",
  };

  async function send(response: Response) {
    const fetch = vi.fn(async () => response);
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() =>
      useCanvasComment("session-1", {
        model: "anthropic/claude-sonnet-5-5",
        reasoningEffort: "high",
      })
    );
    let failure: string | null = "unset";
    await act(async () => {
      failure = await result.current.comment(draft);
    });
    return { failure, fetch, result };
  }

  it("sends the comment with the composer's model and effort, and reports nothing when sent", async () => {
    const { failure, fetch, result } = await send(Response.json({ comment: {} }, { status: 201 }));

    expect(failure).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/session-1/canvas/comments",
      expect.objectContaining({ method: "POST" })
    );
    const body = JSON.parse(
      (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    );
    expect(body).toEqual({
      ...draft,
      model: "anthropic/claude-sonnet-5-5",
      reasoningEffort: "high",
    });
    expect(result.current.sending).toBe(false);
  });

  it("says the board is gone when it was removed", async () => {
    const { failure } = await send(
      Response.json({ error: "Board not found", code: "CANVAS_BOARD_NOT_FOUND" }, { status: 404 })
    );

    expect(failure).toBe("This board was removed, so the comment was not sent.");
  });

  it("passes on the server's reason when the session cannot take the message", async () => {
    const { failure } = await send(
      Response.json({ error: "This session is archived" }, { status: 409 })
    );

    expect(failure).toBe("This session is archived");
  });
});
