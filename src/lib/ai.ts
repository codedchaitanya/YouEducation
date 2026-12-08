import OpenAI, { AzureOpenAI } from "openai";

/**
 * Returns the AI client and model name used by the API routes.
 *
 * - If GEMINI_API_KEY is set, uses Google Gemini through its
 *   OpenAI-compatible endpoint (free tier, no credit card needed),
 *   falling back through several models if one is unavailable.
 *   GEMINI_MODEL can set the preferred model(s).
 * - Otherwise falls back to Azure OpenAI (the original setup).
 */
export function getAIClient(): { client: OpenAI; model: string; provider: "gemini" | "azure" } {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const models = geminiModels();
    const client = new OpenAI({
      apiKey: geminiKey,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      maxRetries: 1,
    });

    // Gemini models are sometimes overloaded (503), rate limited on the
    // free tier (429) or not available for a key (404). When that happens,
    // try the next model in the list instead of failing the request.
    const completions = client.chat.completions;
    const create = completions.create.bind(completions);
    (completions as any).create = async (params: any, options?: any) => {
      let lastError: unknown;
      for (const model of models) {
        try {
          return await create({ ...params, model }, options);
        } catch (error) {
          const status = (error as { status?: number })?.status;
          if (status && [404, 429, 500, 503].includes(status)) {
            console.warn(`Gemini model ${model} failed with ${status}, trying next model`);
            lastError = error;
            continue;
          }
          throw error;
        }
      }
      throw lastError;
    };

    return { client, model: models[0], provider: "gemini" };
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

/**
 * Gemini models to try, in order. GEMINI_MODEL (optional) can hold one
 * model or a comma-separated list, and is tried first.
 */
function geminiModels(): string[] {
  const fromEnv = (process.env.GEMINI_MODEL || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const defaults = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-lite-latest"];
  return [...new Set([...fromEnv, ...defaults])];
}

/**
 * Answers a question about a YouTube video by letting Gemini watch it
 * directly (Gemini accepts public YouTube URLs). Used when no transcript
 * could be fetched. Returns null when Gemini isn't configured or every
 * model fails.
 */
export async function askGeminiAboutYouTubeVideo(options: {
  videoUrl: string;
  startSeconds?: number;
  endSeconds?: number;
  prompt: string;
}): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;

  const videoMetadata: Record<string, string> = {};
  if (options.startSeconds && options.startSeconds > 0) {
    videoMetadata.startOffset = `${Math.floor(options.startSeconds)}s`;
  }
  if (options.endSeconds && options.endSeconds > (options.startSeconds ?? 0)) {
    videoMetadata.endOffset = `${Math.ceil(options.endSeconds)}s`;
  }

  const body = {
    contents: [
      {
        parts: [
          {
            fileData: { fileUri: options.videoUrl },
            ...(Object.keys(videoMetadata).length ? { videoMetadata } : {}),
          },
          { text: options.prompt },
        ],
      },
    ],
  };

  for (const model of geminiModels()) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) {
        console.warn(`Gemini video answer with ${model} failed: ${res.status} ${await res.text()}`);
        continue;
      }
      const data = await res.json();
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((p: { text?: string }) => p.text ?? "")
        .join("")
        .trim();
      if (text) return text;
    } catch (error) {
      console.warn(`Gemini video answer with ${model} failed:`, error);
    }
  }
  return null;
}
