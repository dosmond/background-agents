# Design Canvas — Implementation Plan

Implements [design-canvas.md](design-canvas.md) on the branch `feat/design-canvas`, as one pull
request of seven commits. Each stage ends with the checks that must pass before the next begins.

## Status

Implemented, stages 1 to 7. Each stage's automated checks passed, and the web stages were checked by
hand in the authenticated preview, with boards seeded through the canvas routes by the `populated`
scenario. The mobile viewer was checked in an iOS simulator against the same preview: the Canvas
action, the board list, and the viewer opening on each board and stepping between them. Not yet
done: an end-to-end run with a real agent and sandbox (the preview's sandbox stand-in runs no
tools); in the mobile viewer, anything that needs a touch (swiping between boards, pinching, tapping
inside a board), the canvas card in the conversation, and Android.

Where the build departs from this plan:

- A start point is `{ name, hash? }`, with no id; Play's start menu picks start points by position.
- The canvas pane's width is one stored percentage passed as the panel's `defaultSize`, not a
  `defaultLayout`. The pane starts open the first time a session has boards.
- A failed `save-canvas-board` call stays an ordinary tool row, not a failed card.
- The undo proxy has no browser-session guard, as `diff/retry` has none: it takes no body.
- Live boards also carry two small scripts beside the probe: one keeps links inside the page (a hash
  link moves to the hash; any other link does nothing), and one passes Escape up so it leaves Play
  from inside a board. Play's player accepts Escape only from the board it is playing.

## Findings that shape the plan

These came from reading the code the feature plugs into. Each one changes how a step is done.

- **The session Durable Object's internal router matches exact paths and only `GET` and `POST`**
  (`session/http/routes.ts`, `session/http/dispatcher.ts`). The public `PUT` and `DELETE` routes
  therefore map onto `POST` internal paths, with the board id in the query string.
- **The prompt path creates and dispatches the message before it returns the message id**
  (`SessionMessageQueue.enqueuePromptFromApi`). A comment row is written after its message exists;
  the two are not one SQL transaction. Every refusal is thrown before the message is created.
- **The web client drops socket messages that fail the shared schema** (`use-session-transport.ts`).
  `canvas_changed` must be in `serverMessageUnionSchema` before the web can see it.
- **Tool rows are grouped and collapsed in the web timeline** (`lib/timeline-items.ts`). Canvas
  cards need the treatment question cards get, or consecutive saves fold into one hidden row.
- **Three route-count assertions and two snapshot files enumerate every route**
  (`router.policy.test.ts`, `hono-route-catalog-conformance.test.ts`,
  `route-admission-matrix.test.ts`). Seven new routes on five new paths move all of them.
- **The Codex harness validates tool arguments against the JSON schema.** The input schemas must be
  exact (`integer` for sizes and positions).
- **Scratch space is not always `/tmp`.** `paths.scratch_dir()` is `/tmp` in an image and a state
  directory on a local sandbox, so the tool description is built from it at runtime.
- **The web app has no icon library** (icons are components in `components/ui/icons.tsx`), already
  uses `react-resizable-panels` v4 (`Group`, `Panel`, `Separator`, `defaultLayout`,
  `onLayoutChanged`), and does full-window overlays with the Radix `Dialog`.
- **`packages/shared` builds without the DOM library.** `frame.ts` is string building only, and the
  probe is a string constant, as in Aura.
- **The mobile timeline's `tool_result` branch only updates `tool` items**, and a tool item does not
  keep the raw tool name. A canvas item is built once the result text is known.
- **The mobile app's update channel follows its `version`.** Adding a native module requires raising
  it from 1.4.0.

## Conventions for every stage

- Build shared first: `npm run build -w @open-inspect/shared`.
- Before each commit: `npm run lint:fix` and `npm run typecheck` at the root.
- Units in names (`_BYTES`, `_PX`, `_CHARS`, `Ms`); each limit defined once in
  `packages/shared/src/canvas/schema.ts`.
- Conventional commit subjects under 72 characters.
- The unrelated `package-lock.json` change in the working tree stays out of every commit.

---

## Stage 1 — Shared contracts

Commit: `feat(shared): add design canvas contracts`

New files in `packages/shared/src/canvas/`:

- [ ] `schema.ts`
  - The limit and default constants from the spec, plus `CANVAS_BOARD_REQUEST_MAX_BYTES` (the HTML
    limit plus room for the JSON envelope) and `CANVAS_BOARD_NAME_MAX_CHARS`.
  - `canvasStartSchema` `{ name, hash? }`.
  - `canvasBoardSummarySchema`
    `{ id, name, x, y, width, height, version, hasPrevious, starts, createdAt, updatedAt }` and
    `canvasBoardSchema` (summary plus `html`).
  - `canvasCommentAnchorSchema` `{ area?: { x, y, w, h }, selector? }` and `canvasCommentSchema`
    `{ id, boardId, boardVersion, anchor, body, authorId, messageId, createdAt }`.
  - `canvasStateSchema` `{ boards: summary[], comments: comment[] }`.
  - Request schemas: `createCanvasBoardRequestSchema`, `updateCanvasBoardRequestSchema` (every field
    optional, at least one present), `createCanvasCommentRequestSchema`. HTML length is checked in
    bytes with a `refine`.
  - `readingOrder(boards)` and `nextBoardSpot(boards, width)`, ported from Aura's `schema.ts`.
- [ ] `frame.ts` — port of Aura's `packages/core/src/canvas/frame.ts`: `boardCsp(scripts)` with no
      origin parameter, `boardParts`, the script stripper, `BOARD_PROBE`, `CANVAS_BASE_CSS` (the
      small reset), `boardInnerDocument`, `boardDocument(html, { scheme, still, hash, title })`.
- [ ] `comment.ts` — `formatCanvasComment({ body, boardId, boardVersion, anchor })`: the person's
      words, a blank line, then one bracketed line naming board id, version, and selector, area or
      point, ending with "Read it with get-canvas before changing it."
- [ ] `tools.ts` — `SAVE_CANVAS_BOARD_TOOL_NAME`, `GET_CANVAS_TOOL_NAME`,
      `REMOVE_CANVAS_BOARD_TOOL_NAME`, and `parseSavedCanvasBoard(output)` reading
      `Saved board <id> (version <n>): <name>` from the first line, returning `null` otherwise.
- [ ] A `*.test.ts` beside each: policy precedes board markup; stills lose `<script>`, `on*` and
      `javascript:`; the policy names no origin; a whole document and a fragment both split
      correctly; comment text for element, area, point and whole board; parser accepts the exact
      line and rejects near misses; reading order by rows; placement wraps.

Edits:

- [ ] `packages/shared/package.json` — `exports` entries for `./canvas/schema`, `./canvas/frame`,
      `./canvas/comment`, `./canvas/tools`.
- [ ] `packages/shared/src/types/server-messages.ts` — add
      `z.object({ type: z.literal("canvas_changed") })` to `serverMessageUnionSchema`; extend its
      test.

Checks: `npm test -w @open-inspect/shared`, `npm run build -w @open-inspect/shared`. The
module-boundaries test must stay green (no barrel imports, no cycles).

---

## Stage 2 — Control plane

Commit: `feat(control-plane): store and serve session canvas boards`

Storage:

- [ ] `src/session/schema.ts` — `CANVAS_BOARDS_TABLE_SQL` and `CANVAS_COMMENTS_TABLE_SQL` constants,
      both inserted into `SCHEMA_SQL`; migration 63 with a function `run` executing both; an index
      on `canvas_comments(board_id)` in `INDEXES_SQL`.
- [ ] `src/session/schema.test.ts` — the per-table "fresh and migrated sessions" test.
- [ ] `src/session/canvas-repository.ts` (new) — `CanvasRepository(sql, transaction)`: `listBoards`
      (no HTML), `getBoard`, `countBoards`, `insertBoard`, `updateBoard` (bumps version and moves
      HTML to `previous_html` only when HTML differs), `swapWithPrevious`, `deleteBoard` (with its
      comments, in one transaction), `insertComment`, `listCommentsOnCurrentVersions`. Rows parsed
      with zod; malformed rows throw `SessionStorageIntegrityError`.
- [ ] `src/session/canvas-repository.test.ts` (new) — on `node:sqlite` via `createNodeSqlStorage`
      and `initSchema`, as `usage-repository.test.ts` does.

Service and handler:

- [ ] `src/session/canvas-service.ts` (new) — `CanvasService` over the repository, the messenger, an
      id source and a clock: `state`, `board`, `createBoard`, `updateBoard`, `removeBoard`,
      `undoBoard`, `recordComment`. Placement through `nextBoardSpot`. Throws
      `CanvasBoardNotFoundError`, `CanvasBoardLimitError`, `CanvasNothingToUndoError`. Broadcasts
      `canvas_changed` after each write. Unit-tested with a real repository and a fake messenger.
- [ ] `src/session/http/handlers/messages.handler.ts` — move the prompt error-to-status mapping into
      an exported `promptErrorResponse(error)` so comments answer exactly as prompts do.
- [ ] `src/session/http/handlers/canvas.handler.ts` (new) — `CanvasHandler(service, messageService)`
      with one method per internal route. `comment` checks the board, formats the message, calls
      `messageService.enqueuePrompt`, then `service.recordComment` with the returned message id and
      the message's author. Maps the three canvas errors to `404`, `409`, `409`. Unit-tested with
      fakes, including each prompt refusal storing nothing.
- [ ] `src/session/contracts.ts` — internal paths: `canvasState`, `canvasBoard`,
      `canvasBoardCreate`, `canvasBoardUpdate`, `canvasBoardRemove`, `canvasBoardUndo`,
      `canvasComment` (static paths; `boardId` as a query parameter).
- [ ] `src/session/http/routes.ts` — the seven handler keys and route entries (`GET` for the two
      reads, `POST` for the rest).
- [ ] `src/session/components.ts` — construct the repository in tier 1, the service beside the diff
      service, the handler in tier 8, and bind the route keys.

Public routes:

- [ ] `src/routes/session-prompt.ts` — export the small piece that resolves a prompt's author,
      canonical user, MCP eligibility and SCM enrichment from the request context, so the comment
      route builds an identical `EnqueuePromptRequest`. Read the whole file first and extract the
      least that serves both callers.
- [ ] `src/routes/session-canvas.ts` (new) — the seven routes from the spec. Reads use
      `SCM_AGNOSTIC_USER_OR_SERVICE_ROUTE` with `requireSession("read")` and
      `personalAccessTokens: "accept"`. Board writes use `SCM_AGNOSTIC_SANDBOX_FALLBACK_ROUTE` with
      `requireSession("collaborate")`. Undo and comments use `SCM_AGNOSTIC_HUMAN_USER_ROUTE` with
      `requireSession("collaborate")`. Bodies are read with a bounded reader (export
      `readBoundedJson` from `session-diffs.ts` into a shared module rather than copying it) and
      parsed with the shared request schemas. The comment route touches the session index's
      `updatedAt`, as the prompt route does.
- [ ] `src/routes/sessions.ts` — mount `sessionCanvasRoutes`.

Tests and pinned lists:

- [ ] `test/integration/session-canvas.test.ts` (new) — sandbox token creates and changes a board; a
      token for another session is refused; user reads state and one board; oversized body is `413`;
      unknown board is `404`; the board limit is `409`; undo twice restores the newer HTML; a
      comment creates exactly one message and one comment row holding its id; a read-only viewer
      cannot comment or undo; a client socket receives `canvas_changed`.
- [ ] `src/router.policy.test.ts` — route count 299 → 306, distinct paths 231 → 236, and the two
      `GET` canvas routes in the personal-access-token list.
- [ ] `test/integration/hono-route-catalog-conformance.test.ts` — count 299 → 306; regenerate its
      snapshot.
- [ ] `test/integration/route-admission-matrix.test.ts` — regenerate its snapshot and read the diff:
      only canvas rows may be new, and existing rows may change only in fixture numbering.
- [ ] `packages/control-plane/README.md` — the two reads in the personal-access-token route list,
      and the routes in the API reference.

Checks: `npm test -w @open-inspect/control-plane`,
`npm run test:integration -w @open-inspect/control-plane`, `npm run lint:sql-portability`.

---

## Stage 3 — Agent tools

Commit: `feat(sandbox-runtime): add canvas tools for agents`

- [ ] `packages/sandbox-runtime/src/sandbox_runtime/harness/tools.py`
  - `CANVAS_BOARD_HTML_MAX_BYTES`, mirroring the shared constant, with a comment naming its twin.
  - `save_canvas_board`: resolve `path`; refuse a missing file, non-UTF-8 content, an oversized
    file, or a new board without `name`, all before any request; `POST /canvas/boards` without
    `board`, `PUT /canvas/boards/<id>` with it; `404` and `409` get their own messages; success
    returns `Saved board <id> (version <n>): <name>` and nothing else from the HTML.
  - `get_canvas`: `GET /canvas`, or `GET /canvas/boards/<id>` for one board; formats boards in
    reading order with id, name, size, version and start points, then the comments on current
    versions; includes HTML only with `include_html`.
  - `remove_canvas_board`: `DELETE /canvas/boards/<id>`.
  - Three `ToolDefinition`s appended unconditionally, **before** the memory tools (a test slices the
    tail of the list for those). Exact JSON schemas. The `save-canvas-board` description holds the
    drawing guide and names `scratch_dir() / "canvas"`.
  - The module docstring's route list.
- [ ] `packages/sandbox-runtime/tests/test_tools.py` — the three names in the registration test
      (both sets); rows in the shared HTTP-failure parametrize, with a real file for
      `save-canvas-board`; create, change, each pre-request refusal (`seen == []`), `404`, `409`,
      and `get-canvas` with and without HTML.
- [ ] Confirm the OpenCode tool server process sees the same scratch directory as the agent (it
      inherits OpenCode's environment); if it does not, pass the directory through its config.

Checks, in `packages/sandbox-runtime`: `ruff check src/ tests/`, `ruff format --check src/ tests/`,
`mypy src/`, `pytest tests/ -v`.

---

## Stage 4 — Web: pane, card, play, undo

Commit: `feat(web): show the session's design canvas beside the conversation`

Data:

- [ ] `src/app/api/sessions/[id]/canvas/route.ts`, `canvas/boards/[boardId]/route.ts`,
      `canvas/boards/[boardId]/undo/route.ts` (new) — proxies shaped like `diff/route.ts` and
      `diff/retry/route.ts`, each with a route test.
- [ ] `src/hooks/use-session-canvas.ts` (new) — `useSessionCanvas(sessionId)` over the SWR key
      `/api/sessions/:id/canvas`, parsed with `canvasStateSchema`;
      `useCanvasBoardHtml(sessionId,     boardId, version)` keyed by id and version;
      `undo(boardId)`.
- [ ] `src/lib/session-socket/swr-revalidation.ts` — `canvas_changed` and `subscribed` return the
      canvas key; extend its test.

Canvas components, in `src/components/canvas/` (new), ported from Aura's
`apps/web/src/components/canvas/` and split as the spec lists:

- [ ] `use-camera.ts` and its pure helpers (`cameraFor`, `bounds`, zoom about a point), with tests.
- [ ] `board-detail.ts` — `detailFor(boards, camera, box)`, with tests for live, still and outline.
- [ ] `board-frame.tsx` — the iframe pair and cross-fade; theme from `useTheme` and `colorSchemeOf`.
- [ ] `canvas-view.tsx` — surface, wheel and pointer handling (pan, pinch, click to focus), keys
      (arrows, Escape, `+`, `-`, fit), tool bar with zoom controls. Select and hand tools only in
      this stage.
- [ ] `canvas-play.tsx` — a full-window `Dialog` with the board live and interactive, start-point
      menu, `R` to restart, arrows between boards.
- [ ] `canvas.css` — ground, `--cv-z` fixed-size chrome, glow, fade, reduced-motion rules, using the
      app's tokens (`--border`, `--muted`, `--accent`, `--info`, `--success`).
- [ ] `session-canvas-pane.tsx` — header (board count, fit, close), per-board Play and Undo in the
      board's name strip, empty state, load-failure state with retry.
- [ ] `canvas-board-event.tsx` — the timeline card: name and version from `parseSavedCanvasBoard`
      with the name falling back to `event.args.name`; pending and failed states; click opens the
      pane on that board.

Wiring:

- [ ] `src/lib/session-canvas.tsx` (new) — a context giving timeline cards `openCanvas(boardId)`,
      after `lib/session-file-links.tsx`.
- [ ] `src/components/tool-call-renderers.tsx` — register `save-canvas-board` with an `accepts`
      guard (not a subtask, not truncated).
- [ ] `src/lib/timeline-items.ts` — keep canvas cards out of same-tool groups and collapsed work
      groups, as `isAskUserCard` is; extend its tests.
- [ ] `src/lib/tool-formatters.ts` — readable rows for the three tools.
- [ ] `src/components/ui/icons.tsx` — canvas, play, undo, comment, hand, pointer, plus, minus.
- [ ] `src/hooks/use-session-canvas-pane.ts` (new) — open state and layout in `localStorage`,
      following `use-session-details-sidebar.ts`.
- [ ] `src/components/session-desktop-layout.tsx` — an optional `canvas` slot: when present, the
      main column and the canvas sit in a horizontal `PanelGroup` with a resize handle, layout
      restored through `defaultLayout` and saved in `onLayoutChanged`.
- [ ] `src/components/session-header.tsx` — a canvas toggle, shown when the session has boards.
- [ ] `src/app/(app)/(sidebar)/session/[id]/page.tsx` — pane state, the provider around the
      timeline, the `canvas` slot on wide layouts, and a full-screen `Sheet` below `lg`, as the
      changes panel has.

Checks: `npm test -w @open-inspect/web`, then by hand in the authenticated preview
(`npm run preview -- --browser agent-browser`): seed boards through the control-plane route, open
the pane from a card, pan, zoom, step with arrows, change a board and watch it cross-fade, play a
board with start points, undo twice, and repeat at a narrow width.

---

## Stage 5 — Web: comments and pins

Commit: `feat(web): send canvas comments to the agent`

- [ ] `src/app/api/sessions/[id]/canvas/comments/route.ts` (new) — `POST` proxy with the
      browser-session guard, passing the control plane's error body and status through, as
      `prompt/route.ts` does.
- [ ] `src/hooks/use-session-canvas.ts` — `comment({ boardId, boardVersion, anchor, body })`,
      sending the composer's model and reasoning effort.
- [ ] `src/components/canvas/canvas-comment.tsx` (new) — the comment tool: probe requests once per
      frame to the hovered board's window; replies accepted only from that window with the matching
      id; hover outline; area drag; Alt-click point; the composer popover (a sheet on phones).
- [ ] `src/components/canvas/canvas-pins.tsx` (new) — pins for comments on the current version,
      counter-scaled with `--cv-z`; a popover showing the comment and its author.
- [ ] `canvas-view.tsx` — the comment tool and `C`; the hovered board runs live while commenting.
- [ ] `session-canvas-pane.tsx` — a whole-board comment action in the name strip.
- [ ] `page.tsx` — pass `canComment`, computed like `canAnswerQuestions`, and refresh the session
      list after a send.
- [ ] Tests: probe replies from another window or with a stale id are ignored; the request body for
      element, area, point and whole-board comments; pins filter by version; the tool is absent
      without `canComment`; a refused send shows the server's message.

Checks: `npm test -w @open-inspect/web`, then in the preview: comment on an element and on an area,
see the message in the conversation and the pin on the board, and confirm a read-only viewer has no
comment tool.

---

## Stage 6 — Mobile

Commit: `feat(mobile): view the session's canvas boards`

Read `apps/mobile/AGENTS.md` and the Expo SDK 58 and `react-native-webview` documentation for the
installed versions before writing any of this.

- [ ] `npx expo install react-native-webview`; raise `version` in `app.json` and `package.json`.
- [ ] `src/lib/canvas.ts` (new) — the mirrored board and state types, `parseSavedCanvasBoard`, and
      `boardDocument` with its policy, under a header comment in the form `ask-user.ts` uses.
      `canvas.test.ts` repeats the shared policy, script-stripping and parser cases.
- [ ] `src/lib/api.ts` — `getCanvas(sessionId)` and `getCanvasBoard(sessionId, boardId)`.
- [ ] `src/lib/hooks.ts` — `useCanvas(sessionId, working)` on `usePolledResource`, polling while the
      session works and once more when it stops, like `useSubagents`.
- [ ] `src/lib/timeline.ts` — a `canvas` item `{ boardId, name, version }`. Tool items keep the raw
      tool name; a `save-canvas-board` call becomes a canvas item when its output parses, in both
      the `tool_call` and `tool_result` branches; a failed call stays a tool row. Tests for
      completed, failed, and result-arrives-later.
- [ ] `src/lib/tool-labels.ts` — labels for the three tools, with tests.
- [ ] `src/components/canvas-card.tsx` (new) — the conversation card.
- [ ] `src/components/board-viewer.tsx` (new) — a full-screen modal after `ImageViewer`: a WebView
      given the document as an HTML string, scheme from `useColors().scheme`, fitted to width, pinch
      zoom, every navigation after the first load refused, no file or storage access, a header with
      name, version and close, and swipe to the neighbouring board.
- [ ] `src/app/sessions/[id]/canvas.tsx` (new) and its `Stack.Screen` in `src/app/_layout.tsx` — the
      board list.
- [ ] `src/app/sessions/[id]/index.tsx` — the `canvas` case in `TimelineRow`, viewer state, and a
      Canvas entry in the session actions when boards exist.
- [ ] `README.md` — the feature, and that this version needs a new build.

Checks, in `apps/mobile`: `npx expo lint`, `npm run typecheck`, `npm test`, `npx expo-doctor`. The
viewer itself can only be confirmed on a device or simulator build (`npx expo run:ios`); Expo Go
does not carry the module.

---

## Stage 7 — Documentation

Commit: `docs: document the design canvas`

- [ ] `packages/docs/content/docs/sessions/design-canvas.mdx` (new) and its entry in
      `sessions/meta.json` — asking for a mockup, reviewing, commenting, play, undo, limits.
- [ ] `packages/docs/content/docs/sessions/session-page.mdx` — the canvas card and the pane.
- [ ] `packages/docs/content/docs/models/agent-harnesses.mdx` — the three tools in the table and in
      the Codex sentence.
- [ ] `docs/CLAUDE_AGENT.md` — the three tools in the `oi` tool list.
- [ ] `CHANGELOG.md` — a dated entry.
- [ ] Mark `design-canvas.md` and this plan as implemented, or remove this plan if the repository
      keeps only standing documents in `docs/plans/`.

Checks: `npm test -w @open-inspect/docs`, `npm run build -w @open-inspect/docs`.

---

## Before opening the pull request

- [ ] Full run: `npm run build`, `npm run lint:fix`, `npm run typecheck`, and every suite named
      above.
- [ ] End to end in the preview with a real agent session: ask for three boards, comment on one,
      watch the agent revise it, play it, undo it.
- [ ] Review the whole diff once for anything Aura-specific that came across in the port (tokens,
      fonts, flag names, copy).

## Risks

| Risk                                                          | Handling                                                                                                                         |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| The mobile viewer cannot be exercised without a native build. | Unit-test everything outside the WebView; confirm on a simulator build before the PR; say so in the PR if that was not possible. |
| Snapshot regeneration hides an unintended policy change.      | Read the snapshot diff line by line; only canvas rows are new.                                                                   |
| Many live iframes make the canvas slow.                       | The live set is capped (eight, nearest the centre), the rest are stills or outlines; measure with 40 boards.                     |
| Sharing the prompt-building code changes prompt behaviour.    | Extract without changing behaviour; the existing prompt route and enqueue tests must pass untouched.                             |
| One pull request across six packages is large to review.      | Seven commits in dependency order, each green on its own, so it can be reviewed commit by commit.                                |
