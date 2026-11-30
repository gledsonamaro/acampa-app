import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, FILES_DIR, audit, now, all, one, DEFAULT_SETTINGS, carregarSegredos } from './db.js';
import { apiRouter, verificarSessao } from './api.js';
import { portalRouter } from './portal.js';
import { publicoRouter } from './publico.js';
import { aplicar, mudancasDesde, arquivosDe, sincronizar } from './sync.js';
import { assinaturaValida, parseWebhook, baixarMidia, provider, parseEvolution, baixarMidiaEvolution } from './whatsapp.js';
import { receberMensagem } from './bot.js';
import { despachar } from './notices.js';

// .env simples (sem dependência)
const envFile = path.resolve('.env');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }

carregarSegredos();
const __dir = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' }); next(); });

// ---- Webhook do WhatsApp (corpo bruto p/ validar assinatura) ----
app.get('/webhook/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === process.env.WA_VERIFY_TOKEN && process.env.WA_VERIFY_TOKEN) return res.send(req.query['hub.challenge']);
  res.sendStatus(403);
});
app.post('/webhook/whatsapp', express.raw({ type: '*/*', limit: '5mb' }), (req, res) => {
  if (!assinaturaValida(req.body, req.headers['x-hub-signature-256'])) return res.sendStatus(401);
  res.sendStatus(200); // responde rápido; processa em seguida
  let payload; try { payload = JSON.parse(req.body.toString()); } catch { return; }
  (async () => {
    for (const m of parseWebhook(payload)) {
      try {
        let buf = null, mime = m.mime;
        if (m.mediaId) { const d = await baixarMidia(m.mediaId, m.mime); buf = d.buf; mime = d.mime; }
        await receberMensagem({ ...m, texto: m.texto, buf, mime });
      } catch (e) { audit('webhook', 'erro', e.message); }
    }
  })();
});

// ---- Webhook da Evolution API (autenticado por token na URL) ----
app.post('/webhook/evolution', express.json({ limit: '25mb' }), (req, res) => {
  const tok = process.env.EVOLUTION_WEBHOOK_TOKEN || '';
  if (!tok || req.query.token !== tok) return res.sendStatus(401);
  res.sendStatus(200);
  (async () => {
    for (const m of parseEvolution(req.body)) {
      try {
        let buf = null, mime = m.mime;
        if (m.evoKey) { const d = await baixarMidiaEvolution(m.evoKey, m.mime); buf = d.buf; mime = d.mime; }
        await receberMensagem({ ...m, buf, mime });
      } catch (e) { audit('webhook-evolution', 'erro', e.message); }
    }
  })();
});
// ---- Sincronização (nuvem recebe/entrega para instâncias locais) ----
const syncAuth = (req, res, next) => (process.env.SYNC_TOKEN && req.headers.authorization === `Bearer ${process.env.SYNC_TOKEN}` ? next() : res.status(401).json({ erro: 'token inválido' }));
app.post('/api/sync/push', syncAuth, express.json({ limit: '50mb' }), (req, res) => {
  const n = aplicar(req.body.rows);
  const precisaArquivos = (req.body.files || []).filter((f) => /^[\w.-]+$/.test(f) && !fs.existsSync(path.join(FILES_DIR, f)));
  res.json({ aplicados: n, precisaArquivos });
});
app.get('/api/sync/pull', syncAuth, (req, res) => res.json({ rows: mudancasDesde(Number(req.query.since) || 0), serverTime: now() }));
app.put('/api/sync/file/:name', syncAuth, express.raw({ type: '*/*', limit: '20mb' }), (req, res) => { const n = path.basename(req.params.name); if (!/^[\w.-]+$/.test(n)) return res.sendStatus(400); fs.writeFileSync(path.join(FILES_DIR, n), req.body); res.sendStatus(204); });
app.get('/api/sync/file/:name', syncAuth, (req, res) => { const f = path.join(FILES_DIR, path.basename(req.params.name)); fs.existsSync(f) ? res.sendFile(f) : res.sendStatus(404); });

// ---- Portal e painel ----
app.use('/api/portal', portalRouter());
app.use('/api/publico', publicoRouter());
app.use('/api', apiRouter());

// Arquivos (RG, comprovantes) só para a organização logada — nunca públicos.
app.get('/files/:name', (req, res) => {
  const tok = (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === 'sess')?.[1];
  if (!verificarSessao(tok)) return res.sendStatus(401);
  const f = path.join(FILES_DIR, path.basename(req.params.name));
  res.set('Cache-Control', 'private, max-age=3600');
  fs.existsSync(f) ? res.sendFile(f) : res.sendStatus(404);
});

app.get('/p/:token', (req, res) => res.sendFile(path.join(__dir, '../public/portal.html')));
app.use(express.static(path.join(__dir, '../public'), { extensions: ['html'] }));

app.use((err, req, res, next) => { audit('http', 'erro', err.message); res.status(err.status || 500).json({ erro: err.message }); });

export default app;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.ADMIN_PASSWORD) console.warn('⚠️  Defina ADMIN_PASSWORD (arquivo .env) para acessar o painel.');
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`🏕️  Acampa rodando em http://localhost:${port}  (WhatsApp: ${provider()}, IA: ${process.env.ANTHROPIC_API_KEY ? 'ligada' : 'desligada'}, sync: ${process.env.SYNC_REMOTE_URL || 'desativado'})`);
  });
  // Rotinas em segundo plano: sincroniza e despacha fila de avisos quando houver internet.
  if (process.env.SYNC_REMOTE_URL) setInterval(() => sincronizar().then((r) => r.online === false && console.log('sync offline:', r.erro)), Number(process.env.SYNC_INTERVAL_S || 60) * 1000);
  if (process.env.WA_DISPATCH !== '0') setInterval(() => despachar().catch(() => {}), 30000);
}
