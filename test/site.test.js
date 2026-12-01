// Página pública + convite de editores: fluxo completo e limites de permissão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-site-'));
process.env.WA_PROVIDER = 'sim'; process.env.ADMIN_PASSWORD = 'adm'; process.env.PUBLIC_URL = 'https://ex.test';
delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.EVOLUTION_URL;

let srv, base, adm = '';
before(async () => { const { default: app } = await import('../server/index.js'); srv = http.createServer(app); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ senha: 'adm' }) }); adm = 'sess=' + (await r.json()).token; });
after(() => srv.close());
const call = async (p, { method = 'GET', body, form, cookie = adm } = {}) => { const r = await fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: form || (body ? JSON.stringify(body) : undefined), redirect: 'manual' }); const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text(), setCookie: r.headers.get('set-cookie') }; };
const png = () => new Blob([Buffer.from('89504e470d0a1a0a' + Math.random().toString(16).slice(2), 'hex')], { type: 'image/png' });
let tokenConvite, editor = '';

test('convite: administrador libera e-mail; link de uso único exige o e-mail e senha forte', async () => {
  assert.equal((await call('/api/usuarios', { method: 'POST', body: { email: 'invalido' } })).status, 400);
  const c = await call('/api/usuarios', { method: 'POST', body: { email: 'Edu@Exemplo.com', nome: 'Edu' } }); assert.equal(c.status, 200);
  assert.match(c.body.link, /^https:\/\/ex\.test\/convite\/[\w-]{20,}$/); tokenConvite = c.body.link.split('/').pop();
  assert.ok(!JSON.stringify((await call('/api/usuarios')).body).includes(tokenConvite), 'token não é armazenado em claro');
  assert.equal((await call('/api/convite/tokenerrado', { cookie: '' })).status, 410);
  assert.equal((await call('/api/convite/' + tokenConvite, { cookie: '' })).status, 200);
  const aceita = (b) => call('/api/convite/' + tokenConvite, { method: 'POST', body: b, cookie: '' });
  assert.equal((await aceita({ email: 'outro@x.com', nome: 'Edu', senha: 'senhaforte123' })).status, 400, 'e-mail diferente do liberado');
  assert.equal((await aceita({ email: 'edu@exemplo.com', nome: 'Edu', senha: 'curta' })).status, 400, 'senha fraca');
  const ok = await aceita({ email: 'edu@exemplo.com', nome: 'Edu', senha: 'senhaforte123' }); assert.equal(ok.status, 200);
  editor = ok.setCookie.split(';')[0];
  assert.equal((await aceita({ email: 'edu@exemplo.com', nome: 'Edu', senha: 'senhaforte123' })).status, 410, 'uso único');
});

test('editor só enxerga site, informações e cardápio; dados sensíveis e ações em massa são barrados', async () => {
  const st = await call('/api/status', { cookie: editor }); assert.equal(st.status, 200); assert.equal(st.body.papel, 'editor');
  for (const p of ['/api/people', '/api/payments', '/api/dashboard', '/api/usuarios', '/api/menores', '/api/integracoes', '/api/auditoria', '/api/relatorios/medico', '/api/inbox', '/api/config']) assert.equal((await call(p, { cookie: editor })).status, 403, p);
  assert.equal((await call('/api/limpar-evento', { method: 'POST', body: { confirmar: 'LIMPAR' }, cookie: editor })).status, 403);
  assert.equal((await call('/api/usuarios', { method: 'POST', body: { email: 'x@y.com' }, cookie: editor })).status, 403, 'editor não convida editor');
  await call('/api/infos/modelos', { method: 'POST', body: {} }); const info = (await call('/api/infos')).body.itens[0];
  assert.equal((await call('/api/infos', { cookie: editor })).status, 200); assert.equal((await call('/api/cardapio', { cookie: editor })).status, 200);
  assert.equal((await call(`/api/infos/${info.id}/enviar`, { method: 'POST', body: { forcar: true }, cookie: editor })).status, 403, 'editor não dispara WhatsApp em massa');
  assert.equal((await call('/files/qualquer.jpg', { cookie: editor })).status, 403, 'arquivos privados bloqueados');
  assert.equal((await call('/api/site', { cookie: editor })).status, 200);
});

test('site público: editor edita, só aparece publicado, imagens só do site', async () => {
  assert.equal((await call('/api/site-publico', { cookie: '' })).body.publicado, false);
  const fd = new FormData(); fd.append('titulo', 'O que acontece'); fd.append('corpo', '- Louvor\n- Atividades <b>x</b>'); fd.append('visivel', '1'); fd.append('imagem', png(), 'a.png');
  const s = await call('/api/site/secoes', { method: 'POST', form: fd, cookie: editor }); assert.equal(s.status, 200);
  const hero = new FormData(); hero.append('imagem', png(), 'capa.png'); assert.equal((await call('/api/site/hero', { method: 'POST', form: hero, cookie: editor })).status, 200);
  const ft = new FormData(); ft.append('fotos', png(), 'f1.png'); ft.append('fotos', png(), 'f2.png'); ft.append('legenda', 'Fogueira'); assert.equal((await call('/api/site/fotos', { method: 'POST', form: ft, cookie: editor })).status, 200);
  await call('/api/site/config', { method: 'PUT', body: { titulo: 'Acampamento Carnaval', subtitulo: 'Vem!', whatsapp: '(11) 99999-8888' }, cookie: editor });
  assert.equal((await call('/api/site-publico', { cookie: '' })).body.publicado, false, 'rascunho não vaza');
  assert.equal((await call('/api/site-publico?preview=1', { cookie: '' })).body.publicado, false, 'preview exige login');
  const prev = (await call('/api/site-publico?preview=1', { cookie: editor })).body; assert.equal(prev.preview, true); assert.equal(prev.secoes.length, 1);
  await call('/api/site/config', { method: 'PUT', body: { publicado: true }, cookie: editor });
  const pub = (await call('/api/site-publico', { cookie: '' })).body;
  assert.equal(pub.publicado, true); assert.equal(pub.whatsapp, '11999998888'); assert.equal(pub.fotos.length, 2); assert.equal(pub.secoes[0].titulo, 'O que acontece');
  assert.equal((await call('/site-img/' + pub.hero, { cookie: '' })).status, 200); assert.equal((await call('/site-img/' + pub.fotos[0].arquivo, { cookie: '' })).status, 200);
  assert.equal((await call('/site-img/inexistente.png', { cookie: '' })).status, 404);
  assert.equal((await call('/site-img/..%2Fdata.db', { cookie: '' })).status, 404);
  assert.match((await call('/', { cookie: '' })).body, /landing\.js/); assert.match((await call('/painel', { cookie: '' })).body, /app\.js/);
});

test('login de editor com limite de tentativas; revogar derruba a sessão na hora', async () => {
  const tent = (senha) => call('/api/editor/login', { method: 'POST', body: { email: 'edu@exemplo.com', senha }, cookie: '' });
  assert.equal((await tent('senhaforte123')).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await tent('errada' + i)).status, 401);
  assert.equal((await tent('senhaforte123')).status, 429, 'bloqueado após 5 falhas');
  const u = (await call('/api/usuarios')).body.find((x) => x.email === 'edu@exemplo.com'); assert.equal(u.status, 'ativo');
  assert.equal((await call(`/api/usuarios/${u.id}/revogar`, { method: 'POST', body: {} })).status, 200);
  assert.equal((await call('/api/site', { cookie: editor })).status, 401, 'sessão antiga deixa de valer');
  assert.equal((await call('/api/dashboard')).status, 200, 'administrador segue normal');
});
