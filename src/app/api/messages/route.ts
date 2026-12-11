import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";

const VENDOR_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const vendorId = (searchParams.get("vendorId") || "").trim();
  const sessionId = (searchParams.get("sessionId") || "").trim();

  if (!VENDOR_ID_RE.test(vendorId) || !SESSION_ID_RE.test(sessionId)) {
    return Response.json({ messages: [] });
  }

  const supabase = getSupabaseAdmin() ?? getSupabase();
  if (!supabase) return Response.json({ messages: [] });

  const { data, error } = await supabase
    .from("chat_messages")
    .select("id,role,message,source,created_at")
    .eq("vendor_id", vendorId)
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true })
    .limit(200);

  if (error || !data) return Response.json({ messages: [] });

  return Response.json({ messages: data });
}
