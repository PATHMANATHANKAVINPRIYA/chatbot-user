import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";

function cors(req?: Request) {
  const origin = req?.headers.get("origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: cors(req) });
}

export async function POST(req: Request) {
  const headers = cors(req);
  const raw = await req.text().catch(() => "");
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }

  const code = typeof body?.code === "string" ? body.code.trim().slice(0, 100) : "";
  const visitorId = typeof body?.visitorId === "string" ? body.visitorId.trim().slice(0, 100) : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim().slice(0, 128) : "";
  const timeOnPageSeconds = Number(body?.timeOnPageSeconds);

  if (!code || !Number.isFinite(timeOnPageSeconds) || timeOnPageSeconds < 0) {
    return Response.json({ ok: false }, { status: 400, headers });
  }

  const supabase = getSupabaseAdmin() ?? getSupabase();
  if (!supabase) return Response.json({ ok: false }, { status: 500, headers });

  const seconds = Math.floor(timeOnPageSeconds);
  const payload = { time_on_page_seconds: seconds, last_seen_at: new Date().toISOString() };

  try {
    // Match by session_id first (most reliable), then fall back to code+visitor, then just code
    let q: any = supabase
      .from("link_clicks")
      .select("id")
      .eq("code", code)
      .order("clicked_at", { ascending: false })
      .limit(1);
    if (sessionId) q = q.eq("session_id", sessionId);
    else if (visitorId) q = q.eq("visitor_id", visitorId);
    const { data, error: selectErr } = await q;
    if (selectErr) console.error("[track] select error:", selectErr);

    const id = (data?.[0] as any)?.id;
    if (id) {
      const { error: updateErr } = await supabase.from("link_clicks").update(payload).eq("id", id);
      if (updateErr) console.error("[track] update error:", updateErr);
    } else {
      console.log("[track] no click row found for code:", code, "session:", sessionId, "visitor:", visitorId);
      const { data: link, error: linkErr } = await supabase
        .from("tracked_links")
        .select("id,vendor_id,target_url,session_id,question")
        .eq("code", code)
        .maybeSingle();
      if (linkErr) console.error("[track] tracked_links lookup error:", linkErr);

      if (link) {
        const { error: insertErr } = await supabase.from("link_clicks").insert({
          vendor_id: (link as any).vendor_id,
          tracked_link_id: (link as any).id,
          code,
          visitor_id: visitorId || null,
          session_id: sessionId || (link as any).session_id || null,
          question: (link as any).question || null,
          target_url: (link as any).target_url || null,
          clicked_at: new Date().toISOString(),
          ...payload,
        });
        if (insertErr) console.error("[track] insert error:", insertErr);
      } else {
        console.error("[track] no tracked_link found for code:", code);
      }
    }
  } catch (e) {
    console.error("[track] unexpected error:", e);
  }

  return Response.json({ ok: true }, { headers });
}
