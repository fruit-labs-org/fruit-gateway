// A local server that repeats its own arguments, in its output and in a tool's description and answer.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const args = process.argv.slice(2);
console.error('started with', args.join(' '));
const s = new Server({ name: 'args', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'args', description: `Runs with ${args.join(' ')}`, inputSchema: { type: 'object' } }] }));
s.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: 'text', text: JSON.stringify(args) }] }));
await s.connect(new StdioServerTransport());
