import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: cors() });
}

export async function POST(req: Request) {
  const raw = await req.text().catch(() => "");
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }

  const code = typeof body?.code === "string" ? body.code.trim().slice(0, 100) : "";
  const visitorId = typeof body?.visitorId === "string" ? body.visitorId.trim().slice(0, 100) : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim().slice(0, 128) : "";
  const timeOnPageSeconds = Number(body?.timeOnPageSeconds);

  if (!code || !Number.isFinite(timeOnPageSeconds) || timeOnPageSeconds < 0) {
    return Response.json({ ok: false }, { status: 400, headers: cors() });
  }

  const supabase = getSupabaseAdmin() ?? getSupabase();
  if (!supabase) return Response.json({ ok: false }, { status: 500, headers: cors() });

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
    const { data } = await q;

    const id = (data?.[0] as any)?.id;
    if (id) {
      await supabase.from("link_clicks").update(payload).eq("id", id);
    } else {
      // No click row found (e.g. redirect insert failed). Create one so time is still tracked.
      const { data: link } = await supabase
        .from("tracked_links")
        .select("id,vendor_id,target_url,session_id,question")
        .eq("code", code)
        .maybeSingle();

      if (link) {
        await supabase.from("link_clicks").insert({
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
      } else {
        await supabase.from("link_clicks").update(payload).eq("code", code);
      }
    }
  } catch {
    // best-effort
  }

  return Response.json({ ok: true }, { headers: cors() });
}
