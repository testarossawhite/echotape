// Vercel serverless entry: every /api/* route, handled by the same
// api-core.mjs the long-lived Node server runs. Static frontend from
// public/; COINGECKO_API_KEY from project env vars, server-side only.
// A cold census is 13 megafilter calls, so vercel.json pins maxDuration.
import { handleApiSafely } from "../api-core.mjs";

export default async function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!(await handleApiSafely(req, res, url))) {
    res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ error: "Unknown API route." }));
  }
}
