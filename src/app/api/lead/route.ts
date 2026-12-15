import { getSupabase, getSupabaseAdmin } from "@/lib/supabase";

const VENDOR_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidPhone(value: string) {
  const digits = value.replace(/[\s\-()+]/g, "");
  return /^\+?\d{7,15}$/.test(digits);
}

function isValidName(value: string) {
  return value.length >= 2 && value.length <= 60 && /^[\p{L}\p{M}' .-]+$/u.test(value);
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    const vendorId = clean(body?.vendorId, 64);
    const botId = clean(body?.botId, 64);
    const sessionId = clean(body?.sessionId, 128);
    const name = clean(body?.name, 60).replace(/\s+/g, " ");
    const contactType = clean(body?.contactType, 10);
    const contactRaw = clean(body?.contact, 120);
    const contact = contactType === "email" ? contactRaw.toLowerCase() : contactRaw;

    if (!VENDOR_ID_RE.test(vendorId)) {
      return Response.json({ error: "Invalid vendorId" }, { status: 400 });
    }
    if (!SESSION_ID_RE.test(sessionId)) {
      return Response.json({ error: "Invalid sessionId" }, { status: 400 });
    }
    if (!isValidName(name)) {
      return Response.json({ error: "Invalid name" }, { status: 400 });
    }
    if (contactType !== "email" && contactType !== "phone") {
      return Response.json({ error: "Invalid contact type" }, { status: 400 });
    }
    if (contactType === "email" && !isValidEmail(contact)) {
      return Response.json({ error: "Invalid email" }, { status: 400 });
    }
    if (contactType === "phone" && !isValidPhone(contact)) {
      return Response.json({ error: "Invalid phone number" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin() ?? getSupabase();
    if (!supabase) {
      return Response.json({ error: "Database not configured" }, { status: 500 });
    }

  // Create or reuse customer by unique contact (per vendor).
  let findQ = supabase
    .from("chat_customers")
    .select("id,name,status")
    .eq("vendor_id", vendorId)
    .eq("contact_type", contactType)
    .eq("contact", contact);
  if (botId) findQ = findQ.eq("bot_id", botId);
  const { data: existing, error: findError } = await findQ.maybeSingle();

  if (findError) {
    console.error("chat_customers find error", findError);
    // Fall back to legacy chat_leads upsert so existing installs don't break.
  }

  let customerId: string | null = (existing?.id as string | undefined) ?? null;
  let blocked = (existing?.status as string | undefined) === "blocked";

  if (customerId) {
    if (blocked) {
      return Response.json({ error: "blocked", message: "This contact has been blocked." }, { status: 403 });
    }
    await supabase
      .from("chat_customers")
      .update({ name, last_session_id: sessionId, bot_id: botId || null, updated_at: new Date().toISOString() })
      .eq("id", customerId);
  } else if (!findError) {
    const { data: created, error: createError } = await supabase
      .from("chat_customers")
      .insert({
        vendor_id: vendorId,
        bot_id: botId || null,
        name,
        contact_type: contactType,
        contact,
        status: "active",
        last_session_id: sessionId,
      })
      .select("id,status")
      .single();

    if (createError) {
      // Race/unique conflict: fetch existing
      let againQ = supabase
        .from("chat_customers")
        .select("id,status")
        .eq("vendor_id", vendorId)
        .eq("contact_type", contactType)
        .eq("contact", contact);
      if (botId) againQ = againQ.eq("bot_id", botId);
      const { data: again } = await againQ.maybeSingle();
      customerId = (again?.id as string | undefined) ?? null;
      blocked = (again?.status as string | undefined) === "blocked";
      if (blocked) return Response.json({ error: "blocked", message: "This contact has been blocked." }, { status: 403 });
      if (customerId) {
        await supabase.from("chat_customers").update({ name, last_session_id: sessionId, bot_id: botId || null, updated_at: new Date().toISOString() }).eq("id", customerId);
      }
    } else {
      customerId = (created?.id as string | undefined) ?? null;
    }
  }

  // Store session (new session per login; keeps history for vendor)
  if (customerId) {
    const { error: sessionError } = await supabase.from("chat_sessions").upsert(
      {
        vendor_id: vendorId,
        bot_id: botId || null,
        customer_id: customerId,
        session_id: sessionId,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "vendor_id,session_id" }
    );
    if (sessionError) console.error("chat_sessions upsert error", sessionError);
  }

  // Legacy compatibility: also upsert chat_leads
  const { error: leadError } = await supabase.from("chat_leads").upsert(
    {
      vendor_id: vendorId,
      bot_id: botId || null,
      session_id: sessionId,
      name,
      contact_type: contactType,
      contact,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "vendor_id,session_id", ignoreDuplicates: true }
  );
  if (leadError) {
    console.error("chat_leads upsert error", leadError);
    // Don't fail the whole request if new tables worked.
    if (!customerId) {
      return Response.json({ error: "Could not save details", detail: leadError.message }, { status: 500 });
    }
  }

    return Response.json({ ok: true, customerId, sessionId });
  } catch (e) {
    console.error("lead route error", e);
    return Response.json({ error: "Could not save details", detail: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
