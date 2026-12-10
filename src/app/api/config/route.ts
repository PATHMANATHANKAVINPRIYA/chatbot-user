import { getPublicConfig } from "@/lib/bot";

export async function GET(req: Request) {
  const vendorId = new URL(req.url).searchParams.get("vendorId") ?? "default";
  return Response.json(await getPublicConfig(vendorId), {
    headers: { "Access-Control-Allow-Origin": "*" }, // embed.js reads this from the vendor site
  });
}
