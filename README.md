# Launchpad Survival Study — Solana (Long Tail · Analytics, Data & Media)


**Live demo:** https://launchpad-survival-production.up.railway.app

**Question:** of Solana pools born on launchpads, how many still hold real
liquidity (≥ $1,000 reserve) after 1, 7 and 30 days — and does it differ by
launchpad (pump.fun vs Meteora DBC vs Raydium LaunchLab vs …)?

**Answer so far:** see the dashboard (`index.html`) and `data/summary.json`.
Headline numbers from the first live snapshot are in *First live sample* below.

## Run

Zero dependencies, Node ≥ 18.

```bash
cp .env.example .env        # fill in your CoinGecko Analyst key
node snapshot.mjs           # fetch age-band samples -> data/snapshots.jsonl (append, deduped)
node analyze.mjs            # -> table + data/summary.json (+ summary.embed.js)
# open index.html (works from file://, or serve the folder statically)
```

Useful flags: `node snapshot.mjs --bands d7,d30 --pages 1,2,3,5`.
Re-running `snapshot.mjs` on later days appends new observations of the same
pools (dedupe is per pool per UTC hour), turning the dataset longitudinal.

## How CoinGecko API is used

One endpoint does the heavy lifting — the Analyst-exclusive pool megafilter:

```
GET https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter
    ?networks=solana&sort=pool_created_at_desc&page=N
    &pool_created_hour_min=H1&pool_created_hour_max=H2
    &include=base_token,dex
Header: x-cg-pro-api-key: <key>
```

- `pool_created_hour_min/max` is the key trick: it samples pools by **age**
  (fresh <1h, 24–48h, 168–192h, 720–744h) in a single run, so day-7 and
  day-30 survival can be estimated today instead of waiting a month.
- Per pool we store `attributes.pool_created_at`, `attributes.reserve_in_usd`,
  `attributes.name`, `relationships.dex.data.id` (the launchpad/AMM) and the
  base-token address, in `data/snapshots.jsonl`.
- 20 pools/page; pages are sampled spread out (`1,2,3,5,8,13,21,34`) because
  page 1 of a band is only the newest minutes of that creation window.
- Verified live 2026-12-11: `sort=pool_created_at_asc` is rejected (400);
  `sort=reserve_in_usd_asc` works and returns $0-reserve pools, i.e. dead
  pools are still indexed. Attribution: **Data by CoinGecko API** (dashboard
  footer + `summary.json`).

## How Solana is used

The study is entirely about Solana market structure: launchpad-born pools
(pump.fun, Meteora DBC, Raydium LaunchLab, bags.fm, …), their graduation /
migration to AMMs (PumpSwap, Raydium, Orca, Meteora DAMM), and how fast
liquidity dies after launch. All sampled pools are Solana pools
(`networks=solana`); pool and base-token addresses are stored so any row can
be checked on-chain / on an explorer.

## Methodology & limitations (honest version)

- **Cross-sectional proxy, not a longitudinal cohort.** Each band is a
  different set of pools created in a different 24h window, sampled today.
  "Survival at day 7" = share of sampled 7–8-day-old pools still holding
  ≥ $1,000 reserve. The same tokens are not followed over time — yet:
  repeated daily snapshots accumulate exactly that longitudinal panel
  (`survival.mjs` computes the cohort table once panels exist).
- **Denominator = pools the API returns** for the window. $0-reserve pools
  do appear, but delisted / never-indexed pools are missing, so survival
  percentages are an **upper bound**.
- **Page-spread sample, not a census.** Solana creates thousands of pools
  per hour; 8 pages × 20 = up to 160 pools per band, covering slices of the
  creation window (exact `created_range` per band is in `summary.json`).
  Wilson 95% intervals are reported everywhere; small-n launchpads are noisy.
- **DEX ≠ birthplace at day 30.** Graduated tokens migrate (e.g. pump.fun →
  PumpSwap), so older bands increasingly count survivors under AMMs. Rows are
  labelled launchpad vs AMM for this reason.
- Reserve is a point-in-time snapshot; a pool can dip below $1,000 and
  recover. ≥ $100 share and median reserve are reported alongside.

## First live sample

Snapshot 2026-12-11 14:08 UTC: 620 pools fetched over 32 megafilter calls,
613 unique pools stored (7 deduped). Data by CoinGecko API.

| Band | n | ≥ $1k reserve | ≥ $5k reserve | Median reserve | Creation slice sampled |
|---|---:|---:|---:|---:|---|
| Fresh (<1h) | 153 | 56.9% | 9.2% | $1,268 | 2026-12-11 13:54–14:09 UTC |
| Day 1 | 160 | 60.6% | 2.5% | $1,267 | 2026-12-10 14:01–14:10 UTC |
| Day 7 | 160 | 50.0% | 1.3% | $906 | 2026-12-04 13:52–14:12 UTC |
| Day 30 | 140 | 55.0% | 7.9% | $1,276 | 2026-11-10 19:29 – 11-11 14:05 UTC (window exhausted before page 34) |

Reading this honestly: the ≥ $1k line barely moves with age because pump.fun
reserve clusters near a ~$1.3k bonding-curve floor at every age and because
dead pools drop out of the index (the day-30 24h window returns <660 pools
total, vs thousands of fresh pools per hour). The stricter ≥ $5k line tells
the sharper story: ~9% of fresh pools, collapsing to ~1–3% by day 1–7, with
day-30's 7.9% reflecting survivor/migration selection (73 of 140 day-30 pools
already live on PumpSwap, median reserve $0.14; the 47 still on pump.fun show
93.6% ≥ $1k — the floor artifact). Per-launchpad breakdowns with Wilson CIs
are in `data/summary.json` and the dashboard. Daily re-snapshots will replace
this cross-sectional read with a true longitudinal panel.

## Files

| File | What |
|---|---|
| `snapshot.mjs` | Megafilter age-band fetcher → `data/snapshots.jsonl` |
| `analyze.mjs` | Survival stats (Wilson CI) → `data/summary.json` |
| `index.html` | Static dashboard over `summary.json` (embedded fallback) |
| `survival.mjs` | Longitudinal cohort table (for repeated-snapshot panels) |
| `.env.example` | Key template — no real key, ever |

## Screenshots

![Survival dashboard](screenshots/01-dashboard.png)

![By launchpad / DEX](screenshots/02-by-launchpad.png)
