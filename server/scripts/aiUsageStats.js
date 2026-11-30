// What the assistants cost per request, from ai_usage (utils/ai/meter.js) — to price
// an offer with the AI included. `cd server && node scripts/aiUsageStats.js [days]`
// (Docker: `docker compose exec app node server/scripts/aiUsageStats.js 30`).
//
// Dollars from the provider's prices, per MILLION tokens, given in the environment
// (never written here: they change, and differ per model):
//   AI_PRICE_IN=… AI_PRICE_OUT=… AI_PRICE_CACHE_READ=… AI_PRICE_CACHE_WRITE=…
// Without them, tokens only. The Claude subscription reports its own cost (cost_usd).
const db = require('../db');

const days = Math.max(1, Number(process.argv[2]) || 30);
const since = new Date(Date.now() - days * 864e5).toISOString();
const rows = db.prepare('SELECT * FROM ai_usage WHERE ts >= ? ORDER BY ts').all(since);
if (!rows.length) {
  console.log(`No assistant request in the last ${days} days.`);
  process.exit(0);
}

const price = ['IN', 'OUT', 'CACHE_READ', 'CACHE_WRITE'].map((k) => Number(process.env[`AI_PRICE_${k}`]));
const priced = price.every(Number.isFinite);
const dollars = (r) => {
  if (priced) return (r.input_tokens * price[0] + r.output_tokens * price[1] + r.cache_read_tokens * price[2] + r.cache_write_tokens * price[3]) / 1e6;
  return r.cost_usd;
};
const pct = (list, p) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const usd = (n) => (n == null ? '-' : `$${n.toFixed(4)}`);

const line = (label, list) => {
  const tokens = list.map((r) => r.input_tokens + r.cache_read_tokens + r.cache_write_tokens + r.output_tokens).sort((a, b) => a - b);
  const costs = list.map(dollars).filter((c) => c != null).sort((a, b) => a - b);
  const sum = costs.reduce((a, b) => a + b, 0);
  const calls = list.reduce((a, r) => a + r.calls, 0) / list.length;
  console.log(`${label.padEnd(10)} ${String(list.length).padStart(6)} req  ${calls.toFixed(1).padStart(5)} calls/req  tokens p50 ${k(pct(tokens, 0.5)).padStart(7)} p90 ${k(pct(tokens, 0.9)).padStart(7)}`
    + (costs.length ? `  cost avg ${usd(sum / costs.length)} p90 ${usd(pct(costs, 0.9))} total ${usd(sum)}` : ''));
};

console.log(`Last ${days} days — ${rows.length} requests, ${rows.filter((r) => !r.ok).length} failed (their tokens counted)`);
console.log(priced ? 'Cost from AI_PRICE_*.' : 'No AI_PRICE_* set: cost shown only where the provider reported it.');
const by = (keyOf) => rows.reduce((m, r) => m.set(keyOf(r), [...(m.get(keyOf(r)) || []), r]), new Map());
console.log('\nBy assistant');
for (const [a, list] of [...by((r) => r.assistant)].sort((x, y) => y[1].length - x[1].length)) line(a, list);
line('ALL', rows);
console.log('\nBy provider · model');
for (const [m, list] of by((r) => `${r.provider} · ${r.model || '?'}`)) line(m.slice(0, 40), list);

// What a credit plan has to cover: the heaviest organizations / users of the period.
const heavy = [...by((r) => r.organization_id || `user ${r.user_id}`)]
  .map(([who, list]) => {
    const costs = list.map(dollars).filter((c) => c != null);
    return { who, n: list.length, cost: costs.length ? costs.reduce((a, c) => a + c, 0) : null };
  })
  .sort((a, b) => b.n - a.n).slice(0, 10);
console.log('\nHeaviest accounts (requests, cost)');
for (const h of heavy) console.log(`  ${h.who.slice(0, 40).padEnd(40)} ${String(h.n).padStart(6)}  ${usd(h.cost)}`);
