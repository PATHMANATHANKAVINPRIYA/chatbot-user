import { getSupabase, getSupabaseAdmin } from "./supabase";

const URL_RE = /https?:\/\/[^\s)>"\']+/g;

function makeCode() {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}

export async function trackReplyLinks(args: {
  vendorId: string;
  sessionId?: string;
  question?: string;
  reply: string;
  origin: string;
}): Promise<string> {
  const { vendorId, sessionId, question, reply } = args;
  if (!reply) return reply;

  const supabase = getSupabaseAdmin() ?? getSupabase();
  if (!supabase) return reply;

  const matches = reply.match(URL_RE) || [];
  const urls = Array.from(new Set(matches.map((u) => u.replace(/[.,;:!?]+$/, ""))))
    .filter((u) => /^https?:\/\//i.test(u))
    .filter((u) => !/\/go\/[a-z0-9]+$/i.test(u))
    .slice(0, 20);
  if (urls.length === 0) return reply;

  const replacements: Record<string, string> = {};
  for (const url of urls) {
    const code = makeCode();
    const { error } = await supabase.from("tracked_links").insert({
      vendor_id: vendorId,
      code,
      target_url: url,
      session_id: sessionId || null,
      question: (question || "").slice(0, 500) || null,
    });
    if (error) {
      console.error("tracked_links insert error", error);
      // Fall back to original URL so the link still works.
      continue;
    }
    replacements[url] = `${args.origin}/go/${code}`;
  }

  let result = reply;
  for (const [original, tracked] of Object.entries(replacements)) {
    result = result.split(original).join(tracked);
  }
  return result;
}
