// EchoTape API core — shared by the long-lived Node server (server.mjs) and
// the Vercel serverless function (api/[...path].js). Zero dependencies.
//
// Who provides what, honestly:
//   CoinGecko onchain API (Analyst) — everything the census stands on:
//     megafilter pool aggregates (the only place buys/sells/buyers/sellers/
//     unique_traders per pool exist in one query), trade-level tape with
//     cursor pagination and 7d lookback, single-pool and token-pool reads.
//   Solana — the chain being counted; every wallet and transaction we
//     print links to Solscan so a reader can check the receipts on-chain.
//   lib.mjs — repetition, round-trip share, clips, tiers. EchoTape's own
//     calculation, not a CoinGecko field, labelled that way in the UI.
//
// No raw proxy: the browser can ask for a census, one pool, or one token's
// pools — nothing else. COINGECKO_API_KEY lives in the server environment
// only. A 429 from CoinGecko is a hard stop, surfaced as-is, never retried
// in a loop.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parsePool, parseTrade, analyzeTape, summarizeCensus, selectForensics,
  findSameTokenContrast, isFlagged, isSolanaAddress, DEFAULT_THRESHOLD,
} from "./lib.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const CG_BASE = "https://pro-api.coingecko.com/api/v3";
const INCLUDE = "include=dex,base_token,quote_token";
const CENSUS_PAGES = 10;        // 10 x 20 = top 200 pools by 24h volume
const BAND_PAGES = 3;           // 60 calm-band pools, the calibration strip
const CENSUS_TTL_MS = 8 * 60_000;
const TAPE_TTL_MS = 5 * 60_000;
const MAX_IN_FLIGHT = 4;        // polite parallelism; ~29 cold calls total

// The universe, stated exactly as queried. The reserve cap is what makes
// this the LONG TAIL (major SOL/USDC venues live above $1M reserve); the
// floor keeps dust out. It is a deliberate, declared bias — see README.
export const UNIVERSE = {
  network: "solana", sort: "h24_volume_usd_desc",
  reserveMinUsd: 5_000, reserveMaxUsd: 1_000_000,
  census: { vol24MinUsd: 50_000, pages: CENSUS_PAGES, label: "top 200 pools by 24h volume, reported reserve $5k–$1M" },
  band: { vol24MinUsd: 50_000, vol24MaxUsd: 300_000, pages: BAND_PAGES, label: "calm band: $50k–$300k 24h volume, same reserve window" },
};

for (const p of [join(ROOT, ".env"), join(ROOT, "..", ".env")]) {
  try { process.loadEnvFile(p); } catch { /* no .env there — fine */ }
}
const apiKey = () => process.env.COINGECKO_API_KEY?.trim() || null;
export const hasApiKey = () => Boolean(apiKey());

// ---------- CoinGecko, bounded and counted ----------
let upstreamCalls = 0;
let inFlight = 0;
const waiters = [];
async function slot() { if (inFlight >= MAX_IN_FLIGHT) await new Promise((r) => waiters.push(r)); inFlight++; }
function release() { inFlight--; waiters.shift()?.(); }

async function cgJson(path, { allow404 = false } = {}) {
  const key = apiKey();
  if (!key) { const e = new Error("COINGECKO_API_KEY is not set on the server."); e.code = "NO_API_KEY"; throw e; }
  await slot();
  try {
    let res;
    for (let attempt = 0; ; attempt++) {           // socket drops only; HTTP answers are final
      try {
        upstreamCalls++;
        res = await fetch(CG_BASE + path, {
          headers: { "x-cg-pro-api-key": key, accept: "application/json" },
          signal: AbortSignal.timeout(25_000),
        });
        break;
      } catch (e) { if (attempt >= 2) throw e; await new Promise((r) => setTimeout(r, 500 * (attempt + 1))); }
    }
    if (res.status === 429) {
      const e = new Error("CoinGecko rate limit hit (HTTP 429). EchoTape stops calling rather than hammering — try again in a minute.");
      e.code = "RATE_LIMITED"; e.status = 429; throw e;
    }
    if (res.status === 404 && allow404) return null;
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) {
      const e = new Error(`CoinGecko API error (HTTP ${res.status}) for ${path.split("?")[0]}`);
      e.code = "UPSTREAM"; e.status = res.status; throw e;
    }
    return json;
  } finally { release(); }
}

const cache = new Map();
async function cached(key, ttl, build) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return { value: hit.value, cached: true, ageSeconds: Math.round((Date.now() - hit.at) / 1000) };
  const value = await build();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 400) cache.delete(cache.keys().next().value);
  return { value, cached: false, ageSeconds: 0 };
}

// ---------- Layer 1: the census ----------
const megafilter = (page, extra) =>
  `/onchain/pools/megafilter?page=${page}&networks=solana&sort=h24_volume_usd_desc` +
  `&reserve_in_usd_min=${UNIVERSE.reserveMinUsd}&reserve_in_usd_max=${UNIVERSE.reserveMaxUsd}${extra}&${INCLUDE}`;

async function fetchPages(pages, extra) {
  const jsons = await Promise.all(Array.from({ length: pages }, (_, i) => cgJson(megafilter(i + 1, extra))));
  const seen = new Set(); const pools = [];
  for (const j of jsons) for (const p of j.data ?? []) {
    const row = parsePool(p, j.included ?? []);
    if (row.address && !seen.has(row.address)) { seen.add(row.address); pools.push(row); }
  }
  return pools.sort((a, b) => b.vol24Usd - a.vol24Usd);
}

async function buildCensus() {
  const [pools, band] = await Promise.all([
    fetchPages(CENSUS_PAGES, `&h24_volume_usd_min=${UNIVERSE.census.vol24MinUsd}`),
    fetchPages(BAND_PAGES, `&h24_volume_usd_min=${UNIVERSE.band.vol24MinUsd}&h24_volume_usd_max=${UNIVERSE.band.vol24MaxUsd}`),
  ]);
  const selection = selectForensics(pools);
  const contrast = findSameTokenContrast(pools);
  return {
    fetchedAtUtc: new Date().toISOString(),
    upstreamCalls: CENSUS_PAGES + BAND_PAGES,
    universe: UNIVERSE,
    pools, band,
    summary: summarizeCensus(pools, DEFAULT_THRESHOLD),
    bandSummary: summarizeCensus(band, DEFAULT_THRESHOLD),
    // Rule-picked forensic subjects + one-click examples found in TODAY'S
    // census. Nothing here is a pinned address: a quiet day returns less.
    forensicSubjects: {
      flagged: selection.flagged.map((p) => p.address),
      controls: selection.controls.map((p) => p.address),
      rule: "12 largest pools with R ≥ 50, plus the 4 largest pools with R < 10 as controls. Picked by rule at census time, never by hand.",
    },
    examples: {
      flagged: selection.flagged[0]?.address ?? null,
      control: selection.controls[0]?.address ?? null,
      sameToken: contrast ? { hot: contrast.hot.address, calm: contrast.calm.address, token: contrast.hot.baseSymbol ?? contrast.hot.name } : null,
    },
  };
}

// ---------- Layer 2: one pool's tape ----------
// trading_period=7d so a pool whose machines stopped yesterday still reads;
// the sample window is always printed, so an old tape can never pose as now.
async function fetchTrades(address, pages) {
  const trades = []; let cursor = null; let calls = 0;
  for (let i = 0; i < pages; i++) {
    const j = await cgJson(`/onchain/networks/solana/pools/${address}/trades?trading_period=7d&per_page=300${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { allow404: true });
    calls++;
    if (!j) break;
    trades.push(...(j.data ?? []).map(parseTrade));
    cursor = j.meta?.next_cursor ?? null;
    if (!cursor || !(j.data ?? []).length) break;
  }
  return { trades, calls };
}

async function buildPool(address, { deep = false } = {}) {
  let calls = 0; // counted locally: a global delta would absorb concurrent tapes
  // A pool the census just counted needs no second aggregate read — that is
  // what keeps a cold page at ~29 CoinGecko calls (13 census + 16 tapes).
  // Deep drilldowns always re-read the pool, fee included.
  const counted = !deep && cache.get("census")?.value
    ? [...cache.get("census").value.pools, ...cache.get("census").value.band].find((p) => p.address === address)
    : null;
  let pool = counted ?? null;
  if (!pool) {
    calls++;
    const poolJson = await cgJson(`/onchain/networks/solana/pools/${address}?${INCLUDE}`, { allow404: true });
    if (!poolJson?.data) return null;
    pool = parsePool(poolJson.data, poolJson.included ?? []);
  }
  const { trades, calls: tapeCalls } = await fetchTrades(address, deep ? 4 : 1);
  calls += tapeCalls;
  const tape = analyzeTape(trades, { quoteMint: pool.quote, flagged: isFlagged(pool), trades24: pool.trades24 });
  let siblingPools = null;
  if (deep && pool.base) {
    // The same token elsewhere: is the crowd real and only this pool an echo?
    calls++;
    const j = await cgJson(`/onchain/networks/solana/tokens/${pool.base}/pools?${INCLUDE}`, { allow404: true }).catch(() => null);
    if (j?.data) siblingPools = j.data.map((p) => parsePool(p, j.included ?? []))
      .filter((p) => p.address !== address).sort((a, b) => b.vol24Usd - a.vol24Usd).slice(0, 6);
  }
  return {
    fetchedAtUtc: new Date().toISOString(), upstreamCalls: calls,
    pool, tape: { ...tape, wallets: tape.wallets.slice(0, deep ? 25 : 8) }, siblingPools, deep,
  };
}

async function buildToken(address) {
  const j = await cgJson(`/onchain/networks/solana/tokens/${address}/pools?${INCLUDE}`, { allow404: true });
  if (!j?.data?.length) return null;
  return {
    fetchedAtUtc: new Date().toISOString(), upstreamCalls: 1,
    token: address,
    pools: j.data.map((p) => parsePool(p, j.included ?? [])).sort((a, b) => b.vol24Usd - a.vol24Usd).slice(0, 12),
  };
}

// ---------- HTTP ----------
export function sendJson(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

// One census page-load is 1 census + up to 16 tape reads, so the bucket is
// sized for real reading (60/min) while still refusing to be a free proxy.
const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip) ?? { tokens: 60, at: now };
  b.tokens = Math.min(60, b.tokens + ((now - b.at) / 60_000) * 60);
  b.at = now;
  if (b.tokens < 1) { buckets.set(ip, b); return true; }
  b.tokens -= 1; buckets.set(ip, b); return false;
}

export async function handleApi(req, res, url) {
  const path = url.pathname;
  if (!path.startsWith("/api/")) return false;
  if (req.method !== "GET") { sendJson(res, 405, { error: "GET only" }); return true; }
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "?";
  if (path !== "/api/health" && rateLimited(ip)) {
    sendJson(res, 429, { error: "Too many requests — wait a minute and try again." }); return true;
  }
  if (path === "/api/health") { sendJson(res, 200, { ok: true, hasApiKey: hasApiKey(), mode: hasApiKey() ? "live" : "no-key" }); return true; }
  if (!["/api/census", "/api/pool", "/api/token"].includes(path)) { sendJson(res, 404, { error: "Unknown API route." }); return true; }
  if (!hasApiKey()) {
    sendJson(res, 503, { error: "Server has no COINGECKO_API_KEY configured. Add it to .env (see .env.example). EchoTape shows live numbers only, so there is no fake demo to fall back to.", code: "NO_API_KEY" });
    return true;
  }
  if (path === "/api/census") {
    const { value, cached: hit, ageSeconds } = await cached("census", CENSUS_TTL_MS, buildCensus);
    sendJson(res, 200, { ...value, cache: { hit, ageSeconds, ttlSeconds: CENSUS_TTL_MS / 1000 } });
    return true;
  }
  const address = url.searchParams.get("address")?.trim() ?? "";
  if (!isSolanaAddress(address)) {
    sendJson(res, 400, { error: "That does not look like a Solana address (32–44 characters, no 0, O, I or l)." });
    return true;
  }
  if (path === "/api/pool") {
    const deep = url.searchParams.get("deep") === "1";
    const { value, cached: hit, ageSeconds } = await cached(`pool:${address}:${deep ? "deep" : "tape"}`, TAPE_TTL_MS, () => buildPool(address, { deep }));
    if (!value) { sendJson(res, 404, { error: "CoinGecko has no Solana pool at that address. If it is a token mint, use the token lookup." }); return true; }
    sendJson(res, 200, { ...value, cache: { hit, ageSeconds } });
    return true;
  }
  const { value, cached: hit, ageSeconds } = await cached(`token:${address}`, TAPE_TTL_MS, () => buildToken(address));
  if (!value) { sendJson(res, 404, { error: "CoinGecko lists no Solana pools for that token." }); return true; }
  sendJson(res, 200, { ...value, cache: { hit, ageSeconds } });
  return true;
}

export async function handleApiSafely(req, res, url) {
  try { return await handleApi(req, res, url); }
  catch (e) {
    if (!url.pathname.startsWith("/api/")) return false;
    sendJson(res, e.status === 429 ? 429 : 502, { error: e.message ?? "Upstream error", code: e.code ?? null });
    return true;
  }
}
