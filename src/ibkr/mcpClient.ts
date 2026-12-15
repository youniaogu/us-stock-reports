import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { AppConfig } from "../config.js";
import type { IbkrPortfolioSnapshot } from "../types.js";

function extractToolText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: Array<{ type?: string; text?: string }> })
    .content;
  if (!Array.isArray(content)) return JSON.stringify(result, null, 2);
  return content
    .map((item) => (typeof item.text === "string" ? item.text : JSON.stringify(item)))
    .join("\n")
    .trim();
}

function findMatchingTool(
  toolNames: string[],
  patterns: RegExp[]
): string | undefined {
  for (const pattern of patterns) {
    const found = toolNames.find((name) => pattern.test(name));
    if (found) return found;
  }
  return undefined;
}

export async function fetchIbkrPortfolioViaMcp(
  config: AppConfig
): Promise<IbkrPortfolioSnapshot> {
  const fetchedAt = new Date().toISOString();

  if (!config.ibkrMcpCommand) {
    return {
      connected: false,
      sourceLabel: "IBKR MCP（未配置）",
      fetchedAt,
    };
  }

  const client = new Client(
    { name: "us-stock-agent", version: "0.1.0" },
    { capabilities: {} }
  );

  const mergedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") mergedEnv[k] = v;
  }
  Object.assign(mergedEnv, config.ibkrMcpEnv);

  const transport = new StdioClientTransport({
    command: config.ibkrMcpCommand,
    args: config.ibkrMcpArgs,
    env: mergedEnv,
  });

  try {
    console.log(
      `[ibkr-mcp] Connecting to MCP server: ${config.ibkrMcpCommand} ${config.ibkrMcpArgs.join(" ")}`
    );
    await client.connect(transport);

    const listed = await client.listTools();
    const toolNames = listed.tools.map((t) => t.name);
    console.log(`[ibkr-mcp] Discovered ${toolNames.length} tools: ${toolNames.join(", ")}`);

    // Read-only tool discovery across popular IBKR MCP servers
    const summaryTool = findMatchingTool(toolNames, [
      /account_summary/i,
      /get_account/i,
      /portfolio_summary/i,
      /^accounts$/i,
    ]);

    const positionsTool = findMatchingTool(toolNames, [
      /get_positions/i,
      /portfolio_positions/i,
      /positions/i,
      /holdings/i,
    ]);

    let rawSummaryText: string | undefined;
    let rawPositionsText: string | undefined;

    if (summaryTool) {
      const res = await client.callTool({ name: summaryTool, arguments: {} });
      rawSummaryText = extractToolText(res);
    }

    if (positionsTool) {
      const res = await client.callTool({ name: positionsTool, arguments: {} });
      rawPositionsText = extractToolText(res);
    }

    if (!rawSummaryText && !rawPositionsText) {
      return {
        connected: false,
        sourceLabel: `IBKR MCP (${config.ibkrMcpCommand})`,
        fetchedAt,
        error: `Connected to IBKR MCP, but no matching read-only account/positions tool found. Available tools: ${toolNames.join(", ")}`,
      };
    }

    return {
      connected: true,
      sourceLabel: `IBKR MCP (${config.ibkrMcpCommand})`,
      fetchedAt,
      rawSummaryText,
      rawPositionsText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[ibkr-mcp] Failed to fetch IBKR portfolio: ${message}`);
    return {
      connected: false,
      sourceLabel: `IBKR MCP (${config.ibkrMcpCommand})`,
      fetchedAt,
      error: message,
    };
  } finally {
    try {
      await client.close();
    } catch {
      // ignore close errors
    }
  }
}
