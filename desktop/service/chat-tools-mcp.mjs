import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { CONDUCTOR_SERVER, toolsFor } from './conductor.mjs';

// The chat tools of a visual Codex chat (the Beyin set when marked, otherwise the worker set): Codex starts this as an MCP server of
// its thread, and each call goes to the Workshop service with the chat's own key, which names the chat and works only
// while the service runs. The service refuses a call outside the chat's turn.
const url = process.env.ATOLYE_CHAT_TOOL_URL, key = process.env.ATOLYE_CHAT_TOOL_KEY;
const server = new Server({ name: CONDUCTOR_SERVER, version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolsFor(process.env.ATOLYE_CHAT_TOOL_BEYIN === '1', process.env.ATOLYE_CHAT_TOOL_BROWSER === '1').map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
server.setRequestHandler(CallToolRequestSchema, async request => {
  try {
    const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: request.params.name, arguments: request.params.arguments || {} }) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { content: [{ type: 'text', text: typeof value.result === 'string' ? value.result : JSON.stringify(value.result ?? null) }] } : { content: [{ type: 'text', text: String(value.error || `Workshop answered ${response.status}`) }], isError: true };
  } catch (error) { return { content: [{ type: 'text', text: `The Workshop service did not answer: ${error.message}` }], isError: true }; }
});
await server.connect(new StdioServerTransport());
