# us-stock-agent

个人美股专精 Agent（TypeScript / Node.js）：
- 每日抓取指定 YouTube 频道（默认 `@RhinoFinance` 犀牛财经）**当天公开视频**（自动过滤会员节目）
- 通过本机 **yt-dlp + whisper.cpp（Apple Silicon GPU 加速）** 免费将无字幕视频转为中文字稿，再由 **OpenRouter 国内模型（默认 DeepSeek）** 输出结构化美股研报
- 内置 **SQLite** 历史观点记忆，支持同一标的跨期观点回溯
- 内置标准 **MCP Client**，可接入只读 **IBKR MCP Server** 自动交叉比对持仓与风控建议
- 输出独立美观的 **本地 HTML 研报页**（`reports/latest.html` + 按日期归档）

## 快速开始

1. 运行交互式配置脚本，按提示输入 OpenRouter API Key（脚本会自动写入 `.env`）：

```bash
npm run setup
```

2. 运行分析并自动在浏览器打开 HTML 总结：

```bash
npm start -- --open
# 或指定历史日期试跑：
npm start -- --date 2026-12-12 --open
```

> 如需无消耗预览当天抓取结果，可运行 `npm run dry-run`。

## 接入 IBKR MCP（可选，推荐只读）

在 `.env` 中配置你选择的 IBKR MCP Server 启动命令，例如：

```env
IBKR_MCP_COMMAND=npx
IBKR_MCP_ARGS=-y,@your-ibkr-mcp/server
```

运行时 Agent 会自动发现 MCP 中的只读账户与持仓工具，并在 HTML 研报底部生成「IBKR 持仓联动建议」。未配置时自动跳过，不影响视频分析。

## 每日定时运行（每天中午 12:00，macOS `launchd`）

- 安装并启用每日 12:00 定时任务（若 12:00 时 Mac 休眠，唤醒后自动补跑）：
```bash
npm run schedule:install
```
- 查看状态 / 卸载定时任务：
```bash
npm run schedule:status
npm run schedule:uninstall
```
- **防重复与强制重跑**：
  - 当天若已生成过真实研报，再次运行 `npm start` 会自动跳过并直接给出已有报告路径与微信分享链接（不重复耗费 Token）。
  - 如对当天报告不满意，运行 `npm run rerun`（或 `npm start -- --force --open`）即可强制重新生成、自动同步到外网并打开浏览器。

## 导出微信长图（PNG）

- 每次正式生成研报后会自动通过本机 Chrome 导出 2x 高清长图：`reports/YYYY-MM-DD.png` 与 `reports/latest.png`（自动隐藏顶部导航栏，适合直接发微信/朋友圈）。
- 也可随时手动重新导出图片：
  ```bash
  npm run export-image -- --date 2026-12-15 --open
  ```

## 外网分享（GitHub Pages / 微信分享）

- 每次正式生成研报后会自动将脱敏版 HTML（隐藏 IBKR 私人持仓）发布到 GitHub Pages：
  - 最新报告：`https://youniaogu.github.io/us-stock-reports/latest.html`
  - 当日直链：`https://youniaogu.github.io/us-stock-reports/YYYY-MM-DD.html`
  - 历史归档：`https://youniaogu.github.io/us-stock-reports/`
- 也可随时手动触发同步：`npm run publish`（如需某次仅生成本地不发布，加 `--no-publish`）。
