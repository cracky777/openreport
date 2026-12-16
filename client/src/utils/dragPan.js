// Grabbing the background of the journey (Sources, Models, Reports) moves it
// with the mouse: up and down scrolls the page, sideways pulls the next stage
// in. Only the background: whatever reacts to a click, takes text or is a card
// keeps the mouse for itself, so a drag there still selects, moves or clicks.

const KEEPS_THE_MOUSE = [
  'a', 'button', 'input', 'textarea', 'select', 'option', 'label', 'summary', 'video', 'audio',
  '[contenteditable]:not([contenteditable="false"])', '[draggable="true"]',
  '[role="button"]', '[role="link"]', '[role="dialog"]', '[role="menu"]', '[role="menuitem"]',
  '[role="listbox"]', '[role="option"]', '[role="textbox"]', '[role="slider"]', '[role="tab"]',
  '[data-join-anchor]', '[data-no-pan]',
].join(',');

// A cursor of its own (pointer, text, move…) says the element does something
// with the mouse, even a plain div with an onClick.
const FREE_CURSORS = new Set(['', 'auto', 'default']);

export function canStartPan(target, getStyle = (el) => window.getComputedStyle(el)) {
  if (!target || typeof target.closest !== 'function') return false;
  if (target.closest(KEEPS_THE_MOUSE)) return false;
  return FREE_CURSORS.has(String(getStyle(target)?.cursor || ''));
}

// Past the first or the last stage the ribbon still follows, but grudgingly,
// so the edge is felt rather than hit.
export function resist(dx, { atStart, atEnd }) {
  if ((dx > 0 && atStart) || (dx < 0 && atEnd)) return Math.sign(dx) * Math.sqrt(Math.abs(dx)) * 4;
  return dx;
}

// On release: one stage over when pulled a fifth of a column (at most 160 px),
// or flicked; otherwise back in place. -1 is the stage on the left.
export function panOutcome(dx, velocity, columnWidth, index, count) {
  const far = Math.abs(dx) >= Math.min(160, columnWidth / 5);
  const flick = Math.abs(dx) >= 40 && Math.abs(velocity) >= 0.6;
  if (!far && !flick) return 0;
  const step = dx < 0 ? 1 : -1;
  const next = index + step;
  return next >= 0 && next < count ? step : 0;
}

// Below this a press is still a click.
export const PAN_THRESHOLD = 5;
