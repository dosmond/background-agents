# Design Canvas

## Status

Implemented on the branch `feat/design-canvas`; see
[design-canvas-implementation.md](design-canvas-implementation.md) for what was verified and how.
User documentation: [DESIGN_CANVAS.md](../DESIGN_CANVAS.md).

## Problem

Trying a design today means asking an agent to implement it, waiting for a preview, and reviewing
real code. That is slow and expensive for work whose only question is "does this look and feel
right?". There is no place in a session where an agent can show several candidate screens side by
side, take pointed feedback on them, and revise before any product code is written.

## Goal

A session gets a **design canvas**: a pan-and-zoom surface of **boards**, each one a self-contained
HTML page the agent wrote. People review boards beside the conversation, click through them as
prototypes, comment on a specific element or area, and the comment goes back to the agent as the
session's next message. Once a design is settled, the same session (or a child) implements it.

The feature is modelled on the canvas in the Aura repository (`remilabs/aura`, see
[Reference](#reference)), reduced to what one session needs.

## Non-goals

These are deliberately left out of the first version:

- Canvases that outlive or span sessions, and any canvas list or browse page.
- Pages (tabs), titles and sticky notes on the canvas.
- Moving, resizing or removing boards by hand. The agent places and removes boards; people pan and
  zoom.
- Comment threads, replies on a pin, and resolving comments. The agent answers in the conversation.
- Side-by-side comparison of two versions, and history deeper than one previous version.
- On mobile: the spatial canvas, element picking, commenting from the board viewer, and undo.

## Behaviour

### Drawing

1. Someone asks in a session for a mockup, for example "mock up the new settings page on the
   canvas".
2. The agent writes each screen or state as one HTML file in a scratch directory outside the
   repository checkout, then calls `save-canvas-board` with the file's path, a name and a size.
3. The board appears on the canvas. Saving again with the board's id replaces its HTML, counts its
   version up by one, and keeps the HTML it replaced.

The tool takes a file path rather than inline HTML for two reasons. A tool call's arguments are
stored and streamed with the session's events, so inline HTML would put every version of every board
in the timeline. And the agent can revise a board with a small edit to the file instead of
regenerating the whole page.

### Web

- Each completed `save-canvas-board` call renders as a compact card in the timeline ("Drew _Settings
  · Empty state_ v2"). Clicking it opens the canvas focused on that board.
- The canvas is a resizable pane beside the conversation on wide layouts. On narrow layouts it takes
  over the main column, the way the changes panel does.
- Scrolling pans; pinch or Ctrl/Cmd-scroll zooms about the pointer. Clicking a board zooms to it,
  arrow keys step through boards in reading order (rows top to bottom, then left to right), Escape
  zooms back out to fit everything, and `+`/`-` zoom.
- Only the boards nearest the middle of the view run their scripts. Boards further out are stills
  with scripts removed, and boards far off screen draw only their outline.
- When the agent changes a board, the new version loads behind the one on screen and fades in, and
  the board's outline glows briefly.

### Comments

- The comment tool (`C`) highlights the element under the pointer. Clicking takes that element,
  dragging marks an area, and Alt-click leaves a single point. A board's name strip also offers a
  comment on the whole board, whose pin sits at the board's top right corner.
- Sending stores a pin and enqueues the comment as the session's next message, in one step. The
  message is the person's words followed by a line naming the board, its version and the spot. It
  queues like any other prompt when the agent is busy.
- A pin shows on the board for each comment written on the board's current version. Clicking a pin
  shows the comment. Pins from earlier versions are not drawn; their text stays in the conversation.
- The comment tool is unavailable when the session cannot take a message, or to someone who can only
  read the session.

### Play

Play opens one board full-window with its scripts running and the pointer going to the board. Any
board can be played. When the agent declared start points for the board, a menu picks one and the
board opens with that start point's hash. `R` restarts, the left and right arrows move between
boards, and Escape returns to the canvas.

### Undo

Undo on a board swaps its HTML with the previous HTML and counts the version up, so a second undo
brings the newer page back. It is offered only when a previous version exists. The agent is not
told; `get-canvas` reports the current version, and the tool guide tells the agent to read a board
before changing it.

### Mobile

- Each completed `save-canvas-board` call shows as a card in the conversation.
- A Canvas screen for the session lists its boards with name and version.
- Opening a board shows it live and full-screen in a WebView: fitted to the screen's width, pinch to
  zoom, clickable, with a swipe to the next and previous board.

## Architecture

### Shared contracts — `packages/shared/src/canvas/`

One module per concern, each small enough to test on its own:

| File         | Holds                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema.ts`  | Zod schemas and types for a board, a board summary (no HTML), a start point, a comment anchor and a comment; the limits; `readingOrder`.                          |
| `frame.ts`   | `boardCsp`, `boardDocument`, the base stylesheet and the in-frame probe script, ported from Aura's `frame.ts` with the app origin removed from the policy.        |
| `comment.ts` | `formatCanvasComment`, which builds the message the agent receives.                                                                                               |
| `tools.ts`   | The three tool names, and `parseSavedCanvasBoard`, which reads a board's id, version and name from the first line of a `save-canvas-board` result, for the cards. |

Limits and defaults are named constants defined once here and imported everywhere:

| Constant                                                          | Value      |
| ----------------------------------------------------------------- | ---------- |
| `CANVAS_BOARD_HTML_MAX_BYTES`                                     | 400,000    |
| `CANVAS_BOARDS_MAX_PER_SESSION`                                   | 40         |
| `CANVAS_BOARD_SIZE_MIN_PX`, `CANVAS_BOARD_SIZE_MAX_PX`            | 40, 8,000  |
| `CANVAS_BOARD_DEFAULT_WIDTH_PX`, `CANVAS_BOARD_DEFAULT_HEIGHT_PX` | 1,440, 900 |
| `CANVAS_STARTS_MAX_PER_BOARD`                                     | 12         |
| `CANVAS_COMMENT_MAX_CHARS`                                        | 4,000      |
| `CANVAS_SELECTOR_MAX_CHARS`                                       | 300        |

The sandbox runtime mirrors the HTML limit so it can refuse an oversized file before uploading it.

The base stylesheet is a small reset: border-box sizing, no page margin, a body as tall as the
frame, a system font, and `color-scheme` set from the viewer's theme. `boardDocument` sets `.dark`
on the root for a dark viewer, so a board can support both themes.

The mobile app is outside the npm workspaces, so it mirrors `frame.ts` and the parts of `schema.ts`
and `tools.ts` it needs in `apps/mobile/src/lib/canvas.ts`, as it does for `ask-user`.

### Storage — session Durable Object

One new schema migration adds two tables, written in the portable SQL subset
([PORTABLE_SQL.md](../PORTABLE_SQL.md)):

```sql
CREATE TABLE IF NOT EXISTS canvas_boards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  html TEXT NOT NULL,
  previous_html TEXT,
  version INTEGER NOT NULL,
  starts TEXT NOT NULL,          -- JSON array of { name, hash? }
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS canvas_comments (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  board_version INTEGER NOT NULL,
  anchor TEXT NOT NULL,          -- JSON: { area?: { x, y, w, h }, selector?: string }
  body TEXT NOT NULL,
  author_id TEXT NOT NULL,       -- participant id
  message_id TEXT NOT NULL,      -- the session message the comment was sent as
  created_at INTEGER NOT NULL
);
```

A `CanvasRepository` in `packages/control-plane/src/session/` owns both tables. A board saved
without a position is placed to the right of the top row, wrapping to a new row below everything
when the row would grow past a fixed width (Aura's `nextBoardSpot`). Removing a board removes its
comments.

Two versions of a board at the HTML limit stay well under the Durable Object SQLite row limit.

### Control-plane routes

All under `/sessions/:id/canvas`, in a new `routes/session-canvas.ts`, each dispatched to a handler
in `session/http/handlers/canvas.handler.ts`:

| Route                               | Authentication                                                 | Authorization | Does                                                            |
| ----------------------------------- | -------------------------------------------------------------- | ------------- | --------------------------------------------------------------- |
| `GET /canvas`                       | user or service, with sandbox fallback; personal access tokens | `read`        | Board summaries (no HTML) and the comments on current versions. |
| `GET /canvas/boards/:boardId`       | user or service, with sandbox fallback; personal access tokens | `read`        | One board with its HTML.                                        |
| `POST /canvas/boards`               | user or service, with sandbox fallback                         | `collaborate` | Creates a board at version 1 with a server-generated id.        |
| `PUT /canvas/boards/:boardId`       | user or service, with sandbox fallback                         | `collaborate` | Changes a board. Counts the version up if the HTML changed.     |
| `DELETE /canvas/boards/:boardId`    | user or service, with sandbox fallback                         | `collaborate` | Removes a board and its comments.                               |
| `POST /canvas/boards/:boardId/undo` | user                                                           | `collaborate` | Swaps HTML with previous HTML as a new version.                 |
| `POST /canvas/comments`             | user                                                           | `collaborate` | Stores the comment and enqueues its message in one DO call.     |

The read and write routes use `SCM_AGNOSTIC_SANDBOX_FALLBACK_ROUTE` with `requireSession("read")` or
`requireSession("collaborate")`, the same shape `POST /sessions/:id/media` uses, since a canvas has
nothing to do with the source control provider. `PUT` answers `404` for a board that is not on the
canvas and never creates one.

`POST /canvas/comments` takes `{ boardId, boardVersion, anchor, body, model?, reasoningEffort? }`;
the model fields are the composer's current selection, as a prompt carries. The handler checks the
board exists, builds the message with `formatCanvasComment`, enqueues it through the same path a
prompt takes with source `web`, then stores the comment with the resulting message id. The prompt
path refuses before it creates a message, so when the session cannot take one nothing is stored and
the route answers with the same status and code a prompt would get.

### Live updates

One new server message, `{ type: "canvas_changed" }`, is broadcast after any board or comment write.
The web client handles it the way it handles `diff_state_changed`: `swrKeysToRevalidate` returns
`/api/sessions/:id/canvas`, and the summaries refetch. Board HTML is cached by board id and version,
so only boards whose version moved are fetched again. The message is added to the shared
`serverMessageUnionSchema`, which the web client checks every socket message against. The
`subscribed` case revalidates the canvas key as well, so a reconnect catches up. The mobile app has
no socket and refetches the canvas with its existing session polling.

### Agent tools — `packages/sandbox-runtime/.../harness/tools.py`

Three tools, served to Claude, Codex and OpenCode through the existing tool server:

| Tool                  | Input                                                                                                         | Returns                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `save-canvas-board`   | `path`, `name` (required for a new board), `board` (id, to change one), `width`, `height`, `x`, `y`, `starts` | `Saved board <id> (version <n>): <name>` as its first line. |
| `get-canvas`          | `board` (optional id), `include_html` (optional)                                                              | Boards in reading order, and comments on current versions.  |
| `remove-canvas-board` | `board`                                                                                                       | Confirmation.                                               |

`save-canvas-board` reads the file, refuses one that is missing, not UTF-8 or over the HTML limit,
then sends `POST` when `board` is absent and `PUT` when it is given. Its description carries the
drawing guide:

- A board is one self-contained HTML page shown in a frame of the board's size. Desktop screens are
  1440 wide; phone screens are 390 by 844.
- Match the product being designed: read the repository's own tokens, fonts and component styles and
  write them into the page. Inline everything; the frame loads nothing over the network, and images
  must be `data:` URLs or inline SVG.
- The page starts with a small reset, and `.dark` is set on the root when the viewer uses a dark
  theme, so a board can support both.
- Use real words from the work, never placeholder text.
- A clickable board is a small prototype in plain inline JavaScript. Give it named start points
  whose hash the page reads on load.
- One board per screen or state, named for what it shows. Put boards meant to be compared in one
  row.
- Write board files in the canvas scratch directory, which the description names from the runtime's
  `scratch_dir()`, so they are never committed.
- To change a board, edit its file and save it again with its id.
- Draw on the canvas only when asked for a mockup or a visual exploration, or after offering one.

### Web — `packages/web/src/components/canvas/`

| File                      | Purpose                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `use-camera.ts`           | Pan and zoom by writing one element's transform; reports the camera to React only once it settles. |
| `board-detail.ts`         | Pure function: which boards are live, still or outline for a camera and viewport.                  |
| `board-frame.tsx`         | A board's iframe pair with the cross-fade; reports the live frame's window for the probe.          |
| `canvas-view.tsx`         | The surface: pointer and key handling, boards, the tool bar. Composes the pieces below.            |
| `canvas-pins.tsx`         | Pins for the current version's comments, and the popover showing one.                              |
| `canvas-comment.tsx`      | The comment tool: element hover, area drag, and the composer popover.                              |
| `canvas-play.tsx`         | The full-window player.                                                                            |
| `session-canvas-pane.tsx` | The pane beside the conversation: header, resizer, undo and play actions, empty state.             |
| `canvas-board-event.tsx`  | The timeline card, registered in `tool-call-renderers.tsx`.                                        |
| `canvas.css`              | The dotted ground, fixed-size chrome through a `--cv-z` variable, glow and fade.                   |

`hooks/use-session-canvas.ts` fetches summaries and board HTML and exposes `undo` and `comment`.
`SessionDesktopLayout` gains an optional `canvas` slot rendered beside the workspace. Next API
routes under `app/api/sessions/[id]/canvas/` proxy the control-plane routes, as the media routes do.
Whether the pane is open, and its width, are remembered per browser.

The pane is resized with `react-resizable-panels`, which the session page already uses for the
terminal. Play is a full-window Radix `Dialog`, like the media lightbox. New icons go in
`components/ui/icons.tsx`. `lib/timeline-items.ts` keeps canvas cards out of grouped tool rows and
collapsed work groups, as it does for question cards, so each one stays visible.

### Mobile — `apps/mobile`

- `react-native-webview`, added with `npx expo install`. It contains native code, so this ships in a
  new build, not an over-the-air update. The app `version` is raised in `app.json` and
  `package.json`, because the update channel follows it and builds without the module must not
  receive this code. Its API is checked against the Expo SDK version in `package.json` before use,
  as `apps/mobile/AGENTS.md` requires.
- The app calls the control plane directly with a personal access token, so the two `GET` canvas
  routes join the token-accepted list in `packages/control-plane/README.md` and the test that pins
  it.
- `src/lib/canvas.ts` (mirrored contracts), API methods in `src/lib/api.ts`, and a `canvas` item
  kind in `src/lib/timeline.ts`.
- `src/components/canvas-card.tsx` for the conversation, `src/app/sessions/[id]/canvas.tsx` for the
  board list, and `src/components/board-viewer.tsx` for the full-screen board.
- The viewer loads the document from `boardDocument` as an HTML string and refuses every navigation
  request after the first load.

## Security

Board HTML is untrusted. The agent writes it, and what the agent writes can be steered by anything
it read.

- **Isolation.** A board renders in an iframe whose `srcdoc` is a wrapper document, which holds the
  board in a second `srcdoc` iframe with `sandbox="allow-scripts"` and no `allow-same-origin`. The
  board runs in an opaque origin: no cookies, no storage, and no reach into the app's page.
- **No network.** Wrapper and board both carry a `Content-Security-Policy` of `default-src 'none'`
  with inline script and style, `data:` and `blob:` images and media, `data:` fonts, and
  `connect-src`, `form-action`, `frame-src`, `worker-src` and `base-uri` all `'none'`. Unlike Aura's
  policy, the app's own origin is not allowed for images or fonts.
- **Stills.** A board that is not live has `<script>` elements, `on*` attributes and `javascript:`
  URLs stripped, and an empty `sandbox`.
- **Probe.** The canvas accepts a probe reply only when its `source` is the window of the frame it
  asked and its id matches the request. The label in a reply is shown as plain text and never sent
  to the agent.
- **Prompt content.** The message a comment becomes holds the person's words, the board's id and
  version, coordinates, and a selector capped at `CANVAS_SELECTOR_MAX_CHARS`. Board names and
  element text are left out.
- **Mobile.** The WebView enables JavaScript for the board, has no access to app storage or files,
  and blocks navigation.

## Error handling

| Case                                           | Result                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| File missing, unreadable or not UTF-8          | Tool error naming the path; nothing is sent.                                          |
| HTML over the limit                            | Tool error telling the agent to split the screen into more boards.                    |
| Board limit reached                            | `409`; tool error telling the agent to remove a board first.                          |
| `board` id not on this canvas                  | `404`; tool error.                                                                    |
| New board without a `name`                     | Tool error before any request.                                                        |
| Undo with no previous version                  | `409`; the button is hidden in this state, so this is a race only.                    |
| Comment on a board that was removed            | `404`; the composer says the board is gone.                                           |
| Comment when the session cannot take a message | The prompt path's own error; no comment is stored.                                    |
| Board HTML fails to load in a client           | The board shows "Couldn't load this board" with a retry; other boards are unaffected. |

## Testing

- **Shared** (Vitest): `boardDocument` emits the policy before any board markup and strips scripts
  for stills; `boardCsp` allows no origin; `formatCanvasComment` for element, area, point and
  whole-board anchors; `parseSavedCanvasBoard`; `readingOrder`; schema limits.
- **Control plane unit**: `CanvasRepository` create, change without and with new HTML, placement,
  undo twice, remove with comments, board limit.
- **Control plane integration** (workerd): each route's access level, including the sandbox
  fallback; save then undo over HTTP; a comment enqueues exactly one message and stores its id;
  `canvas_changed` is broadcast.
- **Sandbox runtime** (pytest): the three tools, including each refusal that happens before a
  request.
- **Web** (Vitest): camera maths (`cameraFor`, zoom about a point), `board-detail`, the timeline
  card, the comment flow from pick to request, the probe reply checks, pin filtering by version.
- **Mobile** (Vitest): the `canvas` timeline item, the mirrored parser, and the same policy and
  script-stripping checks on the mirrored `boardDocument`.
- **By hand**, in the authenticated local preview (`npm run preview`): draw three boards, change
  one, comment on an element, play a prototype, undo.

## Delivery

One pull request. Commits are ordered so each builds on the last and the suite passes at every step:

1. Shared contracts.
2. Control-plane storage, routes and the `canvas_changed` message.
3. Sandbox runtime tools.
4. Web canvas pane, timeline card, play and undo.
5. Web comments and pins.
6. Mobile card, list and viewer.
7. User documentation in `packages/docs` and the tool list in `docs/CLAUDE_AGENT.md`.

`@open-inspect/shared` is built before the packages that import it.

## Reference

The source this design is drawn from, in `remilabs/aura`:

- `packages/core/src/canvas/schema.ts`, `frame.ts`, `guide.ts` — data model, sandboxed document,
  drawing guide.
- `packages/core/src/mutators/canvas.ts` — versioning, undo, comment relay.
- `apps/server/src/tools/canvas.ts` — agent tools.
- `apps/web/src/components/canvas/` — `use-camera.ts`, `board-frame.tsx`, `canvas-view.tsx`,
  `canvas-play.tsx`, `canvas-comments.tsx`, `canvas.css`.
