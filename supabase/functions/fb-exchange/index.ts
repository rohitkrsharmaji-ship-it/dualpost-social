// DualPost Social: swap a short-lived Facebook user token (1-2 h) for a long-lived one (~60 days).
// Page tokens fetched with the long-lived token do not expire, so you rarely need to log in again.
// The App Secret stays here on the server (Supabase secret), never in the browser.
//
// Deploy once:
//   supabase secrets set FB_APP_ID=991455590408714 FB_APP_SECRET=<your app secret>
//   supabase functions deploy fb-exchange --no-verify-jwt
const APP_ID = Deno.env.get("FB_APP_ID") ?? "";
const APP_SECRET = Deno.env.get("FB_APP_SECRET") ?? "";
const ALLOWED_ORIGIN = "https://rohitsharmadigital9966-hub.github.io";
const VER = "v23.0";

const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!APP_ID || !APP_SECRET) return json({ error: "Server not configured" }, 500);
  let token = "";
  try { token = String((await req.json()).token || ""); } catch { /* ignore */ }
  if (!token) return json({ error: "token missing" }, 400);

  // Make sure the token really belongs to this app before exchanging it.
  const dbg = await fetch(`https://graph.facebook.com/${VER}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${APP_ID}|${APP_SECRET}`).then((r) => r.json());
  if (!dbg?.data?.is_valid || String(dbg.data.app_id) !== APP_ID) return json({ error: "invalid token" }, 401);

  const u = new URL(`https://graph.facebook.com/${VER}/oauth/access_token`);
  u.searchParams.set("grant_type", "fb_exchange_token");
  u.searchParams.set("client_id", APP_ID);
  u.searchParams.set("client_secret", APP_SECRET);
  u.searchParams.set("fb_exchange_token", token);
  const r = await fetch(u).then((x) => x.json());
  if (!r?.access_token) return json({ error: r?.error?.message || "exchange failed" }, 400);
  return json({ access_token: r.access_token, expires_in: r.expires_in || 60 * 86400 });
});
