export type ContentPart =
  | { type: "text"; text: string }
  | { type: "video_url"; video_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface OpenRouterCallOptions {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

interface OpenRouterResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number | string;
  };
}

export async function callOpenRouter(
  options: OpenRouterCallOptions
): Promise<string> {
  if (!options.apiKey || options.apiKey.includes("your-key-here")) {
    throw new Error(
      "尚未配置 OPENROUTER_API_KEY，请先运行 npm run setup 完成交互式配置。"
    );
  }

  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
    temperature: options.temperature ?? 0.2,
  };

  if (options.maxTokens) {
    body.max_tokens = options.maxTokens;
  }
  if (options.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://localhost/us-stock-agent",
      "X-Title": "US Stock Specialist Agent",
    },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  let parsed: OpenRouterResponse;
  try {
    parsed = JSON.parse(rawText) as OpenRouterResponse;
  } catch {
    throw new Error(
      `OpenRouter returned non-JSON (${res.status}): ${rawText.slice(0, 300)}`
    );
  }

  if (!res.ok || parsed.error) {
    throw new Error(
      `OpenRouter API error (${res.status}): ${parsed.error?.message || rawText.slice(0, 300)}`
    );
  }

  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => part.text ?? "")
      .join("\n")
      .trim();
  }

  throw new Error("OpenRouter returned empty completion content.");
}

export function extractJsonFromLlmOutput<T>(raw: string): T {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error(
      `Failed to parse JSON from LLM output. Preview: ${candidate.slice(0, 300)}`
    );
  }
}
