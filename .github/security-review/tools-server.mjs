import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { runTool, TOOL_DEFINITIONS } from './tools.mjs';

const rootValue = process.env.REVIEW_ROOT;
if (!rootValue) {
  console.error('REVIEW_ROOT is not set');
  process.exit(1);
}
const root = path.resolve(rootValue);

const server = new Server(
  { name: 'review', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOL_DEFINITIONS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const out = runTool(
    root,
    request.params.name,
    request.params.arguments ?? {}
  );
  return {
    content: [{ type: 'text', text: out.error ?? out.text }],
    isError: Boolean(out.error),
  };
});

await server.connect(new StdioServerTransport());
