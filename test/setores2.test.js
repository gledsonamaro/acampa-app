// Time dos setores (conflito), tarefas com subtarefas, lista de compras (WhatsApp), reembolso (link público) e cardápio.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-s2-'));
process.env.WA_PROVIDER = 'sim'; process.env.ADMIN_PASSWORD = 'x'; process.env.PUBLIC_URL = 'https://ex.test';
delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.EVOLUTION_URL;

let srv, base, cookie = '';
before(async () => { const { default: app } = await import('../server/index.js'); srv = http.createServer(app); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ senha: 'x' }) }); cookie = 'sess=' + (await r.json()).token; });
after(() => srv.close());
const call = async (p, { method = 'GET', body, form } = {}) => { const r = await fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie }, body: form || (body ? JSON.stringify(body) : undefined) }); const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() }; };
const png = () => new Blob([Buffer.from('89504e470d0a1a0a' + Math.random().toString(16).slice(2), 'hex')], { type: 'image/png' });
const sim = (tel, texto) => { const f = new FormData(); f.append('telefone', tel); f.append('texto', texto); return call('/api/wa/simular', { method: 'POST', form: f }); };
const novoSetorId = async (nome) => (await call('/api/setores')).body.find((s) => s.nome === nome).id;

test('time do setor: mesmo nome em outro setor pede confirmação (409) e só entra com confirmar', async () => {
  const cozinha = await novoSetorId('Cozinha'), limpeza = await novoSetorId('Limpeza');
  const a = await call(`/api/setores/${cozinha}/time`, { method: 'POST', body: { nome: 'Maria da Silva' } }); assert.equal(a.status, 200);
  const dup = await call(`/api/setores/${cozinha}/time`, { method: 'POST', body: { nome: 'maria da silva' } }); assert.equal(dup.status, 400, 'não repete no mesmo setor');
  const c = await call(`/api/setores/${limpeza}/time`, { method: 'POST', body: { nome: 'MARIA DA SILVA' } });
  assert.equal(c.status, 409); assert.equal(c.body.conflito, true); assert.deepEqual(c.body.setores, ['Cozinha']);
  assert.equal((await call(`/api/setores/${limpeza}/time`, { method: 'POST', body: { nome: 'Maria da Silva', confirmar: true } })).status, 200);
  // responsável também é checado
  const r = await call(`/api/setores/${await novoSetorId('Infantil')}`, { method: 'PUT', body: { nome: 'Infantil', responsavel_nome: 'Maria da Silva', responsavel_tel: '11 94444-1111' } });
  assert.equal(r.status, 409);
  assert.equal((await call(`/api/setores/${await novoSetorId('Infantil')}`, { method: 'PUT', body: { nome: 'Infantil', responsavel_nome: 'Maria da Silva', responsavel_tel: '11 94444-1111', confirmar: true } })).status, 200);
  const s = (await call(`/api/setores/${cozinha}`)).body; assert.equal(s.time.length, 1);
});

test('tarefa com subtarefas: progresso, FEITO 1.2 pelo WhatsApp e conclusão automática', async () => {
  const lim = await novoSetorId('Limpeza');
  await call(`/api/setores/${lim}`, { method: 'PUT', body: { nome: 'Limpeza', responsavel_nome: 'Dona Ana', responsavel_tel: '11 94444-0001' } });
  const fd = new FormData(); fd.append('setor_ids', JSON.stringify([lim])); fd.append('titulo', 'Preparar banheiros'); fd.append('subtarefas', 'Varrer\nLavar\nRepor papel'); fd.append('prazo', '2027-02-05T10:00');
  const out = await call('/api/tarefas', { method: 'POST', form: fd }); assert.equal(out.body[0].enviada, true);
  await new Promise((r) => setTimeout(r, 1300));
  const msg = (await call('/api/inbox/5511944440001')).body.find((m) => /Preparar banheiros/.test(m.corpo)); assert.ok(msg && /1 Varrer/.test(msg.corpo.replace(/\d+\./, '1 ').replace('▫️ ', '')) || /\.1 Varrer/.test(msg.corpo));
  const num = msg.corpo.match(/#(\d+)/)[1];
  let t = (await call('/api/tarefas')).body.find((x) => x.numero === Number(num)); assert.equal(t.subtarefas.length, 3);
  await sim('5511944440001', `feito ${num}.1`);
  t = (await call('/api/tarefas')).body.find((x) => x.numero === Number(num)); assert.equal(t.status, 'em_andamento'); assert.equal(t.subtarefas.filter((x) => x.feita).length, 1);
  await sim('5511944440001', `feito ${num}.2`);
  const painel = await call(`/api/subtarefas/${t.subtarefas[2].id}/marcar`, { method: 'POST', body: { feita: true } });
  assert.equal(painel.body.tarefa.status, 'feita', 'todas feitas → tarefa concluída');
  const novaSub = await call(`/api/tarefas/${t.id}/subtarefas`, { method: 'POST', body: { titulo: 'Passar pano' } });
  assert.equal(novaSub.status, 200); assert.equal((await call('/api/tarefas')).body.find((x) => x.id === t.id).status, 'em_andamento', 'nova subtarefa reabre');
});

test('tarefa enviada também ao time e membros respondem pelo WhatsApp', async () => {
  const coz = await novoSetorId('Cozinha');
  await call(`/api/setores/${coz}`, { method: 'PUT', body: { nome: 'Cozinha', responsavel_nome: 'Chef', responsavel_tel: '11 94444-0002' } });
  await call(`/api/setores/${coz}/time`, { method: 'POST', body: { nome: 'Ajudante', whatsapp: '11 94444-0003', confirmar: true } });
  const fd = new FormData(); fd.append('setor_ids', JSON.stringify([coz])); fd.append('titulo', 'Cortar legumes'); fd.append('incluir_time', '1');
  const out = await call('/api/tarefas', { method: 'POST', form: fd }); assert.equal(out.body[0].mensagens, 2);
  await new Promise((r) => setTimeout(r, 1500));
  const msg = (await call('/api/inbox/5511944440003')).body.find((m) => /Cortar legumes/.test(m.corpo)); assert.ok(msg, 'membro recebeu');
  await sim('5511944440003', 'feito ' + msg.corpo.match(/#(\d+)/)[1]);
  assert.equal((await call('/api/tarefas')).body.find((x) => x.titulo === 'Cortar legumes').status, 'feita');
});

test('lista de compras pelo WhatsApp (só responsável) → aba Compras → link público de reembolso', async () => {
  await sim('5511900009999', 'lista de compras: 2 kg arroz\nóleo'); // quem não é responsável não cria
  assert.equal((await call('/api/compras')).body.length, 0);
  await sim('5511944440002', 'Lista de compras:\n2 kg arroz\n- feijão - 3 kg\n3x detergente, esponja');
  const listas = (await call('/api/compras')).body; assert.equal(listas.length, 1);
  const l = listas[0]; assert.equal(l.status, 'pendente'); assert.deepEqual(l.itens.map((i) => i.item), ['arroz', 'feijão', 'detergente', 'esponja']);
  assert.equal(l.itens[0].quantidade, '2 kg'); assert.equal(l.itens[1].quantidade, '3 kg'); assert.match(l.link, /\/reembolso\/[\w-]+$/);
  assert.ok((await call('/api/inbox/5511944440002')).body.some((m) => /\/reembolso\//.test(m.corpo)), 'responsável recebeu o link');
  const tok = l.link.split('/').pop();
  // página pública
  assert.equal((await fetch(`${base}/api/reembolso/zzz`)).status, 404);
  const info = await (await fetch(`${base}/api/reembolso/${tok}`)).json(); assert.equal(info.itens.length, 4);
  const envia = (campos, arquivo = true) => { const fd = new FormData(); for (const [k, v] of Object.entries(campos)) fd.append(k, v); if (arquivo) fd.append('arquivo', png(), 'nota.png'); return fetch(`${base}/api/reembolso/${tok}`, { method: 'POST', body: fd }); };
  assert.equal((await envia({ nome: 'João', whatsapp: '11 98888-7777', pix: 'joao@x.com', valor: '50' }, false)).status, 400, 'sem anexo');
  assert.equal((await envia({ nome: 'João', whatsapp: '11 98888-7777', pix: '', valor: '50' })).status, 400, 'sem pix');
  assert.equal((await envia({ nome: 'João', whatsapp: '11 98888-7777', pix: 'joao@x.com' })).status, 400, 'sem valor e sem IA para ler');
  const ok = await envia({ nome: 'João', whatsapp: '11 98888-7777', pix: 'joao@x.com', valor: '49,90', descricao: 'Arroz e feijão' }); assert.equal(ok.status, 200);
  const rb = (await call('/api/compras')).body[0].reembolsos; assert.equal(rb.length, 1); assert.equal(rb[0].valor, 49.9);
  await call(`/api/reembolsos/${rb[0].id}/status`, { method: 'POST', body: { status: 'pago' } });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok((await call('/api/inbox/5511988887777')).body.some((m) => /reembolso.*pago/i.test(m.corpo)), 'pessoa avisada do pagamento');
  assert.equal((await call('/api/compras')).body[0].pago, 49.9);
});

test('cardápio: salva por dia/refeição, só aparece publicado, bot (8) e portal', async () => {
  const c0 = (await call('/api/cardapio')).body; assert.equal(c0.dias.length, 5); assert.equal(c0.publicado, false);
  const dia = c0.dias[0].dia;
  assert.equal((await call('/api/cardapio', { method: 'PUT', body: { dia, refeicao: 'Almoço', descricao: 'Arroz, feijão e frango assado', observacao: 'opção vegetariana' } })).status, 200);
  assert.equal((await call('/api/cardapio', { method: 'PUT', body: { dia, refeicao: 'Lanchinho', descricao: 'x' } })).status, 400);
  await sim('5511900001111', '8');
  assert.ok((await call('/api/inbox/5511900001111')).body.some((m) => /ainda não foi divulgado/.test(m.corpo)));
  await call('/api/cardapio/publicar', { method: 'POST', body: { publicado: true } });
  await sim('5511900001111', 'cardápio');
  assert.ok((await call('/api/inbox/5511900001111')).body.some((m) => /Arroz, feijão e frango assado/.test(m.corpo) && /vegetariana/.test(m.corpo)));
  const pe = (await call('/api/people', { method: 'POST', body: { nome: 'Pessoa Portal', nascimento: '1990-01-01' } })).body;
  assert.equal((await call(`/api/portal/${pe.token}`)).body.cardapio[0].refeicoes[0].refeicao, 'Almoço');
  await call('/api/cardapio/publicar', { method: 'POST', body: { publicado: false } });
  assert.deepEqual((await call(`/api/portal/${pe.token}`)).body.cardapio, []);
  await call('/api/cardapio', { method: 'PUT', body: { dia, refeicao: 'Almoço', descricao: '' } });
  assert.equal((await call('/api/cardapio')).body.itens.length, 0, 'texto vazio remove');
});
