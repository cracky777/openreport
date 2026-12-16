// Saving the model editor sent its whole copy of the model, and the server
// stores what it is sent: whatever was saved meanwhile from elsewhere — a
// measure the AI studio wrote, a synonym Let's Talk remembered, another tab —
// was erased. The editor now keeps the model as it loaded it (`base`), reads
// the saved one (`theirs`) just before saving, and writes onto it only what
// the author changed on screen (`mine`): a three-way merge, field by field
// and attribute by attribute, so their synonyms survive the author's new
// label on the same measure.
//
// On a conflict — the same attribute changed on both sides — the author on
// screen wins: they are the one pressing Save.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// One value: the author's when they changed it, the saved one otherwise.
export function mergeValue(base, mine, theirs) {
  return same(mine, base) ? theirs : mine;
}

function mergeField(base, mine, theirs) {
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(mine[k], base[k])) continue;
    if (k in mine) out[k] = mine[k];
    else delete out[k];
  }
  return out;
}

// Lists of named fields (dimensions, measures), in the author's order, with
// what was added elsewhere after them.
export function mergeFields(base = [], mine = [], theirs = []) {
  const byName = (list) => new Map(list.filter((f) => f && f.name).map((f) => [f.name, f]));
  const b = byName(base);
  const t = byName(theirs);
  const out = [];
  for (const f of mine) {
    if (!f || !f.name) { out.push(f); continue; }
    const was = b.get(f.name);
    const now = t.get(f.name);
    if (!was) { out.push(now ? { ...now, ...f } : f); continue; }   // added on screen
    if (!now) { if (!same(f, was)) out.push(f); continue; }         // removed elsewhere, kept if edited here
    out.push(mergeField(was, f, now));
  }
  const kept = new Set(mine.filter((f) => f && f.name).map((f) => f.name));
  for (const f of theirs) {
    if (!f || !f.name || kept.has(f.name)) continue;
    if (b.has(f.name)) continue;                                     // removed on screen
    out.push(f);                                                     // added elsewhere
  }
  return out;
}

// The saved model's fields as the PUT /models/:id body names them.
export function mergeModelSave(base, mine, theirs) {
  const out = {};
  for (const k of Object.keys(mine)) {
    out[k] = (k === 'dimensions' || k === 'measures')
      ? mergeFields(base[k], mine[k], theirs[k])
      : mergeValue(base[k], mine[k], theirs[k]);
  }
  return out;
}

// GET /models/:id's model, in the PUT body's names.
export function savedModelFields(m) {
  return {
    name: m.name,
    description: m.description || '',
    domains: m.domains || [],
    selected_tables: m.selected_tables || [],
    table_positions: m.table_positions || {},
    dimensions: m.dimensions || [],
    measures: m.measures || [],
    joins: m.joins || [],
    rls: m.rls || {},
    column_types: m.column_types || {},
  };
}
