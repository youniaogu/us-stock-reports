import type { AppConfig } from "../config.js";
import type {
  HistoricalTickerView,
  IbkrPortfolioSnapshot,
  PortfolioAdvice,
  Sentiment,
  TickerView,
  VideoAnalysis,
  YouTubeVideo,
} from "../types.js";
import { transcribeYouTubeVideoLocally } from "../youtube/transcriber.js";
import {
  callOpenRouter,
  extractJsonFromLlmOutput,
  type ChatMessage,
} from "./openrouter.js";

const SYSTEM_PROMPT = `你是一位专业的美股投研分析助理，擅长从美股财经视频（特别是犀牛哥 / 视野环球财经）中提炼结构化、可执行、客观克制的市场观点。
要求：
1. 严格基于视频实际内容提炼，不编造视频中未提及的价格点位或消息。
2. 股票代码统一用标准美股大写 Ticker（如 NVDA、TSLA、SPY、QQQ、AVGO、META、MSFT、AMZN、GOOG、PLTR 等）。
3. 重点捕捉：大盘宏观定调、具体板块与个股逻辑、视频中提到的支撑位/阻力位/估值区间/财报催化剂、风险提示。
4. 全程使用简洁清晰的中文输出，严格返回合法 JSON，不要输出 JSON 以外的多余文字。`;

const ANALYSIS_JSON_SCHEMA_HINT = `{
  "marketSummary": "2-4 句话概括本期视频对美股大盘与核心主线的总体判断",
  "marketSentiment": "bullish | bearish | neutral | cautious",
  "macroPoints": ["宏观/美联储/资金面要点1", "要点2"],
  "tickers": [
    {
      "ticker": "NVDA",
      "companyName": "英伟达",
      "sentiment": "bullish | bearish | neutral | cautious",
      "thesis": "犀牛哥对该标的的核心逻辑与观点（2-3句话）",
      "keyLevels": "视频中提到的支撑位/阻力位/目标价/关键区间（若未提及可写 '未明确提及'）",
      "catalysts": "财报/政策/新品/资金面等催化因素（可选）",
      "actionIdea": "视频中隐含或明确的操作观察思路（如等待回踩、右侧突破观察、注意止盈等）"
    }
  ],
  "riskWarnings": ["风险提示1", "风险提示2"],
  "keyTakeaways": ["核心可执行结论1", "结论2", "结论3"]
}`;

interface RawVideoAnalysisPayload {
  marketSummary?: string;
  marketSentiment?: string;
  macroPoints?: string[];
  tickers?: Array<{
    ticker?: string;
    companyName?: string;
    sentiment?: string;
    thesis?: string;
    keyLevels?: string;
    catalysts?: string;
    actionIdea?: string;
  }>;
  riskWarnings?: string[];
  keyTakeaways?: string[];
}

function normalizeSentiment(value?: string): Sentiment {
  const v = (value ?? "").toLowerCase().trim();
  if (v === "bullish" || v === "bearish" || v === "neutral" || v === "cautious") {
    return v;
  }
  return "neutral";
}

function normalizeTickers(
  items: RawVideoAnalysisPayload["tickers"]
): TickerView[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it.ticker === "string" && it.ticker.trim())
    .map((it) => ({
      ticker: it.ticker!.trim().toUpperCase().replace(/^\$/, ""),
      companyName: it.companyName?.trim() || undefined,
      sentiment: normalizeSentiment(it.sentiment),
      thesis: it.thesis?.trim() || "无详细说明",
      keyLevels: it.keyLevels?.trim() || undefined,
      catalysts: it.catalysts?.trim() || undefined,
      actionIdea: it.actionIdea?.trim() || undefined,
    }));
}

export async function analyzeVideo(
  video: YouTubeVideo,
  config: AppConfig
): Promise<VideoAnalysis> {
  let transcriptText = video.transcript?.trim() ?? "";
  let sourceMode: VideoAnalysis["sourceMode"] = "captions";

  if (transcriptText.length <= 80) {
    // @RhinoFinance has no YouTube captions -> transcribe locally via yt-dlp + whisper-cpp (free, Apple Silicon GPU)
    sourceMode = "local_whisper";
    transcriptText = await transcribeYouTubeVideoLocally({
      videoId: video.videoId,
      url: video.url,
      config,
    });
  }

  const model = config.openrouterAnalysisModel;
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `请分析以下美股视频文字稿并按指定 JSON 结构输出：
视频标题：${video.title}
发布日期：${video.publishedDateLocal}
视频链接：${video.url}

=== 视频文字稿 ===
${transcriptText.slice(0, 60000)}

=== 期望 JSON 结构 ===
${ANALYSIS_JSON_SCHEMA_HINT}`,
    },
  ];

  console.log(
    `[llm] Analyzing "${video.title}" via ${model} (source=${sourceMode}, chars=${transcriptText.length})...`
  );

  const raw = await callOpenRouter({
    apiKey: config.openrouterApiKey,
    model,
    messages,
    temperature: 0.2,
    jsonMode: true,
  });

  const parsed = extractJsonFromLlmOutput<RawVideoAnalysisPayload>(raw);

  return {
    videoId: video.videoId,
    title: video.title,
    url: video.url,
    publishedAt: video.publishedAt,
    publishedDateLocal: video.publishedDateLocal,
    sourceMode,
    marketSummary: parsed.marketSummary?.trim() || "未能提取大盘总结。",
    marketSentiment: normalizeSentiment(parsed.marketSentiment),
    macroPoints: Array.isArray(parsed.macroPoints)
      ? parsed.macroPoints.map((s) => String(s).trim()).filter(Boolean)
      : [],
    tickers: normalizeTickers(parsed.tickers),
    riskWarnings: Array.isArray(parsed.riskWarnings)
      ? parsed.riskWarnings.map((s) => String(s).trim()).filter(Boolean)
      : [],
    keyTakeaways: Array.isArray(parsed.keyTakeaways)
      ? parsed.keyTakeaways.map((s) => String(s).trim()).filter(Boolean)
      : [],
  };
}

export async function synthesizePortfolioAdvice(options: {
  analyses: VideoAnalysis[];
  historicalComparisons: Record<string, HistoricalTickerView[]>;
  ibkrSnapshot: IbkrPortfolioSnapshot;
  config: AppConfig;
}): Promise<PortfolioAdvice | undefined> {
  if (!options.ibkrSnapshot.connected || options.analyses.length === 0) {
    return undefined;
  }

  const prompt = `你是一位严谨的美股私人投研顾问。请结合：
1) 犀牛哥今日视频分析结果
2) 犀牛哥近期历史观点（若有）
3) 用户当前 IBKR 真实持仓与账户概览

请输出针对用户实际持仓的交叉分析与风控/观察建议（严格返回 JSON）：
{
  "overview": "2-3 句话总览当前 IBKR 持仓与犀牛哥今日观点的整体契合度/风险点",
  "positionAlerts": [
    {
      "ticker": "标的Ticker",
      "relevance": "与用户持仓及今日视频观点的关联说明",
      "suggestion": "具体观察/仓位/风控建议（客观克制，不替用户做盲目喊单）",
      "riskLevel": "high | medium | low"
    }
  ],
  "generalSuggestions": ["组合层面建议1", "建议2"]
}

=== 今日视频分析 ===
${JSON.stringify(options.analyses, null, 2)}

=== 历史观点对比 ===
${JSON.stringify(options.historicalComparisons, null, 2)}

=== IBKR 账户概览 ===
${options.ibkrSnapshot.rawSummaryText || "无"}

=== IBKR 当前持仓 ===
${options.ibkrSnapshot.rawPositionsText || "无"}`;

  console.log(
    `[llm] Synthesizing IBKR portfolio advice via ${options.config.openrouterAnalysisModel}...`
  );

  const raw = await callOpenRouter({
    apiKey: options.config.openrouterApiKey,
    model: options.config.openrouterAnalysisModel,
    messages: [
      {
        role: "system",
        content:
          "你是专业美股投研顾问，输出客观、量化意识强、强调风险控制的中文 JSON 建议。",
      },
      { role: "user", content: prompt },
    ],
    temperature: 0.2,
    jsonMode: true,
  });

  const parsed = extractJsonFromLlmOutput<PortfolioAdvice>(raw);
  return {
    overview: parsed.overview || "已完成持仓交叉分析。",
    positionAlerts: Array.isArray(parsed.positionAlerts)
      ? parsed.positionAlerts
      : [],
    generalSuggestions: Array.isArray(parsed.generalSuggestions)
      ? parsed.generalSuggestions
      : [],
  };
}
