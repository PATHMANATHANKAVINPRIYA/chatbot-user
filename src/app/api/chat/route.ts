import { answer } from "@/lib/bot";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const vendorId = typeof body?.vendorId === "string" ? body.vendorId : "default";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 1000) : "";
  if (!message) return Response.json({ error: "Message is required" }, { status: 400 });
  try {
    return Response.json(await answer(vendorId, message));
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
