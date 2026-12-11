import { getSupabase } from "./supabase";

export const CHATBOT_UNAVAILABLE_MESSAGE =
  "This chatbot is currently unavailable. Please try again later.";

type VendorStatusRow = {
  status?: string | null;
};

/**
 * Returns true when the chatbot is allowed to answer for this vendor.
 * If status cannot be determined (missing DB/config/row), default to enabled
 * so existing vendors are not accidentally blocked.
 */
export async function isChatbotEnabled(vendorId: string): Promise<boolean> {
  if (!vendorId || vendorId === "default") return true;

  const supabase = getSupabase();
  if (!supabase) return true;

  const { data, error } = await supabase
    .from("vendors")
    .select("status")
    .eq("id", vendorId)
    .maybeSingle<VendorStatusRow>();

  if (error || !data) return true;

  const status = (data.status || "").toLowerCase();
  if (status === "blocked" || status === "inactive" || status === "disabled") return false;

  return true;
}
