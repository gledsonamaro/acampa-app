// Teste ponta a ponta via HTTP: login, portal, WhatsApp (simulador), comprovante lido pela "IA" (servidor falso), avisos, sincronização.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-e2e-'));
process.env.DATA_DIR = tmp; process.env.WA_PROVIDER = 'sim'; process.env.ADMIN_PASSWORD = 'segredo'; process.env.ANTHROPIC_API_KEY = 'fake'; process.env.SYNC_TOKEN = 'tok';
const hoje = new Date().toISOString().slice(0, 10);

let fakeAI, appSrv, base, cookie = '';
before(async () => {
  fakeAI = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const j = JSON.parse(b); const txt = JSON.stringify(j.messages);
      let out;
      if (txt.includes('Classifique o documento')) out = txt.includes('RG-FAKE') ? { tipo: 'documento_identidade', nome: 'Joana Teste', cpf: '12345678909', nascimento: '1990-05-05', legivel: true } : { tipo: 'comprovante_pagamento', legivel: true };
      else if (txt.includes('eh_comprovante')) out = { eh_comprovante: true, tipo_documento: 'comprovante_pagamento', pagamento_concluido: true, valor: 210, data: hoje, forma: 'Pix', pagador_nome: 'Joana Teste', destinatario_nome: 'Associacao Camp', destinatario_chave: '12345678000199', id_transacao: 'E2E-' + Date.now(), legibilidade: 0.97, suspeita_edicao: false };
      else out = null;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: out ? JSON.stringify(out) : 'Resposta de teste' }] }));
    });
  });
  await new Promise((r) => fakeAI.listen(0, r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fakeAI.address().port}`;
  const { default: app } = await import('../server/index.js');
  appSrv = http.createServer(app); await new Promise((r) => appSrv.listen(0, r)); base = `http://127.0.0.1:${appSrv.address().port}`;
});
after(() => { appSrv.close(); fakeAI.close(); });

const call = async (p, { method = 'GET', body, form, headers = {} } = {}) => {
  const r = await fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie, ...headers }, body: form || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
};
const png = () => new Blob([Buffer.from('89504e470d0a1a0a' + Math.random().toString(16).slice(2), 'hex')], { type: 'image/png' });

test('painel exige login; senha errada falha; certa libera', async () => {
  assert.equal((await call('/api/dashboard')).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: { senha: 'x' } })).status, 401);
  const r = await call('/api/login', { method: 'POST', body: { senha: 'segredo', nome: 'Teste' } });
  assert.equal(r.status, 200); cookie = 'sess=' + r.body.token;
  assert.equal((await call('/api/dashboard')).status, 200);
  assert.equal((await call('/files/qualquer.jpg', { headers: { cookie: '' } })).status, 401);
});

test('configura Pix, usuário se cadastra pelo WhatsApp e recebe link do portal', async () => {
  await call('/api/config', { method: 'PUT', body: { pix_chave: '12345678000199', pix_nome: 'Associacao Camp', admin_telefones: '5511900000009' } });
  const sim = async (texto, file) => { const fd = new FormData(); fd.append('telefone', '11 97777-1234'); fd.append('texto', texto || ''); if (file) fd.append('arquivo', file, 'x.png'); return call('/api/wa/simular', { method: 'POST', form: fd }); };
  assert.equal((await sim('oi')).status, 200);
  await sim('1'); await sim('390.533.447-05'); await sim('Joana Teste');
  const msgs = (await call('/api/inbox/5511977771234')).body;
  assert.ok(msgs.some((m) => m.direcao === 'out' && /\/p\//.test(m.corpo)), 'link do portal enviado');
  const link = msgs.find((m) => /\/p\//.test(m.corpo)).corpo.match(/\/p\/([\w-]+)/)[1];
  globalThis.tok = link;
});

test('portal: completa dados, cadastra bebê e adolescente, assina autorização digital', async () => {
  const T = globalThis.tok;
  assert.equal((await call(`/api/portal/${T}`)).status, 200);
  assert.equal((await call(`/api/portal/zzzz`)).status, 404);
  const up = await call(`/api/portal/${T}/pessoa/` + (await call(`/api/portal/${T}`)).body.pessoa.id, { method: 'PUT', body: { nascimento: '1990-05-05', cpf: '12345678909', sexo: 'Feminino', valor_inscricao: 1, consentimento: 1 } });
  assert.equal(up.status, 200); assert.equal(up.body.familia[0].financeiro.valor, 210, 'preço não vem do cliente');
  const ano = new Date().getFullYear();
  const bebe = await call(`/api/portal/${T}/dependentes`, { method: 'POST', body: { nome: 'Bebê Teste', nascimento: `${ano - 1}-03-01` } });
  assert.equal(bebe.status, 200);
  const ado = await call(`/api/portal/${T}/dependentes`, { method: 'POST', body: { nome: 'Adolescente Teste', nascimento: `${ano - 14}-01-10`, sexo: 'Masculino' } });
  const adolescente = ado.body.familia.find((x) => x.nome === 'Adolescente Teste');
  assert.equal(adolescente.exige_autorizacao, true);
  assert.equal((await call(`/api/portal/${T}/dependentes`, { method: 'POST', body: { nome: 'Adulto', nascimento: '1980-01-01' } })).status, 400);
  // autorização sem aceite / sem assinatura falha
  let fd = new FormData(); fd.append('responsavel_nome', 'Joana Teste'); fd.append('responsavel_cpf', '12345678909');
  const rr = await call(`/api/portal/${T}/autorizacao/${adolescente.id}`, { method: 'POST', form: fd }); assert.equal(rr.status, 400, JSON.stringify(rr.body));
  fd = new FormData(); fd.append('responsavel_nome', 'Joana Teste'); fd.append('responsavel_cpf', '12345678909'); fd.append('parentesco', 'Mãe'); fd.append('aceite', '1');
  fd.append('assinatura', 'data:image/png;base64,' + Buffer.from('sig').toString('base64')); fd.append('doc_responsavel', png(), 'rg.png');
  const ok = await call(`/api/portal/${T}/autorizacao/${adolescente.id}`, { method: 'POST', form: fd });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.familia.find((x) => x.id === adolescente.id).autorizacao, 'Autorizado');
  // outro token não acessa a família alheia
  const outra = await call('/api/people', { method: 'POST', body: { nome: 'Outra Pessoa', nascimento: '1985-01-01' } });
  assert.equal((await call(`/api/portal/${outra.body.token}/pessoa/${adolescente.id}`, { method: 'PUT', body: { nome: 'Hack' } })).status, 403);
});

test('WhatsApp: comprovante enviado é lido, dá baixa na família e RG é vinculado', async () => {
  const sim = (texto, file) => { const fd = new FormData(); fd.append('telefone', '5511977771234'); fd.append('texto', texto || ''); if (file) fd.append('arquivo', file, 'c.png'); return call('/api/wa/simular', { method: 'POST', form: fd }); };
  const antes = (await call('/api/people?q=Joana')).body[0];
  assert.equal(antes.quitado, false);
  await sim('', png());
  const depois = (await call('/api/people?q=Joana')).body.find((x) => x.nome === 'Joana Teste');
  assert.equal(depois.quitado, true, 'titular quitada');
  const pg = (await call('/api/payments')).body.filter((p) => p.origem === 'whatsapp-ia');
  assert.ok(pg.length >= 1 && pg.every((p) => p.status === 'confirmado'));
  // mesmo comprovante de novo → duplicado, sem novo lançamento
  const n = (await call('/api/payments')).body.length;
  const mesmo = png(); await sim('', mesmo); await sim('', mesmo);
  assert.ok((await call('/api/payments')).body.length <= n + 1);
});

test('isenção exige motivo e zera o devido; aviso individual com imagem entra na fila e é enviado', async () => {
  const p = (await call('/api/people?q=Outra')).body[0];
  assert.equal((await call(`/api/people/${p.id}/isencao`, { method: 'POST', body: { isento: true, motivo: '' } })).status, 400);
  const r = await call(`/api/people/${p.id}/isencao`, { method: 'POST', body: { isento: true, motivo: 'Cortesia — Pr. João' } });
  assert.equal(r.body.financeiro.falta, 0);
  await call(`/api/people/${p.id}`, { method: 'PUT', body: { whatsapp: '11 95555-0000' } });
  const fd = new FormData(); fd.append('titulo', 'Só pra você'); fd.append('corpo', 'Oi {nome}, bem-vinda!'); fd.append('person_id', p.id); fd.append('imagem', png(), 'mapa.png');
  const a = await call('/api/notices', { method: 'POST', form: fd });
  assert.equal(a.body.total, 1);
  await new Promise((r) => setTimeout(r, 2500));
  const det = await call(`/api/notices/${a.body.id}`);
  assert.equal(det.body.entregas[0].status, 'enviado');
});

test('sincronização: nuvem expõe mudanças e exige token', async () => {
  assert.equal((await call('/api/sync/pull?since=0')).status, 401);
  const r = await call('/api/sync/pull?since=0', { headers: { authorization: 'Bearer tok', cookie: '' } });
  assert.equal(r.status, 200); assert.ok(r.body.rows.people.length >= 4);
});

test('relatórios CSV e IA (servidor falso)', async () => {
  const csv = await call('/api/relatorios/financeiro?csv=1'); assert.match(csv.body, /Nome;Tipo/);
  const ia = await call('/api/ia', { method: 'POST', body: { historico: [{ role: 'user', content: 'resumo' }] } });
  assert.equal(ia.status, 200); assert.ok(ia.body.texto);
});

test('consulta por CPF: só revela após código no WhatsApp; resposta igual sem cadastro; CPF inválido barrado', async () => {
  const cpfOk = '52998224725'; // CPF válido de teste
  await call('/api/people', { method: 'POST', body: { nome: 'Pessoa Cpf', nascimento: '1985-01-01', whatsapp: '11 96666-0000', cpf: '529.982.247-25' } });
  assert.equal((await call('/api/publico/consulta', { method: 'POST', body: { cpf: '11111111111' } })).status, 400);
  const sem = await call('/api/publico/consulta', { method: 'POST', body: { cpf: '39053344705' } });
  const com = await call('/api/publico/consulta', { method: 'POST', body: { cpf: cpfOk } });
  assert.deepEqual(sem.body, com.body, 'respostas idênticas');
  assert.equal((await call('/api/publico/verificar', { method: 'POST', body: { cpf: cpfOk, codigo: '000000' } })).status, 400);
  const cod = (await call('/api/inbox/5511966660000')).body.find((m) => /código/.test(m.corpo)).corpo.match(/\*(\d{6})\*/)[1];
  const ok = await call('/api/publico/verificar', { method: 'POST', body: { cpf: cpfOk, codigo: cod } });
  assert.equal(ok.status, 200); assert.equal(ok.body.ativo, true); assert.ok(ok.body.portal.startsWith('/p/'));
  assert.equal((await call('/api/publico/verificar', { method: 'POST', body: { cpf: cpfOk, codigo: cod } })).status, 400, 'código de uso único');
});

test('setores: define responsável, envia tarefa no WhatsApp e o responsável conclui respondendo FEITO', async () => {
  const lista = (await call('/api/setores')).body; assert.ok(lista.length >= 4);
  const limpeza = lista.find((s) => s.nome === 'Limpeza');
  assert.equal((await call('/api/tarefas', { method: 'POST', form: (() => { const f = new FormData(); f.append('setor_ids', JSON.stringify([limpeza.id])); f.append('titulo', 'x'); return f; })() })).body[0].enviada, false, 'setor sem responsável não envia');
  const r = await call(`/api/setores/${limpeza.id}`, { method: 'PUT', body: { nome: 'Limpeza', responsavel_nome: 'Dona Ana', responsavel_tel: '11 94444-0001' } });
  assert.equal(r.status, 200);
  const fd = new FormData(); fd.append('setor_ids', JSON.stringify([limpeza.id])); fd.append('titulo', 'Limpar banheiros'); fd.append('descricao', 'Antes das 14h'); fd.append('prazo', '2026-02-13T14:00');
  const out = await call('/api/tarefas', { method: 'POST', form: fd });
  assert.equal(out.body[0].enviada, true);
  await new Promise((r2) => setTimeout(r2, 1200));
  const msgs = (await call('/api/inbox/5511944440001')).body;
  const txt = msgs.find((m) => /Limpar banheiros/.test(m.corpo)); assert.ok(txt, 'tarefa chegou no WhatsApp do responsável');
  const num = txt.corpo.match(/#(\d+)/)[1];
  const sim = (texto) => { const f = new FormData(); f.append('telefone', '5511944440001'); f.append('texto', texto); return call('/api/wa/simular', { method: 'POST', form: f }); };
  await sim('tarefas'); await sim('andamento ' + num);
  assert.equal((await call('/api/tarefas')).body.find((t) => t.numero === Number(num)).status, 'em_andamento');
  await sim('FEITO ' + num);
  assert.equal((await call('/api/tarefas')).body.find((t) => t.numero === Number(num)).status, 'feita');
  const admin = await call('/api/relatorios/setores'); assert.equal(admin.status, 200);
});

test('importar planilha pelo painel exige login e rejeita arquivo ausente', async () => {
  assert.equal((await call('/api/importar', { method: 'POST', form: new FormData(), headers: { cookie: '' } })).status, 401);
  assert.equal((await call('/api/importar', { method: 'POST', form: new FormData() })).status, 400);
});

test('integrações: exige login, grava chave (mascarada) e ativa o provedor na hora', async () => {
  assert.equal((await call('/api/integracoes', { headers: { cookie: '' } })).status, 401);
  const wa0 = process.env.WA_PROVIDER; delete process.env.WA_PROVIDER; // o teste usa 'sim' fixo; aqui queremos a detecção automática
  const r = await call('/api/integracoes', { method: 'PUT', body: { EVOLUTION_URL: 'http://evo:8080', EVOLUTION_KEY: 'chave-secreta-1234', FOO: 'x' } });
  const k = r.body.find((x) => x.chave === 'EVOLUTION_KEY'); assert.equal(k.valor, '••••1234'); assert.ok(!JSON.stringify(r.body).includes('chave-secreta'));
  assert.ok(r.body.find((x) => x.chave === 'EVOLUTION_WEBHOOK_TOKEN').definido, 'token do webhook gerado');
  assert.equal((await call('/api/status')).body.whatsapp, 'evolution');
  await call('/api/integracoes', { method: 'PUT', body: { EVOLUTION_KEY: '', EVOLUTION_URL: '' } });
  assert.equal((await call('/api/status')).body.whatsapp, 'sim'); process.env.WA_PROVIDER = wa0;
});

test('limpar evento: exige confirmação, faz backup e mantém só os dados das pessoas', async () => {
  const antes = (await call('/api/people?q=Joana')).body.find((x) => x.nome === 'Joana Teste');
  assert.ok(antes);
  assert.equal((await call('/api/limpar-evento', { method: 'POST', body: { confirmar: 'sim' } })).status, 400);
  assert.equal((await call('/api/limpar-evento', { method: 'POST', body: { confirmar: 'LIMPAR' }, headers: { cookie: '' } })).status, 401);
  const r = await call('/api/limpar-evento', { method: 'POST', body: { confirmar: 'LIMPAR' } });
  assert.equal(r.status, 200); assert.ok(r.body.backup.endsWith('.db')); assert.ok(fs.existsSync(path.join(tmp, 'backups', r.body.backup)));
  const p = (await call('/api/people/' + antes.id)).body;
  assert.equal(p.nome, 'Joana Teste'); assert.equal(p.cpf, '12345678909'); assert.equal(p.status, 'Pré-cadastro');
  assert.equal(p.pagamentos.length, 0); assert.equal(p.financeiro.pago, 0); assert.equal(p.transporte, null); assert.equal(p.dias.length, 0);
  assert.equal((await call('/api/payments')).body.length, 0); assert.equal((await call('/api/tarefas')).body.length, 0);
  assert.ok((await call('/api/people')).body.length >= 4, 'pessoas continuam');
});

test('central de informações: modelos em rascunho, publicar, aparece no portal e no bot; lacuna bloqueia envio', async () => {
  assert.equal((await call('/api/infos', { headers: { cookie: '' } })).status, 401);
  const m = await call('/api/infos/modelos', { method: 'POST', body: {} }); assert.ok(m.body.criados >= 12);
  let lista = (await call('/api/infos')).body.itens; assert.ok(lista.every((i) => !i.publicado), 'modelos entram como rascunho');
  const quando = lista.find((i) => i.titulo === 'O que levar');
  const fd = new FormData(); fd.append('titulo', 'O que levar'); fd.append('categoria', 'O que levar'); fd.append('corpo', 'Colchão e lanterna.'); fd.append('publicado', '1'); fd.append('fixado', '1'); fd.append('imagem', png(), 'lista.png');
  const up = await call('/api/infos/' + quando.id, { method: 'PUT', form: fd }); assert.equal(up.status, 200); assert.equal(up.body.publicado, 1);
  // portal mostra só publicadas (e a imagem só para quem tem o link)
  const pessoa = (await call('/api/people?q=Joana')).body[0]; const tok = (await call('/api/people/' + pessoa.id)).body.token;
  const portal = (await call(`/api/portal/${tok}`)).body; assert.deepEqual(portal.informacoes.map((i) => i.titulo), ['O que levar']);
  assert.equal((await call(`/api/portal/${tok}/info-img/${quando.id}`)).status, 200); assert.equal((await call(`/api/portal/zzz/info-img/${quando.id}`)).status, 404);
  // bot: opção 7 lista e abre
  const sim = (t) => { const f = new FormData(); f.append('telefone', '5511933330007'); f.append('texto', t); return call('/api/wa/simular', { method: 'POST', form: f }); };
  await sim('7'); await sim('1');
  const saidas = (await call('/api/inbox/5511933330007')).body.filter((x) => x.direcao === 'out').map((x) => x.corpo);
  assert.ok(saidas.some((s) => /Informações do/.test(s) && /1️⃣ O que levar/.test(s)) && saidas.some((s) => /Colchão e lanterna/.test(s)));
  // enviar texto com lacuna é bloqueado
  const comLacuna = (await call('/api/infos')).body.itens.find((i) => i.lacuna);
  assert.equal((await call(`/api/infos/${comLacuna.id}/enviar`, { method: 'POST', body: {} })).status, 400);
});
