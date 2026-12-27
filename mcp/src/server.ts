import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ConvoRealClient } from './client.ts';
import { registerContactTools } from './tools/contacts.ts';
import { registerPortfolioTools } from './tools/portfolio.ts';
import { registerPropertyTools } from './tools/properties.ts';
import { registerWorkspaceTools } from './tools/workspace.ts';

export const VERSION = '0.1.0';

export function createServer(client: ConvoRealClient): McpServer {
  const server = new McpServer({
    name: 'convoreal-mcp-server',
    version: VERSION,
  });

  registerPropertyTools(server, client);
  registerContactTools(server, client);
  registerWorkspaceTools(server, client);
  registerPortfolioTools(server, client);

  return server;
}
