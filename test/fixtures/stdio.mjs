// A 2025-era local server. FIXTURE_NAME shows that each account gets its own environment.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const s = new Server({ name: 'stdio', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'env', description: 'Shows env', inputSchema: { type: 'object' } }, { name: 'die', description: 'Exits', inputSchema: { type: 'object' } }] }));
s.setRequestHandler(CallToolRequestSchema, async (r) => { if (r.params.name === 'die') process.exit(3); return { content: [{ type: 'text', text: JSON.stringify({ name: process.env.FIXTURE_NAME, pid: process.pid, leaked: process.env.GATEWAY_TEST_LEAK ?? null }) }] }; });
await s.connect(new StdioServerTransport());
