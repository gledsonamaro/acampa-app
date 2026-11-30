// Camada WhatsApp: provedor oficial (Meta Cloud API) ou simulador local. Envios ficam na fila
// (notice_deliveries/messages) e são despachados quando houver internet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, save, all, one, now, uid, FILES_DIR, normTel, setting, telKey } from './db.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
export const provider = () => process.env.WA_PROVIDER || (process.env.EVOLUTION_URL && process.env.EVOLUTION_KEY ? 'evolution' : process.env.WA_TOKEN ? 'cloud' : 'sim');

const cfg = () => ({ token: process.env.WA_TOKEN, phoneId: process.env.WA_PHONE_ID });

/** Regra do WhatsApp Cloud API: texto livre só até 24h após a última mensagem do contato. */
export function dentroDaJanela(tel) {
  const r = one(`SELECT MAX(created_at) t FROM messages WHERE direcao='in' AND telefone=?`, normTel(tel));
  return !!r?.t && now() - r.t < 24 * 3600 * 1000;
}

// ---------- Evolution API (WhatsApp não oficial, auto-hospedada) ----------
const evo = () => ({ url: (process.env.EVOLUTION_URL || '').replace(/\/$/, ''), key: process.env.EVOLUTION_KEY, inst: process.env.EVOLUTION_INSTANCE || 'acampa' });
export async function evoCall(method, caminho, body) {
  const { url, key } = evo();
  const res = await fetch(url + caminho, { method, headers: { apikey: key, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.response?.message?.[0]?.toString?.() || j?.message || `Evolution HTTP ${res.status}`);
  return j;
}
export async function evoEstado() { try { return (await evoCall('GET', `/instance/connectionState/${evo().inst}`))?.instance?.state || 'desconhecido'; } catch (e) { return 'erro: ' + e.message; } }
/** Cria a instância (se não existir) e devolve o QR code para o organizador escanear com o WhatsApp do número do evento. */
export async function evoConectar(webhookUrl) {
  const { inst } = evo();
  let estado = await evoEstado();
  if (/erro|404|not/i.test(estado)) {
    await evoCall('POST', '/instance/create', { instanceName: inst, integration: 'WHATSAPP-BAILEYS', qrcode: true, rejectCall: false, groupsIgnore: true, alwaysOnline: false, readMessages: false,
      webhook: { url: webhookUrl, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } });
    estado = await evoEstado();
  } else { await evoCall('POST', `/webhook/set/${inst}`, { webhook: { enabled: true, url: webhookUrl, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } }).catch(() => {}); }
  if (estado === 'open') return { estado };
  const q = await evoCall('GET', `/instance/connect/${inst}`);
  return { estado, qr: q.base64 || null, codigo: q.pairingCode || q.code || null };
}
const evoNumero = (n) => normTel(n);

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
  if (provider() === 'evolution') {
    const { inst } = evo();
    if (opts.imagem) {
      const buf = fs.readFileSync(path.join(FILES_DIR, opts.imagem));
      const j = await evoCall('POST', `/message/sendMedia/${inst}`, { number: evoNumero(to), mediatype: 'image', mimetype: mimeFromName(opts.imagem), caption: String(texto).slice(0, 1024), media: buf.toString('base64'), fileName: path.basename(opts.imagem) });
      waId = j?.key?.id;
    } else {
      const j = await evoCall('POST', `/message/sendText/${inst}`, { number: evoNumero(to), text: String(texto).slice(0, 4000) });
      waId = j?.key?.id;
    }
  } else if (provider() === 'cloud') {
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

/** Webhook da Evolution (MESSAGES_UPSERT) → lista de mensagens simples (ignora grupos e mensagens enviadas por nós). */
export function parseEvolution(body) {
  const ev = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (ev && !ev.includes('messages.upsert')) return [];
  const arr = Array.isArray(body?.data) ? body.data : [body?.data].filter(Boolean);
  const out = [];
  for (const d of arr) {
    const k = d.key || {};
    if (k.fromMe || !k.remoteJid || String(k.remoteJid).includes('@g.us') || String(k.remoteJid).includes('status@broadcast')) continue;
    const jid = /@lid$/.test(k.remoteJid) ? (k.remoteJidAlt || d.senderPn || k.participantPn || '') : k.remoteJid;
    const tel = String(jid).split('@')[0].replace(/\D/g, '');
    if (!tel) continue;
    const m = d.message || {};
    const texto = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.documentMessage?.caption || m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title || '';
    const midia = m.imageMessage ? { mime: m.imageMessage.mimetype || 'image/jpeg' } : m.documentMessage ? { mime: m.documentMessage.mimetype || 'application/pdf' } : null;
    out.push({ wa_id: k.id, telefone: tel, nome: d.pushName, tipo: midia ? 'image' : 'text', texto, evoKey: midia ? { key: k, message: m } : null, mime: midia?.mime || null });
  }
  return out;
}
export async function baixarMidiaEvolution(evoKey, mimeHint) {
  const j = await evoCall('POST', `/chat/getBase64FromMediaMessage/${evo().inst}`, { message: { key: evoKey.key }, convertToMp4: false });
  return { buf: Buffer.from(String(j.base64 || '').replace(/^data:[^,]+,/, ''), 'base64'), mime: j.mimetype || mimeHint || 'image/jpeg' };
}
