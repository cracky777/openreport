# End-to-end tests

Some bugs only exist in a running browser: a navigation that happens even though the save was
refused, a burst of requests fired by a mouse gesture, two responses arriving out of order, and
layouts that only a rendering engine can settle. No unit test can reach them. That is why this
harness exists.

| Spec | Guards |
|---|---|
| `save-conflict.spec.js` | A `PUT` refused with 409 leaves the editor open, the error on screen and the edits in place. The second case checks that a successful save does leave. |
| `warming-burst.spec.js` | Resizing a widget fires no `GET /cache-schedules/warming`. |
| `viewer-race.spec.js` | Two filters in a row: the slow response to the first must not overwrite the response to the second. |
| `shell-compact.spec.js` | The app shell and the editor on a small screen: ribbon, header, toolbar, settings sheet, and dragging a field onto a well, by finger as well as by mouse. |
| `canvas-scale.spec.js` | The editor works on a scaled page: a widget moved or resized travels the same distance as the cursor, and stays selected after the drop. |
| `canvas-touch.spec.js` | The canvas under a finger: a swipe on an unselected widget scrolls, a tap selects, a selected widget moves and resizes with finger-sized grips. The desktop case keeps mouse dragging and the thin handles. |
| `viewer-stacked.spec.js` | Below 640 px the viewer stacks widgets at full width; above it, and in "scale" mode, the pixel canvas is untouched. |
| `canvas-bounds.spec.js` | A widget cannot be dragged off the page onto the backdrop, where exports would drop it. |
| `seam-layer.spec.js` | The separator of a merged block sits at the block's own layer, so a widget laid on top hides it. |
| `new-visual-on-top.spec.js` | A new or pasted visual lands above the others, not behind one brought to front. |
| `color-recents.spec.js` | Clicking a recent colour applies that colour and records nothing else. |
| `palette-current.spec.js` | Selecting a visual highlights the palette button it was made from, and a hover does not wipe it. |
| `field-drop-on-page.spec.js` | A field dropped on an empty spot of the page becomes a visual there (measure → scorecard, dimension → table). |
| `field-drop-on-visual.spec.js` | A field dropped onto a visual lands in the right well and the visual refetches. |
| `filter-edit-refreshes.spec.js` | Editing a widget's filter refetches the same way as its Refresh button, server cache bypassed. |
| `panel-collapsed-refetch.spec.js` | Editing a widget's binding refetches even when the Data panel is collapsed. |
| `refresh-survives.spec.js` | A refresh in flight is not aborted when the widget is deselected. |
| `measure-filter-agg.spec.js` | A filter on a measure can choose the aggregation it compares against. |
| `measure-twice.spec.js` | One visual can carry the same measure twice, aggregated differently. |
| `text-format.spec.js` | The Text visual's formatting toolbar works on the production build. |
| `text-measure.spec.js` | A measure that returns text is shown as text, not as the digits pulled out of it. |
| `text-measure-everywhere.spec.js` | A text-valued custom measure reads the same in every visual, positioned and sorted by its number. |
| `text-measure-tag.spec.js` | A measure bound to a Text visual is printed where the text says `#tag`. |
| `report-filter-bar.spec.js` | The report filter bar takes a field dropped from the Data panel, and its "+" list can be searched. |
| `report-draft.spec.js` | A blank report is a draft: listed nowhere until saved, deleted when left unsaved, placed in the open workspace. |
| `join-type-mismatch.spec.js` | The model editor flags a join between a text column and a number as soon as it opens. |
| `file-sources.spec.js` | The list of file sources catches up with a source created behind the page's back; a model on a file joins other files. |
| `join-add-no-filter.spec.js` | The "+" at the end of a journey card creates on it without narrowing the journey to it. |
| `journey-highlight.spec.js` | Following a join highlights a branch and greys the rest instead of hiding it. |
| `journey-navigate.spec.js` | The peeking neighbour stage is clickable, and the journey filter can be edited where it is shown. |
| `journey-overview.spec.js` | The overview shows the three stages scaled to fit, with links that end on the cards they join. |
| `journey-refresh.spec.js` | Coming back from an editor, the journey shows what the editor changed. |
| `journey-shared.spec.js` | Shared models and reports keep their links in the journey; an unshared source shows locked. |
| `journey-switch-user.spec.js` | Signing in as another account in the same tab does not inherit the previous account's open workspace. |
| `journey-whole.spec.js` | Every card of every column is rendered, so links to cards below the fold are drawn. |
| `stage-slide.spec.js` | The journey ribbon slides when the user changes stage, and only then. |
| `stepnav-width.spec.js` | The three journey steps have the same width. |
| `tours.spec.js` | The guided tours come back on every arrival until dismissed for good, and can be replayed. |
| `role-choice.spec.js` | The first arrival asks Build or Chat once, when the assistant is available, and remembers the answer. |
| `help.spec.js` | The Help page shows the guide and, with the assistant, a Help assistant answered from the same guide. |
| `ai-access-list.spec.js` | Admin › AI "Who has the assistant": a search sends the pager back to page 1. |
| `ai-assistant.spec.js` | The assistant against a scripted provider: its data read stays `cacheOnly` on the real route, and an applied proposal is one undo step. |
| `chat-mode.spec.js` | Build and Chat side by side, the remembered side, and files dropped in the chat becoming a model and a report. |
| `chat-home-cards.spec.js` | The chat home's cards keep their rows at full height with many models. |
| `talk.spec.js` | Let's Talk: a conversation on a model with no report, the visual drawn in the thread, the thread found again after a reload. |
| `studio-save.spec.js` | The AI studio shows the working copy at once, Ctrl+Z / Ctrl+Y walk it, and only Save writes the report. |
| `studio-drag.spec.js` | Moving a visual by hand in the studio is one undo step in the working copy, written by Save. |
| `studio-report-changes.spec.js` | A whole-report change card (replace, add, new page) applies as one undo step and is written by Save. |
| `studio-design-pages.spec.js` | A design card can restyle another page than the one shown, and Save writes it there. |
| `studio-decor.spec.js` | An image dropped on the assistant's card is uploaded and placed; no URL written by the model reaches the page. |
| `studio-model-tab.spec.js` | The model assistant inside the studio proposes a join, and the applied card saves the model at once. |
| `studio-shape.spec.js` | A wide file is reshaped by a validated recipe, the model saved on the new tables, and the joins proposed next. |
| `studio-add-file.spec.js` | Data the model lacks is added from the conversation: file dropped on a card, linked, join confirmed. |
| `studio-add-file-data.spec.js` | After a file joins the model, the studio draws the new visuals and keeps the data of the existing ones. |

Each scenario was validated by reintroducing the regression: without its fix, the test fails. For
the first ones, that meant a navigation to `/`, 12 `/warming` requests (one per frame), the stale
value on screen, or a field with nowhere to land.

## Running

```bash
npx playwright install chromium   # once
npm run test:e2e                  # from the repo root
```

`test:e2e` builds the client, then `start-server.js` starts the real server on an
`OPENREPORT_DATA_DIR` that is **wiped at every start**. The suite registers as the first account
(so admin) and counts requests: it must not inherit a report or a session from a previous run.
The specs run against `client/dist`. When running `npx playwright test` directly, build the client
first (`npx vite build` in `client/`), or the old client is what you test.

## What the suite fakes, and why

The seed model points at an unreachable datasource, and the specs that need rows intercept
`/api/models/*/query`. This is not a shortcut: the bugs above are client-side, and the race
scenario **requires** control over response latency. It is the only way to make the disorder
deterministic. The AI specs talk to a scripted OpenAI-compatible provider (`fixtures.js`,
`startScriptedProvider`) so each turn is known in advance. Everything else (auth, sessions, saves,
title conflicts, file imports, the assistant's routes) goes through the real server.
