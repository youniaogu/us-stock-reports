import type { AppConfig } from "../config.js";
import type { IbkrPortfolioSnapshot } from "../types.js";
import { fetchIbkrPortfolioViaFlex } from "./flexClient.js";
import { fetchIbkrPortfolioViaMcp } from "./mcpClient.js";

export async function fetchIbkrPortfolio(
  config: AppConfig
): Promise<IbkrPortfolioSnapshot> {
  // Priority 1: IBKR Flex Web Service (read-only, unattended, ideal for daily 12:00 schedule)
  if (config.ibkrFlexToken && config.ibkrFlexQueryId) {
    return fetchIbkrPortfolioViaFlex(config);
  }

  // Priority 2: Optional IBKR MCP Server (real-time via IB Gateway / TWS)
  if (config.ibkrMcpCommand) {
    return fetchIbkrPortfolioViaMcp(config);
  }

  return {
    connected: false,
    sourceLabel: "IBKR（未配置）",
    fetchedAt: new Date().toISOString(),
  };
}
