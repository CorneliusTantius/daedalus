// A stand-in connector (MCP over stdio) for the smoke test.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const out = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
process.on('exit', () => process.env.MARK && appendFileSync(process.env.MARK, 'exited\n'));
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  if (m.method === 'initialize') return out(m.id, { result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  if (m.method === 'tools/list') return out(m.id, { result: { tools: [{ name: 'ping', description: 'ping the service', inputSchema: { type: 'object', properties: {} } }] } });
  if (m.method === 'tools/call') return out(m.id, { result: { content: [{ type: 'text', text: 'PONG-42' }] } });
  out(m.id, { error: { code: -32601, message: 'no' } });
}).on('close', () => process.exit(0));
