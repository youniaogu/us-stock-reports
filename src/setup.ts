import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const ENV_PATH = path.resolve(process.cwd(), ".env");
const ENV_EXAMPLE_PATH = path.resolve(process.cwd(), ".env.example");

function parseEnvFile(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    map.set(key, val);
  }
  return map;
}

function maskSecret(val: string): string {
  if (!val || val.includes("your-key-here")) return "";
  if (val.length <= 12) return "***";
  return `${val.slice(0, 10)}***${val.slice(-4)}`;
}

function upsertEnvText(baseText: string, updates: Record<string, string>): string {
  const lines = baseText.split(/\r?\n/);
  const remaining = new Map(Object.entries(updates));

  const nextLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) return line;
    const key = line.slice(0, eqIdx).trim();
    if (remaining.has(key)) {
      const value = remaining.get(key)!;
      remaining.delete(key);
      return `${key}=${value}`;
    }
    return line;
  });

  for (const [key, value] of remaining.entries()) {
    nextLines.push(`${key}=${value}`);
  }

  return `${nextLines.join("\n").replace(/\n+$/, "")}\n`;
}

async function askOptional(
  rl: ReturnType<typeof createInterface>,
  question: string
): Promise<string> {
  return new Promise<string>((resolve) => {
    let settled = false;
    const onClose = () => {
      if (!settled) {
        settled = true;
        resolve("");
      }
    };
    rl.once("close", onClose);
    rl.question(question)
      .then((ans) => {
        if (!settled) {
          settled = true;
          rl.off("close", onClose);
          resolve(ans.trim());
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          rl.off("close", onClose);
          resolve("");
        }
      });
  });
}

async function promptSecret(
  promptText: string,
  fallbackRl?: ReturnType<typeof createInterface>
): Promise<string> {
  if (!input.isTTY) {
    if (fallbackRl) {
      return askOptional(fallbackRl, promptText);
    }
    const rl = createInterface({ input, output });
    try {
      return await askOptional(rl, promptText);
    } finally {
      rl.close();
    }
  }

  return new Promise<string>((resolve, reject) => {
    output.write(promptText);
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");

    let value = "";

    const cleanup = () => {
      input.removeListener("data", onData);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
    };

    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          // Ctrl+C
          cleanup();
          output.write("\n");
          reject(new Error("已取消配置"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          output.write("\n");
          resolve(value.trim());
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            output.write("\b \b");
          }
          continue;
        }
        if (ch >= " ") {
          value += ch;
          output.write("*");
        }
      }
    };

    input.on("data", onData);
  });
}

async function main(): Promise<void> {
  const ibkrOnly = process.argv.includes("--ibkr");
  const baseText = fs.existsSync(ENV_PATH)
    ? fs.readFileSync(ENV_PATH, "utf-8")
    : fs.existsSync(ENV_EXAMPLE_PATH)
      ? fs.readFileSync(ENV_EXAMPLE_PATH, "utf-8")
      : "";

  const existing = parseEnvFile(baseText);
  const sharedRl = input.isTTY ? undefined : createInterface({ input, output });
  const updates: Record<string, string> = {};

  if (ibkrOnly) {
    console.log("=== IBKR Flex 只读接口交互配置 ===");
    const existingFlexToken = existing.get("IBKR_FLEX_TOKEN") ?? "";
    const maskedFlex = maskSecret(existingFlexToken);
    if (maskedFlex) {
      console.log(`检测到已配置 IBKR_FLEX_TOKEN: ${maskedFlex}（直接回车保留原值）`);
    }

    let flexToken = await promptSecret("请输入 IBKR Flex Token: ", sharedRl);
    if (!flexToken && maskedFlex) flexToken = existingFlexToken;

    const rl = sharedRl ?? createInterface({ input, output });
    try {
      const currentQueryId = existing.get("IBKR_FLEX_QUERY_ID") ?? "";
      const queryId =
        (await askOptional(
          rl,
          `请输入 IBKR Flex Query ID${currentQueryId ? ` [${currentQueryId}]` : ""}: `
        )) || currentQueryId;

      if (!flexToken || !queryId) {
        console.error("Flex Token 和 Query ID 均不能为空，已退出。");
        process.exit(1);
      }

      const maskAns = (
        await askOptional(
          rl,
          "是否开启金额脱敏（仅向 DeepSeek 发送标的/仓位占比%/浮盈亏%，不传总资金与绝对金额）？[Y/n]: "
        )
      ).toLowerCase();

      updates.IBKR_FLEX_TOKEN = flexToken;
      updates.IBKR_FLEX_QUERY_ID = queryId;
      updates.IBKR_MASK_AMOUNTS =
        maskAns === "n" || maskAns === "no" ? "false" : "true";
    } finally {
      rl.close();
    }

    const nextEnv = upsertEnvText(baseText, updates);
    fs.writeFileSync(ENV_PATH, nextEnv, { encoding: "utf-8", mode: 0o600 });
    console.log(`\nIBKR Flex 配置已写入 ${ENV_PATH}（权限 600）。`);
    console.log("接下来可先验证连接与脱敏效果：");
    console.log("  npm run ibkr:test");
    console.log("验证通过后，强制重跑今天研报即可看到 IBKR 持仓建议：");
    console.log("  npm run rerun");
    return;
  }

  const existingKey = existing.get("OPENROUTER_API_KEY") ?? "";
  const masked = maskSecret(existingKey);

  console.log("=== US Stock Agent 初始化配置 ===");
  if (masked) {
    console.log(`检测到已配置 OPENROUTER_API_KEY: ${masked}（直接回车保留原值）`);
  }

  let apiKey = await promptSecret("请输入 OpenRouter API Key: ", sharedRl);
  if (!apiKey && masked) {
    apiKey = existingKey;
  }

  if (!apiKey) {
    sharedRl?.close();
    console.error("未输入有效的 OpenRouter API Key，已退出。");
    process.exit(1);
  }

  updates.OPENROUTER_API_KEY = apiKey;

  const rl = sharedRl ?? createInterface({ input, output });
  try {
    const advanced = (
      await askOptional(rl, "是否顺便修改默认模型或 IBKR MCP 配置？[y/N]: ")
    ).toLowerCase();

    if (advanced === "y" || advanced === "yes") {
      const currentAnalysisModel =
        existing.get("OPENROUTER_ANALYSIS_MODEL") ||
        "deepseek/deepseek-chat-v3-0324";
      const analysisModel = await askOptional(
        rl,
        `推理分析模型（支持国内模型）[${currentAnalysisModel}]: `
      );
      if (analysisModel) updates.OPENROUTER_ANALYSIS_MODEL = analysisModel;

      const currentWhisperModel =
        existing.get("WHISPER_MODEL_NAME") || "ggml-large-v3-turbo-q5_0.bin";
      const whisperModel = await askOptional(
        rl,
        `本地 Whisper 语音转文字模型 [${currentWhisperModel}]: `
      );
      if (whisperModel) updates.WHISPER_MODEL_NAME = whisperModel;

      const currentIbkrCmd = existing.get("IBKR_MCP_COMMAND") || "";
      const ibkrCmd = await askOptional(
        rl,
        `IBKR MCP 启动命令（留空跳过）[${currentIbkrCmd || "未配置"}]: `
      );
      if (ibkrCmd) {
        updates.IBKR_MCP_COMMAND = ibkrCmd;
        const currentIbkrArgs = existing.get("IBKR_MCP_ARGS") || "";
        const ibkrArgs = await askOptional(
          rl,
          `IBKR MCP 启动参数（逗号分隔）[${currentIbkrArgs || "无"}]: `
        );
        if (ibkrArgs) updates.IBKR_MCP_ARGS = ibkrArgs;
      }
    }
  } finally {
    rl.close();
  }

  const nextEnv = upsertEnvText(baseText, updates);
  fs.writeFileSync(ENV_PATH, nextEnv, { encoding: "utf-8", mode: 0o600 });

  console.log(`\n配置已写入 ${ENV_PATH}（权限 600）。`);
  console.log("接下来可以直接运行：");
  console.log("  npm start -- --open                # 分析今天公开视频并打开 HTML 报告");
  console.log("  npm start -- --date 2026-12-12 --open  # 试跑历史日期视频");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
