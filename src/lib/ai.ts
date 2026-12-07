import OpenAI, { AzureOpenAI } from "openai";

/**
 * Returns the AI client and model name used by the API routes.
 *
 * - If GEMINI_API_KEY is set, uses Google Gemini through its
 *   OpenAI-compatible endpoint (free tier, no credit card needed).
 *   The model can be changed with GEMINI_MODEL.
 * - Otherwise falls back to Azure OpenAI (the original setup).
 */
export function getAIClient(): { client: OpenAI; model: string; provider: "gemini" | "azure" } {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    return {
      client: new OpenAI({
        apiKey: geminiKey,
        baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      }),
      model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
      provider: "gemini",
    };
  }

  const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const apiKey = process.env.AZURE_OPENAI_API_KEY;
  const apiVersion = process.env.OPENAI_API_VERSION || "2024-12-01-preview";
  const deployment = process.env.AZURE_OPENAI_DEPLOYMENT_NAME || "o4-mini";
  if (!endpoint || !apiKey) {
    throw new Error(
      "AI is not configured: set GEMINI_API_KEY (or the AZURE_OPENAI_* variables)"
    );
  }
  return {
    client: new AzureOpenAI({ apiKey, endpoint, deployment, apiVersion }),
    model: deployment,
    provider: "azure",
  };
}

/** Output token limit in the form each provider accepts. */
export function tokenLimit(n: number): { max_tokens: number } | { max_completion_tokens: number } {
  if (process.env.GEMINI_API_KEY) {
    // Gemini Flash models cap output at 65,536 tokens.
    return { max_tokens: Math.min(n, 65536) };
  }
  return { max_completion_tokens: n };
}
