import { getPublicConfig } from "@/lib/bot";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const vendorId = url.searchParams.get("vendorId") ?? "default";
  const origin = req.headers.get("origin") || url.searchParams.get("origin") || req.headers.get("referer");
  return Response.json(await getPublicConfig(vendorId, origin), {
    headers: { "Access-Control-Allow-Origin": "*" }, // embed.js reads this from the vendor site
  });
}
