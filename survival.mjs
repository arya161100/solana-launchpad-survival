#!/usr/bin/env node
// Launchpad survival study (Analytics track prototype pipeline).
// Question: of tokens launched on Solana launchpads, how many still have real
// liquidity after 7 and 30 days, by launchpad?
// Pipeline: megafilter pools by creation time (Analyst) -> snapshot liquidity
// per pool -> cohort survival table. Snapshots accumulate in data/*.json so
// the dashboard is a static site over cached aggregates (judges can rerun
// the pipeline from README with their own key).
// This stub computes the cohort table from snapshot records; the fetcher
// lands with the Analyst key (megafilter is an exclusive endpoint).

export function survivalTable(snapshots, { minLiquidityUsd = 1000 } = {}) {
  // snapshots: [{ launchpad, pool_created_at, liquidity_usd_at_day: {0,7,30} }]
  const byPad = new Map();
  for (const s of snapshots) {
    const row = byPad.get(s.launchpad) ?? { launchpad: s.launchpad, launched: 0, alive7: 0, alive30: 0, measured7: 0, measured30: 0 };
    row.launched += 1;
    if (s.liquidity_usd_at_day?.[7] != null) { row.measured7 += 1; if (s.liquidity_usd_at_day[7] >= minLiquidityUsd) row.alive7 += 1; }
    if (s.liquidity_usd_at_day?.[30] != null) { row.measured30 += 1; if (s.liquidity_usd_at_day[30] >= minLiquidityUsd) row.alive30 += 1; }
    byPad.set(s.launchpad, row);
  }
  return [...byPad.values()].map((r) => ({
    ...r,
    survival7_pct: r.measured7 ? round((r.alive7 / r.measured7) * 100, 1) : null,
    survival30_pct: r.measured30 ? round((r.alive30 / r.measured30) * 100, 1) : null,
  }));
}

function round(v, d = 1) { const f = 10 ** d; return Math.round(v * f) / f; }

if (import.meta.url === `file://${process.argv[1]}`) {
  // Fixture cohort — replaced by megafilter snapshots in live mode.
  const demo = survivalTable([
    { launchpad: "pump-fun", liquidity_usd_at_day: { 0: 4000, 7: 300, 30: 40 } },
    { launchpad: "pump-fun", liquidity_usd_at_day: { 0: 6000, 7: 5200, 30: 2100 } },
    { launchpad: "pump-fun", liquidity_usd_at_day: { 0: 3500, 7: 900, 30: null } },
    { launchpad: "raydium-launchlab", liquidity_usd_at_day: { 0: 9000, 7: 7600, 30: 5400 } },
    { launchpad: "raydium-launchlab", liquidity_usd_at_day: { 0: 7000, 7: 800, 30: 120 } },
  ]);
  console.table(demo);
  console.log("Fixture data. Data by Coingecko API (live mode).");
}
