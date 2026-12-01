// Cliente mínimo da API da Anthropic (sem SDK) + extração de JSON de imagens/PDF.
const API = () => (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages';
export const MODEL = () => process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';

let override = null; // injeção nos testes
export const setClaudeMock = (fn) => { override = fn; };
export const aiProvider = () => (process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.GEMINI_API_KEY ? 'gemini' : 'none'));
export const claudeEnabled = () => !!override || aiProvider() !== 'none';

export async function claude({ system, messages, tools, maxTokens = 1500, signal }) {
  if (override) return override({ system, messages, tools, maxTokens });
  if (aiProvider() === 'gemini') return gemini({ system, messages, tools, maxTokens, signal });
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY ausente (IA indisponível/offline)');
  const res = await fetch(API(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, system, messages, ...(tools?.length ? { tools } : {}) }),
    signal: signal || AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

export const textOf = (resp) => (resp.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

export function parseJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('A IA não devolveu JSON');
  return JSON.parse(m[0]);
}

/** Envia imagem ou PDF + instrução e espera um objeto JSON de volta. */
export async function extractFromFile(buffer, mime, instruction) {
  const b64 = buffer.toString('base64');
  const block = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: mime, data: b64 } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data: b64 } };
  const resp = await claude({
    system: 'Você extrai dados de documentos brasileiros. Responda SOMENTE com um objeto JSON válido, sem texto extra. Se um campo não estiver legível, use null. Nunca invente valores.',
    messages: [{ role: 'user', content: [block, { type: 'text', text: instruction }] }],
    maxTokens: 900,
  });
  return parseJson(textOf(resp));
}

// ---------- Google Gemini (mesmo formato de resposta da Anthropic, p/ o resto do app não mudar) ----------
const GEMINI_MODEL = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const gBase = () => process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';

function limparSchema(sc) {
  if (!sc || typeof sc !== 'object') return sc;
  const t = String(sc.type || 'string').toLowerCase();
  if (t === 'object') {
    if (!sc.properties || !Object.keys(sc.properties).length) return { type: 'string', description: `${sc.description || ''} (JSON como texto)`.trim() };
    return { type: 'object', description: sc.description, properties: Object.fromEntries(Object.entries(sc.properties).map(([k, v]) => [k, limparSchema(v)])), required: sc.required };
  }
  if (t === 'array') return { type: 'array', description: sc.description, items: limparSchema(sc.items || { type: 'string' }) };
  return { type: t, description: sc.description, enum: sc.enum };
}

export async function gemini({ system, messages, tools, maxTokens = 1500, signal }) {
  const nomes = {}; // tool_use_id -> nome da função
  const contents = messages.map((m) => {
    const blocos = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    const parts = [];
    for (const b of blocos) {
      if (b.type === 'text') parts.push({ text: b.text });
      else if (b.type === 'image' || b.type === 'document') parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } });
      else if (b.type === 'tool_use') { nomes[b.id] = b.name; parts.push({ functionCall: { name: b.name, args: b.input || {} }, ...(b._sig ? { thoughtSignature: b._sig } : {}) }); }
      else if (b.type === 'tool_result') { let r; try { r = JSON.parse(b.content); } catch { r = b.content; } parts.push({ functionResponse: { name: nomes[b.tool_use_id] || 'ferramenta', response: { result: r } } }); }
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
  const body = { contents, generationConfig: { maxOutputTokens: Math.max(maxTokens, 1024) } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (tools?.length) body.tools = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, ...(t.input_schema?.properties && Object.keys(t.input_schema.properties).length ? { parameters: limparSchema(t.input_schema) } : {}) })) }];
  const res = await fetch(`${gBase()}/v1beta/models/${GEMINI_MODEL()}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY || '' },
    body: JSON.stringify(body), signal: signal || AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Gemini API ${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 500)}`);
  const j = await res.json();
  const parts = j.candidates?.[0]?.content?.parts || [];
  const content = [];
  let n = 0;
  for (const p of parts) {
    if (p.text) content.push({ type: 'text', text: p.text });
    if (p.functionCall) content.push({ type: 'tool_use', id: `g${Date.now()}_${n++}`, name: p.functionCall.name, input: p.functionCall.args || {}, ...(p.thoughtSignature ? { _sig: p.thoughtSignature } : {}) }); // Gemini 3 exige devolver a assinatura do raciocínio
  }
  if (!content.length) throw new Error(`Gemini não respondeu (${j.promptFeedback?.blockReason || j.candidates?.[0]?.finishReason || 'sem conteúdo'})`);
  return { content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
}
