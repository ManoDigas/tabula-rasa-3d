export function normalizeStr(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function isThinkingOllamaModel(modelName) {
  return /(^|[:/_-])(qwen3|deepseek-r1|qwq|gpt-oss|thinking)/i.test(String(modelName || '').trim());
}

export function supportsOllamaTools(modelName) {
  return /(^|[:/_-])(?:llama3\.1|llama3\.2|qwen2\.5)(?=[:/_-]|$)/i.test(String(modelName || '').trim());
}

export function stripThinkingBlocks(rawText) {
  return String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/gi, '').trim();
}

export function isReplyRefusal(normReply) {
  const s = normalizeStr(normReply).trim();
  if (!s) return false;
  if (/\b(vou la|vou tentar|vou desenhar|vou tocar|vou sentar|vou contar|vou empilhar|deixa eu|ta,?\s+vou|la vai)\b/.test(s)) return false;
  return /^(?:nao\s+(?:quero|vou|posso|da|obrigad|faco|to com vontade)|nao[.!?,]|nao$|nunca\b|eu nao\s+(?:quero|vou|posso)|prefiro nao\b|calma\b|espera\b|como assim\b)/.test(s);
}