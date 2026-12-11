"use strict";
/* EchoTape frontend. The server counts (lib.mjs is the tested method); this
   file re-derives only the threshold-dependent views so the sensitivity
   slider is instant, and generates exports strictly from displayed numbers. */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n, d) => n == null || !isFinite(n) ? "—"
  : "$" + (Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(2) + "B" : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(d ?? 1) + "M"
    : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(0) + "k" : n.toFixed(0));
const usdFull = (n) => n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US");
const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (100 * n).toFixed(d) + "%";
const num = (n, d = 0) => n == null || !isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const x = (n, d = 0) => n == null || !isFinite(n) ? "—" : num(n, d) + "×";
const short = (a) => a ? a.slice(0, 4) + "…" + a.slice(-4) : "—";
const solscan = (kind, v) => `https://solscan.io/${kind}/${v}`;
const utc = (iso) => iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "—";
const span = (min) => min == null ? "—" : min < 90 ? num(min, 1) + " min" : min < 2880 ? num(min / 60, 1) + " h" : num(min / 1440, 1) + " days";
const age = (iso) => { if (!iso) return "—"; const h = (Date.now() - Date.parse(iso)) / 36e5; return h < 48 ? num(h, 0) + "h" : num(h / 24, 0) + "d"; };
const median = (v) => { const s = v.filter((a) => a != null).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const TIER = { "echo-confirmed": "echo-confirmed", "machine-heavy": "machine-heavy", "crowd-like": "crowd-like", "too-thin": "too thin to call" };
const DEX_COLORS = ["#ffb224", "#3fd4c7", "#a78bfa", "#ff6b5e", "#6ea8ff", "#9be15d", "#f472b6", "#e2c96a", "#7d8aa5", "#c08457"];

let census = null, threshold = 50, tapes = new Map(), tapeOrder = [], drillReading = null, dexColor = new Map();
const flaggedAt = (p, t = threshold) => p.repetition != null && p.repetition >= t;
function summarize(pools, t) {
  const total = pools.reduce((s, p) => s + p.vol24Usd, 0);
  const f = pools.filter((p) => flaggedAt(p, t));
  const fv = f.reduce((s, p) => s + p.vol24Usd, 0);
  return { total, flagged: f, flaggedVol: fv, share: total ? fv / total : null };
}
async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status });
  return j;
}

/* ---------------- census ---------------- */
function renderCensus() {
  const { pools, band } = census;
  const s = summarize(pools, threshold), b = summarize(band, threshold);
  const medR = median(pools.map((p) => p.repetition));
  const bandMax = Math.max(...band.map((p) => p.repetition ?? 0));
  const worst = [...pools].sort((a, c) => (c.repetition ?? 0) - (a.repetition ?? 0))[0];
  $("headline").innerHTML =
    `<span class="big">${usd(s.flaggedVol, 0)} — ${pct(s.share)}</span> of the ${usd(s.total, 0)} of 24h volume in ` +
    `Solana's ${pools.length} busiest long-tail pools sits in <b>${s.flagged.length} pools</b> where the average buyer or ` +
    `seller traded at least <b>${threshold} times</b> in a day. In the calm band next door, the same rule flags ` +
    `<span class="calm">${b.flagged.length} of ${band.length}</span>.`;
  const dexTop = dexRows(pools).filter((d) => d.pools >= 5).sort((a, c) => (c.share ?? 0) - (a.share ?? 0))[0];
  $("statrow").innerHTML = [
    [pct(s.share), "amber", `of sampled 24h volume in R ≥ ${threshold} pools (${usdFull(s.flaggedVol)})`],
    [`${s.flagged.length} / ${pools.length}`, "", "pools flagged for machine repetition"],
    [x(medR, 1), "cyan", "median repetition — what a normal pool looks like"],
    [x(worst?.repetition), "amber", `worst pool: ${esc(worst?.name ?? "")} (${esc(worst?.dexName ?? "")}), average ${worst?.repetitionSide === "buyers" ? "buyer" : "seller"} trades this often`],
    [dexTop ? pct(dexTop.share, 0) : "—", "amber", dexTop ? `of ${esc(dexTop.dexName)}'s sampled volume is flagged (${dexTop.flagged}/${dexTop.pools} pools)` : ""],
  ].map(([v, c, k]) => `<div class="stat"><div class="v ${c}">${v}</div><div class="k">${k}</div></div>`).join("");
  const at = (t) => { const q = summarize(pools, t); return `${t}× → ${pct(q.share)} (${q.flagged.length} pools)`; };
  $("slider-note").textContent =
    `No magic threshold: ${at(20)} · ${at(50)} · ${at(100)}. 50× is the default because it sits ~6× above the median pool ` +
    `and above the entire calm band (max ${x(bandMax, 1)} today) — drag it and watch how little the story moves.`;
  $("threshold-val").textContent = threshold + "×";
  document.querySelectorAll(".chips button").forEach((c) => c.classList.toggle("on", +c.dataset.t === threshold));
  renderScatter(); renderDex(); renderBand(b, bandMax); renderBoard(s);
}
function dexRows(pools) {
  const by = new Map();
  for (const p of pools) {
    const d = by.get(p.dexName) ?? { dexName: p.dexName, pools: 0, vol: 0, flagged: 0, fvol: 0 };
    d.pools++; d.vol += p.vol24Usd; if (flaggedAt(p)) { d.flagged++; d.fvol += p.vol24Usd; }
    by.set(p.dexName, d);
  }
  return [...by.values()].map((d) => ({ ...d, share: d.vol ? d.fvol / d.vol : null })).sort((a, c) => c.vol - a.vol);
}
function renderDex() {
  $("dexpanel").innerHTML = dexRows(census.pools).slice(0, 7).map((d) => `
    <div class="dexrow"><div class="t"><b><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${dexColor.get(d.dexName)};margin-right:7px"></i>${esc(d.dexName)}</b>
    <span>${pct(d.share, 0)} flagged</span></div>
    <div class="bar"><i style="width:${Math.round(100 * (d.share ?? 0))}%"></i></div>
    <div class="d">${d.pools} pools · ${usd(d.vol)} sampled · ${d.flagged} flagged (${usd(d.fvol)})</div></div>`).join("");
}
function renderBand(b, bandMax) {
  const { band } = census;
  $("band").innerHTML = `Same chain, same reserve window, quieter pools ($50k–$300k/day): ` +
    `<b>${b.flagged.length} of ${band.length}</b> flagged at ${threshold}×, median repetition ` +
    `<b>${x(median(band.map((p) => p.repetition)), 1)}</b>, worst pool <b>${x(bandMax, 1)}</b>. ` +
    `Repetition at census scale is not what normal Solana trading looks like — this strip is the proof, refreshed with every count.`;
}
function poolCell(p, extra = "") {
  return `<td class="pool"><a href="/?pool=${p.address}" data-pool="${p.address}">${esc(p.name)}</a>` +
    `<span class="sub">${esc(p.dexName)} · ${short(p.address)} · pool ${age(p.createdAt)} old${extra}</span></td>`;
}
function renderBoard(s) {
  $("board-title").textContent = `The flagged board — largest pools at R ≥ ${threshold} (of ${s.flagged.length})`;
  const rows = [...s.flagged].sort((a, c) => c.vol24Usd - a.vol24Usd).slice(0, 15);
  $("board").innerHTML = `<thead><tr><th>Pool</th><th>24h volume</th><th>Reserve*</th><th>Turnover</th>
    <th>Buys / buyer</th><th>Sells / seller</th><th>R</th><th>Unique traders</th><th>$ / trader</th></tr></thead><tbody>` +
    (rows.length ? rows.map((p) => `<tr>${poolCell(p)}<td><b>${usd(p.vol24Usd)}</b></td><td>${usd(p.reserveUsd)}</td>
      <td>${x(p.turnover)}</td><td>${x(p.buysPerBuyer, 1)}</td><td>${x(p.sellsPerSeller, 1)}</td>
      <td><span class="hot">${x(p.repetition)}</span></td><td>${num(p.uniqueTraders)}</td><td>${usd(p.volPerTrader)}</td></tr>`).join("")
      : `<tr><td colspan="9" style="text-align:left">Nothing flags at ${threshold}× today. That is also an answer.</td></tr>`) +
    `</tbody>`;
}
function renderScatter() {
  const pools = census.pools.filter((p) => p.repetition > 0 && p.turnover > 0);
  const W = 700, H = 430, m = { l: 58, r: 16, t: 18, b: 46 };
  const xMax = Math.max(300, ...pools.map((p) => p.repetition)) * 1.35;
  const yMax = Math.max(100, ...pools.map((p) => Math.min(p.turnover, 3000))) * 1.4;
  const X = (v) => m.l + (Math.log10(Math.max(v, 1)) / Math.log10(xMax)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((Math.log10(Math.max(v, 0.1)) + 1) / (Math.log10(yMax) + 1)) * (H - m.t - m.b);
  const maxVol = Math.max(...pools.map((p) => p.vol24Usd));
  const ticks = (vals, max) => vals.filter((v) => v <= max);
  let g = "";
  for (const v of ticks([1, 3, 10, 30, 100, 300, 1000], xMax))
    g += `<line x1="${X(v)}" y1="${m.t}" x2="${X(v)}" y2="${H - m.b}" stroke="#1a2231"/><text x="${X(v)}" y="${H - m.b + 18}" fill="#66738a" font-size="11" font-family="monospace" text-anchor="middle">${v}×</text>`;
  for (const v of ticks([0.1, 1, 10, 100, 1000], yMax))
    g += `<line x1="${m.l}" y1="${Y(v)}" x2="${W - m.r}" y2="${Y(v)}" stroke="#1a2231"/><text x="${m.l - 8}" y="${Y(v) + 4}" fill="#66738a" font-size="11" font-family="monospace" text-anchor="end">${v}×</text>`;
  const tx = X(threshold);
  g += `<rect x="${tx}" y="${m.t}" width="${W - m.r - tx}" height="${H - m.t - m.b}" fill="rgba(255,178,36,.055)"/>
    <line x1="${tx}" y1="${m.t}" x2="${tx}" y2="${H - m.b}" stroke="#ffb224" stroke-width="1.6" stroke-dasharray="5 4"/>
    <text x="${tx + 7}" y="${m.t + 15}" fill="#ffb224" font-size="11.5" font-family="monospace" font-weight="bold">R ≥ ${threshold} — machine repetition</text>
    <text x="${(W + m.l) / 2}" y="${H - 6}" fill="#97a3b8" font-size="12" text-anchor="middle">repetition R — trades by the average buyer or seller, 24h (log)</text>
    <text transform="rotate(-90 15 ${H / 2})" x="15" y="${H / 2}" fill="#97a3b8" font-size="12" text-anchor="middle">turnover — 24h volume ÷ reported reserve (log)</text>`;
  const pts = [...pools].sort((a, c) => a.vol24Usd - c.vol24Usd).map((p) => {
    const r = 3 + 9 * Math.sqrt(p.vol24Usd / maxVol), f = flaggedAt(p);
    return `<a href="/?pool=${p.address}" data-pool="${p.address}"><circle cx="${X(p.repetition).toFixed(1)}" cy="${Y(Math.min(p.turnover, yMax)).toFixed(1)}" r="${r.toFixed(1)}"
      fill="${dexColor.get(p.dexName) ?? "#7d8aa5"}" fill-opacity="${f ? 0.88 : 0.55}" stroke="${f ? "#0b0e13" : "none"}" stroke-width="1">
      <title>${esc(p.name)} · ${esc(p.dexName)} — ${usd(p.vol24Usd)}/24h, R ${x(p.repetition, 1)}, turnover ${x(p.turnover, 1)}, ${num(p.uniqueTraders)} traders</title></circle></a>`;
  }).join("");
  $("scatter").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Scatter of pool repetition versus turnover">${g}${pts}</svg>`;
  $("legend").innerHTML = dexRows(census.pools).map((d) =>
    `<span><i style="background:${dexColor.get(d.dexName)}"></i>${esc(d.dexName)} (${d.pools})</span>`).join("");
}

/* ---------------- the tape ---------------- */
const clipText = (t) => t.clips?.length
  ? t.clips.slice(0, 2).map((c) => `${c.count}×${c.amount}${c.symbol ? " " + c.symbol : ""}`).join(" · ") : "—";
function tapeRow(p, kind) {
  const r = tapes.get(p.address);
  if (!r) return `<tr class="${kind}">${poolCell(p)}<td colspan="7" class="loading" style="text-align:left">reading the last 300 trades…</td></tr>`;
  if (r.error) return `<tr class="${kind}">${poolCell(p)}<td colspan="7" class="loading" style="text-align:left">tape unavailable: ${esc(r.error)}</td></tr>`;
  const t = r.tape, calm = t.tier === "crowd-like";
  return `<tr class="${kind}">${poolCell(p)}
    <td>${usd(p.vol24Usd)}<span class="sub" style="display:block;font-size:11px;color:#66738a">R ${x(p.repetition)}</span></td>
    <td>${t.tradeCount} trades<span class="sub" style="display:block;font-size:11px;color:#66738a">${span(t.windowMinutes)} · ${usd(t.totalUsd)}</span></td>
    <td><b>${num(t.walletCount)}</b><span class="sub" style="display:block;font-size:11px;color:#66738a">${t.bothSidesCount} both sides</span></td>
    <td><span class="rtbar ${calm ? "calm" : ""}"><i style="width:${Math.round(100 * (t.roundTripShare ?? 0))}%"></i></span><b class="${calm ? "calm" : "hot"}">${pct(t.roundTripShare)}</b></td>
    <td>${pct(t.fixedClipTradeShare, 0)}<span class="sub" style="display:block;font-size:11px;color:#66738a">${esc(clipText(t))}</span></td>
    <td>${num(t.hhi10000)}</td>
    <td><span class="tier ${t.tier}">${TIER[t.tier]}</span>${t.routerCaution ? '<span class="sub" style="display:block;font-size:11px;color:#ff6b5e">check the router</span>' : ""}</td></tr>`;
}
function renderTapes() {
  const byAddr = new Map(census.pools.map((p) => [p.address, p]));
  const head = `<thead><tr><th>Pool</th><th>24h volume</th><th>Sample window</th><th>Wallets</th>
    <th>Round-trip RT</th><th>Fixed clips</th><th>HHI</th><th>EchoTape tier</th></tr></thead>`;
  const sec = (label, addrs, kind) => addrs.length
    ? `<tr class="sep"><td colspan="8">${label}</td></tr>` + addrs.map((a) => tapeRow(byAddr.get(a), kind)).join("") : "";
  $("forensics").innerHTML = head + "<tbody>" +
    sec("Flagged by the census — largest first", census.forensicSubjects.flagged, "") +
    sec("Controls — largest calm pools, same census, same instrument", census.forensicSubjects.controls, "control") + "</tbody>";
}
function crossClips() {
  const by = new Map();
  for (const r of tapes.values()) {
    if (!r.tape) continue;
    for (const c of r.tape.clips) {
      const k = c.mint + "|" + c.amount;
      const g = by.get(k) ?? { ...c, pools: [] };
      g.pools.push({ pool: r.pool, count: c.count, n: r.tape.tradeCount }); by.set(k, g);
    }
  }
  return [...by.values()].filter((g) => g.pools.length >= 2)
    .sort((a, c) => c.pools.length - a.pools.length || c.pools.reduce((s, p) => s + p.count, 0) - a.pools.reduce((s, p) => s + p.count, 0));
}
function renderFingerprints() {
  const groups = crossClips();
  if (!groups.length) {
    $("fingerprints").innerHTML = `<div class="fp"><h3>Cross-pool fingerprints</h3>
      <p>No exact clip is shared by two or more of today's sampled pools. We only print a shared template when the
      lamports match — today they don't, so this panel stays honest and empty.</p></div>`;
    return;
  }
  $("fingerprints").innerHTML = `<div class="fp"><h3>Cross-pool fingerprints — the same machine, different tokens</h3>
    <p>An exact money-side amount, repeated to the lamport in unrelated pools, is not a coincidence of crowds.
    It is a template with the clip size hard-coded:</p>` +
    groups.slice(0, 4).map((g) => `<p><span class="clip">${esc(g.amount)} ${esc(g.symbol ?? "quote")}</span>
      &nbsp;seen in <b>${g.pools.length} pools</b> today (${g.pools.reduce((s, p) => s + p.count, 0)} clips in the samples)<br>
      <span class="where">${g.pools.map((p) => `<a href="/?pool=${p.pool.address}" data-pool="${p.pool.address}">${esc(p.pool.name)}</a> ${p.count}/${p.n}`).join(" &nbsp;·&nbsp; ")}</span></p>`).join("") +
    `<p class="fine">EchoTape's own calculation from CoinGecko trade data. A shared clip proves shared tooling, not shared ownership — we claim the first, never the second.</p></div>`;
}
async function loadTapes() {
  const addrs = [...census.forensicSubjects.flagged, ...census.forensicSubjects.controls];
  tapeOrder = addrs;
  $("tape").hidden = false;
  $("tape-rule").innerHTML = `<b>${esc(census.forensicSubjects.rule)}</b> Each tape is the pool's most recent 300 trades
    from CoinGecko (7-day lookback), read wallet by wallet. Watch the wallet column: crowds need hundreds of addresses
    to make 300 trades. Echoes need a handful.`;
  renderTapes();
  let i = 0, calls = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < addrs.length) {
      const a = addrs[i++];
      try { const r = await api(`/api/pool?address=${a}`); calls += r.upstreamCalls ?? 0; tapes.set(a, r); }
      catch (e) { tapes.set(a, { error: e.message }); }
      renderTapes();
    }
  }));
  renderFingerprints();
  $("tape-src").textContent = `${addrs.length} tapes · ${calls} CoinGecko calls · ${utc(new Date().toISOString())}`;
  $("report").hidden = false;
}

/* ---------------- drilldown ---------------- */
function verdict(r) {
  const { pool: p, tape: t } = r;
  const top = t.wallets[0];
  if (t.tier === "too-thin") return `Only <b>${t.tradeCount} trades</b> in the last 7 days — too thin to call, so we don't. The census line above is all the evidence there is.`;
  if (t.tier === "echo-confirmed") return `In this window the tape is an <b class="amber">echo</b>: <b>${num(t.walletCount)} wallets</b> made all
    ${num(t.tradeCount)} trades (${usd(t.totalUsd)} in ${span(t.windowMinutes)}), <b>${pct(t.roundTripShare)}</b> of every dollar was bought
    and sold back by the same wallet${top ? `, and the busiest address alone went ${top.buys} buys / ${top.sells} sells` : ""}.
    ${t.clips.length ? `The clip sizes repeat to the lamport: <b>${esc(clipText(t))}</b>.` : "Clip sizes vary — a different template, the same shape."}
    That is a statement about this window, not about anyone's intent.`;
  if (t.tier === "machine-heavy") return `Machines are clearly working this pool — census R ${x(p.repetition, 1)}, sample round-trip
    <b>${pct(t.roundTripShare)}</b> across <b>${num(t.walletCount)} wallets</b> — but this window is <b>not</b> a pure echo.
    Arbitrage and market making look exactly like this, and EchoTape does not dress them up as one.`;
  return `This window reads like a <b class="cyan">crowd</b>: <b>${num(t.walletCount)} wallets</b> for ${num(t.tradeCount)} trades,
    only <b>${pct(t.roundTripShare)}</b> of dollars round-tripped by the same wallet${t.clips.length ? "" : ", and no fixed clips at all"}.
    People — or at least, many addresses behaving like people.`;
}
function renderDrill(r) {
  drillReading = r;
  const { pool: p, tape: t } = r;
  $("tokenpools").innerHTML = "";
  $("drill").innerHTML = `
    <div class="drill-head"><h3>${esc(p.name)}</h3><span class="tier ${t.tier}">${TIER[t.tier]}</span>
      <span class="src">${esc(p.dexName)} · <a href="${solscan("account", p.address)}" target="_blank" rel="noopener">${short(p.address)} on Solscan</a> · read ${utc(r.fetchedAtUtc)}</span></div>
    <p class="verdict">${verdict(r)}</p>
    ${t.routerCaution ? `<div class="warn"><b>Check the router first.</b> One address does almost everything in this sample — on some DEXes that is an aggregator/router, not a trader. Do not quote this tier until you have looked at that address on Solscan.</div>` : ""}
    <div class="statrow">
      ${[[usd(p.vol24Usd), "", `24h volume · ${num(p.trades24)} trades · ${num(p.uniqueTraders)} unique traders (CoinGecko)`],
         [x(p.repetition, 1), flaggedAt(p, 50) ? "amber" : "cyan", `repetition R — ${num(p.buys)} buys/${num(p.buyers)} buyers, ${num(p.sells)} sells/${num(p.sellers)} sellers`],
         [pct(t.roundTripShare), t.tier === "crowd-like" ? "cyan" : "amber", `sample round-trip RT — ${num(t.tradeCount)} trades, ${utc(t.windowStart)} → ${utc(t.windowEnd)}`],
         [num(t.walletCount), "", `wallets in sample · ${t.bothSidesCount} on both sides · HHI ${num(t.hhi10000)} · top wallet ${pct(t.topWalletShare, 0)}`],
         [pct(t.fixedClipTradeShare, 0), t.clips.length ? "amber" : "", `of sampled trades in fixed clips${t.clips.length ? " — " + esc(clipText(t)) : ""}`],
        ].map(([v, c, k]) => `<div class="stat"><div class="v ${c}">${v}</div><div class="k">${k}</div></div>`).join("")}
    </div>
    <p class="fine">Sample: the most recent ${num(t.tradeCount)} trades (${span(t.windowMinutes)}, ${usdFull(t.totalUsd)}${t.coverageOf24hTrades != null ? `, ${pct(Math.min(t.coverageOf24hTrades, 1), 1)} of the pool's 24h trade count` : ""}).
      RT describes this window only and is never extrapolated to 24h volume. Reserve ${usd(p.reserveUsd)} and turnover ${x(p.turnover, 1)} are CoinGecko-reported colour, not evidence.
      <span class="own">R, RT, clips, HHI and tier are EchoTape's own calculation.</span></p>
    <div class="split" style="margin-top:20px">
      <div><h3>The wallets behind the tape</h3><div class="tablewrap"><table style="min-width:520px">
        <thead><tr><th>Wallet</th><th>Buys</th><th>Sells</th><th>Bought</th><th>Sold</th><th>Share</th></tr></thead><tbody>
        ${t.wallets.slice(0, 12).map((w) => `<tr><td class="pool"><a href="${solscan("account", w.wallet)}" target="_blank" rel="noopener">${short(w.wallet)}</a></td>
          <td>${w.buys}</td><td>${w.sells}</td><td>${usd(w.buyUsd)}</td><td>${usd(w.sellUsd)}</td><td>${pct(w.share, 1)}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="fine">${t.walletCount > 12 ? `Top 12 of ${num(t.walletCount)} wallets by sampled dollars. ` : ""}Every address links to Solscan — check us.</p></div>
      <div>
        <h3>Fixed clips</h3>
        ${t.clips.length ? `<div class="band" style="border-color:#4a3a12;background:rgba(255,178,36,.06)">${t.clips.slice(0, 6).map((c) =>
          `<p style="margin:4px 0"><b style="color:var(--amber)">${c.count} × ${esc(c.amount)} ${esc(c.symbol ?? "quote")}</b> — ${c.buys} buys / ${c.sells} sells, ${usd(c.volUsd)}</p>`).join("")}
          <p class="fine">Exact amounts, no rounding. Crowds do not agree on the lamport.</p></div>`
          : `<div class="band">No exact money-side amount repeats 10+ times in this sample.</div>`}
        <h3 style="margin-top:20px">Receipts — latest sampled transactions</h3>
        <p class="fine" style="font-family:var(--mono);line-height:2">${t.sampleTxs.map((s) =>
          `<a href="${solscan("tx", s.tx)}" target="_blank" rel="noopener">${short(s.tx)}</a> ${s.kind} ${usd(s.volUsd)} · ${utc(s.ts)}`).join("<br>")}</p>
      </div>
    </div>
    ${r.siblingPools?.length ? `<h3 style="margin-top:24px">The same token, other pools</h3>
      <p class="lede2" style="margin-bottom:10px">A token is not its worst pool. If the crowd is real somewhere else, it shows here:</p>
      <div class="tablewrap"><table><thead><tr><th>Pool</th><th>24h volume</th><th>R</th><th>Unique traders</th><th>Sells / seller</th><th>Turnover</th></tr></thead><tbody>
      ${r.siblingPools.map((s) => `<tr>${poolCell(s)}<td>${usd(s.vol24Usd)}</td>
        <td><span class="${flaggedAt(s, 50) ? "hot" : "calm"}">${x(s.repetition, 1)}</span></td><td>${num(s.uniqueTraders)}</td>
        <td>${x(s.sellsPerSeller, 1)}</td><td>${x(s.turnover, 1)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
}
async function drill(address, { push = true } = {}) {
  $("drill").innerHTML = `<p class="loading">Reading up to 1,200 trades for ${esc(short(address))}…</p>`;
  $("check").scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const r = await api(`/api/pool?address=${encodeURIComponent(address)}&deep=1`);
    if (push) history.replaceState(null, "", `/?pool=${address}`);
    renderDrill(r);
  } catch (e) {
    if (e.status === 404) return tokenLookup(address);
    $("drill").innerHTML = `<div class="warn">${esc(e.message)}</div>`;
  }
}
async function tokenLookup(address) {
  try {
    const j = await api(`/api/token?address=${encodeURIComponent(address)}`);
    $("drill").innerHTML = "";
    $("tokenpools").innerHTML = `<h3 style="margin-top:20px">That is a token — pick its pool</h3>
      <div class="tablewrap"><table><thead><tr><th>Pool</th><th>24h volume</th><th>R</th><th>Unique traders</th><th>Reserve*</th></tr></thead><tbody>
      ${j.pools.map((p) => `<tr>${poolCell(p)}<td>${usd(p.vol24Usd)}</td><td><span class="${flaggedAt(p, 50) ? "hot" : "calm"}">${x(p.repetition, 1)}</span></td>
        <td>${num(p.uniqueTraders)}</td><td>${usd(p.reserveUsd)}</td></tr>`).join("")}</tbody></table></div>`;
  } catch (e) { $("drill").innerHTML = `<div class="warn">${esc(e.message)}</div>`; }
}
function renderExamples() {
  const byAddr = new Map(census.pools.map((p) => [p.address, p]));
  const ex = census.examples, btns = [];
  const btn = (a, label) => { const p = byAddr.get(a); if (p) btns.push(
    `<button type="button" data-pool="${a}"><b>${label}: ${esc(p.name)}</b><span>${esc(p.dexName)} · ${usd(p.vol24Usd)}/24h · R ${x(p.repetition)} · ${num(p.uniqueTraders)} traders</span></button>`); };
  btn(ex.flagged, "Today's biggest echo candidate");
  btn(ex.control, "Today's biggest crowd");
  if (ex.sameToken) btn(ex.sameToken.hot, `Same token, two tapes (${esc(ex.sameToken.token ?? "")})`);
  $("examples").innerHTML = btns.length
    ? `<span class="lbl">Found live in today's census</span>` + btns.join("") : "";
}

/* ---------------- exports: displayed numbers only ---------------- */
function reportMd() {
  const { pools, band } = census, s = summarize(pools, threshold), b = summarize(band, threshold);
  const groups = crossClips();
  const line = (a) => { const r = tapes.get(a); if (!r?.tape) return null; const p = r.pool, t = r.tape;
    return `| ${p.name} | ${p.dexName} | ${usd(p.vol24Usd)} | ${x(p.repetition)} | ${t.tradeCount} trades / ${span(t.windowMinutes)} | ${t.walletCount} | ${pct(t.roundTripShare)} | ${clipText(t)} | ${TIER[t.tier]} |`; };
  const rows = (addrs) => addrs.map(line).filter(Boolean).join("\n");
  const at = (t) => { const q = summarize(pools, t); return `R ≥ ${t}: ${pct(q.share)} (${q.flagged.length} pools, ${usdFull(q.flaggedVol)})`; };
  return `# EchoTape — the Solana volume census, ${utc(census.fetchedAtUtc)}

**${usdFull(s.flaggedVol)} — ${pct(s.share)} of the ${usdFull(s.total)} of 24h volume in Solana's ${pools.length} busiest long-tail pools sits in ${s.flagged.length} pools where the average buyer or seller traded at least ${threshold} times in a day.** In the calm band ($50k–$300k/day, same reserve window) the same rule flags ${b.flagged.length} of ${band.length}.

Universe, exactly as queried from CoinGecko's megafilter: Solana, reported reserve $5k–$1M, ≥$50k 24h volume, top ${pools.length} by volume; calm band $50k–$300k. R = max(buys/buyers, sells/sellers), 24h. Median pool R ${x(median(pools.map((p) => p.repetition)), 1)}; calm-band maximum ${x(Math.max(...band.map((p) => p.repetition ?? 0)), 1)}.

Sensitivity (no magic threshold): ${at(20)} · ${at(50)} · ${at(100)}.

## Where the repetition lives
${dexRows(pools).slice(0, 7).map((d) => `- **${d.dexName}**: ${pct(d.share, 0)} of ${usd(d.vol)} sampled volume flagged (${d.flagged}/${d.pools} pools)`).join("\n")}

## The tape, opened (rule-picked: 12 largest flagged, 4 largest calm controls; most recent 300 trades each)
| Pool | DEX | 24h vol | R | Sample | Wallets | Round-trip | Fixed clips | Tier |
|---|---|---|---|---|---|---|---|---|
${rows(census.forensicSubjects.flagged)}
${rows(census.forensicSubjects.controls)}

RT = share of sampled dollars bought and sold back by the same wallet inside the printed window. Samples claim their window only and are never extrapolated to 24h volume.

## Cross-pool fingerprints
${groups.length ? groups.map((g) => `- **${g.amount} ${g.symbol ?? "quote"}** — exact clip in ${g.pools.length} pools: ${g.pools.map((p) => `${p.pool.name} (${p.count}/${p.n})`).join(", ")}`).join("\n")
  : "No exact clip was shared by two or more sampled pools in this count."}

## Limits, before you quote this
Aggregates and reported reserve are CoinGecko's (the flag stands on wallet repetition, not reserve). Wallets are not people — sybil fleets make R understate machines. Samples are the latest trades, not random. The universe is a declared top-200 long-tail sample, not all of Solana. Thresholds were calibrated post-hoc, hence the sensitivity line and controls. Arbitrage/market making are repetitive and legitimate (machine-heavy tier). Intent is not observable: this report makes no wash-trading accusation against any project or person.

Data by CoinGecko. R, RT, clips and tiers are EchoTape's own calculations, not CoinGecko fields. Generated ${utc(new Date().toISOString())} from the live page.`;
}
function threadText() {
  const { pools, band } = census, s = summarize(pools, threshold), b = summarize(band, threshold);
  const read = [...tapes.values()].filter((r) => r.tape);
  const echo = read.filter((r) => r.tape.tier === "echo-confirmed").sort((a, c) => c.pool.vol24Usd - a.pool.vol24Usd)[0];
  const crowd = census.forensicSubjects.controls.map((a) => tapes.get(a)).find((r) => r?.tape);
  const g = crossClips()[0];
  const posts = [
    `We counted Solana's long tail live today.\n\n${pct(s.share, 0)} of the 24h volume in its ${pools.length} busiest long-tail pools (${usd(s.flaggedVol, 0)} of ${usd(s.total, 0)}) sits in pools where the average buyer or seller traded ${threshold}+ times in a day.\n\nThe calm band next door? ${b.flagged.length} of ${band.length} pools. 🧵`,
    echo ? `Open the biggest flagged tape — ${echo.pool.name} on ${echo.pool.dexName}, ${usd(echo.pool.vol24Usd)}/24h:\n\n${echo.tape.tradeCount} recent trades. ${echo.tape.walletCount} wallets. ${pct(echo.tape.roundTripShare)} of every dollar bought and sold back by the same wallet, in ${span(echo.tape.windowMinutes)}.${echo.tape.clips.length ? `\n\nClips: ${clipText(echo.tape)}, to the lamport.` : ""}` : null,
    g ? `And it is not one pool's quirk. The exact ${g.amount} ${g.symbol ?? "quote"} clip shows up in ${g.pools.length} unrelated pools today: ${g.pools.map((p) => p.pool.name.split(" /")[0]).join(", ")}.\n\nCrowds don't agree on the lamport. Templates do.` : null,
    crowd ? `The control matters as much: ${crowd.pool.name}, ${usd(crowd.pool.vol24Usd)}/24h — ${crowd.tape.walletCount} wallets for ${crowd.tape.tradeCount} trades, ${pct(crowd.tape.roundTripShare)} round-trip.\n\nSame chain, same instrument. That's what a crowd looks like.` : null,
    `No "X% of Solana is fake" — intent isn't in the data. Just the count, the controls, the slider, and Solscan receipts for every wallet.\n\nEchoTape, data by @coingecko: ${location.origin}`,
  ].filter(Boolean);
  return posts.map((p, i) => `${i + 1}/${posts.length}\n${p}`).join("\n\n---\n\n");
}
function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const stamp = () => census.fetchedAtUtc.slice(0, 13).replace("T", "-") + "UTC";
function csv() {
  const head = "pool,dex,address,vol24_usd,reserve_usd,turnover,buys,sells,buyers,sellers,unique_traders,repetition_R,flagged_at_threshold,threshold,sample_trades,sample_window_min,sample_wallets,round_trip_share,fixed_clip_trade_share,clips,hhi,tier";
  const q = (v) => v == null ? "" : /[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
  return head + "\n" + census.pools.map((p) => { const t = tapes.get(p.address)?.tape;
    return [p.name, p.dexName, p.address, Math.round(p.vol24Usd), p.reserveUsd && Math.round(p.reserveUsd), p.turnover?.toFixed(2),
      p.buys, p.sells, p.buyers, p.sellers, p.uniqueTraders, p.repetition?.toFixed(2), flaggedAt(p) ? 1 : 0, threshold,
      t?.tradeCount, t?.windowMinutes?.toFixed(1), t?.walletCount, t?.roundTripShare?.toFixed(4), t?.fixedClipTradeShare?.toFixed(4),
      t ? clipText(t) : "", t?.hhi10000, t?.tier ?? ""].map(q).join(","); }).join("\n") +
    `\n# EchoTape census ${census.fetchedAtUtc} — data by CoinGecko; R/RT/clips/tiers are EchoTape's own calculations. Universe: Solana top-${census.pools.length} long-tail pools, reserve $5k-1M.\n`;
}

/* ---------------- wiring ---------------- */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-pool]");
  if (el) { e.preventDefault(); drill(el.dataset.pool); }
});
$("threshold").addEventListener("input", (e) => { threshold = +e.target.value; if (census) renderCensus(); });
document.querySelectorAll(".chips button").forEach((c) => c.addEventListener("click", () => {
  threshold = +c.dataset.t; $("threshold").value = threshold; if (census) renderCensus();
}));
$("checkform").addEventListener("submit", (e) => {
  e.preventDefault();
  const a = $("addr").value.trim();
  if (a) drill(a);
});
$("dl-csv").addEventListener("click", () => download(`echotape-census-${stamp()}.csv`, csv(), "text/csv"));
$("dl-json").addEventListener("click", () => download(`echotape-census-${stamp()}.json`,
  JSON.stringify({ fetchedAtUtc: census.fetchedAtUtc, threshold, universe: census.universe, pools: census.pools,
    band: census.band, tapes: [...tapes.values()].filter((r) => r.tape),
    note: "Data by CoinGecko; repetition/RT/clips/tiers are EchoTape's own calculations." }, null, 1), "application/json"));
$("dl-md").addEventListener("click", () => {
  const md = reportMd();
  const pre = $("report-preview"); pre.hidden = false; pre.textContent = md;
  download(`echotape-report-${stamp()}.md`, md, "text/markdown");
});
$("copy-thread").addEventListener("click", async (e) => {
  const t = threadText();
  const pre = $("report-preview"); pre.hidden = false; pre.textContent = t;
  try { await navigator.clipboard.writeText(t); e.target.textContent = "Thread copied ✓"; } catch { e.target.textContent = "Thread below ↓"; }
  setTimeout(() => (e.target.textContent = "Copy X thread"), 2500);
});
$("copy-link").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText(location.href); e.target.textContent = "Link copied ✓"; } catch {}
  setTimeout(() => (e.target.textContent = "Copy link"), 2500);
});

(async () => {
  const deep = new URLSearchParams(location.search).get("pool");
  try {
    const t0 = performance.now();
    census = await api("/api/census");
    dexRows(census.pools).forEach((d, i) => dexColor.set(d.dexName, DEX_COLORS[i % DEX_COLORS.length]));
    $("census").hidden = false;
    $("census-src").textContent = `CoinGecko megafilter · ${census.upstreamCalls} calls${census.cache?.hit ? ` · cached ${census.cache.ageSeconds}s ago` : ""} · counted ${utc(census.fetchedAtUtc)}`;
    renderCensus(); renderExamples();
    $("status").textContent = `Census counted in ${((performance.now() - t0) / 1000).toFixed(1)}s — ${census.pools.length} pools + ${census.band.length} calm-band controls, ${utc(census.fetchedAtUtc)}. Opening the tapes below…`;
    if (deep) drill(deep, { push: false });
    await loadTapes();
    $("status").textContent = `Live count · ${utc(census.fetchedAtUtc)} · ${census.pools.length} census pools, ${census.band.length} controls, ${tapes.size} tapes opened. Data by CoinGecko; refreshes every few minutes.`;
  } catch (e) {
    $("status").className = "status err";
    $("status").textContent = "The census could not be counted: " + e.message;
    if (deep) drill(deep, { push: false });
  }
})();
