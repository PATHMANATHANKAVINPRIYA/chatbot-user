import { getPublicConfig } from "@/lib/bot";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const vendorId = url.searchParams.get("vendorId") ?? "default";
  const botId = url.searchParams.get("botId") ?? undefined;
  const origin = req.headers.get("origin") || url.searchParams.get("origin") || req.headers.get("referer");
  return Response.json(await getPublicConfig(vendorId, origin, botId), {
    headers: { "Access-Control-Allow-Origin": "*" }, // embed.js reads this from the vendor site
  });
}

