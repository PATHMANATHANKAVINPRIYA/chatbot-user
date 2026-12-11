const TIMEOUT_MS = 15000;

export type AiModelConfig = {
  provider: string;
  base_url?: string | null;
  api_key: string;
  model_id: string;
  name?: string;
};

async function callGemini(model: AiModelConfig, system: string, user: string): Promise<string | undefined> {
  const base = (model.base_url || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
  const url = `${base}/models/${encodeURIComponent(model.model_id)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "x-goog-api-key": model.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 900 },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text ?? "")
    .join("")
    .trim();
}

async function callOpenAICompatible(model: AiModelConfig, system: string, user: string): Promise<string | undefined> {
  const base = (model.base_url || (model.provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "")).replace(/\/+$/, "");
  if (!base) throw new Error(`Missing base_url for provider "${model.provider}"`);
  const url = `${base}/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${model.api_key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: model.model_id,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      max_tokens: 900,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${model.provider} ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim();
}

async function callModel(model: AiModelConfig, system: string, user: string): Promise<string | undefined> {
  if (model.provider.toLowerCase() === "gemini") return callGemini(model, system, user);
  return callOpenAICompatible(model, system, user);
}

/** Tries each configured model in order and returns the first answer, or null if all fail. */
export async function generateAnswer(system: string, user: string, models: AiModelConfig[]): Promise<string | null> {
  for (const model of models) {
    try {
      const text = await callModel(model, system, user);
      if (text) return text;
    } catch (err) {
      console.error(`[ai] ${model.name || model.provider}/${model.model_id} failed:`, err);
    }
  }
  return null;
}
