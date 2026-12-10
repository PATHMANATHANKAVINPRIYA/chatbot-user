const TIMEOUT_MS = 15000;

type Provider = (system: string, user: string) => Promise<string | undefined>;

// NVIDIA (OpenAI-compatible API)
const callNvidia: Provider = async (system, user) => {
  const key = process.env.NVIDIA_API_KEY;
  if (!key) throw new Error("NVIDIA_API_KEY is not set");
  const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.NVIDIA_MODEL || "meta/llama-3.3-70b-instruct",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      max_tokens: 500,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`NVIDIA ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim();
};

// Google Gemini
const callGemini: Provider = async (system, user) => {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 500 },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text ?? "")
    .join("")
    .trim();
};

const PROVIDERS: Record<string, Provider> = { nvidia: callNvidia, gemini: callGemini };

/** Tries each provider in order and returns the first answer, or null if all fail. */
export async function generateAnswer(system: string, user: string): Promise<string | null> {
  const order = (process.env.AI_PROVIDER_ORDER || "nvidia,gemini").split(",").map((s) => s.trim());
  for (const name of order) {
    const provider = PROVIDERS[name];
    if (!provider) continue;
    try {
      const text = await provider(system, user);
      if (text) return text;
    } catch (err) {
      console.error(`[ai] ${name} failed:`, err); // server log only, never sent to the user
    }
  }
  return null;
}
