// Makes the copies of combined models again when their refresh choice says so
// (models.copy_refresh: hourly, daily, weekly; manual never). One pass every
// few minutes, one copy at a time: a slow source never piles up builds.
const db = require('../db');
const sourceCopies = require('./sourceCopies');
const { isFileSource, isCombined, sourcePlan } = require('./modelSources');

const TICK_MS = 5 * 60e3;
let timer = null;
let running = false;

async function refreshDue(now = Date.now()) {
  if (running) return 0;
  running = true;
  let made = 0;
  try {
    const models = db.prepare(`
      SELECT DISTINCT m.* FROM models m JOIN model_source_copies c ON c.model_id = m.id
      WHERE m.copy_refresh <> 'manual'
    `).all();
    for (const model of models) {
      if (!isCombined(model)) continue;
      for (const p of sourcePlan(model)) {
        if (isFileSource(p.source) || !p.tables.length) continue;
        const copy = sourceCopies.copyRow(model.id, p.source.id);
        if (!copy || !sourceCopies.isDue(copy, model.copy_refresh, now)) continue;
        try {
          await sourceCopies.buildCopy(model.id, p.source, p.tables, { force: true });
          made++;
        } catch (err) {
          console.warn(`[copies] ${model.name} / ${p.source.name}: ${err.message}`);
        }
      }
    }
  } finally {
    running = false;
  }
  return made;
}

function start() {
  if (timer) return;
  sourceCopies.sweepOrphans().catch((err) => console.warn('[copies] sweep:', err.message));
  timer = setInterval(() => { refreshDue().catch((err) => console.warn('[copies] refresh:', err.message)); }, TICK_MS);
  timer.unref?.();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { refreshDue, start, stop };
