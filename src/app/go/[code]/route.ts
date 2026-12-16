import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const supabase = getSupabaseAdmin() ?? getSupabase();
  if (!supabase) return NextResponse.redirect(new URL("/", req.url));

  const { data: link } = await supabase
    .from("tracked_links")
    .select("id,vendor_id,code,target_url,session_id,question")
    .eq("code", code)
    .maybeSingle();

  if (!link) return NextResponse.redirect(new URL("/", req.url));

  // anonymous visitor id
  let visitorId = req.cookies.get("pv_vid")?.value || "";
  if (!visitorId) visitorId = Math.random().toString(36).slice(2, 10);

  // record click (best-effort)
  const { error: insertErr } = await supabase.from("link_clicks").insert({
    vendor_id: link.vendor_id,
    tracked_link_id: link.id,
    code: link.code,
    visitor_id: visitorId,
    session_id: link.session_id || null,
    question: link.question || null,
    target_url: link.target_url,
    clicked_at: new Date().toISOString(),
  });
  if (insertErr) console.error("[go] link_clicks insert error:", insertErr);

  // Pass tracking info in URL params so track.js on vendor site can report time-on-page (no localStorage).
  let dest = link.target_url;
  try {
    const u = new URL(link.target_url);
    u.searchParams.set("pv_code", link.code);
    u.searchParams.set("pv_vid", visitorId);
    if (link.session_id) u.searchParams.set("pv_sid", link.session_id);
    dest = u.toString();
  } catch {
    // keep original
  }

  const res = NextResponse.redirect(dest);
  res.cookies.set("pv_vid", visitorId, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  return res;
}