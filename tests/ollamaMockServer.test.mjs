import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { AIBrain } from '../src/aiBrain.js';

let server;
let baseUrl;

before(async () => {
  server = createServer(async (req, res) => {
    if (req.url !== '/api/chat' || req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const marker = body.includes('__mock400') ? '400' : body.includes('__mockempty') ? 'empty' : body.includes('__mocktruncated') ? 'truncated' : 'ok';
    if (marker === '400') {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'model does not support tools' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (marker === 'empty') {
      res.write(JSON.stringify({ message: { content: '' }, done: true }) + '\n');
      res.end();
      return;
    }
    const json = JSON.stringify({ reply: 'tá, entendi.', emotion: 'curious', marker: null, action: null, actionArg: null });
    if (marker === 'truncated') {
      res.write(JSON.stringify({ message: { content: json.slice(0, -8) } }) + '\n');
      res.end();
      return;
    }
    res.write(JSON.stringify({ message: { content: json.slice(0, 28) } }) + '\n');
    setTimeout(() => {
      res.write(JSON.stringify({ message: { content: json.slice(28) }, done: true }) + '\n');
      res.end();
    }, 5);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.closeAllConnections?.();
  server?.close();
});

function brain() {
  const value = new AIBrain();
  value.settings.provider = 'ollama';
  value.settings.ollamaUrl = baseUrl;
  value.settings.ollamaModel = 'gemma3:4b';
  return value;
}

describe('Ollama mock server', () => {
  it('cobre 400 de tools, JSON truncado e resposta vazia sem exibir JSON cru', async () => {
    await assert.rejects(() => brain().callExternalLLM('__mock400', {}, false, true), /does not support tools/);
    await assert.rejects(() => brain().callExternalLLM('__mocktruncated', {}, false, true), /JSON incompleto/);
    await assert.rejects(() => brain().callExternalLLM('__mockempty', {}, false, true), /resposta vazia/);
  });

  it('lê stream NDJSON completo e mantém a fala estruturada', async () => {
    const result = await brain().callExternalLLM('olá', {}, false, true);
    assert.equal(result.reply, 'tá, entendi.');
    assert.equal(result.emotion, 'curious');
  });
});