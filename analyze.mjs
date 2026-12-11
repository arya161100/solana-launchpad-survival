#!/usr/bin/env node
// Survival analysis over data/snapshots.jsonl -> table + data/summary.json
// (+ data/summary.embed.js so index.html also works from file://).
//
// Methodology (honest version):
// - Cross-sectional proxy, NOT a longitudinal cohort study. Each band is a
//   different set of pools created in a different 24h window (fresh / 1d /
//   7d / 30d ago), sampled today via megafilter age filters. "Survival at
//   day 7" = share of sampled day-7-band pools whose reserve is still
//   >= $1,000 at snapshot time. It does not follow the same tokens over time.
// - Denominator = pools the megafilter returns for that window. Dead pools
//   with $0 reserve do appear in results (verified), but pools delisted /
//   never indexed are missing, so survival is an upper bound.
// - Page-spread sampling covers slices of each creation window, not a census
//   (thousands of Solana pools/hour; 20/page). Slice ranges are reported.
// - dex id = where the pool lives now. pump-fun / meteora-dbc /
//   raydium-launchlab / bags-fm are launchpads; pumpswap / raydium / orca /
//   meteora-damm-v2 are AMMs that graduated tokens migrate to, so a token
//   born on pump.fun may be counted under pumpswap at day 30.
// - Re-running snapshot.mjs daily makes this longitudinal: pools first seen
//   fresh get re-observed at later ages (see `longitudinal` in summary).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const IN = join(HERE, "data", "snapshots.jsonl");
const ALIVE_USD = 1000;   // "still has real liquidity"
const WEAK_USD = 100;     // secondary threshold
const LAUNCHPADS = new Set(["pump-fun", "meteora-dbc", "raydium-launchlab", "bags-fm", "stonkfun", "moonshot", "boop-fun"]);
const BAND_ORDER = ["fresh", "d1", "d7", "d30"];
const BAND_LABEL = { fresh: "Fresh (<1h)", d1: "Day 1", d7: "Day 7", d30: "Day 30" };

const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
// Wilson 95% interval for a proportion — honest uncertainty for small n.
function wilson(k, n) {
  if (!n) return [null, null];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return [round(Math.max(0, c - m) * 100), round(Math.min(1, c + m) * 100)];
}

function stats(records) {
  const reserves = records.map((r) => r.reserve_usd ?? 0);
  const alive = reserves.filter((v) => v >= ALIVE_USD).length;
  const weak = reserves.filter((v) => v >= WEAK_USD).length;
  const [lo, hi] = wilson(alive, records.length);
  return {
    n: records.length,
    alive_ge_1000: alive,
    survival_pct: records.length ? round((alive / records.length) * 100) : null,
    survival_ci95: [lo, hi],
    ge_100_pct: records.length ? round((weak / records.length) * 100) : null,
    // >= $5k "thriving": bonding-curve pools cluster near a ~$1.3k reserve
    // floor (virtual reserve), so $1k alone overstates pump.fun survival.
    ge_5000_pct: records.length ? round((reserves.filter((v) => v >= 5000).length / records.length) * 100) : null,
    active_h24_pct: (() => { const k = records.filter((r) => r.volume_h24_usd != null);
      return k.length ? round((k.filter((r) => r.volume_h24_usd > 0).length / k.length) * 100) : null; })(),
    zero_reserve_pct: records.length ? round((reserves.filter((v) => v <= 0).length / records.length) * 100) : null,
    median_reserve_usd: round(median(reserves), 2),
  };
}

function main() {
  if (!existsSync(IN)) { console.error("No data/snapshots.jsonl — run: node snapshot.mjs"); process.exit(1); }
  const all = readFileSync(IN, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  // Latest observation per (pool, band): repeated runs refresh a band row
  // instead of double-counting the same pool inside one band.
  const latest = new Map();
  for (const r of all) {
    const k = `${r.pool}|${r.band}`;
    if (!latest.has(k) || r.ts > latest.get(k).ts) latest.set(k, r);
  }
  const records = [...latest.values()];

  const bands = {};
  for (const band of BAND_ORDER) {
    const rs = records.filter((r) => r.band === band);
    if (!rs.length) continue;
    const created = rs.map((r) => r.created_at).filter(Boolean).sort();
    const byDex = {};
    for (const dex of [...new Set(rs.map((r) => r.dex))].sort()) {
      byDex[dex] = { category: LAUNCHPADS.has(dex) ? "launchpad" : "amm", ...stats(rs.filter((r) => r.dex === dex)) };
    }
    bands[band] = {
      label: BAND_LABEL[band],
      ...stats(rs),
      created_range: [created[0] ?? null, created.at(-1) ?? null],
      pages_sampled: [...new Set(rs.map((r) => r.page))].sort((a, b) => a - b),
      by_dex: byDex,
    };
  }

  // Longitudinal readiness: pools observed at >1 distinct snapshot hour.
  const obsPerPool = new Map();
  for (const r of all) {
    if (!obsPerPool.has(r.pool)) obsPerPool.set(r.pool, new Set());
    obsPerPool.get(r.pool).add(r.ts.slice(0, 13));
  }
  const multiObs = [...obsPerPool.values()].filter((s) => s.size > 1).length;

  const summary = {
    generated_at: new Date().toISOString(),
    attribution: "Data by CoinGecko API",
    alive_threshold_usd: ALIVE_USD,
    methodology: "Cross-sectional age-band proxy: pools created 24–48h / 168–192h / 720–744h ago sampled today via CoinGecko megafilter pool_created_hour filters; survival = share still holding >= $1,000 reserve. Different pools per band (not the same cohort followed over time); denominator is pools returned by the API (delisted pools missing => upper bound). Repeated snapshots make it longitudinal.",
    sample: {
      records_total: all.length,
      records_latest_per_pool_band: records.length,
      unique_pools: obsPerPool.size,
      snapshot_ts_range: [all.map((r) => r.ts).sort()[0], all.map((r) => r.ts).sort().at(-1)],
    },
    bands,
    longitudinal: { pools_with_multiple_observations: multiObs },
    caveats: [
      "Cross-sectional age bands, not the same cohort followed over time.",
      "Denominator = pools returned by megafilter; delisted pools are missing, so survival is an upper bound. The day-30 window is exhausted before page 34 while fresh pools number thousands/hour — pool-count decay is itself a survival signal.",
      "pump.fun reserve clusters near ~$1.3k at every age (bonding-curve virtual-reserve floor), so >=$1k overstates its survival; >=$5k (ge_5000_pct) is the stricter read.",
      "DEX is where the pool lives now; graduated tokens migrate launchpad -> AMM (e.g. pump.fun -> pumpswap).",
    ],
  };

  writeFileSync(join(HERE, "data", "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  writeFileSync(join(HERE, "data", "summary.embed.js"), `window.SUMMARY = ${JSON.stringify(summary)};\n`);

  console.log(`Survival by age band (reserve >= $${ALIVE_USD}) — cross-sectional proxy, Data by CoinGecko API`);
  console.table(BAND_ORDER.filter((b) => bands[b]).map((b) => ({
    band: bands[b].label, n: bands[b].n, alive: bands[b].alive_ge_1000,
    "survival %": bands[b].survival_pct, "CI95": bands[b].survival_ci95.join("–"),
    ">= $100 %": bands[b].ge_100_pct, "median $": bands[b].median_reserve_usd,
  })));
  for (const b of BAND_ORDER.filter((x) => bands[x])) {
    console.log(`\n${bands[b].label} by dex/launchpad (n>=10 shown; full data in summary.json):`);
    console.table(Object.entries(bands[b].by_dex).filter(([, v]) => v.n >= 10).map(([dex, v]) => ({
      dex, type: v.category, n: v.n, "survival %": v.survival_pct, "CI95": v.survival_ci95.join("–"), "median $": v.median_reserve_usd,
    })));
  }
  console.log(`\nWrote data/summary.json (${records.length} pool-band records, ${obsPerPool.size} unique pools).`);
}

main();
