// How many values a slicer loads: all of them, up to the server's own row
// ceiling (MAX_ROWS in routes/models.js). At 1000, oldest first, a date
// slicer hid every recent day and a list hid what sorted last. The widget
// draws its list 200 at a time, so a long one costs memory, not rendering.
// The saved report keeps only the first 1000 (useSaveAndDirtyTracking) and
// marks the cut, so a reopened editor fetches the rest.
export const SLICER_VALUE_LIMIT = 1_000_000;
