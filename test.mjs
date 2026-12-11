// EchoTape method tests. Fixtures are real public CoinGecko responses
// captured 2026-12-11 during the research spike (each file carries its
// fetch time); the app itself always fetches live. Synthetic rows cover
// the edges a fixture cannot: exact arithmetic, routers, thin samples.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parsePool, parseTrade, censusMetrics, isFlagged, summarizeCensus, dexPanel,
  selectForensics, findSameTokenContrast, normalizeAmount, moneySide,
  analyzeTape, tierFor, crossPoolClips, median, isSolanaAddress,
} from "./lib.mjs";

const load = (n) => JSON.parse(readFileSync(new URL(`./test-fixtures/${n}.2026-12-11.json`, import.meta.url), "utf8"));
const tape = (n, opts) => analyzeTape(load(n).data.map(parseTrade), opts);
const SOL = "So11111111111111111111111111111111111111112";
const pool = (over = {}) => {
  const r = { address: "P".repeat(40), name: "X / SOL", dex: "d", dexName: "DEX", base: "B", quote: SOL,
    reserveUsd: 100_000, vol24Usd: 1_000_000, buys: 100, sells: 100, buyers: 50, sellers: 50, uniqueTraders: 90, ...over };
  return { ...r, ...censusMetrics(r) };
};
const trade = (wallet, kind, volUsd, solAmount = null, ts = "2026-12-11T09:00:00Z") => ({
  ts, tx: `tx-${wallet}-${kind}-${volUsd}-${Math.random()}`, wallet, kind, volUsd, anomalous: false,
  fromMint: kind === "buy" ? SOL : "TokenMint", toMint: kind === "buy" ? "TokenMint" : SOL,
  fromAmount: kind === "buy" ? solAmount : "1000", toAmount: kind === "buy" ? "1000" : solAmount,
});

// ---- census metrics ----
test("R is the sharper one-sided repetition, and names its side", () => {
  const m = censusMetrics({ buys: 18_999, sells: 18_855, buyers: 2_000, sellers: 36, vol24Usd: 20_814_070, reserveUsd: 204_629, uniqueTraders: 119 });
  assert.ok(Math.abs(m.repetition - 18_855 / 36) < 1e-9);
  assert.equal(m.repetitionSide, "sellers");
  assert.ok(m.tradesPerTrader < m.repetition); // the blunt metric really is blunt
});
test("turnover, symmetry and vol/trader are exact", () => {
  const m = censusMetrics({ buys: 60, sells: 40, buyers: 30, sellers: 20, vol24Usd: 500_000, reserveUsd: 50_000, uniqueTraders: 25 });
  assert.equal(m.turnover, 10); assert.equal(m.symmetry, 0.2); assert.equal(m.volPerTrader, 20_000);
});
test("missing denominators yield null, never Infinity or a fake zero", () => {
  const m = censusMetrics({ buys: 5, sells: 0, buyers: 0, sellers: 0, vol24Usd: 10, reserveUsd: 0, uniqueTraders: 0 });
  assert.equal(m.repetition, null); assert.equal(m.turnover, null); assert.equal(m.volPerTrader, null);
});
test("flag threshold is inclusive and slider-monotonic", () => {
  const p = pool({ sells: 5000, sellers: 100 }); // R = 50 exactly
  assert.equal(isFlagged(p, 50), true); assert.equal(isFlagged(p, 51), false); assert.equal(isFlagged(p, 20), true);
});
test("census summary counts dollars, not pools", () => {
  const s = summarizeCensus([pool({ vol24Usd: 300, sells: 5000, sellers: 10 }), pool({ vol24Usd: 100 })], 50);
  assert.equal(s.flaggedCount, 1); assert.equal(s.flaggedShare, 0.75); assert.equal(s.totalVolUsd, 400);
});
test("median ignores nulls and averages the middle pair", () => {
  assert.equal(median([1, null, 3, 5, 7]), 4); assert.equal(median([]), null);
});
test("DEX panel splits flagged share per venue", () => {
  const d = dexPanel([pool({ dexName: "A", vol24Usd: 100, sells: 5000, sellers: 10 }), pool({ dexName: "A", vol24Usd: 100 }), pool({ dexName: "B", vol24Usd: 50 })], 50);
  assert.equal(d[0].dexName, "A"); assert.equal(d[0].flaggedShare, 0.5); assert.equal(d[1].flagged, 0);
});
test("forensic selection is by rule: largest flagged, largest calm controls", () => {
  const pools = [
    pool({ address: "hot-small", vol24Usd: 10, sells: 5000, sellers: 10 }),
    pool({ address: "hot-big", vol24Usd: 999, sells: 5000, sellers: 10 }),
    pool({ address: "calm-big", vol24Usd: 500 }),
    pool({ address: "mid", vol24Usd: 800, sells: 2000, sellers: 100 }), // R=20: neither
  ];
  const s = selectForensics(pools, { flaggedN: 1, controlN: 1 });
  assert.equal(s.flagged[0].address, "hot-big"); assert.equal(s.controls[0].address, "calm-big");
});
test("same-token contrast needs both a flagged and a calm pool, else null", () => {
  const hot = pool({ address: "h", base: "TOK", sells: 5000, sellers: 10 });
  assert.equal(findSameTokenContrast([hot]), null);
  const c = findSameTokenContrast([hot, pool({ address: "c", base: "TOK" })]);
  assert.equal(c.hot.address, "h"); assert.equal(c.calm.address, "c");
});

// ---- parsing real CoinGecko shapes (2026-12-11 fixtures) ----
test("megafilter fixture parses: 20 pools, DEX names, repetition", () => {
  const j = load("mega-vol-p1");
  const pools = j.data.map((p) => parsePool(p, j.included));
  assert.equal(pools.length, 20);
  const moon = pools.find((p) => p.name.startsWith("MOONCAT"));
  assert.equal(moon.dexName, "PumpSwap");
  assert.ok(moon.repetition > 500, `MOONCAT R=${moon.repetition}`); // 524 sells/seller that morning
  assert.ok(pools[0].repetition < 10); // the SOL/USDC pool on top was a crowd
  assert.ok(pools.every((p) => isSolanaAddress(p.address)));
});
test("trade fixture parses wallet, kind, amounts as exact strings", () => {
  const t = load("trades-pumpchan-sol").data.map(parseTrade);
  assert.equal(t.length, 300);
  assert.ok(t.every((x) => isSolanaAddress(x.wallet) && x.volUsd > 0));
  assert.ok(t.some((x) => x.toAmount === "5.65" || x.fromAmount === "5.65"));
});

// ---- the tape, on the spike's own receipts ----
test("MOONCAT/SOL 2026-12-11: 3 wallets, 62/62 + 60/60 + 28/28, RT 99.6%", () => {
  const a = tape("trades-mooncat-sol", { flagged: true });
  assert.equal(a.walletCount, 3); assert.equal(a.bothSidesCount, 3);
  assert.deepEqual(a.wallets.map((w) => `${w.buys}/${w.sells}`), ["62/62", "60/60", "28/28"]);
  assert.ok(Math.abs(a.roundTripShare - 0.996) < 0.001);
  assert.equal(a.tier, "echo-confirmed");
  assert.ok(a.windowMinutes > 19 && a.windowMinutes < 22);
});
test("cbBTC control 2026-12-11: 187 wallets, RT ~0.1%, crowd-like", () => {
  const a = tape("trades-cbbtc", { flagged: false });
  assert.equal(a.walletCount, 187);
  assert.ok(a.roundTripShare < 0.01);
  assert.equal(a.tier, "crowd-like"); assert.equal(a.clips.length, 0);
});
test("PUMPCHAN 2026-12-11: the 5.65 / 9.65 SOL clips, exact to the lamport", () => {
  const a = tape("trades-pumpchan-sol", { flagged: true });
  const by = Object.fromEntries(a.clips.map((c) => [c.amount, c]));
  assert.equal(by["5.65"].count, 87); assert.equal(by["9.65"].count, 56);
  assert.equal(by["5.65"].symbol, "SOL");
  assert.ok(Math.abs(a.fixedClipTradeShare - 143 / 300) < 1e-9);
  assert.equal(a.tier, "echo-confirmed");
});
test("MUSK nuance case: repetitive but RT 74.4% stays machine-heavy, not echo", () => {
  const a = tape("trades-musk", { flagged: true });
  assert.ok(Math.abs(a.roundTripShare - 0.744) < 0.002);
  assert.equal(a.tier, "machine-heavy");
});

// ---- tape arithmetic, exact ----
test("RT = sum of 2*min(buy$,sell$) / total$, nothing else", () => {
  const a = analyzeTape([
    ...Array.from({ length: 10 }, () => trade("echo", "buy", 100)),
    ...Array.from({ length: 10 }, () => trade("echo", "sell", 60)),
    trade("crowd", "buy", 400),
  ]);
  // echo round-trips 2*600=1200 of 1000+600+400=2000
  assert.equal(a.roundTripShare, 0.6);
});
test("HHI: one wallet = 10000, ten equal wallets = 1000", () => {
  assert.equal(analyzeTape(Array.from({ length: 20 }, () => trade("a", "buy", 10))).hhi10000, 10_000);
  const ten = Array.from({ length: 10 }, (_, i) => [trade(`w${i}`, "buy", 10), trade(`w${i}`, "buy", 10)]).flat();
  assert.equal(analyzeTape(ten).hhi10000, 1000);
});
test("a clip needs 10 exact repeats; 9 is a coincidence, 5.650001 is another amount", () => {
  const nine = Array.from({ length: 9 }, (_, i) => trade(`w${i}`, "buy", 10, "5.65"));
  const rest = Array.from({ length: 20 }, (_, i) => trade(`x${i}`, "buy", 10, `${i + 1}.5`));
  assert.equal(analyzeTape([...nine, ...rest]).clips.length, 0);
  const ten = [...nine, trade("w9", "sell", 10, "5.650000"), ...rest];
  const a = analyzeTape(ten);
  assert.equal(a.clips.length, 1); assert.equal(a.clips[0].count, 10); assert.equal(a.clips[0].amount, "5.65");
  assert.equal(normalizeAmount("5.650001"), "5.650001");
});
test("normalizeAmount: trailing zeros only, junk rejected", () => {
  assert.equal(normalizeAmount("9.650000"), "9.65"); assert.equal(normalizeAmount("10.0"), "10");
  assert.equal(normalizeAmount("0.000"), null); assert.equal(normalizeAmount("1e3"), null); assert.equal(normalizeAmount(null), null);
});
test("money side prefers SOL/stable, falls back to the pool quote, else null", () => {
  assert.equal(moneySide(trade("a", "buy", 1, "2.5")).symbol, "SOL");
  const odd = { fromMint: "AAA", toMint: "BBB", fromAmount: "3", toAmount: "4" };
  assert.equal(moneySide(odd), null);
  assert.equal(moneySide(odd, "BBB").amount, "4");
});
test("one address doing everything trips the router caution", () => {
  const a = analyzeTape(Array.from({ length: 40 }, (_, i) => trade("router", i % 2 ? "buy" : "sell", 10)));
  assert.equal(a.routerCaution, true);
});
test("thin samples get no tier, however echo-shaped", () => {
  const a = analyzeTape([trade("a", "buy", 100), trade("a", "sell", 100)]);
  assert.equal(a.roundTripShare, 1); assert.equal(a.tier, "too-thin");
});
test("tier boundaries: 90% echo, 60% machine, flagged-but-calm-tape machine", () => {
  assert.equal(tierFor({ rt: 0.9, flagged: false, tradeCount: 300 }), "echo-confirmed");
  assert.equal(tierFor({ rt: 0.899, flagged: false, tradeCount: 300 }), "machine-heavy");
  assert.equal(tierFor({ rt: 0.2, flagged: true, tradeCount: 300 }), "machine-heavy");
  assert.equal(tierFor({ rt: 0.2, flagged: false, tradeCount: 300 }), "crowd-like");
});
test("window and 24h coverage are printed from the sample itself", () => {
  const a = analyzeTape([
    trade("a", "buy", 10, null, "2026-12-11T09:00:00Z"),
    trade("b", "buy", 10, null, "2026-12-11T09:30:00Z"),
  ], { trades24: 200 });
  assert.equal(a.windowMinutes, 30); assert.equal(a.coverageOf24hTrades, 0.01);
});
test("cross-pool clips: shared template found, loners dropped, empty is empty", () => {
  const mk = (address, name, clips) => ({ pool: { address, name, dexName: "PumpSwap" }, tape: { tradeCount: 300, clips } });
  const clip = (amount, count) => ({ mint: SOL, symbol: "SOL", amount, count });
  const g = crossPoolClips([mk("a", "A", [clip("5.65", 87), clip("1.1", 12)]), mk("b", "B", [clip("5.65", 40)])]);
  assert.equal(g.length, 1); assert.equal(g[0].pools.length, 2); assert.equal(g[0].totalClips, 127);
  assert.deepEqual(crossPoolClips([mk("a", "A", [])]), []);
});
test("address validation rejects base58 lookalikes", () => {
  assert.equal(isSolanaAddress(SOL), true);
  assert.equal(isSolanaAddress("0OIl" + "1".repeat(36)), false);
  assert.equal(isSolanaAddress("short"), false);
});
