import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { coordinatorTools } from './coordinator.mjs';

// The assistant's tools for Claude: Claude Code starts this as its only MCP server during an assistant
// turn, and each call is passed to the Workshop service, which runs it like a Codex tool call. The
// address and the turn's own key come in the environment; the key stops working when the turn ends.
const url = process.env.ATOLYE_COORDINATOR_URL, key = process.env.ATOLYE_COORDINATOR_TOKEN;
const server = new Server({ name: 'atolye', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: coordinatorTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
server.setRequestHandler(CallToolRequestSchema, async request => {
  try {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: request.params.name, arguments: request.params.arguments || {} }) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { content: [{ type: 'text', text: JSON.stringify(value.result ?? null) }] } : { content: [{ type: 'text', text: String(value.error || `Workshop answered ${response.status}`) }], isError: true };
  } catch (error) { return { content: [{ type: 'text', text: `The Workshop service did not answer: ${error.message}` }], isError: true }; }
});
await server.connect(new StdioServerTransport());
