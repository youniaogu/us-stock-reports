import fs from "node:fs";
import path from "node:path";
import type { ArchivedReportRow } from "../storage/db.js";
import type {
  DailyReport,
  Sentiment,
  TickerView,
  VideoAnalysis,
} from "../types.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sentimentLabel(s: Sentiment): { text: string; cls: string } {
  switch (s) {
    case "bullish":
      return { text: "偏多 Bullish", cls: "badge-bullish" };
    case "bearish":
      return { text: "偏空 Bearish", cls: "badge-bearish" };
    case "cautious":
      return { text: "谨慎 Cautious", cls: "badge-cautious" };
    default:
      return { text: "中性 Neutral", cls: "badge-neutral" };
  }
}

const SHARED_STYLES = `
  :root {
    --bg: #0b1020;
    --surface: #12192e;
    --surface-2: #18223d;
    --border: #253358;
    --text: #e6edf7;
    --muted: #93a4c3;
    --accent: #60a5fa;
    --bull: #22c55e;
    --bear: #ef4444;
    --warn: #f59e0b;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.65;
  }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .container { max-width: 1080px; margin: 0 auto; padding: 28px 20px 64px; }
  .topbar {
    display: flex; justify-content: space-between; align-items: flex-end;
    gap: 16px; flex-wrap: wrap;
    border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 24px;
  }
  .topbar h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: -0.02em; }
  .topbar-meta { display: flex; gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--muted); }
  .nav-links { display: flex; gap: 12px; flex-wrap: wrap; font-size: 13px; }
  .stats-bar {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px; margin-bottom: 22px;
  }
  .stat-box {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 12px; padding: 14px 16px;
  }
  .stat-label { font-size: 12px; color: var(--muted); }
  .stat-value { font-size: 20px; font-weight: 700; margin-top: 4px; }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 14px; padding: 22px; margin-bottom: 20px;
  }
  .video-header h2 { margin: 8px 0 12px; font-size: 20px; line-height: 1.4; }
  .video-kicker { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 12px; }
  .section-label {
    font-size: 12px; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.06em; color: var(--accent); margin-bottom: 10px;
  }
  .summary-box {
    background: var(--surface-2); border-left: 3px solid var(--accent);
    padding: 14px 16px; border-radius: 8px; margin-bottom: 18px;
  }
  .summary-box p { margin: 0; }
  .subsection { margin-top: 18px; }
  .clean-list { margin: 0; padding-left: 20px; }
  .clean-list li { margin-bottom: 6px; }
  .ticker-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 14px;
  }
  .ticker-card {
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: 12px; padding: 14px 16px;
  }
  .ticker-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
  .ticker-symbol { font-size: 16px; font-weight: 700; color: #fff; }
  .ticker-name { font-size: 13px; color: var(--muted); margin-left: 6px; }
  .ticker-thesis { margin: 0 0 10px; font-size: 14px; }
  .ticker-meta { font-size: 13px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
  .meta-label { color: var(--text); font-weight: 600; }
  .badge {
    display: inline-block; padding: 2px 9px; border-radius: 999px;
    font-size: 12px; font-weight: 600;
  }
  .badge-bullish { background: rgba(34,197,94,0.16); color: #4ade80; border: 1px solid rgba(34,197,94,0.35); }
  .badge-bearish { background: rgba(239,68,68,0.16); color: #f87171; border: 1px solid rgba(239,68,68,0.35); }
  .badge-cautious { background: rgba(245,158,11,0.16); color: #fbbf24; border: 1px solid rgba(245,158,11,0.35); }
  .badge-neutral { background: rgba(148,163,184,0.16); color: #cbd5e1; border: 1px solid rgba(148,163,184,0.35); }
  .badge-private { background: rgba(168,85,247,0.18); color: #c084fc; border: 1px solid rgba(168,85,247,0.4); }
  .badge-risk-high { background: rgba(239,68,68,0.18); color: #f87171; border: 1px solid rgba(239,68,68,0.35); }
  .badge-risk-medium { background: rgba(245,158,11,0.18); color: #fbbf24; border: 1px solid rgba(245,158,11,0.35); }
  .badge-risk-low { background: rgba(34,197,94,0.18); color: #4ade80; border: 1px solid rgba(34,197,94,0.35); }
  .pill {
    display: inline-block; padding: 2px 8px; border-radius: 6px;
    background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
  }
  .risk-box {
    margin-top: 18px; background: rgba(245,158,11,0.08);
    border: 1px solid rgba(245,158,11,0.3); border-radius: 10px; padding: 14px 16px;
  }
  .risk-box .section-label { color: #fbbf24; }
  .private-banner {
    background: rgba(168,85,247,0.1);
    border: 1px solid rgba(168,85,247,0.35);
    border-radius: 10px; padding: 12px 16px; margin-bottom: 20px;
    font-size: 13px; color: #d8b4fe;
  }
  .pre-block {
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: 10px; padding: 14px 16px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13px; white-space: pre-wrap; margin: 0; color: var(--text);
  }
  .hub-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 16px; margin-bottom: 24px;
  }
  .hub-card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 14px; padding: 22px; display: flex; flex-direction: column; gap: 12px;
  }
  .hub-card h2 { margin: 0; font-size: 20px; }
  .btn-row { display: flex; gap: 10px; flex-wrap: wrap; margin-top: auto; }
  .btn {
    display: inline-block; padding: 8px 14px; border-radius: 8px;
    background: var(--accent); color: #081020; font-weight: 600; font-size: 13px;
  }
  .btn:hover { text-decoration: none; opacity: 0.92; }
  .btn-secondary {
    background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
  }
  .empty-state { text-align: center; padding: 40px 20px; }
  .muted { color: var(--muted); }
  .footer {
    margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--border);
    font-size: 12px; color: var(--muted); text-align: center;
  }
  .archive-table { width: 100%; border-collapse: collapse; font-size: 14px; }
  .archive-table th, .archive-table td {
    text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border);
  }
  .archive-table th { color: var(--muted); font-weight: 600; }
`;

function renderTickerCard(tv: TickerView): string {
  const badge = sentimentLabel(tv.sentiment);
  return `
    <div class="ticker-card">
      <div class="ticker-header">
        <div class="ticker-title">
          <span class="ticker-symbol">${escapeHtml(tv.ticker)}</span>
          ${tv.companyName ? `<span class="ticker-name">${escapeHtml(tv.companyName)}</span>` : ""}
        </div>
        <span class="badge ${badge.cls}">${badge.text}</span>
      </div>
      <p class="ticker-thesis">${escapeHtml(tv.thesis)}</p>
      <div class="ticker-meta">
        ${tv.keyLevels ? `<div><span class="meta-label">关键点位：</span>${escapeHtml(tv.keyLevels)}</div>` : ""}
        ${tv.catalysts ? `<div><span class="meta-label">催化因素：</span>${escapeHtml(tv.catalysts)}</div>` : ""}
        ${tv.actionIdea ? `<div><span class="meta-label">视频指引：</span>${escapeHtml(tv.actionIdea)}</div>` : ""}
      </div>
    </div>
  `;
}

function renderVideoSection(analysis: VideoAnalysis): string {
  const badge = sentimentLabel(analysis.marketSentiment);
  const modeLabel =
    analysis.sourceMode === "captions"
      ? "YouTube 字幕解析"
      : analysis.sourceMode === "local_whisper"
        ? "本地 Whisper 语音转写 + DeepSeek"
        : "仅元数据预览（Dry Run）";

  return `
    <section class="card video-card">
      <div class="video-header">
        <div>
          <div class="video-kicker">
            <span class="badge ${badge.cls}">${badge.text}</span>
            <span class="pill">${escapeHtml(modeLabel)}</span>
            <span class="muted">发布日期：${escapeHtml(analysis.publishedDateLocal)}</span>
          </div>
          <h2><a href="${escapeHtml(analysis.url)}" target="_blank" rel="noopener">${escapeHtml(analysis.title)}</a></h2>
        </div>
      </div>

      <div class="summary-box">
        <div class="section-label">大盘与主线定调</div>
        <p>${escapeHtml(analysis.marketSummary)}</p>
      </div>

      ${
        analysis.keyTakeaways.length > 0
          ? `<div class="subsection">
              <div class="section-label">犀牛哥核心指引与结论</div>
              <ul class="clean-list takeaways">
                ${analysis.keyTakeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
              </ul>
            </div>`
          : ""
      }

      ${
        analysis.macroPoints.length > 0
          ? `<div class="subsection">
              <div class="section-label">宏观与资金面要点</div>
              <ul class="clean-list">
                ${analysis.macroPoints.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}
              </ul>
            </div>`
          : ""
      }

      ${
        analysis.tickers.length > 0
          ? `<div class="subsection">
              <div class="section-label">重点标的拆解（${analysis.tickers.length}）</div>
              <div class="ticker-grid">
                ${analysis.tickers.map(renderTickerCard).join("")}
              </div>
            </div>`
          : ""
      }

      ${
        analysis.riskWarnings.length > 0
          ? `<div class="risk-box">
              <div class="section-label">风险提示</div>
              <ul class="clean-list">
                ${analysis.riskWarnings.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
              </ul>
            </div>`
          : ""
      }
    </section>
  `;
}

function renderHistorySection(report: DailyReport): string {
  const entries = Object.entries(report.historicalComparisons);
  if (entries.length === 0) return "";

  return `
    <section class="card">
      <div class="section-label">历史观点回溯（跨期对比）</div>
      <div class="history-grid">
        ${entries
          .map(
            ([ticker, views]) => `
            <div class="history-item">
              <div class="ticker-symbol">${escapeHtml(ticker)}</div>
              <ul class="clean-list">
                ${views
                  .map((v) => {
                    const b = sentimentLabel(v.sentiment);
                    return `<li>
                      <span class="muted">${escapeHtml(v.date)}</span>
                      <span class="badge ${b.cls}">${b.text}</span>
                      <span>${escapeHtml(v.thesis)}</span>
                      ${v.keyLevels ? `<span class="muted">（点位：${escapeHtml(v.keyLevels)}）</span>` : ""}
                    </li>`;
                  })
                  .join("")}
              </ul>
            </div>`
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderFutuNewsSection(report: DailyReport): string {
  const headlines = report.futuNews?.headlines ?? [];
  const flashes = report.futuNews?.flashes ?? [];
  const items = [...headlines.slice(0, 6), ...flashes.slice(0, 4)];
  if (items.length === 0) return "";

  return `
    <section class="card">
      <div class="section-label">富途美股热点要闻 & 7×24 快讯（同期市场舆情）</div>
      <ul class="clean-list">
        ${items
          .map((item) => {
            const titleHtml = item.url
              ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>`
              : escapeHtml(item.title);
            return `<li>
              <span class="pill">${item.kind === "headline" ? "要闻" : "快讯"}</span>
              ${titleHtml}
              ${item.source ? `<span class="muted">（${escapeHtml(item.source)}）</span>` : ""}
            </li>`;
          })
          .join("")}
      </ul>
    </section>
  `;
}

/**
 * Report 1: Public Video Analysis Report (NO private IBKR data — safe for WeChat & GitHub Pages)
 */
export function renderPublicReportHtml(report: DailyReport): string {
  const totalTickers = new Set(
    report.analyses.flatMap((a) => a.tickers.map((t) => t.ticker))
  ).size;

  const ogDescription =
    report.analyses[0]?.marketSummary?.slice(0, 140) ||
    `${report.date} ${report.channelName} 美股视频公开解析`;

  const mainBody =
    report.analyses.length > 0
      ? report.analyses.map(renderVideoSection).join("\n")
      : `
        <section class="card empty-state">
          <h2>今日（${escapeHtml(report.date)}）暂无公开新视频</h2>
          <p class="muted">
            已按规则扫描 ${escapeHtml(report.channelName)} 最新列表（共检查 ${report.videosScanned} 条，跳过会员节目 ${report.skippedMembersCount} 条），今日未发现新的公开视频。
          </p>
        </section>
      `;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex,nofollow" />
  <meta name="description" content="${escapeHtml(ogDescription)}" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="犀牛哥美股视频解析 · ${escapeHtml(report.date)}" />
  <meta property="og:description" content="${escapeHtml(ogDescription)}" />
  <title>犀牛哥美股视频解析 · ${escapeHtml(report.date)}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <h1>犀牛哥美股视频解析 · ${escapeHtml(report.date)}</h1>
        <div class="topbar-meta">
          <span>频道：<a href="${escapeHtml(report.channelUrl)}" target="_blank" rel="noopener">${escapeHtml(report.channelName)}</a></span>
          <span>生成时间：${escapeHtml(new Date(report.generatedAt).toLocaleString("zh-CN", { timeZone: report.timezone }))}</span>
          <span>模型：${escapeHtml(report.modelInfo.analysisModel)}</span>
        </div>
      </div>
      <nav class="nav-links">
        <a href="./${escapeHtml(report.date)}.png" download="us-stock-report-${escapeHtml(report.date)}.png">下载长图</a>
        <a href="./${escapeHtml(report.date)}.png" target="_blank" rel="noopener">查看长图</a>
        <a href="./latest.html">最新一期</a>
        <a href="./index.html">历史归档</a>
      </nav>
    </header>

    <section class="stats-bar">
      <div class="stat-box">
        <div class="stat-label">当日公开视频</div>
        <div class="stat-value">${report.analyses.length}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">已过滤会员节目</div>
        <div class="stat-value">${report.skippedMembersCount}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">提及标的数</div>
        <div class="stat-value">${totalTickers}</div>
      </div>
    </section>

    ${mainBody}
    ${renderHistorySection(report)}
    ${renderFutuNewsSection(report)}

    <footer class="footer">
      US Stock Specialist Agent · 公开视频观点解析，仅供研究参考，不构成任何投资建议。
    </footer>
  </div>
</body>
</html>`;
}

/**
 * Report 2: Private IBKR Portfolio Advice Report (STRICTLY LOCAL — NEVER published to GitHub)
 */
export function renderPrivateIbkrReportHtml(report: DailyReport): string {
  const { ibkrSnapshot, portfolioAdvice } = report;

  const videoContextBox =
    report.analyses.length > 0
      ? `<section class="card">
          <div class="section-label">参考视频背景（${escapeHtml(report.date)}）</div>
          ${report.analyses
            .map(
              (a) => `<div style="margin-bottom:10px;">
                <div><strong><a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">${escapeHtml(a.title)}</a></strong></div>
                <p class="muted" style="margin:4px 0 0;">${escapeHtml(a.marketSummary)}</p>
              </div>`
            )
            .join("")}
        </section>`
      : "";

  const adviceBody = !ibkrSnapshot.connected
    ? `<section class="card empty-state">
        <h2>IBKR 持仓未连接</h2>
        <p class="muted">
          ${escapeHtml(ibkrSnapshot.error || "请运行 npm run setup:ibkr 配置 IBKR Flex 只读 Token 后重新生成。")}
        </p>
      </section>`
    : `
      <section class="card">
        <div class="section-label">当前 IBKR 持仓快照（只读 · 金额已脱敏）</div>
        <pre class="pre-block">${escapeHtml([ibkrSnapshot.rawSummaryText, "", ibkrSnapshot.rawPositionsText].filter(Boolean).join("\n"))}</pre>
      </section>

      ${
        portfolioAdvice
          ? `<section class="card">
              <div class="section-label">组合整体诊断（犀牛哥指引 × 富途热点 × IBKR 持仓）</div>
              <div class="summary-box">
                <p>${escapeHtml(portfolioAdvice.overview)}</p>
              </div>

              ${
                portfolioAdvice.newsHighlights &&
                portfolioAdvice.newsHighlights.length > 0
                  ? `<div class="subsection">
                      <div class="section-label">富途热点新闻影响评估</div>
                      <ul class="clean-list">
                        ${portfolioAdvice.newsHighlights.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}
                      </ul>
                    </div>`
                  : ""
              }

              ${
                portfolioAdvice.positionAlerts.length > 0
                  ? `<div class="subsection">
                      <div class="section-label">逐只持仓联动建议（${portfolioAdvice.positionAlerts.length}）</div>
                      <div class="ticker-grid">
                        ${portfolioAdvice.positionAlerts
                          .map(
                            (a) => `
                            <div class="ticker-card">
                              <div class="ticker-header">
                                <span class="ticker-symbol">${escapeHtml(a.ticker)}</span>
                                <span class="badge badge-risk-${escapeHtml(a.riskLevel)}">风险：${escapeHtml(a.riskLevel.toUpperCase())}</span>
                              </div>
                              <p class="ticker-thesis">${escapeHtml(a.relevance)}</p>
                              <div class="ticker-meta"><span class="meta-label">操作/风控建议：</span>${escapeHtml(a.suggestion)}</div>
                            </div>`
                          )
                          .join("")}
                      </div>
                    </div>`
                  : ""
              }

              ${
                portfolioAdvice.generalSuggestions.length > 0
                  ? `<div class="subsection">
                      <div class="section-label">账户层面风控与仓位建议</div>
                      <ul class="clean-list">
                        ${portfolioAdvice.generalSuggestions.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
                      </ul>
                    </div>`
                  : ""
              }
            </section>`
          : `<section class="card empty-state">
              <p class="muted">已读取 IBKR 持仓，但今日暂无公开新视频可进行交叉分析。</p>
            </section>`
      }
    `;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex,nofollow" />
  <title>个人 IBKR 持仓建议 · ${escapeHtml(report.date)}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <div style="margin-bottom:6px;"><span class="badge badge-private">仅本地私密 · 不上传外网</span></div>
        <h1>个人 IBKR 持仓建议 · ${escapeHtml(report.date)}</h1>
        <div class="topbar-meta">
          <span>数据来源：${escapeHtml(ibkrSnapshot.sourceLabel)}</span>
          <span>生成时间：${escapeHtml(new Date(report.generatedAt).toLocaleString("zh-CN", { timeZone: report.timezone }))}</span>
        </div>
      </div>
      <nav class="nav-links">
        <a href="../index.html">返回本地工作台</a>
        <a href="../public/${escapeHtml(report.date)}.html">查看当日公开解析</a>
        <a href="./${escapeHtml(report.date)}-ibkr.png" target="_blank" rel="noopener">查看长图</a>
      </nav>
    </header>

    <div class="private-banner">
      本报告为你的私人持仓复盘（结合 IBKR 只读持仓与犀牛哥当日指引），仅保存在本机 <code>reports/private/</code>，绝不会同步到 GitHub Pages。
    </div>

    ${adviceBody}
    ${videoContextBox}

    <footer class="footer">
      US Stock Specialist Agent · 私人持仓复盘参考，所有交易决策请结合自身风险承受能力独立判断。
    </footer>
  </div>
</body>
</html>`;
}

/**
 * Public Archive Index (placed inside reports/public/index.html AND published to GitHub Pages root)
 */
export function renderPublicArchiveIndexHtml(rows: ArchivedReportRow[]): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex,nofollow" />
  <title>犀牛哥美股视频解析 · 历史归档</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <h1>犀牛哥美股视频解析 · 历史归档</h1>
        <div class="topbar-meta"><span>共 ${rows.length} 期公开研报</span></div>
      </div>
      <nav class="nav-links">
        <a href="./latest.html">查看最新报告</a>
        <a href="./latest.png" target="_blank" rel="noopener">最新长图</a>
      </nav>
    </header>
    <section class="card">
      ${
        rows.length > 0
          ? `<table class="archive-table">
              <thead>
                <tr><th>日期</th><th>当日公开视频数</th><th>生成时间</th><th>公开报告（可发微信）</th></tr>
              </thead>
              <tbody>
                ${rows
                  .map(
                    (r) => `<tr>
                      <td>${escapeHtml(r.date)}</td>
                      <td>${r.videoCount}</td>
                      <td class="muted">${escapeHtml(new Date(r.generatedAt).toLocaleString("zh-CN"))}</td>
                      <td>
                        <a href="./${escapeHtml(r.htmlFilename)}">打开网页 →</a>
                        &nbsp;·&nbsp;
                        <a href="./${escapeHtml(r.htmlFilename.replace(/\.html$/i, ".png"))}" target="_blank" rel="noopener">查看长图</a>
                      </td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
          : `<p class="muted">暂无归档报告。</p>`
      }
    </section>
  </div>
</body>
</html>`;
}

/**
 * Local Personal Dashboard Hub (reports/index.html — unified entry point for Chico locally)
 */
export function renderLocalHubHtml(options: {
  latestDate: string;
  generatedAt: string;
  timezone: string;
  githubPagesBaseUrl?: string;
  archivedRows: ArchivedReportRow[];
}): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Chico 美股投研本地工作台</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <h1>Chico 美股投研本地工作台</h1>
        <div class="topbar-meta">
          <span>最新一期：${escapeHtml(options.latestDate)}</span>
          <span>更新时间：${escapeHtml(new Date(options.generatedAt).toLocaleString("zh-CN", { timeZone: options.timezone }))}</span>
        </div>
      </div>
      <nav class="nav-links">
        <a href="javascript:location.reload()">刷新状态</a>
        ${
          options.githubPagesBaseUrl
            ? `<a href="${escapeHtml(options.githubPagesBaseUrl)}/latest.html" target="_blank" rel="noopener">外网公开版 ↗</a>`
            : ""
        }
      </nav>
    </header>

    <section id="live-status-panel" class="card" style="padding:16px 20px; margin-bottom:20px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div>
          <div class="section-label" style="margin-bottom:4px;">定时任务与实时运行状态</div>
          <div id="status-headline" style="font-size:15px; font-weight:600;">正在读取最新运行状态...</div>
          <div id="status-subline" class="muted" style="font-size:13px; margin-top:4px;">定时计划：每天 12:00（关机/休眠后开机自动补跑）</div>
        </div>
        <div id="status-badge"></div>
      </div>
      <pre id="status-error" class="pre-block" style="display:none; margin-top:12px; color:#fca5a5; border-color:rgba(239,68,68,0.4);"></pre>
    </section>

    <section class="hub-grid">
      <div class="hub-card">
        <div><span class="badge badge-bullish">报告 1 · 公开可分享</span></div>
        <h2>犀牛哥视频公开解析</h2>
        <p class="muted" style="margin:0;">纯客观梳理犀牛哥当日观点、大盘判断、个股点位与操作指引。不含任何个人持仓，可直接发微信分享。</p>
        <div class="btn-row">
          <a class="btn" href="./public/latest.html">打开最新解析</a>
          <a class="btn btn-secondary" href="./public/latest.png" target="_blank" rel="noopener">查看微信长图</a>
        </div>
      </div>

      <div class="hub-card">
        <div><span class="badge badge-private">报告 2 · 仅本地私密</span></div>
        <h2>个人 IBKR 持仓建议</h2>
        <p class="muted" style="margin:0;">结合你的 IBKR 只读持仓（仓位占比/成本/浮盈亏）与今日指引的逐只诊断与风控建议，绝不上传外网。</p>
        <div class="btn-row">
          <a class="btn" href="./private/latest-ibkr.html">打开最新持仓建议</a>
          <a class="btn btn-secondary" href="./private/latest-ibkr.png" target="_blank" rel="noopener">查看持仓长图</a>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="section-label">历史研报归档（共 ${options.archivedRows.length} 期）</div>
      ${
        options.archivedRows.length > 0
          ? `<table class="archive-table">
              <thead>
                <tr><th>日期</th><th>视频数</th><th>报告 1：公开解析（微信可发）</th><th>报告 2：IBKR 持仓建议（私密）</th></tr>
              </thead>
              <tbody>
                ${options.archivedRows
                  .map(
                    (r) => `<tr>
                      <td><strong>${escapeHtml(r.date)}</strong></td>
                      <td>${r.videoCount}</td>
                      <td>
                        <a href="./public/${escapeHtml(r.date)}.html">网页</a>
                        &nbsp;·&nbsp;
                        <a href="./public/${escapeHtml(r.date)}.png" target="_blank" rel="noopener">长图</a>
                      </td>
                      <td>
                        <a href="./private/${escapeHtml(r.date)}-ibkr.html">持仓建议网页</a>
                        &nbsp;·&nbsp;
                        <a href="./private/${escapeHtml(r.date)}-ibkr.png" target="_blank" rel="noopener">长图</a>
                      </td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
          : `<p class="muted">暂无归档记录。</p>`
      }
    </section>

    <footer class="footer">
      US Stock Specialist Agent · 每天中午 12:00 自动更新 · 本地入口：reports/index.html
    </footer>
  </div>
  <script src="./status.js"></script>
  <script>
    (function () {
      var s = window.__AGENT_STATUS__;
      var headline = document.getElementById("status-headline");
      var subline = document.getElementById("status-subline");
      var badge = document.getElementById("status-badge");
      var errBox = document.getElementById("status-error");
      if (!s) {
        headline.textContent = "尚无实时状态记录（下次运行后自动显示）";
        return;
      }
      var map = {
        running: { text: "运行中...", cls: "badge-cautious" },
        success: { text: "运行正常 · 已完成", cls: "badge-bullish" },
        skipped_cached: { text: "今日已完成（防重跳过）", cls: "badge-bullish" },
        error: { text: "最近一次运行失败", cls: "badge-bearish" }
      };
      var meta = map[s.state] || { text: s.state, cls: "badge-neutral" };
      badge.innerHTML = '<span class="badge ' + meta.cls + '">' + meta.text + '</span>';
      headline.textContent = "[" + s.date + "] " + s.stage;
      var updated = s.updatedAt ? new Date(s.updatedAt).toLocaleString("zh-CN") : "-";
      var parts = ["最近更新：" + updated, "定时计划：" + (s.schedule || "每天 12:00")];
      if (s.videoTitle) parts.push("视频：" + s.videoTitle);
      subline.textContent = parts.join(" · ");
      if (s.errorMessage) {
        errBox.style.display = "block";
        errBox.textContent = "报错详情：" + s.errorMessage;
      }
      if (s.state === "running") {
        setTimeout(function () { location.reload(); }, 10000);
      }
    })();
  </script>
</body>
</html>`;
}

export interface WrittenReportPaths {
  hubPath: string;
  publicDir: string;
  publicDatedPath: string;
  publicLatestPath: string;
  publicIndexPath: string;
  privateDir: string;
  privateDatedPath: string;
  privateLatestPath: string;
}

export function writeReportFiles(options: {
  reportsDir: string;
  report: DailyReport;
  archivedRows: ArchivedReportRow[];
  githubPagesBaseUrl?: string;
}): WrittenReportPaths {
  const publicDir = path.join(options.reportsDir, "public");
  const privateDir = path.join(options.reportsDir, "private");
  fs.mkdirSync(publicDir, { recursive: true });
  fs.mkdirSync(privateDir, { recursive: true });

  const date = options.report.date;

  // 1. Report 1: Public video analysis (safe for WeChat & GitHub Pages)
  const publicHtml = renderPublicReportHtml(options.report);
  const publicArchiveHtml = renderPublicArchiveIndexHtml(options.archivedRows);
  const publicDatedPath = path.join(publicDir, `${date}.html`);
  const publicLatestPath = path.join(publicDir, "latest.html");
  const publicIndexPath = path.join(publicDir, "index.html");

  fs.writeFileSync(publicDatedPath, publicHtml, "utf-8");
  fs.writeFileSync(publicLatestPath, publicHtml, "utf-8");
  fs.writeFileSync(publicIndexPath, publicArchiveHtml, "utf-8");

  // 2. Report 2: Private IBKR portfolio advice (strictly local)
  const privateHtml = renderPrivateIbkrReportHtml(options.report);
  const privateDatedPath = path.join(privateDir, `${date}-ibkr.html`);
  const privateLatestPath = path.join(privateDir, "latest-ibkr.html");

  fs.writeFileSync(privateDatedPath, privateHtml, "utf-8");
  fs.writeFileSync(privateLatestPath, privateHtml, "utf-8");

  // 3. Local unified hub dashboard (reports/index.html)
  const hubPath = path.join(options.reportsDir, "index.html");
  const hubHtml = renderLocalHubHtml({
    latestDate: date,
    generatedAt: options.report.generatedAt,
    timezone: options.report.timezone,
    githubPagesBaseUrl: options.githubPagesBaseUrl,
    archivedRows: options.archivedRows,
  });
  fs.writeFileSync(hubPath, hubHtml, "utf-8");

  return {
    hubPath,
    publicDir,
    publicDatedPath,
    publicLatestPath,
    publicIndexPath,
    privateDir,
    privateDatedPath,
    privateLatestPath,
  };
}
