# The design canvas

Every session has a design canvas: a surface the agent can draw **boards** on, each one a screen or
state of what you are designing. Use it to try a design before any product code is written: ask for
a few versions, compare them side by side, comment on the parts to change, and let the agent revise
them.

## Ask for a mockup

The agent draws on the canvas only when you ask for a mockup or a visual exploration, or after it
offered one and you accepted. For example:

- "Mock up three layouts for the empty state of the settings page, side by side."
- "Draw the checkout flow as a clickable prototype, starting at the cart."
- "Show the new sign-in screen on desktop and on a phone."

The agent writes each board as a self-contained web page that matches your product: it reads the
repository's own styles, fonts, and components and writes them into the page. Desktop screens are
1440 pixels wide, phone screens 390 by 844. A board that should be clicked through is a small
prototype with named **start points**, such as "Cart" or "Payment". Board files are written outside
the repository, so they are never committed.

Each board the agent draws or changes shows in the conversation as a card, such as "Drew **Settings
· Empty state** v2". Click the card to open the canvas on that board.

## The canvas pane

On large screens the canvas opens as a pane beside the conversation. Drag the handle between them to
resize it; the page remembers its width and whether you closed it. Once the session has boards, the
canvas button in the session header (its tooltip says "Canvas") shows or hides it. On tablets and
phones the canvas opens full screen from the same button or from a card; close it with ×.

The pane's header shows how many boards there are, **Fit** to show them all, and × to close.

| To                | Do this                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| Pan               | Scroll with a trackpad or wheel, or drag the ground. Hold Space, or pick the hand tool (H), to drag anywhere. |
| Zoom              | Pinch, or scroll with Ctrl or Cmd held. Or use + and −, or the zoom buttons.                                  |
| Look at one board | Click it. The arrow keys step through boards in reading order: rows top to bottom, then left to right.        |
| See every board   | Press Escape, Cmd/Ctrl+0, or the zoom percentage.                                                             |
| Play a board      | Press **Play** above it, or Enter on the board in view.                                                       |

The boards nearest the middle of the view run live; the others show as still pictures, and boards
far out of view show only their outline, so a large canvas stays fast. When the agent changes a
board, the new version fades in over the old one and the board's outline glows for a moment. While
the view shows every board, it grows to take in new ones as the agent draws them.

## Play a prototype

**Play** opens a board full window, running, so you can click through it as a person would. The bar
at the top names the board and offers:

- **Start**, to choose a start point when the board has more than one.
- **Restart** (R), to load it again from its start point.
- **Back to canvas** (Escape), which works even while you are typing inside the board.

The left and right arrows move to the previous or next board.

## Undo a change

When a board has an earlier version, its name strip offers **Undo**. Undo puts the earlier page back
as a new version, so the board's history only moves forward; pressing it again brings the change
back. Undo needs permission to work in the session. Ask the agent to remove a board you no longer
need.

## Comment on a board

Comments are how you tell the agent what to change. Pick the comment tool (C) in the toolbar, then:

- **Click an element.** The element under the pointer is outlined and named as you move; clicking
  takes it.
- **Drag** across the board to mark an area.
- **Alt-click** to leave a single point.
- Or press **Comment** above a board to comment on the whole board.

Write what should change and press Enter or **Send** (Shift+Enter adds a new line, Escape cancels).
The comment becomes the session's next message, with a line naming the board, its version, and the
spot, so the agent can find it; it queues like any other prompt when the agent is busy, and uses the
model and effort selected in the composer. If the comment cannot be sent, it stays in the box with
the reason.

A pin marks each comment on the board's current version. Click a pin to read the comment and who
wrote it. When the agent changes the board, the pins from the earlier version are no longer drawn;
their words stay in the conversation.

The comment tool is not offered when the session cannot take a message from you: when you can only
view the session, or when the composer itself is blocked, for example by a reached cost limit.

## On the mobile app

In the mobile app, the conversation shows the same cards, and the session's **Canvas** screen lists
its boards with their names, versions, and sizes. Tap a card or a board to open it full screen.
Seeing boards side by side, commenting, and undo are on the web.

## How boards are kept safe

A board is a page the agent wrote, and what the agent writes can be steered by anything it read, so
boards are shown isolated from the app. A board runs in a sandboxed frame with no access to your
session, cookies, or the page around it, and it can load nothing over the network: images and fonts
must be written into the page. Links inside a board can move between parts of the same page, such as
the steps of a prototype; a link to anywhere else does nothing.

## Limits

| Limit                    | Value                                                       |
| ------------------------ | ----------------------------------------------------------- |
| Boards per session       | 40. The agent is told to remove one before drawing another. |
| Size of one board's page | 400,000 bytes. A bigger screen is split into more boards.   |
| Board width and height   | 40 to 8,000 pixels.                                         |
| Start points per board   | 12                                                          |
| Comment length           | 4,000 characters                                            |

Design and implementation notes: [plans/design-canvas.md](plans/design-canvas.md) and
[plans/design-canvas-implementation.md](plans/design-canvas-implementation.md).
