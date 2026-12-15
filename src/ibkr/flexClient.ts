import path from "node:path";
import type { AppConfig } from "../config.js";
import type { IbkrPortfolioSnapshot } from "../types.js";

const FLEX_SEND_REQUEST_URL =
  "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest";

interface ParsedPosition {
  symbol: string;
  description?: string;
  assetCategory: string;
  quantity: number;
  markPrice?: number;
  costBasisPrice?: number;
  positionValue: number;
  unrealizedPnl: number;
  percentOfNav?: number;
  currency: string;
  putCall?: string;
  strike?: string;
  expiry?: string;
}

function decodeXml(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function parseXmlTag(xml: string, tag: string): string | undefined {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? decodeXml(m[1].trim()) : undefined;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w:-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1]] = decodeXml(match[2]);
  }
  return attrs;
}

function toNum(v?: string): number {
  if (!v) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithRetry(url: string, retries = 3): Promise<string> {
  let lastErr: unknown;
  for (let i = 1; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "us-stock-agent/0.1" },
      });
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (i < retries) {
        await sleep(1500 * i);
      }
    }
  }
  throw lastErr;
}

function parseFlexStatementXml(xml: string, maskAmounts: boolean): {
  summaryText: string;
  positionsText: string;
  positionCount: number;
} {
  // 1. Parse <OpenPosition ... /> elements
  const posMatches = [...xml.matchAll(/<OpenPosition\s+([^>]+?)\/>/g)];
  const rawPositions: ParsedPosition[] = [];

  for (const [, attrText] of posMatches) {
    const a = parseAttributes(attrText);
    const level = (a.levelOfDetail ?? "SUMMARY").toUpperCase();
    // Avoid double-counting lot-level rows when SUMMARY rows exist
    if (level === "LOT") continue;

    const symbol = (a.symbol || a.underlyingSymbol || "").trim();
    if (!symbol) continue;

    const quantity = toNum(a.position);
    if (quantity === 0) continue;

    const positionValue = toNum(a.positionValueInBase || a.positionValue);
    const unrealizedPnl = toNum(a.fifoPnlUnrealizedInBase || a.fifoPnlUnrealized);
    const percentOfNav = a.percentOfNAV ? toNum(a.percentOfNAV) : undefined;

    rawPositions.push({
      symbol,
      description: a.description?.trim() || undefined,
      assetCategory: (a.assetCategory || "STK").toUpperCase(),
      quantity,
      markPrice: a.markPrice ? toNum(a.markPrice) : undefined,
      costBasisPrice: a.costBasisPrice ? toNum(a.costBasisPrice) : undefined,
      positionValue,
      unrealizedPnl,
      percentOfNav,
      currency: a.currency || "USD",
      putCall: a.putCall || undefined,
      strike: a.strike || undefined,
      expiry: a.expiry || undefined,
    });
  }

  // Sort by absolute position value descending
  rawPositions.sort(
    (a, b) => Math.abs(b.positionValue) - Math.abs(a.positionValue)
  );

  // 2. Parse cash balance from <CashReportCurrency currency="BASE_SUMMARY" ... />
  const cashMatches = [...xml.matchAll(/<CashReportCurrency\s+([^>]+?)\/>/g)];
  let baseCash = 0;
  let hasCashReport = false;
  for (const [, attrText] of cashMatches) {
    const a = parseAttributes(attrText);
    if (a.currency === "BASE_SUMMARY") {
      baseCash = toNum(a.endingCash);
      hasCashReport = true;
      break;
    }
  }
  if (!hasCashReport && cashMatches.length > 0) {
    for (const [, attrText] of cashMatches) {
      const a = parseAttributes(attrText);
      baseCash += toNum(a.endingCash);
      hasCashReport = true;
    }
  }

  // 3. Parse Net Asset Value (if EquitySummaryByReportDateInBase exists)
  const navMatches = [
    ...xml.matchAll(/<EquitySummaryByReportDateInBase\s+([^>]+?)\/>/g),
  ];
  let totalNav = 0;
  if (navMatches.length > 0) {
    const latest = parseAttributes(navMatches[navMatches.length - 1][1]);
    totalNav = toNum(latest.total);
  }

  const sumPosValue = rawPositions.reduce((acc, p) => acc + p.positionValue, 0);
  if (totalNav <= 0) {
    totalNav = sumPosValue + (hasCashReport ? baseCash : 0);
  }

  const cashPct =
    hasCashReport && totalNav > 0 ? (baseCash / totalNav) * 100 : undefined;

  const summaryLines: string[] = [
    `数据来源：IBKR Flex 只读快照（金额脱敏模式：${maskAmounts ? "已开启" : "关闭"}）`,
    `持仓标的数量：${rawPositions.length} 只`,
  ];

  if (cashPct !== undefined) {
    summaryLines.push(`现金占总资产比例：约 ${cashPct.toFixed(1)}%`);
  }
  if (!maskAmounts && totalNav > 0) {
    summaryLines.push(`估算账户净值：$${totalNav.toFixed(2)}`);
    if (hasCashReport) {
      summaryLines.push(`估算现金余额：$${baseCash.toFixed(2)}`);
    }
  }

  const positionLines = rawPositions.map((p) => {
    const weightPct =
      p.percentOfNav !== undefined && p.percentOfNav !== 0
        ? p.percentOfNav
        : totalNav > 0
          ? (p.positionValue / totalNav) * 100
          : 0;

    const costBasisTotal = p.positionValue - p.unrealizedPnl;
    const pnlPct =
      Math.abs(costBasisTotal) > 0.01
        ? (p.unrealizedPnl / Math.abs(costBasisTotal)) * 100
        : undefined;

    const direction = p.quantity < 0 ? "空头" : "多头";
    const optTag =
      p.assetCategory === "OPT" && p.expiry
        ? ` [期权 ${p.expiry} ${p.strike ?? ""} ${p.putCall ?? ""}]`
        : "";

    const parts = [
      `${p.symbol}${optTag} (${p.assetCategory}/${direction})`,
      `仓位占比: ${weightPct.toFixed(1)}%`,
    ];

    if (p.markPrice !== undefined) {
      parts.push(`现价: ${p.markPrice.toFixed(2)} ${p.currency}`);
    }
    if (p.costBasisPrice !== undefined) {
      parts.push(`成本价: ${p.costBasisPrice.toFixed(2)}`);
    }
    if (pnlPct !== undefined) {
      const sign = pnlPct >= 0 ? "+" : "";
      parts.push(`浮盈亏: ${sign}${pnlPct.toFixed(1)}%`);
    }
    if (!maskAmounts) {
      parts.push(`数量: ${p.quantity}`);
      parts.push(`市值: ${p.positionValue.toFixed(2)}`);
    }

    return `- ${parts.join(" | ")}`;
  });

  return {
    summaryText: summaryLines.join("\n"),
    positionsText:
      positionLines.length > 0 ? positionLines.join("\n") : "当前无持仓。",
    positionCount: rawPositions.length,
  };
}

export async function fetchIbkrPortfolioViaFlex(
  config: AppConfig
): Promise<IbkrPortfolioSnapshot> {
  const fetchedAt = new Date().toISOString();

  if (!config.ibkrFlexToken || !config.ibkrFlexQueryId) {
    return {
      connected: false,
      sourceLabel: "IBKR Flex（未配置）",
      fetchedAt,
    };
  }

  try {
    console.log("[ibkr-flex] Requesting Flex statement from IBKR...");
    const reqUrl = `${FLEX_SEND_REQUEST_URL}?t=${encodeURIComponent(config.ibkrFlexToken)}&q=${encodeURIComponent(config.ibkrFlexQueryId)}&v=3`;
    const reqXml = await fetchTextWithRetry(reqUrl, 3);

    const status = parseXmlTag(reqXml, "Status");
    if (status !== "Success") {
      const code = parseXmlTag(reqXml, "ErrorCode") ?? "UNKNOWN";
      const msg = parseXmlTag(reqXml, "ErrorMessage") ?? reqXml.slice(0, 200);
      throw new Error(`Flex SendRequest failed [${code}]: ${msg}`);
    }

    const referenceCode = parseXmlTag(reqXml, "ReferenceCode");
    const statementBaseUrl =
      parseXmlTag(reqXml, "Url") ||
      "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement";

    if (!referenceCode) {
      throw new Error("Flex SendRequest succeeded but missing ReferenceCode.");
    }

    // Step 2: Poll GetStatement (IBKR may take 2-5 seconds to generate XML)
    const getUrl = `${statementBaseUrl}?q=${encodeURIComponent(referenceCode)}&t=${encodeURIComponent(config.ibkrFlexToken)}&v=3`;
    let statementXml = "";

    for (let attempt = 1; attempt <= 6; attempt++) {
      await sleep(attempt === 1 ? 1500 : 3000);
      const body = await fetchTextWithRetry(getUrl, 3);

      if (body.includes("<FlexQueryResponse")) {
        statementXml = body;
        break;
      }

      const errCode = parseXmlTag(body, "ErrorCode");
      const errMsg = parseXmlTag(body, "ErrorMessage");
      // 1019 = Statement generation in progress; 1018 = Too many requests
      if (errCode === "1019" || errCode === "1018") {
        console.log(
          `[ibkr-flex] Statement generating (attempt ${attempt}/6, code ${errCode})...`
        );
        continue;
      }

      throw new Error(
        `Flex GetStatement failed [${errCode ?? "UNKNOWN"}]: ${errMsg ?? body.slice(0, 200)}`
      );
    }

    if (!statementXml) {
      throw new Error("Timed out waiting for IBKR Flex statement generation.");
    }

    const parsed = parseFlexStatementXml(statementXml, config.ibkrMaskAmounts);
    console.log(
      `[ibkr-flex] Loaded ${parsed.positionCount} position(s) (maskAmounts=${config.ibkrMaskAmounts}).`
    );

    return {
      connected: true,
      sourceLabel: `IBKR Flex 只读接口${config.ibkrMaskAmounts ? "（金额已脱敏）" : ""}`,
      fetchedAt,
      rawSummaryText: parsed.summaryText,
      rawPositionsText: parsed.positionsText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[ibkr-flex] Failed to fetch IBKR portfolio: ${message}`);
    return {
      connected: false,
      sourceLabel: "IBKR Flex 只读接口",
      fetchedAt,
      error: message,
    };
  }
}

// Standalone connectivity & privacy check: `npm run ibkr:test`
if (
  process.argv[1] &&
  path.basename(process.argv[1]).startsWith("flexClient")
) {
  import("../config.js").then(async ({ loadConfig }) => {
    const config = loadConfig();
    const snapshot = await fetchIbkrPortfolioViaFlex(config);
    console.log("\n=== IBKR Flex 测试结果 ===");
    console.log(`状态: ${snapshot.connected ? "连接成功 ✅" : "未连接 ❌"}`);
    console.log(`来源: ${snapshot.sourceLabel}`);
    if (snapshot.error) {
      console.error(`错误: ${snapshot.error}`);
      process.exit(1);
    }
    if (!snapshot.connected) {
      console.log("提示: 请先运行 npm run setup:ibkr 填入 Token 和 Query ID。");
      process.exit(1);
    }
    console.log("\n--- 将发给 DeepSeek 的脱敏账户概览 ---");
    console.log(snapshot.rawSummaryText);
    console.log("\n--- 将发给 DeepSeek 的脱敏持仓列表 ---");
    console.log(snapshot.rawPositionsText);
  });
}
