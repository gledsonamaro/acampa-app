// Regra: "Em análise" só depois que a pessoa confirma/envia algo; antes disso fica em "Pré-cadastro".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-status-'));
process.env.WA_PROVIDER = 'sim'; process.env.ADMIN_PASSWORD = 'x';
delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.EVOLUTION_URL;
let srv, base, cookie = '';
before(async () => { const { default: app } = await import('../server/index.js'); srv = http.createServer(app); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`;
  cookie = 'sess=' + (await (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ senha: 'x' }) })).json()).token; });
after(() => srv.close());
const call = async (p, { method = 'GET', body, form } = {}) => { const r = await fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie }, body: form || (body ? JSON.stringify(body) : undefined) }); const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() }; };
const sim = (tel, texto, arq) => { const f = new FormData(); f.append('telefone', tel); f.append('texto', texto || ''); if (arq) f.append('arquivo', arq, 'c.png'); return call('/api/wa/simular', { method: 'POST', form: f }); };
const png = () => new Blob([Buffer.from('89504e470d0a1a0a' + Math.random().toString(16).slice(2), 'hex')], { type: 'image/png' });
const statusDe = async (q) => (await call('/api/people?q=' + encodeURIComponent(q))).body.find((x) => x.nome.includes(q))?.status;
const db = async () => import('../server/db.js');

test('quem começa do zero pelo WhatsApp fica em Pré-cadastro até confirmar/enviar dados no portal', async () => {
  await sim('5511911110001', '1'); await sim('5511911110001', '529.982.247-25'); await sim('5511911110001', 'Zero Silva');
  assert.equal(await statusDe('Zero Silva'), 'Pré-cadastro', 'só deu o nome');
  const tok = (await call('/api/people/' + (await call('/api/people?q=Zero')).body[0].id)).body.token;
  const pid = (await call(`/api/portal/${tok}`)).body.pessoa.id;
  const r = await call(`/api/portal/${tok}/pessoa/${pid}`, { method: 'PUT', body: { nascimento: '1990-01-01', sexo: 'Masculino' } }); assert.equal(r.status, 200);
  assert.equal(await statusDe('Zero Silva'), 'Em análise', 'salvou os dados no portal');
});

test('pessoa já cadastrada: só mandar mensagem não muda; confirmar os dados muda (e a família junto)', async () => {
  const { salvarPessoa } = await import('../server/people.js');
  const mae = salvarPessoa({ nome: 'Mae Pre', whatsapp: '5511911110002', cpf: '39053344705', nascimento: '1985-05-05', status: 'Pré-cadastro' });
  const filho = salvarPessoa({ nome: 'Filho Pre', nascimento: '2018-01-01', responsavel_id: mae.id, status: 'Pré-cadastro' });
  await sim('5511911110002', 'oi'); await sim('5511911110002', 'menu');
  assert.equal(await statusDe('Mae Pre'), 'Pré-cadastro', 'mensagem solta não conta');
  await sim('5511911110002', '1'); // pede para confirmar
  assert.equal(await statusDe('Mae Pre'), 'Pré-cadastro', 'ainda não confirmou');
  await sim('5511911110002', '1'); // "sim, está correto"
  assert.equal(await statusDe('Mae Pre'), 'Em análise'); assert.equal(await statusDe('Filho Pre'), 'Em análise', 'dependente acompanha o titular');
});

test('enviar comprovante ou documento já conta como iniciou; edição do administrador não muda o status', async () => {
  const { salvarPessoa } = await import('../server/people.js');
  salvarPessoa({ nome: 'Pagou Pre', whatsapp: '5511911110003', cpf: '11144477735', nascimento: '1980-01-01', status: 'Pré-cadastro' });
  salvarPessoa({ nome: 'Admin Edita', whatsapp: '5511911110004', nascimento: '1980-01-01', status: 'Pré-cadastro' });
  const ed = (await call('/api/people?q=Admin Edita')).body[0];
  await call('/api/people/' + ed.id, { method: 'PUT', body: { obs: 'anotação interna', alergias: 'nenhuma' } });
  assert.equal(await statusDe('Admin Edita'), 'Pré-cadastro', 'edição do admin não "inicia" a inscrição');
  await sim('5511911110003', '2'); await sim('5511911110003', '', png());
  assert.notEqual(await statusDe('Pagou Pre'), 'Pré-cadastro', 'comprovante enviado (mesmo indo p/ conferência)');
});
