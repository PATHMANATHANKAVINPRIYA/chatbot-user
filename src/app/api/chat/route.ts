import { answer, getPublicConfig } from "@/lib/bot";
import { CHATBOT_UNAVAILABLE_MESSAGE, isChatbotEnabled } from "@/lib/chatbot-guard";
import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";
import { trackReplyLinks } from "@/lib/track-links";


export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const vendorId = typeof body?.vendorId === "string" ? body.vendorId : "default";
  const botId = typeof body?.botId === "string" ? body.botId.trim().slice(0, 128) : "";
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim().slice(0, 128) : "";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 1000) : "";
  if (!message) return Response.json({ error: "Message is required" }, { status: 400 });

  if (!(await isChatbotEnabled(vendorId))) {
    return Response.json({ error: "vendor_inactive", reply: CHATBOT_UNAVAILABLE_MESSAGE }, { status: 403 });
  }

  // Domain restriction (if configured in appearance settings)
  const domain = typeof body?.domain === "string" ? body.domain : "";
  const origin = domain || req.headers.get("origin") || req.headers.get("referer");
  const cfgCheck = await getPublicConfig(vendorId, origin, botId || undefined);
  if (!cfgCheck.domainAllowed) {
    return Response.json({ error: "domain_not_allowed", reply: "This chatbot is not available on this domain." }, { status: 403 });
  }

  // Blocked customer check (by session -> customer)
  if (sessionId) {
    const supabase = getSupabaseAdmin() ?? getSupabase();
    if (supabase) {
      const { data: session } = await supabase
        .from("chat_sessions")
        .select("customer_id")
        .eq("vendor_id", vendorId)
        .eq("session_id", sessionId)
        .maybeSingle();
      const customerId = (session?.customer_id as string | undefined) ?? null;
      if (customerId) {
        const { data: customer } = await supabase
          .from("chat_customers")
          .select("status")
          .eq("id", customerId)
          .maybeSingle();
        if ((customer?.status as string | undefined) === "blocked") {
          return Response.json({ error: "blocked", reply: "This chat is unavailable for this contact." }, { status: 403 });
        }
        // touch last_seen_at
        await supabase.from("chat_sessions").update({ last_seen_at: new Date().toISOString(), bot_id: botId || null }).eq("vendor_id", vendorId).eq("session_id", sessionId);
      }
    }
  }

  try {
    const result = await answer(vendorId, message, botId || undefined);

    // Rewrite links in the reply to tracked /go/<code> links and store them (best-effort).
    let reply = String(result.reply || "");
    try {
      const origin = new URL(req.url).origin;
      reply = await trackReplyLinks({
        vendorId,
        sessionId: sessionId || undefined,
        question: message,
        reply,
        origin,
      });
    } catch (err) {
      console.error("trackReplyLinks error", err);
    }
    const trackedResult = { ...result, reply };

    // Store chat messages (best-effort)
    try {
      const sb = getSupabaseAdmin() ?? getSupabase();
      if (sb) {
        let customerId: string | null = null;
        if (sessionId) {
          const { data: session } = await sb
            .from("chat_sessions")
            .select("customer_id")
            .eq("vendor_id", vendorId)
            .eq("session_id", sessionId)
            .maybeSingle();
          customerId = (session?.customer_id as string | undefined) ?? null;
        }
        await sb.from("chat_messages").insert([
          { vendor_id: vendorId, bot_id: botId || null, customer_id: customerId, session_id: sessionId || "unknown", role: "user", message, source: null },
          { vendor_id: vendorId, bot_id: botId || null, customer_id: customerId, session_id: sessionId || "unknown", role: "bot", message: String(trackedResult.reply || ""), source: String((trackedResult as any).source || "") },
        ]);
      }
    } catch (err) {
      console.error("chat_messages insert error", err);
    }

    return Response.json(trackedResult);
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

