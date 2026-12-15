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
        ${tv.actionIdea ? `<div><span class="meta-label">观察思路：</span>${escapeHtml(tv.actionIdea)}</div>` : ""}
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
              <div class="section-label">核心结论</div>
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

function renderIbkrSection(report: DailyReport): string {
  const { ibkrSnapshot, portfolioAdvice } = report;

  if (!ibkrSnapshot.connected) {
    return `
      <section class="card ibkr-muted">
        <div class="section-label">IBKR 持仓联动建议</div>
        <p class="muted">
          状态：${escapeHtml(ibkrSnapshot.sourceLabel)}
          ${ibkrSnapshot.error ? ` — ${escapeHtml(ibkrSnapshot.error)}` : "（运行 npm run setup:ibkr 配置只读 Flex Token 后，此处将自动结合你的 IBKR 持仓输出交叉风控与操作建议）"}
        </p>
      </section>
    `;
  }

  return `
    <section class="card ibkr-card">
      <div class="section-label">IBKR 持仓联动建议（只读分析）</div>
      ${
        portfolioAdvice
          ? `
            <p class="summary-text">${escapeHtml(portfolioAdvice.overview)}</p>
            ${
              portfolioAdvice.positionAlerts.length > 0
                ? `<div class="ticker-grid">
                    ${portfolioAdvice.positionAlerts
                      .map(
                        (a) => `
                        <div class="ticker-card">
                          <div class="ticker-header">
                            <span class="ticker-symbol">${escapeHtml(a.ticker)}</span>
                            <span class="badge badge-risk-${escapeHtml(a.riskLevel)}">风险：${escapeHtml(a.riskLevel.toUpperCase())}</span>
                          </div>
                          <p class="ticker-thesis">${escapeHtml(a.relevance)}</p>
                          <div class="ticker-meta"><span class="meta-label">建议：</span>${escapeHtml(a.suggestion)}</div>
                        </div>`
                      )
                      .join("")}
                  </div>`
                : ""
            }
            ${
              portfolioAdvice.generalSuggestions.length > 0
                ? `<ul class="clean-list" style="margin-top:12px;">
                    ${portfolioAdvice.generalSuggestions.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
                  </ul>`
                : ""
            }
          `
          : `<p class="muted">已连接 IBKR MCP，但今日无公开新视频可进行交叉比对。</p>`
      }
    </section>
  `;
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
  .nav-links { display: flex; gap: 12px; font-size: 13px; }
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
  .badge-risk-high { background: rgba(239,68,68,0.18); color: #f87171; }
  .badge-risk-medium { background: rgba(245,158,11,0.18); color: #fbbf24; }
  .badge-risk-low { background: rgba(34,197,94,0.18); color: #4ade80; }
  .pill {
    display: inline-block; padding: 2px 8px; border-radius: 6px;
    background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
  }
  .risk-box {
    margin-top: 18px; background: rgba(245,158,11,0.08);
    border: 1px solid rgba(245,158,11,0.3); border-radius: 10px; padding: 14px 16px;
  }
  .risk-box .section-label { color: #fbbf24; }
  .ibkr-card { border-color: rgba(96,165,250,0.45); }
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

export function renderDailyReportHtml(
  report: DailyReport,
  options?: { publicSafe?: boolean }
): string {
  const publicSafe = Boolean(options?.publicSafe);
  const totalTickers = new Set(
    report.analyses.flatMap((a) => a.tickers.map((t) => t.ticker))
  ).size;

  const ogDescription =
    report.analyses[0]?.marketSummary?.slice(0, 140) ||
    `${report.date} ${report.channelName} 美股每日投研总结`;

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
  <meta property="og:title" content="美股每日投研总结 · ${escapeHtml(report.date)}" />
  <meta property="og:description" content="${escapeHtml(ogDescription)}" />
  <title>美股每日投研总结 · ${escapeHtml(report.date)}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <h1>美股每日投研总结 · ${escapeHtml(report.date)}</h1>
        <div class="topbar-meta">
          <span>频道：<a href="${escapeHtml(report.channelUrl)}" target="_blank" rel="noopener">${escapeHtml(report.channelName)}</a></span>
          <span>生成时间：${escapeHtml(new Date(report.generatedAt).toLocaleString("zh-CN", { timeZone: report.timezone }))}</span>
          <span>模型：${escapeHtml(report.modelInfo.analysisModel)}（转写：${escapeHtml(report.modelInfo.whisperModel)}）</span>
        </div>
      </div>
      <nav class="nav-links">
        <a href="./${escapeHtml(report.date)}.png" download="us-stock-report-${escapeHtml(report.date)}.png">下载长图</a>
        <a href="./${escapeHtml(report.date)}.png" target="_blank" rel="noopener">查看长图</a>
        <a href="./latest.html">最新报告</a>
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
      ${
        publicSafe
          ? ""
          : `<div class="stat-box">
              <div class="stat-label">IBKR 持仓联动</div>
              <div class="stat-value">${report.ibkrSnapshot.connected ? "已连接" : "未启用"}</div>
            </div>`
      }
    </section>

    ${mainBody}
    ${renderHistorySection(report)}
    ${publicSafe ? "" : renderIbkrSection(report)}

    <footer class="footer">
      US Stock Specialist Agent · 仅供个人研究与信息整理，不构成任何投资建议。
    </footer>
  </div>
</body>
</html>`;
}

export function renderArchiveIndexHtml(rows: ArchivedReportRow[]): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>美股每日投研归档</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <div>
        <h1>美股每日投研历史归档</h1>
        <div class="topbar-meta"><span>共 ${rows.length} 份报告</span></div>
      </div>
      <nav class="nav-links">
        <a href="./latest.html">查看最新报告</a>
      </nav>
    </header>
    <section class="card">
      ${
        rows.length > 0
          ? `<table class="archive-table">
              <thead>
                <tr><th>日期</th><th>当日公开视频数</th><th>生成时间</th><th>报告</th></tr>
              </thead>
              <tbody>
                ${rows
                  .map(
                    (r) => `<tr>
                      <td>${escapeHtml(r.date)}</td>
                      <td>${r.videoCount}</td>
                      <td class="muted">${escapeHtml(new Date(r.generatedAt).toLocaleString("zh-CN"))}</td>
                      <td>
                        <a href="./${escapeHtml(r.htmlFilename)}">打开研报 →</a>
                        &nbsp;·&nbsp;
                        <a href="./${escapeHtml(r.htmlFilename.replace(/\.html$/i, ".png"))}" target="_blank" rel="noopener">长图</a>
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

export function writeReportFiles(options: {
  reportsDir: string;
  publicReportsDir?: string;
  report: DailyReport;
  archivedRows: ArchivedReportRow[];
}): { datedPath: string; latestPath: string; indexPath: string } {
  fs.mkdirSync(options.reportsDir, { recursive: true });

  const localHtml = renderDailyReportHtml(options.report, { publicSafe: false });
  const archiveHtml = renderArchiveIndexHtml(options.archivedRows);
  const datedFilename = `${options.report.date}.html`;
  const datedPath = path.join(options.reportsDir, datedFilename);
  const latestPath = path.join(options.reportsDir, "latest.html");
  const indexPath = path.join(options.reportsDir, "index.html");

  fs.writeFileSync(datedPath, localHtml, "utf-8");
  fs.writeFileSync(latestPath, localHtml, "utf-8");
  fs.writeFileSync(indexPath, archiveHtml, "utf-8");

  if (options.publicReportsDir) {
    fs.mkdirSync(options.publicReportsDir, { recursive: true });
    const publicHtml = renderDailyReportHtml(options.report, {
      publicSafe: true,
    });
    fs.writeFileSync(
      path.join(options.publicReportsDir, datedFilename),
      publicHtml,
      "utf-8"
    );
    fs.writeFileSync(
      path.join(options.publicReportsDir, "latest.html"),
      publicHtml,
      "utf-8"
    );
    fs.writeFileSync(
      path.join(options.publicReportsDir, "index.html"),
      archiveHtml,
      "utf-8"
    );
  }

  return { datedPath, latestPath, indexPath };
}
