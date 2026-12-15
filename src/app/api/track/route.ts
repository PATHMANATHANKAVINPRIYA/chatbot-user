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
    let q: any = supabase
      .from("link_clicks")
      .select("id")
      .eq("code", code)
      .order("clicked_at", { ascending: false })
      .limit(1);
    if (visitorId) q = q.eq("visitor_id", visitorId);
    if (sessionId) q = q.eq("session_id", sessionId);
    const { data } = await q;

    const id = (data?.[0] as any)?.id;
    if (id) {
      await supabase.from("link_clicks").update(payload).eq("id", id);
    } else {
      await supabase.from("link_clicks").update(payload).eq("code", code);
    }
  } catch {
    // best-effort
  }

  return Response.json({ ok: true }, { headers: cors() });
}
