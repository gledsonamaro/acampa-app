// Cliente mínimo da API da Anthropic (sem SDK) + extração de JSON de imagens/PDF.
const API = () => (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages';
export const MODEL = () => process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';

let override = null; // injeção nos testes
export const setClaudeMock = (fn) => { override = fn; };
export const claudeEnabled = () => !!override || !!process.env.ANTHROPIC_API_KEY;

export async function claude({ system, messages, tools, maxTokens = 1500, signal }) {
  if (override) return override({ system, messages, tools, maxTokens });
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
