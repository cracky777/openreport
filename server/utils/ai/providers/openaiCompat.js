// Chat-completions wire format — the one OpenAI, Mistral, Ollama, LM Studio,
// Azure and OpenRouter share. Maps to and from the neutral message shape
// defined in ./index.js.

function toWireMessages(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
    } else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.text || null };
      if (m.toolCalls && m.toolCalls.length) {
        msg.tool_calls = m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.args || {}) },
        }));
      }
      out.push(msg);
    } else if (m.images && m.images.length) {
      // A page shown to the model (the studio's review of an applied change).
      out.push({ role: 'user', content: [
        { type: 'text', text: m.text || '' },
        ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}` } })),
      ] });
    } else {
      out.push({ role: 'user', content: m.text || '' });
    }
  }
  return out;
}

function buildRequest({ config, system, messages, tools }) {
  const headers = { 'content-type': 'application/json' };
  // Local servers (Ollama, LM Studio) take no key at all.
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  const body = { model: config.model, messages: toWireMessages(system, messages) };
  if (tools && tools.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }
  return { url: `${config.baseUrl}/chat/completions`, headers, body };
}

function parseResponse(json) {
  const msg = json && json.choices && json.choices[0] && json.choices[0].message;
  if (!msg) throw new Error('The provider returned no message');
  const toolCalls = (msg.tool_calls || []).map((c, i) => {
    const fn = c.function || {};
    let args = null;
    let argsError = null;
    // `arguments` is a JSON STRING here, and small models routinely break it.
    // Reported back to the model as a tool error rather than thrown, so it
    // gets one chance to repair its own call.
    try {
      args = fn.arguments ? JSON.parse(fn.arguments) : {};
    } catch {
      argsError = 'Tool arguments were not valid JSON';
    }
    return { id: c.id || `call_${i}`, name: fn.name, args, argsError };
  });
  return {
    text: typeof msg.content === 'string' ? msg.content : '',
    toolCalls,
    usage: json.usage ? usageOf(json.usage) : null,
  };
}

// prompt_tokens COUNTS the cached ones (Anthropic's input_tokens leaves them
// out): split here so both providers read the same, cached tokens priced apart.
function usageOf(u) {
  const cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
  return {
    inputTokens: Math.max(0, (u.prompt_tokens || 0) - cached),
    outputTokens: u.completion_tokens || 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

module.exports = { buildRequest, parseResponse };
