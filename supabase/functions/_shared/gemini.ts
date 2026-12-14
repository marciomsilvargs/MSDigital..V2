// Small Gemini client shared by the assistant (replies) and the knowledge-base
// generator. Model can be overridden with the GEMINI_MODEL secret.

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

type GenerationOptions = { temperature?: number; maxOutputTokens?: number; json?: boolean; schema?: Record<string, unknown>; thinking?: "minimal" | "low" | "medium" };

async function callGemini(system: string, user: string, options: GenerationOptions = {}): Promise<string> {
  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) throw new Error("GEMINI_API_KEY não configurada no Supabase.");
  const model = Deno.env.get("GEMINI_MODEL") || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const base: Record<string, unknown> = {
    temperature: options.temperature ?? 0.3,
    maxOutputTokens: options.maxOutputTokens ?? 1024,
    ...(options.json ? { responseMimeType: "application/json" } : {}),
    ...(options.schema ? { responseSchema: options.schema } : {}),
  };
  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
  };
  const request = (generationConfig: Record<string, unknown>) => fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, generationConfig }),
  });
  // Keep "thinking" minimal so the answer fits the budget and arrives fast.
  // Models name this setting differently: retry without it if rejected.
  let response = await request({ ...base, thinkingConfig: { thinkingLevel: options.thinking ?? "minimal" } });
  if (response.status === 400) response = await request(base);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `Gemini retornou HTTP ${response.status}.`);
  const text = String(data?.candidates?.[0]?.content?.parts?.map((part: Record<string, unknown>) => part.text || "").join("") || "").trim();
  if (!text) throw new Error("Gemini não retornou uma resposta.");
  return text;
}

export function geminiText(system: string, user: string, options: GenerationOptions = {}) {
  return callGemini(system, user, options);
}

export async function geminiJson<T>(system: string, user: string, schema: Record<string, unknown>, options: GenerationOptions = {}): Promise<T> {
  const raw = await callGemini(system, user, { temperature: 0.2, maxOutputTokens: 4096, ...options, json: true, schema });
  try {
    return JSON.parse(raw) as T;
  } catch {
    // Some models wrap JSON in a code fence despite the mime type.
    const match = raw.match(/[[{][\s\S]*[\]}]/);
    if (match) return JSON.parse(match[0]) as T;
    throw new Error("A IA devolveu um formato inesperado. Tente novamente.");
  }
}
