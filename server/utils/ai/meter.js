/**
 * What one request to an assistant cost: every provider call it made — the
 * steps of its turn, the outside critique of a review, the retries — added up
 * and written as ONE row of `ai_usage`. Measured to price an offer with the AI
 * included, and later to hold an organization to its credits.
 *
 * The calls are deep in the engines (providers.chat, the SDK's result), the
 * request is in the route: an AsyncLocalStorage carries the tally between them
 * instead of threading it through every assistant. A call outside `measure`
 * (the provider test of the settings page) counts nothing.
 *
 * Kept a year and a month, unlike `usage_events` (30 days): a month of credits
 * must still be readable when the next one is billed.
 */
const { AsyncLocalStorage } = require('node:async_hooks');
// Loaded on first write: the providers require this module, their tests no database.
const db = () => require('../../db');

const RETENTION_DAYS = 400;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const tallies = new AsyncLocalStorage();
let lastPrune = 0;

const num = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

/** One provider call's usage ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd }), into the request's tally. */
function add(usage) {
  const t = tallies.getStore();
  if (!t || !usage) return;
  t.calls += 1;
  t.inputTokens += num(usage.inputTokens);
  t.outputTokens += num(usage.outputTokens);
  t.cacheReadTokens += num(usage.cacheReadTokens);
  t.cacheWriteTokens += num(usage.cacheWriteTokens);
  // Only the Claude SDK says what a turn cost; an HTTP provider gives tokens.
  if (Number.isFinite(usage.costUsd)) t.costUsd = (t.costUsd || 0) + usage.costUsd;
}

function prune(now) {
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;
  db().prepare('DELETE FROM ai_usage WHERE ts < ?').run(new Date(now - RETENTION_DAYS * 864e5).toISOString());
}

function write(ctx, t, ok, durationMs) {
  if (!t.calls) return;
  try {
    db().prepare(`INSERT INTO ai_usage
      (user_id, organization_id, model_id, report_id, assistant, source, provider, model,
       calls, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, images, cost_usd, duration_ms, ok)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.userId || null, ctx.organizationId || null, ctx.modelId || null, ctx.reportId || null,
        ctx.assistant, ctx.source || null, (ctx.config && ctx.config.provider) || null, (ctx.config && ctx.config.model) || null,
        t.calls, t.inputTokens, t.outputTokens, t.cacheReadTokens, t.cacheWriteTokens, ctx.images || 0,
        t.costUsd == null ? null : t.costUsd, Math.round(durationMs), ok ? 1 : 0);
    prune(Date.now());
  } catch (err) {
    // Counting must never take an answer down with it.
    console.warn(`[ai meter] record failed: ${err.message}`);
  }
}

/**
 * Runs `fn` (→ promise) with a fresh tally and writes it once done, failed
 * requests included: their tokens were spent too.
 * ctx = { assistant, config, source, userId, organizationId, modelId, reportId, images }
 */
function measure(ctx, fn) {
  const t = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null };
  const t0 = Date.now();
  return tallies.run(t, async () => {
    let ok = false;
    try {
      const out = await fn();
      ok = true;
      return out;
    } finally {
      write(ctx, t, ok, Date.now() - t0);
    }
  });
}

module.exports = { add, measure, RETENTION_DAYS };
