// Camada WhatsApp: provedor oficial (Meta Cloud API) ou simulador local. Envios ficam na fila
// (notice_deliveries/messages) e são despachados quando houver internet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, save, all, one, now, uid, FILES_DIR, normTel, setting, telKey } from './db.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
export const provider = () => process.env.WA_PROVIDER || (process.env.WA_TOKEN ? 'cloud' : 'sim');

const cfg = () => ({ token: process.env.WA_TOKEN, phoneId: process.env.WA_PHONE_ID });

/** Regra do WhatsApp Cloud API: texto livre só até 24h após a última mensagem do contato. */
export function dentroDaJanela(tel) {
  const r = one(`SELECT MAX(created_at) t FROM messages WHERE direcao='in' AND telefone=?`, normTel(tel));
  return !!r?.t && now() - r.t < 24 * 3600 * 1000;
}

async function graph(pathname, body, isForm) {
  const { token } = cfg();
  const res = await fetch(`${GRAPH}${pathname}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, ...(isForm ? {} : { 'content-type': 'application/json' }) },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `WhatsApp HTTP ${res.status}`);
  return j;
}

async function uploadMedia(file) {
  const buf = fs.readFileSync(path.join(FILES_DIR, file));
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'image/jpeg');
  form.append('file', new Blob([buf], { type: mimeFromName(file) }), path.basename(file));
  const j = await graph(`/${cfg().phoneId}/media`, form, true);
  return j.id;
}

export const mimeFromName = (f) => ({ '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' }[path.extname(f).toLowerCase()] || 'image/jpeg');

/**
 * Envia (ou simula) uma mensagem. Lança erro se falhar — quem chama decide se re-tenta.
 * opts: { imagem: 'arquivo.jpg', person_id }
 */
export async function send(telefone, texto, opts = {}) {
  const to = normTel(telefone);
  if (!to) throw new Error('Telefone inválido');
  let waId = null;
  if (provider() === 'cloud') {
    const { phoneId } = cfg();
    if (!dentroDaJanela(to)) {
      const tpl = setting('wa_template_aviso');
      if (!tpl) throw new Error('Fora da janela de 24h e sem template aprovado configurado (Configurações → wa_template_aviso)');
      const j = await graph(`/${phoneId}/messages`, {
        messaging_product: 'whatsapp', to, type: 'template',
        template: { name: tpl, language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: String(texto).slice(0, 1000) }] }] },
      });
      waId = j.messages?.[0]?.id;
    } else if (opts.imagem) {
      const mediaId = await uploadMedia(opts.imagem);
      const j = await graph(`/${phoneId}/messages`, { messaging_product: 'whatsapp', to, type: 'image', image: { id: mediaId, caption: String(texto).slice(0, 1024) } });
      waId = j.messages?.[0]?.id;
    } else {
      const j = await graph(`/${phoneId}/messages`, { messaging_product: 'whatsapp', to, type: 'text', text: { body: String(texto).slice(0, 4000), preview_url: true } });
      waId = j.messages?.[0]?.id;
    }
  } else {
    waId = 'sim-' + uid().slice(0, 8);
  }
  const p = one('SELECT id FROM people WHERE deleted=0 AND whatsapp IS NOT NULL AND replace(replace(replace(whatsapp,\'-\',\'\'),\' \',\'\'),\'+\',\'\') LIKE ?', '%' + to.slice(-8));
  save('messages', { direcao: 'out', telefone: to, person_id: opts.person_id || p?.id || null, tipo: opts.imagem ? 'image' : 'text', corpo: texto, midia: opts.imagem || null, wa_id: waId, status: 'enviado' });
  return waId;
}

export function registrarEntrada({ telefone, tipo, corpo, midia, wa_id, meta }) {
  const tel = normTel(telefone);
  if (wa_id && one('SELECT 1 x FROM messages WHERE wa_id=?', wa_id)) return null; // webhook repetido
  const p = pessoaPorTelefone(tel);
  return save('messages', { direcao: 'in', telefone: tel, person_id: p?.id || null, tipo, corpo, midia: midia || null, wa_id: wa_id || null, status: 'recebido', meta });
}

export function pessoaPorTelefone(tel) {
  const k = telKey(tel);
  return all('SELECT * FROM people WHERE deleted=0 AND whatsapp IS NOT NULL').find((p) => telKey(p.whatsapp) === k) || null;
}
export function pessoasPorTelefone(tel) {
  const k = telKey(tel);
  return all('SELECT * FROM people WHERE deleted=0 AND whatsapp IS NOT NULL').filter((p) => telKey(p.whatsapp) === k);
}

/** Baixa a mídia recebida (Cloud API) e salva em FILES_DIR. */
export async function baixarMidia(mediaId, mimeHint) {
  const { token } = cfg();
  const meta = await (await fetch(`${GRAPH}/${mediaId}`, { headers: { authorization: `Bearer ${token}` } })).json();
  const res = await fetch(meta.url, { headers: { authorization: `Bearer ${token}` } });
  const buf = Buffer.from(await res.arrayBuffer());
  const mime = meta.mime_type || mimeHint || 'image/jpeg';
  return { buf, mime };
}

export const extFromMime = (m) => ({ 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' }[m] || '.jpg');

export function salvarArquivo(buf, mime, prefixo = 'f') {
  const name = `${prefixo}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${extFromMime(mime)}`;
  fs.writeFileSync(path.join(FILES_DIR, name), buf);
  return name;
}

/** Valida a assinatura X-Hub-Signature-256 do webhook (se WA_APP_SECRET definido). */
export function assinaturaValida(rawBody, header) {
  const secret = process.env.WA_APP_SECRET;
  if (!secret) return true;
  if (!header) return false;
  const esperado = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(esperado), b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Converte o payload da Meta em uma lista de mensagens simples. */
export function parseWebhook(body) {
  const out = [];
  for (const e of body?.entry || []) for (const c of e.changes || []) {
    const v = c.value || {};
    for (const m of v.messages || []) {
      out.push({
        wa_id: m.id, telefone: m.from, nome: v.contacts?.[0]?.profile?.name,
        tipo: m.type, texto: m.text?.body || m.image?.caption || m.document?.caption || m.button?.text || m.interactive?.button_reply?.title || '',
        mediaId: m.image?.id || m.document?.id || null, mime: m.image?.mime_type || m.document?.mime_type || null,
      });
    }
  }
  return out;
}
