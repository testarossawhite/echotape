# EchoTape — the Solana volume census

**How much of Solana's long-tail volume is a crowd, and how much is twenty
wallets trading with themselves? EchoTape counts it live, pool by pool, and
shows the receipts.**

Volume is the number every screener sorts by, and the easiest number on
Solana to manufacture. EchoTape is a live analytics tool — not a one-off
article — that answers the question every long-tail trader, writer and
launchpad team actually has: *is this volume real people?*

In the count photographed below (**2026-12-11 09:51 UTC**; the page recounts
live, so your numbers will differ):

> **$218.6M — 46.7% of the $468.2M of 24h volume in Solana's 200 busiest
> long-tail pools sat in 36 pools where the average buyer or seller traded
> at least 50 times in a day.** The same rule flagged **0 of 60** pools in
> the calm band next door. On PumpSwap, 74% of sampled volume was flagged.
> Opening the tapes: the biggest flagged pool's last 300 trades came from
> **5 wallets, 99.6% round-trip**; three unrelated tokens were trading in
> the identical **5.65 / 9.65 SOL clips, to the lamport**; and the largest
> calm controls read 77–214 wallets per 300 trades, one at **0.1%
> round-trip**. Same chain, same instrument, two different species.

<!-- LIVE_LINKS -->
**Live app:** _link added at submission_ · **Demo video (≤3 min):** _link
added at submission_ · **Repo:** this repository.
<!-- /LIVE_LINKS -->

Built for the **CoinGecko × Superteam "Long Tail" hackathon, Analytics, Data
& Media track**. Data by [CoinGecko](https://www.coingecko.com/en/api).

![The census](docs/screenshot-1-census.png)
![Repetition vs turnover, and where it lives](docs/screenshot-2-scatter.png)
![The tape, opened — flagged pools against controls](docs/screenshot-3-tape.png)
![One pool drilled to the wallet](docs/screenshot-4-drilldown.png)

## What it does

1. **The census (layer 1).** The top 200 Solana pools by 24h volume with
   reported reserve $5k–$1M — the long tail, with major venues excluded by
   design — plus a 60-pool calm band ($50k–$300k/day) as a standing control
   group. Every pool gets **R = max(buys/buyers, sells/sellers)** from
   CoinGecko's per-pool transaction aggregates. A mechanical headline, a
   **sensitivity slider (20×/50×/100× and everything between)** that moves
   every number, a log–log repetition-vs-turnover scatter coloured by DEX,
   a per-DEX panel, the calibration strip, and the flagged board.
2. **The tape, opened (layer 2).** Rule-picked subjects — the 12 largest
   flagged pools and the 4 largest calm controls, never hand-chosen — each
   read trade by trade: most recent 300 trades, wallets, both-sides wallets,
   **round-trip share RT**, **fixed clips** (exact money-side amounts
   repeated 10+ times), HHI, and a tier. **Cross-pool fingerprints** surface
   exact clips shared by unrelated tokens — shared machine tooling a per-pool
   score can never see. If a day has no shared clip, the panel says so.
3. **Check any pool.** Paste a pool address or a token mint (or click an
   example **found live in today's census** — nothing is pinned, because
   examples rot in hours). Up to 1,200 trades via cursor pagination, 7-day
   lookback so a pool whose machines stopped yesterday still reads, the
   wallet table with Solscan links, transaction receipts, and the same
   token's other pools beside it. Deep links: `/?pool=<address>`.
4. **Take it with you.** CSV and JSON of the full census + tapes, a dated
   **Markdown report generator** and an **X thread generator** filled only
   with the numbers currently on the page — threshold, universe, controls
   and limits included, so the number travels with its caveats. This is the
   tool that makes the daily story, every day.
5. **Method & limits on the same page**, before anyone quotes us.

## How CoinGecko API is used

CoinGecko's onchain API (Analyst plan) is the entire product — there is no
other market-data source, and no fake/demo data anywhere:

| Endpoint | What it powers |
|---|---|
| `GET /onchain/pools/megafilter` (`networks=solana`, `sort=h24_volume_usd_desc`, reserve/volume windows, `include=dex,base_token,quote_token`, pages 1–10 + 1–3) | The census and calm band. The decisive fields are `transactions.h24.{buys,sells,buyers,sellers,unique_traders}` — per-pool wallet counts next to trade counts are what make a repetition census possible in 13 calls. |
| `GET /onchain/networks/solana/pools/{pool}/trades?trading_period=7d&per_page=300&cursor=` | Every tape: wallet-level forensics, round-trip share, exact clips, HHI, Solscan receipts. Cursor pagination takes drilldowns to 1,200 trades; the 7-day lookback reads pools whose machines already switched off. |
| `GET /onchain/networks/solana/pools/{pool}` | Single-pool drilldown aggregates (incl. pool fee). |
| `GET /onchain/networks/solana/tokens/{token}/pools` | Token lookup and the same-token-other-pools contrast. |

A cold page is **29 CoinGecko calls** (13 census + 16 tapes; census pools are
never re-read), at most 4 in flight, cached server-side (census 8 min, tapes
5 min) with the data's age printed. A 429 is a hard stop, surfaced as-is. The
key lives only in the server environment; the browser talks to four narrow
routes (`/api/census`, `/api/pool`, `/api/token`, `/api/health`) — there is
no raw proxy to abuse, and per-client rate limiting sits in front.

Attribution: "Data by CoinGecko" in the header, per-panel source lines, and
the footer. **R, RT, clips, HHI, flags and tiers are EchoTape's own
calculations, not CoinGecko fields** — labelled that way everywhere they
appear.

## How Solana is used

Solana is the chain being counted, at transaction level. The census is
Solana long-tail DEX structure as it actually is — PumpSwap launch pools,
Meteora, Orca, Raydium CLMM, ZeroFi, Humidifi — and every claim drills down
to Solana wallets and transaction signatures, each linked to **Solscan** so
a reader can verify the receipts on-chain in one click. During calibration
we cross-checked CoinGecko tape entries against a public Solana RPC
(slot and block time matched exactly), and clip detection keys on exact
SOL/USDC/USDT amounts — lamport-level behaviour, not USD approximations.
Addresses are validated as base58 Solana addresses; pools, mints and
wallets are never confused (a same-symbol copycat mint is a different token,
and EchoTape treats it as one).

## Methodology

**Two layers, never mixed.**

- **Layer 1 — repetition.** Trades-per-trader is too blunt (machines ride a
  crowd of launch buyers); one-sided repetition is sharp. Calibration,
  2026-12-11: median sells-per-seller 8.0 in the top 200, the entire calm
  band topped out at 29.1, the worst pool hit 647. The default flag
  **R ≥ 50** is ~6× that median and above the whole calm band — and because
  any threshold is a choice made post-hoc, the slider, the calm band and the
  sensitivity line (that morning: 20× → 53.6%, 50× → 46.7%, 100× → 43.2%)
  are always on the page. The flag stands on wallet repetition, **not** on
  reported reserve: a reserve can be spoofed, so turnover is colour, not
  evidence.
- **Layer 2 — the tape.** **RT = Σ 2·min(buy$, sell$) / total$** per wallet
  over the sample window. In calibration, echo samples ran 98.7–99.7% and
  the nearest control 74.4%; tiers sit in that gap and we print it:
  **echo-confirmed** RT ≥ 90% · **machine-heavy** census-flagged or RT 60–90%
  (arbitrage and market making live here, un-accused) · **crowd-like** the
  rest · under 20 trades, no call at all. A sample claims **only its printed
  window** and is never extrapolated into "% of 24h volume".
- **Words we refuse.** Intent is not observable in market data, so EchoTape
  never says "wash trading" and never says "X% of Solana volume is fake".
  The headline is mechanical on purpose: dollars sitting in pools whose
  average buyer or seller traded at least N times.

## Limits, plainly

- Aggregates and reported reserve are CoinGecko's; reserve can lie (hence
  repetition-first design).
- Wallets are not people: sybil fleets of one-trade buyers make R
  **understate** the machines. The bias runs against our headline.
- Samples are the latest trades, not random ones — in a hot pool, 300 trades
  can be one minute of bot burst. Every window is printed.
- The universe is a declared bias: top-200, reserve $5k–$1M, unit = pool,
  one token can appear several times. Not "all of Solana".
- Thresholds were calibrated post-hoc on one distribution — hence slider,
  calm band and controls beside every claim.
- Routers exist: if one address does almost everything in a sample, the UI
  says "check the router" instead of crowning an echo.
- Examples rot in hours; one-click examples are found in today's census,
  never pinned, and tape windows tell you when you are reading history.

## Run it

Zero dependencies. Node ≥ 20.

```bash
cp .env.example .env        # add COINGECKO_API_KEY (onchain/megafilter access)
npm start                   # http://localhost:3000
npm test                    # 26 method tests
```

Without a key the server says so and shows nothing invented — EchoTape is
live numbers or no numbers.

**Deploy (Vercel):** import the repo, set `COINGECKO_API_KEY` in project env
vars, deploy. `vercel.json` serves `public/` and runs the same `api-core.mjs`
as a serverless function (`maxDuration` pinned for the cold census). Any
Node host works too: `node server.mjs` with `PORT`.

## Layout

```
lib.mjs          the tested method: R, RT, clips, HHI, tiers, selection rules
api-core.mjs     CoinGecko access, cache, rate limits, the four narrow routes
server.mjs       zero-dependency Node server (static + API)
api/[...path].js Vercel entry, same api-core
public/          the page (no framework, hand-rolled SVG scatter)
test.mjs         26 tests; fixtures are real CoinGecko responses captured
                 2026-12-11, labelled, used for tests only
docs/            screenshots from the live 2026-12-11 09:51 UTC count
```

## License

MIT. Market data by CoinGecko; not financial advice. A flag is repetition,
not an accusation.
