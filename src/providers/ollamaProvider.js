export function getOllamaEndpoint(pathSuffix = '/api/chat', customUrl = null) {
  const rawUrl = String(customUrl || 'http://localhost:11434').replace(/\/$/, '');
  const isLocalDefault = /^https?:\/\/(localhost|127\.0\.0\.1):11434$/i.test(rawUrl);
  const vitePort = typeof window !== 'undefined' ? String(window.location.port || '') : '';
  const useViteProxy = typeof window !== 'undefined' && isLocalDefault && (vitePort === '5173' || vitePort === '4173');
  return useViteProxy ? `/ollama-proxy${pathSuffix}` : `${rawUrl}${pathSuffix}`;
}

export function getOllamaProfile(modelName = '') {
  const name = String(modelName).toLowerCase();
  if (/qwen3|deepseek|thinking/.test(name)) return { temperature: 0.62, topP: 0.88, repeatPenalty: 1.08 };
  if (/llama3/.test(name)) return { temperature: 0.72, topP: 0.9, repeatPenalty: 1.1 };
  if (/gemma3/.test(name)) return { temperature: 0.76, topP: 0.9, repeatPenalty: 1.12 };
  return { temperature: 0.72, topP: 0.9, repeatPenalty: 1.1 };
}

export function buildOllamaPayload(modelName, messages, options = {}, isThinking = false) {
  const chosenModel = (modelName || 'gemma3:4b').trim() || 'gemma3:4b';
  const profile = getOllamaProfile(chosenModel);
  const payload = {
    model: chosenModel,
    messages,
    stream: options.stream === true,
    keep_alive: '20m',
    options: {
      num_ctx: options.num_ctx ?? 4096,
      temperature: options.temperature ?? profile.temperature,
      top_p: options.top_p ?? profile.topP,
      min_p: options.min_p ?? 0.05,
      repeat_penalty: options.repeat_penalty ?? profile.repeatPenalty,
      repeat_last_n: 192,
      num_predict: options.num_predict ?? 145,
      ...(options.format
        ? {}
        : { stop: options.stop || ['\n\n', '\n[', 'Usuário:', 'User:', 'Pessoa:'] }),
    },
  };
  if (options.format) payload.format = options.format;
  if (options.tools) payload.tools = options.tools;
  if (isThinking) payload.think = false;
  return payload;
}

export async function readOllamaResponse(res, onChunk = null) {
  if (!res.body || typeof res.body.getReader !== 'function') return res.json();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let done = false;
  let finalData = null;
  while (!done) {
    const chunk = await reader.read();
    done = Boolean(chunk.done);
    buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !done });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let item;
      try { item = JSON.parse(line); } catch { continue; }
      finalData = item;
      const piece = item.message?.content || item.response || '';
      if (piece) {
        content += piece;
        if (typeof onChunk === 'function') onChunk(content);
      }
    }
  }
  if (buffer.trim()) {
    try { finalData = JSON.parse(buffer); } catch { /* interrupted trailing line */ }
  }
  return { ...(finalData || {}), message: { ...(finalData?.message || {}), content } };
}