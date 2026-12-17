/**
 * Calculate optimal label rotation based on available width and label lengths.
 * Returns 0 (horizontal), 30 (slight diagonal), 45 (diagonal), or 60 (steep diagonal).
 */
export function calcLabelRotation(labels, chartWidth, isHorizontalBar = false) {
  if (isHorizontalBar || !labels || !Array.isArray(labels) || labels.length <= 1) return 0;

  // Estimate available width per label
  const widthPerLabel = (chartWidth || 400) / labels.length;

  const maxLabelLen = Math.max(...labels.map((l) => String(l || '').length));
  if (maxLabelLen === 0) return 0;

  // Approximate pixel width per character (depends on font size ~12px)
  const charWidth = 7;
  const labelPixelWidth = maxLabelLen * charWidth;

  // If labels fit comfortably, no rotation needed
  if (labelPixelWidth < widthPerLabel * 0.8) return 0;

  // If labels are a bit too wide, slight rotation
  if (labelPixelWidth < widthPerLabel * 1.5) return 30;

  // If labels are much too wide, steeper rotation
  if (labelPixelWidth < widthPerLabel * 2.5) return 45;

  // Very long labels or many labels
  return 60;
}

// A round step at or above `v`: 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 or 10 × a
// power of ten. Finer than the usual 1-2-5 ladder so a data max of 1320
// lands on 5 × 300 rather than 5 × 500 with the bars in the bottom half.
const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
function niceCeil(v) {
  if (!(v > 0)) return 0;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (NICE_STEPS.find((s) => m <= s) ?? 10) * p;
}

/**
 * Extents for a combo's two value axes so that their ticks coincide: both
 * axes are cut into the same number of steps, so every horizontal grid line
 * (drawn for the left axis) meets a label on the right one. Left to itself,
 * each axis picked its own round interval and the right labels floated
 * between the lines.
 *
 * `leftMax` / `rightMax` are the data maxima with headroom; an interval the
 * author pinned in the Axes section is kept and the other side follows it.
 * A side without data comes back undefined and stays on ECharts' defaults.
 */
export function alignDualAxes({ leftMax, rightMax, leftInterval, rightInterval, splits = 5 }) {
  const none = { max: undefined, interval: undefined };
  if (!(leftMax > 0) || !(rightMax > 0)) return { left: none, right: none };
  let li = leftInterval > 0 ? leftInterval : null;
  let ri = rightInterval > 0 ? rightInterval : null;
  // The step count comes from a pinned interval when there is one; with both
  // pinned, the side needing more steps sets it. Otherwise the left axis is
  // cut into round steps and the right one follows with as many.
  let n;
  if (li && ri) n = Math.max(Math.ceil(leftMax / li), Math.ceil(rightMax / ri));
  else if (li) n = Math.ceil(leftMax / li);
  else if (ri) n = Math.ceil(rightMax / ri);
  else {
    li = niceCeil(leftMax / splits);
    n = Math.ceil(leftMax / li);
  }
  if (!li) li = niceCeil(leftMax / n);
  if (!ri) ri = niceCeil(rightMax / n);
  return {
    left: { max: li * n, interval: li },
    right: { max: ri * n, interval: ri },
  };
}

/**
 * Axis-line options for a colour picked in the Axes section. Unset, the axis
 * keeps ECharts' defaults (a value axis draws no line at all); picking a colour
 * also shows the line, since a colour nobody can see is not a choice.
 */
export function axisLineStyle(color) {
  return color ? { axisLine: { show: true, lineStyle: { color } } } : {};
}

// Glyphs of a sans-serif run about 0.6 of the font size wide.
const GLYPH_WIDTH = 0.6;
// Room a tilted label may take below the axis before it is cut short.
const TILTED_LABEL_ROOM = 100;

/**
 * Calculate bottom grid margin based on label rotation and max label length.
 * `maxTextWidth` bounds the width of a label that the chart cuts short.
 */
export function calcBottomMargin(rotation, labels, defaultMargin = 35, fontSize = 11, maxTextWidth = Infinity) {
  if (rotation === 0) return defaultMargin;
  const maxLen = Math.max(...(labels || ['']).map((l) => String(l).length));
  // Height a tilted label takes below the axis: its width projected on the
  // vertical, plus its own line height. A negative tilt leans the other way
  // but takes the same height.
  const rad = (Math.abs(rotation) * Math.PI) / 180;
  const textWidth = Math.min(maxLen * fontSize * GLYPH_WIDTH, maxTextWidth);
  const labelHeight = Math.sin(rad) * textWidth + Math.cos(rad) * fontSize;
  // The default margin already holds one flat line of labels; only what
  // sticks out below it is added. Capped so a very long label at 90° cannot
  // swallow the plot on a short widget.
  return Math.min(defaultMargin + Math.max(0, labelHeight - fontSize), 180);
}

/**
 * How much of the chart the category labels may take. Cut short by default
 * so the plot stays visible (the tooltip carries the whole text); the Axes
 * section's "Long labels: Full text" (`axisLabelOverflow: 'full'`) lets them
 * run whole and pushes the plot instead.
 * Returns the ECharts `axisLabel` keys that cut the text and the margin —
 * below the axis, or beside it for a horizontal bar — that holds the labels.
 */
export function categoryLabelRoom({ labels, rotate = 0, fontSize = 11, chartWidth = 400, horizontal = false, overflow = 'truncate', defaultMargin = 35 }) {
  const full = overflow === 'full';
  const maxLen = Math.max(0, ...(labels || []).map((l) => String(l ?? '').length));
  const widest = maxLen * fontSize * GLYPH_WIDTH;
  const cut = (width) => ({ width, overflow: 'truncate', ellipsis: '…' });
  if (horizontal) {
    // Labels sit beside the bars: whole, they may take 60% of the width; cut
    // short, about 30% (never under 60px, never more than 180px).
    const room = full ? chartWidth * 0.6 : Math.min(180, Math.max(60, chartWidth * 0.3));
    const width = Math.min(widest, room);
    // Tick, gap and the axis line.
    return { axisLabel: full ? {} : cut(room), margin: Math.ceil(width) + 16 };
  }
  if (full) return { axisLabel: {}, margin: calcBottomMargin(rotate, labels, defaultMargin, fontSize) };
  if (!rotate) {
    // Flat labels share the width; the chart already hides those that would
    // still overlap.
    // The box is never wider than the slot of its category (less a gap) nor
    // than the text itself: with a 60px floor, labels on a phone were given
    // boxes wider than the room between two bars.
    const perLabel = (chartWidth * 0.85) / Math.max(1, (labels || []).length);
    const axisLabel = cut(Math.max(24, Math.min(Math.ceil(widest) + 2, perLabel - 6)));
    // When every label fits, say so: ECharts' automatic interval keeps the
    // widest one it ever computed, so a chart first laid out narrow (a phone,
    // a stacked report before its column had a width) went on hiding one
    // label in two once it had all the room it needed.
    if (widest + 8 <= perLabel) axisLabel.interval = 0;
    return { axisLabel, margin: defaultMargin };
  }
  // Tilted: the width whose vertical projection fits the room below the axis.
  const rad = (Math.abs(rotate) * Math.PI) / 180;
  const width = Math.max(40, (TILTED_LABEL_ROOM - Math.cos(rad) * fontSize) / Math.sin(rad));
  return { axisLabel: cut(width), margin: calcBottomMargin(rotate, labels, defaultMargin, fontSize, width) };
}

/**
 * The unit a value axis prints with its numbers: the prefix and suffix every
 * measure on it shares (" %", "€ ") — an axis of changes read "-6 … 0" with
 * no sign it was in %. Mixed units: none, the numbers alone.
 * @param {object} formats  the widget's `_measureFormats`, by label
 * @returns {{ prefix: string, suffix: string }|null}
 */
export function axisUnitOf(formats) {
  const list = Object.values(formats || {});
  if (!list.length) return null;
  const prefix = list[0]?.prefix || '';
  const suffix = list[0]?.suffix || '';
  if (!prefix && !suffix) return null;
  return list.every((f) => (f?.prefix || '') === prefix && (f?.suffix || '') === suffix) ? { prefix, suffix } : null;
}
