#!/usr/bin/env node
// Snapshot Solana pools by age band via CoinGecko onchain megafilter (Analyst).
//
// Why age bands: megafilter accepts pool_created_hour_min/max, so one run can
// sample pools that are ~1 day, ~7 days and ~30 days old *today* and record
// their current reserve. That is a cross-sectional survival proxy (see
// analyze.mjs / README for the honest limits). Re-running this script over
// days appends new observations of the same pools, which turns the dataset
// longitudinal: a pool first seen fresh can be followed at day 7 and day 30.
//
// Usage:
//   node snapshot.mjs                  # default bands, spread pages
//   node snapshot.mjs --pages 1,2,3    # custom page sample per band
//   node snapshot.mjs --bands d7,d30   # subset of bands
// Output: appends to data/snapshots.jsonl (deduped per pool per UTC hour,
// so re-running within the hour is idempotent; later runs add new rows).
//
// Verified live 2026-12-11: 20 pools/page; sort=pool_created_at_desc works,
// sort=pool_created_at_asc is rejected (400, not in allowed list);
// reserve_in_usd_asc works and surfaces $0-reserve pools, i.e. dead pools
// are still indexed and appear in results (denominator is not survivors-only,
// though delisted pools can still be missing — see README caveats).

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./packages/core/src/env.mjs";

loadEnv(); // ./.env, then ./.env (repo root). Key is never printed.

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "data", "snapshots.jsonl");
const BASE = "https://pro-api.coingecko.com/api/v3";

// Age bands in hours. A 24h-wide window starting exactly at the horizon
// (e.g. 168–192h) means "created 7–8 days ago, reserve measured now".
export const BANDS = {
  fresh: { minH: 0, maxH: 1, label: "fresh (<1h)" },
  d1: { minH: 24, maxH: 48, label: "day 1 (24–48h)" },
  d7: { minH: 168, maxH: 192, label: "day 7 (168–192h)" },
  d30: { minH: 720, maxH: 744, label: "day 30 (720–744h)" },
};

// Spread pages instead of 1..N: page 1 of a band is only the newest minutes
// of that creation window (Solana creates thousands of pools/hour), so a
// spread sample covers more of the window's hours. 20 pools per page.
const DEFAULT_PAGES = [1, 2, 3, 5, 8, 13, 21, 34];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function megafilterPage({ band, page }) {
  const q = new URLSearchParams({
    networks: "solana",
    sort: "pool_created_at_desc",
    page: String(page),
    pool_created_hour_min: String(band.minH),
    pool_created_hour_max: String(band.maxH),
    include: "base_token,dex",
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}/onchain/pools/megafilter?${q}`, {
      headers: { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY },
    });
    if (res.status === 429 && attempt < 2) {
      const wait = 5000 * (attempt + 1);
      console.error(`  429 rate-limited, retrying in ${wait / 1000}s…`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`CoinGecko ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()).data ?? [];
  }
  throw new Error("CoinGecko 429 after retries");
}

const stripNet = (id) => (id ? id.replace(/^solana_/, "") : null);

function toRecord(pool, bandName, page, ts) {
  const a = pool.attributes ?? {};
  const created = a.pool_created_at ?? null;
  return {
    ts,
    pool: a.address ?? stripNet(pool.id),
    base_token: stripNet(pool.relationships?.base_token?.data?.id),
    dex: pool.relationships?.dex?.data?.id ?? "unknown",
    created_at: created,
    age_hours: created ? Math.round(((Date.parse(ts) - Date.parse(created)) / 36e5) * 100) / 100 : null,
    reserve_usd: a.reserve_in_usd != null ? Number(a.reserve_in_usd) : null,
    volume_h24_usd: a.volume_usd?.h24 != null ? Number(a.volume_usd.h24) : null,
    tx_h24: a.transactions?.h24 ? (a.transactions.h24.buys ?? 0) + (a.transactions.h24.sells ?? 0) : null,
    name: a.name ?? null,
    band: bandName,
    page,
    sort: "pool_created_at_desc",
  };
}

function existingKeys() {
  const keys = new Set();
  if (!existsSync(OUT)) return keys;
  for (const line of readFileSync(OUT, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      keys.add(`${r.pool}|${r.ts.slice(0, 13)}`); // pool + UTC hour bucket
    } catch { /* skip malformed line */ }
  }
  return keys;
}

async function main() {
  if (!process.env.COINGECKO_API_KEY) {
    console.error("COINGECKO_API_KEY not set (copy .env.example to .env; megafilter needs Analyst plan).");
    process.exit(1);
  }
  const pages = arg("pages", DEFAULT_PAGES.join(",")).split(",").map(Number).filter((n) => n > 0);
  const bandNames = arg("bands", Object.keys(BANDS).join(",")).split(",").filter((b) => BANDS[b]);
  mkdirSync(dirname(OUT), { recursive: true });
  const seen = existingKeys();
  const ts = new Date().toISOString();
  let added = 0, dupes = 0, fetched = 0;

  for (const bandName of bandNames) {
    for (const page of pages) {
      const pools = await megafilterPage({ band: BANDS[bandName], page });
      fetched += pools.length;
      const lines = [];
      for (const pool of pools) {
        const rec = toRecord(pool, bandName, page, ts);
        const key = `${rec.pool}|${ts.slice(0, 13)}`;
        if (seen.has(key)) { dupes++; continue; }
        seen.add(key);
        lines.push(JSON.stringify(rec));
        added++;
      }
      if (lines.length) appendFileSync(OUT, lines.join("\n") + "\n");
      console.log(`${bandName} page ${page}: ${pools.length} pools (${lines.length} new)`);
      await new Promise((r) => setTimeout(r, 300)); // gentle pacing
    }
  }
  console.log(`\nSnapshot ${ts}: fetched ${fetched}, appended ${added}, deduped ${dupes} -> data/snapshots.jsonl`);
  console.log("Data by CoinGecko API.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
