import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

export interface AppConfig {
  openrouterApiKey: string;
  openrouterAnalysisModel: string;
  whisperModelName: string;
  ytdlpCookiesFromBrowser: string;
  ytdlpCookiesFile: string;
  youtubeChannelUrl: string;
  youtubeChannelId: string;
  timezone: string;
  ibkrFlexToken: string;
  ibkrFlexQueryId: string;
  ibkrMaskAmounts: boolean;
  ibkrMcpCommand: string;
  ibkrMcpArgs: string[];
  ibkrMcpEnv: Record<string, string>;
  githubPagesEnabled: boolean;
  githubPagesRepo: string;
  githubPagesBaseUrl: string;
  dataDir: string;
  reportsDir: string;
}

function parseArgsList(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseJsonEnv(raw?: string): Record<string, string> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return Object.fromEntries(
        Object.entries(parsed).map(([k, v]) => [k, String(v)])
      );
    }
  } catch {
    console.warn("[config] Failed to parse IBKR_MCP_ENV_JSON, ignoring.");
  }
  return {};
}

export function loadConfig(): AppConfig {
  const rootDir = process.cwd();
  return {
    openrouterApiKey: (process.env.OPENROUTER_API_KEY ?? "").trim(),
    openrouterAnalysisModel: (
      process.env.OPENROUTER_ANALYSIS_MODEL ?? "deepseek/deepseek-chat-v3-0324"
    ).trim(),
    whisperModelName: (
      process.env.WHISPER_MODEL_NAME ?? "ggml-large-v3-turbo-q5_0.bin"
    ).trim(),
    ytdlpCookiesFromBrowser: (
      process.env.YTDLP_COOKIES_FROM_BROWSER ?? "chrome"
    ).trim(),
    ytdlpCookiesFile: (process.env.YTDLP_COOKIES_FILE ?? "").trim(),
    youtubeChannelUrl: (
      process.env.YOUTUBE_CHANNEL_URL ?? "https://www.youtube.com/@RhinoFinance"
    ).trim(),
    youtubeChannelId: (
      process.env.YOUTUBE_CHANNEL_ID ?? "UCFQsi7WaF5X41tcuOryDk8w"
    ).trim(),
    timezone: (process.env.TIMEZONE ?? "Asia/Shanghai").trim(),
    ibkrFlexToken: (process.env.IBKR_FLEX_TOKEN ?? "").trim(),
    ibkrFlexQueryId: (process.env.IBKR_FLEX_QUERY_ID ?? "").trim(),
    ibkrMaskAmounts:
      (process.env.IBKR_MASK_AMOUNTS ?? "true").trim().toLowerCase() !==
      "false",
    ibkrMcpCommand: (process.env.IBKR_MCP_COMMAND ?? "").trim(),
    ibkrMcpArgs: parseArgsList(process.env.IBKR_MCP_ARGS),
    ibkrMcpEnv: parseJsonEnv(process.env.IBKR_MCP_ENV_JSON),
    githubPagesEnabled:
      (process.env.GITHUB_PAGES_ENABLED ?? "true").trim().toLowerCase() !==
      "false",
    githubPagesRepo: (
      process.env.GITHUB_PAGES_REPO ?? "youniaogu/us-stock-reports"
    ).trim(),
    githubPagesBaseUrl: (
      process.env.GITHUB_PAGES_BASE_URL ??
      "https://youniaogu.github.io/us-stock-reports"
    )
      .trim()
      .replace(/\/+$/, ""),
    dataDir: path.resolve(rootDir, process.env.DATA_DIR ?? "./data"),
    reportsDir: path.resolve(rootDir, process.env.REPORTS_DIR ?? "./reports"),
  };
}

export function formatLocalDate(date: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
