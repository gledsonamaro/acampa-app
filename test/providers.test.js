// Gemini (IA do Google) e Evolution API (WhatsApp) contra servidores falsos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-prov-'));
process.env.ADMIN_PASSWORD = 'x'; process.env.WA_PROVIDER = ''; process.env.GEMINI_API_KEY = 'fake-gemini'; delete process.env.ANTHROPIC_API_KEY;

let gSrv, eSrv, appSrv, base; const evoCalls = []; const gReqs = [];
const hoje = new Date().toISOString().slice(0, 10);
before(async () => {
  gSrv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const j = JSON.parse(b); gReqs.push({ url: req.url, key: req.headers['x-goog-api-key'], body: j });
    const txt = JSON.stringify(j.contents);
    let parts;
    if (txt.includes('functionResponse')) { if (!txt.includes('SIG123')) { res.statusCode = 400; return res.end(JSON.stringify({ error: { message: 'Function call is missing a thought_signature' } })); } parts = [{ text: 'Há 1 comprovante em revisão.' }]; }
    else if (txt.includes('quantos comprovantes')) parts = [{ functionCall: { name: 'comprovantes_em_revisao', args: {} }, thoughtSignature: 'SIG123' }];
    else if (txt.includes('eh_comprovante')) parts = [{ text: '```json\n' + JSON.stringify({ eh_comprovante: true, tipo_documento: 'comprovante_pagamento', pagamento_concluido: true, valor: 210, data: hoje, forma: 'Pix', pagador_nome: 'Ana Gemini', destinatario_nome: 'Associacao Camp', destinatario_chave: '12345678000199', id_transacao: 'GEM-1', legibilidade: 0.95, suspeita_edicao: false }) + '\n```' }];
    else parts = [{ text: 'Olá do Gemini' }];
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ candidates: [{ content: { parts } }] }));
  }); });
  await new Promise((r) => gSrv.listen(0, r)); process.env.GEMINI_BASE_URL = `http://127.0.0.1:${gSrv.address().port}`;
  eSrv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    evoCalls.push({ m: req.method, u: req.url, key: req.headers.apikey, b: b ? JSON.parse(b) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/instance/connectionState')) return res.end(JSON.stringify({ instance: { state: 'close' } }));
    if (req.url.startsWith('/instance/connect')) return res.end(JSON.stringify({ base64: 'data:image/png;base64,AAAA', code: 'X' }));
    if (req.url.startsWith('/chat/getBase64')) return res.end(JSON.stringify({ base64: Buffer.from('imagem-falsa').toString('base64'), mimetype: 'image/png' }));
    res.end(JSON.stringify({ key: { id: 'EVO-' + evoCalls.length } }));
  }); });
  await new Promise((r) => eSrv.listen(0, r));
  process.env.EVOLUTION_URL = `http://127.0.0.1:${eSrv.address().port}`; process.env.EVOLUTION_KEY = 'evo-key'; process.env.EVOLUTION_INSTANCE = 'acampa'; process.env.EVOLUTION_WEBHOOK_TOKEN = 'seg';
  const { default: app } = await import('../server/index.js'); appSrv = http.createServer(app); await new Promise((r) => appSrv.listen(0, r)); base = `http://127.0.0.1:${appSrv.address().port}`;
});
after(() => { appSrv.close(); gSrv.close(); eSrv.close(); });

test('Gemini: texto, JSON de imagem e laço de ferramentas no formato da Anthropic', async () => {
  const c = await import('../server/claude.js');
  assert.equal(c.aiProvider(), 'gemini'); assert.equal(c.claudeEnabled(), true);
  assert.equal(c.textOf(await c.claude({ system: 's', messages: [{ role: 'user', content: 'oi' }] })), 'Olá do Gemini');
  assert.equal(gReqs.at(-1).key, 'fake-gemini'); assert.match(gReqs.at(-1).url, /gemini-3\.5-flash:generateContent/);
  const x = await c.extractFromFile(Buffer.from('img'), 'image/png', 'responda com eh_comprovante');
  assert.equal(x.valor, 210); assert.ok(gReqs.at(-1).body.contents[0].parts.some((p) => p.inlineData), 'imagem enviada como inlineData');
  const { perguntar } = await import('../server/assistant.js');
  const r = await perguntar([{ role: 'user', content: 'quantos comprovantes em revisão?' }]);
  assert.equal(r.texto, 'Há 1 comprovante em revisão.');
  const decl = gReqs.find((g) => g.body.tools)?.body.tools[0].functionDeclarations;
  const lp = decl.find((d) => d.name === 'listar_pessoas'); assert.equal(lp.parameters.properties.filtro.type, 'string', 'objeto sem propriedades vira texto p/ o Gemini');
});

test('Evolution: envia texto/imagem e interpreta o webhook (ignora grupos e mensagens nossas)', async () => {
  const w = await import('../server/whatsapp.js');
  assert.equal(w.provider(), 'evolution');
  await w.send('11 91111-2222', 'olá');
  const env = evoCalls.find((c) => c.u.startsWith('/message/sendText/acampa')); assert.equal(env.key, 'evo-key'); assert.equal(env.b.number, '5511911112222');
  const msgs = w.parseEvolution({ event: 'messages.upsert', data: [
    { key: { remoteJid: '5511922223333@s.whatsapp.net', fromMe: false, id: 'A1' }, pushName: 'Zé', message: { conversation: 'oi' } },
    { key: { remoteJid: '1203@g.us', fromMe: false, id: 'G1' }, message: { conversation: 'grupo' } },
    { key: { remoteJid: '5511933334444@s.whatsapp.net', fromMe: true, id: 'M1' }, message: { conversation: 'eu' } },
    { key: { remoteJid: '5511944445555@s.whatsapp.net', fromMe: false, id: 'I1' }, message: { imageMessage: { mimetype: 'image/jpeg', caption: 'comprovante' } } }] });
  assert.deepEqual(msgs.map((m) => m.wa_id), ['A1', 'I1']); assert.equal(msgs[1].tipo, 'image');
  const d = await w.baixarMidiaEvolution(msgs[1].evoKey); assert.equal(d.buf.toString(), 'imagem-falsa');
});

test('webhook da Evolution exige o token e aciona o bot', async () => {
  const corpo = { event: 'messages.upsert', data: { key: { remoteJid: '5511955556666@s.whatsapp.net', fromMe: false, id: 'W1' }, message: { conversation: 'menu' } } };
  const post = (q) => fetch(`${base}/webhook/evolution${q}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  assert.equal((await post('')).status, 401); assert.equal((await post('?token=errado')).status, 401);
  assert.equal((await post('?token=seg')).status, 200);
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(evoCalls.some((c) => c.u.startsWith('/message/sendText') && /assistente do/.test(c.b?.text || '')), 'bot respondeu pela Evolution');
});

test('painel: gerar QR pela Evolution cria a instância com o webhook', async () => {
  const lg = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ senha: 'x' }) });
  const cookie = 'sess=' + (await lg.json()).token;
  const r = await (await fetch(base + '/api/wa/evolution/conectar', { method: 'POST', headers: { cookie } })).json();
  assert.ok(r.qr, JSON.stringify(r));
  const set = evoCalls.find((c) => c.u === '/webhook/set/acampa'); assert.match(set.b.webhook.url, /\/webhook\/evolution\?token=seg/); assert.deepEqual(set.b.webhook.events, ['MESSAGES_UPSERT']); // instância já existia → só atualiza o webhook
});

test('Evolution: avisos em massa respeitam o limite diário (o resto fica na fila)', async () => {
  const db = await import('../server/db.js'); const n = await import('../server/notices.js'); const w = await import('../server/whatsapp.js');
  assert.equal(w.provider(), 'evolution');
  db.setSetting('wa_limite_diario', 2);
  for (let i = 0; i < 4; i++) db.save('people', { nome: 'Lim ' + i, whatsapp: '5511977700' + String(i).padStart(3, '0'), status: 'Em análise', tipo: 'adulto' });
  const a = n.criarAviso({ titulo: 't', corpo: 'oi {nome}', filtro: {}, autor: 'x' });
  const r = await n.despachar({ pausaMs: 0 });
  assert.equal(r.ok, 2, 'só 2 enviados hoje');
  assert.ok(db.one(`SELECT COUNT(*) n FROM notice_deliveries WHERE status='pendente'`).n >= 2, 'restante aguarda amanhã');
});
