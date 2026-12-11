// EchoTape method library — pure functions, zero dependencies, unit-tested.
//
// Two layers, never mixed:
//   Layer 1 (census): 24h aggregates CoinGecko reports per pool
//     (buys/sells/buyers/sellers/unique_traders, volume, reserve).
//     Our flag stands on wallet repetition R, NOT on reserve, because a
//     reported reserve can lie; turnover is supporting colour only.
//   Layer 2 (forensics): the most recent trades of one pool, wallet by
//     wallet. A sample claims only its own time window — its round-trip
//     share is never extrapolated to the pool's 24h volume.
//
// Every score, flag and tier in this file is EchoTape's own calculation,
// not a CoinGecko field. Intent is not observable in market data, so
// nothing here ever returns a verdict of "wash trading": the words are
// machine repetition (layer 1) and echo tape (layer 2), defined below.

export const DEFAULT_THRESHOLD = 50;   // R >= 50; see methodology for calibration
export const ECHO_RT = 0.9;            // sample round-trip share for echo-confirmed
export const MACHINE_RT = 0.6;         // sample round-trip share for machine-heavy
export const CLIP_MIN_COUNT = 10;      // an exact quote-side amount seen >= 10x is a clip
export const MIN_SAMPLE_TRADES = 20;   // below this a sample is too thin to call
export const CONTROL_MAX_R = 10;       // controls: largest pools with R < 10

// Money-side mints we can name without asking anyone. Clip detection keys on
// the exact amount of the money side of a trade (SOL in, SOL out), because
// that is the number a bot template hard-codes.
export const MONEY_MINTS = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
};

export const isSolanaAddress = (s) =>
  typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());

const num = (v) => (v == null || v === "" ? null : Number(v));
const finite = (v) => (v != null && Number.isFinite(v) ? v : null);

// ---------- Layer 1: parsing + census metrics ----------

// One CoinGecko onchain pool object (megafilter / pool / token pools) ->
// the flat row the whole app speaks. `included` carries dex + token names.
export function parsePool(p, included = []) {
  const a = p?.attributes ?? {};
  const rel = p?.relationships ?? {};
  const inc = (id) => included.find((x) => x.id === id)?.attributes ?? null;
  const dexId = rel.dex?.data?.id ?? null;
  const baseId = rel.base_token?.data?.id ?? null;
  const quoteId = rel.quote_token?.data?.id ?? null;
  const strip = (id) => (id ? id.replace(/^solana_/, "") : null);
  const t = a.transactions?.h24 ?? {};
  const row = {
    address: a.address ?? strip(p?.id),
    name: a.name ?? "—",
    dex: dexId,
    dexName: inc(dexId)?.name ?? dexId ?? "unknown DEX",
    base: strip(baseId),
    quote: strip(quoteId),
    baseSymbol: inc(baseId)?.symbol ?? null,
    quoteSymbol: inc(quoteId)?.symbol ?? null,
    createdAt: a.pool_created_at ?? null,
    reserveUsd: finite(num(a.reserve_in_usd)),
    vol24Usd: finite(num(a.volume_usd?.h24)) ?? 0,
    fdvUsd: finite(num(a.fdv_usd)),
    priceChange24: finite(num(a.price_change_percentage?.h24)),
    poolFeePct: finite(num(a.pool_fee_percentage)),
    buys: t.buys ?? 0, sells: t.sells ?? 0,
    buyers: t.buyers ?? 0, sellers: t.sellers ?? 0,
    uniqueTraders: t.unique_traders ?? 0,
  };
  return { ...row, ...censusMetrics(row) };
}

// R = max(buys/buyers, sells/sellers). One-sided repetition is the sharp
// instrument: bots ride a crowd of launch buyers, so trades/unique_traders
// stays blunt while sells-per-seller explodes (spike, 2026-12-11: median
// sells/seller 8.0 in the top 200, max 647; the calm band topped out at 29.1).
export function censusMetrics(r) {
  const trades = (r.buys || 0) + (r.sells || 0);
  const buysPerBuyer = r.buyers > 0 ? r.buys / r.buyers : null;
  const sellsPerSeller = r.sellers > 0 ? r.sells / r.sellers : null;
  const sides = [buysPerBuyer, sellsPerSeller].filter((v) => v != null);
  return {
    trades24: trades,
    buysPerBuyer, sellsPerSeller,
    repetition: sides.length ? Math.max(...sides) : null,
    repetitionSide: !sides.length ? null
      : (sellsPerSeller ?? -1) >= (buysPerBuyer ?? -1) ? "sellers" : "buyers",
    turnover: r.reserveUsd > 0 ? r.vol24Usd / r.reserveUsd : null,
    symmetry: trades > 0 ? Math.abs(r.buys - r.sells) / trades : null,
    volPerTrader: r.uniqueTraders > 0 ? r.vol24Usd / r.uniqueTraders : null,
    tradesPerTrader: r.uniqueTraders > 0 ? trades / r.uniqueTraders : null,
  };
}

export const isFlagged = (pool, threshold = DEFAULT_THRESHOLD) =>
  pool.repetition != null && pool.repetition >= threshold;

export function median(values) {
  const s = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// The census headline, mechanically: how much sampled volume sits in pools
// whose average buyer or seller traded at least `threshold` times. This is
// deliberately NOT "X% of Solana volume is fake" — the universe is a stated
// sample and a flag is repetition, not a verdict.
export function summarizeCensus(pools, threshold = DEFAULT_THRESHOLD) {
  const totalVol = pools.reduce((s, p) => s + p.vol24Usd, 0);
  const flagged = pools.filter((p) => isFlagged(p, threshold));
  const flaggedVol = flagged.reduce((s, p) => s + p.vol24Usd, 0);
  return {
    threshold,
    poolCount: pools.length,
    totalVolUsd: totalVol,
    flaggedCount: flagged.length,
    flaggedVolUsd: flaggedVol,
    flaggedShare: totalVol > 0 ? flaggedVol / totalVol : null,
    medianRepetition: median(pools.map((p) => p.repetition)),
    medianSellsPerSeller: median(pools.map((p) => p.sellsPerSeller)),
    maxRepetition: pools.reduce((m, p) => Math.max(m, p.repetition ?? 0), 0) || null,
    uniqueTradersSum: pools.reduce((s, p) => s + p.uniqueTraders, 0),
  };
}

export function dexPanel(pools, threshold = DEFAULT_THRESHOLD) {
  const by = new Map();
  for (const p of pools) {
    const d = by.get(p.dexName) ?? { dex: p.dex, dexName: p.dexName, pools: 0, volUsd: 0, flagged: 0, flaggedVolUsd: 0 };
    d.pools++; d.volUsd += p.vol24Usd;
    if (isFlagged(p, threshold)) { d.flagged++; d.flaggedVolUsd += p.vol24Usd; }
    by.set(p.dexName, d);
  }
  return [...by.values()]
    .map((d) => ({ ...d, flaggedShare: d.volUsd > 0 ? d.flaggedVolUsd / d.volUsd : null }))
    .sort((a, b) => b.volUsd - a.volUsd);
}

// Forensic subjects are picked by rule, never by hand: the largest flagged
// pools (R >= 50, fixed, so the tape work does not churn when the reader
// drags the sensitivity slider) and the largest calm pools (R < 10) as
// controls. If a quiet day flags fewer pools, we say so by returning fewer.
export function selectForensics(pools, { flaggedN = 12, controlN = 4 } = {}) {
  const byVol = [...pools].sort((a, b) => b.vol24Usd - a.vol24Usd);
  return {
    flagged: byVol.filter((p) => isFlagged(p, DEFAULT_THRESHOLD)).slice(0, flaggedN),
    controls: byVol.filter((p) => p.repetition != null && p.repetition < CONTROL_MAX_R).slice(0, controlN),
  };
}

// A same-token contrast found in today's census: one token with a flagged
// pool AND a calm pool (the spike's MOONCAT/SOL vs MOONCAT/WBTC case).
// Returns null on days when the census holds no such pair — the UI then
// simply does not offer the example instead of pinning a dead address.
export function findSameTokenContrast(pools) {
  const byBase = new Map();
  for (const p of pools) {
    if (!p.base) continue;
    if (!byBase.has(p.base)) byBase.set(p.base, []);
    byBase.get(p.base).push(p);
  }
  let best = null;
  for (const list of byBase.values()) {
    const hot = list.filter((p) => isFlagged(p)).sort((a, b) => b.vol24Usd - a.vol24Usd)[0];
    const calm = list.filter((p) => p.repetition != null && p.repetition < CONTROL_MAX_R)
      .sort((a, b) => b.vol24Usd - a.vol24Usd)[0];
    if (hot && calm && (!best || hot.vol24Usd > best.hot.vol24Usd)) best = { hot, calm };
  }
  return best;
}

// ---------- Layer 2: the tape ----------

export function parseTrade(t) {
  const a = t?.attributes ?? {};
  return {
    ts: a.block_timestamp ?? null,
    tx: a.tx_hash ?? null,
    wallet: a.tx_from_address ?? null,
    kind: a.kind === "sell" ? "sell" : "buy",
    fromMint: a.from_token_address ?? null,
    toMint: a.to_token_address ?? null,
    fromAmount: a.from_token_amount != null ? String(a.from_token_amount) : null,
    toAmount: a.to_token_amount != null ? String(a.to_token_amount) : null,
    volUsd: finite(num(a.volume_in_usd)) ?? 0,
    anomalous: Boolean(a.is_anomalous),
  };
}

// Exact decimal string, normalised only for trailing zeros ("5.650000" and
// "5.65" are the same clip; "5.650001" is not). No rounding, ever — a clip
// is an amount a template repeats to the last lamport.
export function normalizeAmount(s) {
  if (s == null) return null;
  let v = String(s).trim();
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  if (v.includes(".")) v = v.replace(/0+$/, "").replace(/\.$/, "");
  v = v.replace(/^0+(?=\d)/, "");
  return v === "" || v === "0" ? null : v;
}

// The money side of a trade: SOL/USDC/USDT if either side is one, else the
// pool's quote mint when the caller knows it, else null (no clip claim).
export function moneySide(trade, quoteMint = null) {
  for (const [mint, amount] of [[trade.fromMint, trade.fromAmount], [trade.toMint, trade.toAmount]]) {
    if (mint && MONEY_MINTS[mint]) return { mint, symbol: MONEY_MINTS[mint], amount: normalizeAmount(amount) };
  }
  if (quoteMint) {
    if (trade.fromMint === quoteMint) return { mint: quoteMint, symbol: null, amount: normalizeAmount(trade.fromAmount) };
    if (trade.toMint === quoteMint) return { mint: quoteMint, symbol: null, amount: normalizeAmount(trade.toAmount) };
  }
  return null;
}

// Tier = EchoTape's own label for ONE sample window.
//   echo-confirmed  RT >= 90%  (spike: echoes 98.7–99.7%, nearest control
//                               74.4% — the gap is wide, and we print it)
//   machine-heavy   census-flagged, or RT 60–90% (arbitrage and market
//                   making are real, repetitive, and not an echo)
//   crowd-like      the rest
//   too-thin        fewer than 20 trades: no call at all
export function tierFor({ rt, flagged, tradeCount }) {
  if (tradeCount < MIN_SAMPLE_TRADES || rt == null) return "too-thin";
  if (rt >= ECHO_RT) return "echo-confirmed";
  if (flagged || rt >= MACHINE_RT) return "machine-heavy";
  return "crowd-like";
}

// Full forensic read of one trade sample. `trades` are parseTrade rows,
// newest first as CoinGecko returns them.
export function analyzeTape(trades, { quoteMint = null, flagged = false, trades24 = null } = {}) {
  const t = trades.filter((x) => x.wallet && x.volUsd > 0);
  const total = t.reduce((s, x) => s + x.volUsd, 0);
  const wallets = new Map();
  const clipCounts = new Map();
  for (const x of t) {
    const w = wallets.get(x.wallet) ?? { wallet: x.wallet, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, firstTs: x.ts, lastTs: x.ts, sampleTx: x.tx };
    if (x.kind === "buy") { w.buys++; w.buyUsd += x.volUsd; } else { w.sells++; w.sellUsd += x.volUsd; }
    if (x.ts && (!w.firstTs || x.ts < w.firstTs)) w.firstTs = x.ts;
    if (x.ts && (!w.lastTs || x.ts > w.lastTs)) w.lastTs = x.ts;
    wallets.set(x.wallet, w);
    const m = moneySide(x, quoteMint);
    if (m?.amount) {
      const key = `${m.mint}|${m.amount}`;
      const c = clipCounts.get(key) ?? { mint: m.mint, symbol: m.symbol, amount: m.amount, count: 0, volUsd: 0, buys: 0, sells: 0 };
      c.count++; c.volUsd += x.volUsd; if (x.kind === "buy") c.buys++; else c.sells++;
      clipCounts.set(key, c);
    }
  }
  const rows = [...wallets.values()]
    .map((w) => ({ ...w, volUsd: w.buyUsd + w.sellUsd, share: total > 0 ? (w.buyUsd + w.sellUsd) / total : 0,
      roundTripUsd: 2 * Math.min(w.buyUsd, w.sellUsd), bothSides: w.buys > 0 && w.sells > 0 }))
    .sort((a, b) => b.volUsd - a.volUsd);
  // RT: the share of sampled dollars that a wallet both bought AND sold
  // back inside the same window. A crowd is mostly one-way; an echo is not.
  const rt = total > 0 ? rows.reduce((s, w) => s + w.roundTripUsd, 0) / total : null;
  const hhi = rows.reduce((s, w) => s + w.share * w.share, 0);
  const clips = [...clipCounts.values()].filter((c) => c.count >= CLIP_MIN_COUNT)
    .sort((a, b) => b.count - a.count);
  const clipTrades = clips.reduce((s, c) => s + c.count, 0);
  const stamps = t.map((x) => x.ts).filter(Boolean).sort();
  const windowStart = stamps[0] ?? null, windowEnd = stamps.at(-1) ?? null;
  const windowMinutes = windowStart && windowEnd
    ? (Date.parse(windowEnd) - Date.parse(windowStart)) / 60_000 : null;
  const topShare = rows[0]?.share ?? null;
  return {
    tradeCount: t.length,
    totalUsd: total,
    windowStart, windowEnd, windowMinutes,
    coverageOf24hTrades: trades24 > 0 ? t.length / trades24 : null,
    walletCount: rows.length,
    bothSidesCount: rows.filter((w) => w.bothSides).length,
    roundTripShare: rt,
    hhi, hhi10000: Math.round(hhi * 10_000),
    topWalletShare: topShare,
    top5Share: rows.slice(0, 5).reduce((s, w) => s + w.share, 0),
    clips,
    fixedClipTradeShare: t.length ? clipTrades / t.length : null,
    fixedClipVolShare: total > 0 ? clips.reduce((s, c) => s + c.volUsd, 0) / total : null,
    anomalousCount: t.filter((x) => x.anomalous).length,
    // On some DEXes tx_from_address can be a router/aggregator rather than
    // the trader. One address doing (almost) everything is a "check the
    // router" note, not an echo verdict.
    routerCaution: rows.length === 1 || (topShare != null && topShare >= 0.95 && t.length >= MIN_SAMPLE_TRADES),
    tier: tierFor({ rt, flagged, tradeCount: t.length }),
    wallets: rows,
    sampleTxs: t.slice(0, 6).map((x) => ({ tx: x.tx, ts: x.ts, kind: x.kind, wallet: x.wallet, volUsd: x.volUsd })),
  };
}

// Cross-pool fingerprints: exact clips that show up in >= 2 forensically
// read pools. Unrelated tokens trading in the identical 5.65 SOL clip is a
// shared machine template, and it is the story a per-pool score cannot tell.
// An empty result is a real answer — the panel says so.
export function crossPoolClips(readings) {
  const by = new Map();
  for (const r of readings) {
    for (const c of r.tape?.clips ?? []) {
      const key = `${c.mint}|${c.amount}`;
      const g = by.get(key) ?? { mint: c.mint, symbol: c.symbol, amount: c.amount, pools: [] };
      g.pools.push({ address: r.pool.address, name: r.pool.name, dexName: r.pool.dexName, count: c.count, sampleTrades: r.tape.tradeCount });
      by.set(key, g);
    }
  }
  return [...by.values()]
    .filter((g) => g.pools.length >= 2)
    .map((g) => ({ ...g, totalClips: g.pools.reduce((s, p) => s + p.count, 0) }))
    .sort((a, b) => b.pools.length - a.pools.length || b.totalClips - a.totalClips);
}
