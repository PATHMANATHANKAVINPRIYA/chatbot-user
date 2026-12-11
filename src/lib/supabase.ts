import { createClient } from "@supabase/supabase-js";

export type BotSettingsRow = {
  vendor_id: string;
  bot_name: string;
  header_subtitle: string;
  primary_color: string;
  secondary_color?: string | null;
  color_mode?: "solid" | "gradient" | null;
  position: "left" | "right";
  welcome_messages: string[];
  quick_replies: string[];
  teaser_message: string;
  allowed_domains?: string[] | null;
  launcher_icon?: "chat" | "bot" | null;
  send_button_color?: string | null;
  use_brand_color_for_send_button?: boolean | null;
  show_call_icon?: boolean | null;
  support_phone?: string | null;
};

export type TrainingDocumentRow = {
  id: number | string;
  vendor_id: string;
  title: string;
  content: string;
};

export function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * Server-only privileged client (bypasses RLS) for writing leads.
 * Set SUPABASE_SECRET_KEY (sb_secret_..., Dashboard â†’ Settings â†’ API Keys)
 * or the legacy SUPABASE_SERVICE_ROLE_KEY in .env.local â€” never NEXT_PUBLIC_*.
 * Returns null when no secret key is configured; callers fall back to
 * getSupabase(), which needs an anon INSERT policy on chat_leads.
 */
export function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type ChatLeadRow = {
  vendor_id: string;
  session_id: string;
  name: string;
  contact_type: ContactType;
  contact: string;
};

export type ContactType = "email" | "phone";

const VENDOR_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export async function getBotSettings(vendorId: string): Promise<BotSettingsRow | null> {
  if (!VENDOR_ID_RE.test(vendorId)) return null;
  const supabase = getSupabase();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("bot_settings")
    .select("*")
    .eq("vendor_id", vendorId)
    .maybeSingle();

  if (error || !data) return null;
  return data as BotSettingsRow;
}

export async function getTrainingDocuments(vendorId: string): Promise<TrainingDocumentRow[]> {
  if (!VENDOR_ID_RE.test(vendorId)) return [];
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("training_documents")
    .select("id, vendor_id, title, content")
    .eq("vendor_id", vendorId)
    .order("created_at", { ascending: true });

  if (error || !data) return [];
  return data as TrainingDocumentRow[];
}

export type AiModelRow = {
  id: string;
  name: string;
  provider: string;
  base_url: string | null;
  api_key: string;
  model_id: string;
  is_active: boolean;
  sort_order: number;
};

async function getAdminClient() {
  const { getSupabaseAdmin } = await import("./supabase-admin");
  return getSupabaseAdmin();
}

export async function getVendorSelectedModelIds(vendorId: string): Promise<string[]> {
  if (!VENDOR_ID_RE.test(vendorId)) return [];
  const supabase = (await getAdminClient()) ?? getSupabase();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from("vendor_ai_models")
    .select("ai_model_id,sort_order")
    .eq("vendor_id", vendorId)
    .order("sort_order", { ascending: true });

  if (!error && data && data.length > 0) {
    return data.map((r: { ai_model_id: string }) => r.ai_model_id).filter(Boolean);
  }

  // Legacy fallback (single column)
  const { data: vendor } = await supabase.from("vendors").select("ai_model_id").eq("id", vendorId).maybeSingle();
  const legacy = (vendor?.ai_model_id as string | null) ?? null;
  return legacy ? [legacy] : [];
}

export async function getActiveAiModels(): Promise<AiModelRow[]> {
  const supabase = await getAdminClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("ai_models")
    .select("id,name,provider,base_url,api_key,model_id,is_active,sort_order")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data as AiModelRow[];
}

export async function getAiModelById(id: string): Promise<AiModelRow | null> {
  const supabase = await getAdminClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("ai_models")
    .select("id,name,provider,base_url,api_key,model_id,is_active,sort_order")
    .eq("id", id)
    .eq("is_active", true)
    .maybeSingle();
  if (error || !data) return null;
  return data as AiModelRow;
}
