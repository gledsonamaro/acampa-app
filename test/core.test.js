import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acampa-'));
process.env.WA_PROVIDER = 'sim';
process.env.ADMIN_PASSWORD = 'teste';

let M;
before(async () => {
  M = {
    db: await import('../server/db.js'), people: await import('../server/people.js'), rec: await import('../server/receipts.js'),
    claude: await import('../server/claude.js'), bot: await import('../server/bot.js'), notices: await import('../server/notices.js'),
    sync: await import('../server/sync.js'), ass: await import('../server/assistant.js'), rel: await import('../server/reports.js'),
  };
  M.db.setSetting('pix_chave', '12345678000199');
  M.db.setSetting('pix_nome', 'Associação Acampamento Exemplo');
  M.db.setSetting('admin_telefones', '5511900000001');
});

const hoje = () => new Date().toISOString().slice(0, 10);
const comprovante = (o = {}) => ({ eh_comprovante: true, tipo_documento: 'comprovante_pagamento', pagamento_concluido: true, valor: 210, data: hoje(), forma: 'Pix', pagador_nome: 'Maria Souza', destinatario_nome: 'ASSOCIACAO ACAMPAMENTO EXEMPLO', destinatario_chave: '***.456.789-**', id_transacao: 'E123' + Math.random(), banco: 'X', legibilidade: 0.95, suspeita_edicao: false, ...o });
const mockIA = (fn) => M.claude.setClaudeMock(async ({ messages }) => ({ content: [{ type: 'text', text: JSON.stringify(typeof fn === 'function' ? fn(messages) : fn) }], stop_reason: 'end_turn' }));
const png = (n) => Buffer.from('fake-image-' + n + Math.random());
const nasc = (anos) => { const d = new Date(); d.setFullYear(d.getFullYear() - anos); return d.toISOString().slice(0, 10); };

test('tipo e preço pela idade; isenção zera o devido', () => {
  const a = M.people.salvarPessoa({ nome: 'Ana Adulta', nascimento: nasc(30), whatsapp: '11 98888-0001' });
  const b = M.people.salvarPessoa({ nome: 'Beto Bebê', nascimento: nasc(2), responsavel_id: a.id });
  const c = M.people.salvarPessoa({ nome: 'Clara Criança', nascimento: nasc(8), responsavel_id: a.id });
  const d = M.people.salvarPessoa({ nome: 'Davi Adolescente', nascimento: nasc(14), responsavel_id: a.id });
  assert.deepEqual([a.tipo, b.tipo, c.tipo, d.tipo], ['adulto', 'bebe', 'crianca', 'adolescente']);
  assert.equal(a.whatsapp, '5511988880001');
  assert.equal(M.db.finance(a.id).devido, 210);
  assert.equal(M.db.finance(b.id).devido, 0);
  M.db.save('people', { id: a.id, isento: 1, isento_motivo: 'cortesia' });
  assert.equal(M.db.finance(a.id).falta, 0);
  M.db.save('people', { id: a.id, isento: 0 });
});

test('autorização: obrigatória a partir de 12 anos; criança menor é coberta pelo responsável', () => {
  const dav = M.db.one(`SELECT * FROM people WHERE nome='Davi Adolescente'`);
  const cla = M.db.one(`SELECT * FROM people WHERE nome='Clara Criança'`);
  assert.equal(M.people.precisaAutorizacao(dav), true);
  assert.equal(M.people.precisaAutorizacao(cla), false);
  assert.ok(M.people.pendencias(dav).some((p) => p.codigo === 'autorizacao'));
});

test('comprovante válido → baixa automática e divisão entre família', async () => {
  const ana = M.db.one(`SELECT * FROM people WHERE nome='Ana Adulta'`);
  mockIA(comprovante({ valor: 315 })); // 210 (ana) + 105 (criança); bebê é grátis
  const r = await M.rec.processarComprovante({ buf: png(1), mime: 'image/jpeg', pagador: ana });
  assert.equal(r.resultado, 'baixa');
  assert.equal(M.db.finance(ana.id).falta, 0);
  // sobra (105) vai para o dependente mais velho primeiro: Davi 160 → faltam 55; Clara continua devendo 105
  const dav = M.db.one(`SELECT * FROM people WHERE nome='Davi Adolescente'`);
  const cla = M.db.one(`SELECT * FROM people WHERE nome='Clara Criança'`);
  assert.equal(M.db.finance(dav.id).falta, 55);
  assert.equal(M.db.finance(cla.id).falta, 105);
  assert.equal(M.db.all(`SELECT * FROM payments WHERE group_id=(SELECT group_id FROM payments WHERE person_id=? ORDER BY created_at DESC LIMIT 1)`, ana.id).length, 2);
});

test('comprovante duplicado (mesma imagem e mesmo ID) é barrado', async () => {
  const dav = M.db.one(`SELECT * FROM people WHERE nome='Davi Adolescente'`);
  const img = png('dup');
  mockIA(comprovante({ valor: 80, id_transacao: 'E-DUP-1' }));
  const r1 = await M.rec.processarComprovante({ buf: img, mime: 'image/jpeg', pagador: dav });
  assert.equal(r1.resultado, 'baixa');
  const r2 = await M.rec.processarComprovante({ buf: img, mime: 'image/jpeg', pagador: dav });
  assert.equal(r2.resultado, 'duplicado');
  // mesma transação em outra imagem → revisão com alerta
  const r3 = await M.rec.processarComprovante({ buf: png('outra'), mime: 'image/jpeg', pagador: dav });
  assert.equal(r3.resultado, 'revisao');
  assert.ok(r3.alertas.some((a) => /já registrado/.test(a)));
});

test('destinatário errado, data antiga, valor excedente e suspeita de edição vão para revisão', async () => {
  const dav = M.db.one(`SELECT * FROM people WHERE nome='Davi Adolescente'`);
  for (const [o, re] of [
    [{ destinatario_nome: 'João da Padaria', destinatario_chave: '999' }, /Destinatário/],
    [{ data: '2020-01-01' }, /antiga/],
    [{ valor: 5000 }, /Valor/],
    [{ suspeita_edicao: true }, /edição/],
    [{ id_transacao: null }, /ID da transação/],
    [{ pagamento_concluido: false }, /não concluído/],
  ]) {
    mockIA(comprovante({ valor: 40, ...o }));
    const r = await M.rec.processarComprovante({ buf: png('x'), mime: 'image/jpeg', pagador: dav });
    assert.equal(r.resultado, 'revisao', JSON.stringify(o));
    assert.ok(r.alertas.some((a) => re.test(a)), `${JSON.stringify(o)} → ${r.alertas}`);
  }
});

test('revisão aprovada pelo admin confirma e reavalia status', async () => {
  const dav = M.db.one(`SELECT * FROM people WHERE nome='Davi Adolescente'`);
  const pend = M.db.one(`SELECT * FROM payments WHERE status='em_revisao' AND person_id=? ORDER BY created_at LIMIT 1`, dav.id);
  const totalPago = () => M.people.familia(dav).reduce((a, x) => a + M.db.finance(x.id).pago, 0);
  const antes = totalPago();
  M.rec.aprovarRevisao(pend.id, { valor: 40 });
  assert.equal(totalPago(), antes + 40);
});

test('sem IA (offline) o comprovante fica guardado em revisão — nada se perde', async () => {
  M.claude.setClaudeMock(null);
  delete process.env.ANTHROPIC_API_KEY;
  const ana = M.db.one(`SELECT * FROM people WHERE nome='Ana Adulta'`);
  const r = await M.rec.processarComprovante({ buf: png('off'), mime: 'image/jpeg', pagador: ana });
  assert.equal(r.resultado, 'revisao');
  assert.equal(r.pagamento.status, 'em_revisao');
});

test('bot: fluxo de cadastro e comprovante pelo WhatsApp (simulado)', async () => {
  mockIA((msgs) => {
    const t = JSON.stringify(msgs);
    return t.includes('Classifique') ? { tipo: 'comprovante_pagamento', legivel: true } : comprovante({ valor: 210, pagador_nome: 'Fulano de Tal' });
  });
  const tel = '5511977770001';
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: '1', wa_id: 'w1' });
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: '529.982.247-25', wa_id: 'w1b' });
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: 'Fulano de Tal', wa_id: 'w2' });
  const f = M.db.one(`SELECT * FROM people WHERE whatsapp=?`, tel);
  assert.ok(f, 'pessoa criada');
  M.db.save('people', { id: f.id, nascimento: nasc(40) }); M.people.salvarPessoa({ id: f.id, nascimento: nasc(40) });
  await M.bot.receberMensagem({ telefone: tel, tipo: 'image', texto: '', buf: png('zap'), mime: 'image/jpeg', wa_id: 'w3' });
  assert.equal(M.db.finance(f.id).falta, 0);
  const saidas = M.db.all(`SELECT corpo FROM messages WHERE telefone=? AND direcao='out'`, tel).map((x) => x.corpo);
  assert.ok(saidas.some((s) => /Pagamento de \*R\$ 210,00\* confirmado/.test(s)), saidas.join('\n---\n'));
});

test('bot: webhook repetido não duplica, e pedir humano silencia o bot', async () => {
  const tel = '5511977770002';
  M.claude.setClaudeMock(null);
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: 'oi', wa_id: 'dup1' });
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: 'oi', wa_id: 'dup1' });
  assert.equal(M.db.one(`SELECT COUNT(*) n FROM messages WHERE wa_id='dup1'`).n, 1);
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: '6', wa_id: 'h1' });
  const n = M.db.one(`SELECT COUNT(*) n FROM messages WHERE telefone=? AND direcao='out'`, tel).n;
  await M.bot.receberMensagem({ telefone: tel, tipo: 'text', texto: 'alguém aí?', wa_id: 'h2' });
  assert.equal(M.db.one(`SELECT COUNT(*) n FROM messages WHERE telefone=? AND direcao='out'`, tel).n, n);
});

test('central de avisos: filtro, menor vai para o telefone do responsável, 1 msg por telefone', async () => {
  const ps = M.notices.selecionar({ pendente_pagamento: true });
  assert.ok(ps.length >= 1);
  const out = M.notices.criarAviso({ titulo: 'Teste', corpo: 'Oi {nome}, faltam {falta}', filtro: { tipo: ['adulto', 'adolescente', 'crianca', 'bebe'] }, autor: 't' });
  assert.ok(out.total > 0);
  const r = await M.notices.despachar({ pausaMs: 0 });
  assert.ok(r.ok > 0);
  const d = M.db.all(`SELECT * FROM notice_deliveries WHERE notice_id=?`, out.id);
  assert.ok(d.every((x) => x.status === 'enviado' || x.status === 'sem_whatsapp'));
  // individual
  const ana = M.db.one(`SELECT id FROM people WHERE nome='Ana Adulta'`);
  const ind = M.notices.criarAviso({ titulo: 'Só você', corpo: 'Olá {nome}', person_id: ana.id, imagem: 'x.jpg', autor: 't' });
  assert.equal(ind.total, 1);
});

test('sincronização: aplica só versões mais novas', () => {
  const p = M.db.one(`SELECT * FROM people WHERE nome='Ana Adulta'`);
  const velho = { ...p, nome: 'Nome Velho', updated_at: p.updated_at - 1000 };
  assert.equal(M.sync.aplicar({ people: [velho] }), 0);
  const novo = { ...p, nome: 'Ana Atualizada', updated_at: p.updated_at + 1000 };
  assert.equal(M.sync.aplicar({ people: [novo] }), 1);
  assert.equal(M.db.get('people', p.id).nome, 'Ana Atualizada');
  const mud = M.sync.mudancasDesde(0);
  assert.ok(mud.people.length > 3 && mud.payments.length > 3);
});

test('assistente em modo offline responde com dados locais; relatórios geram linhas', async () => {
  const r = await M.ass.perguntar([{ role: 'user', content: 'resumo geral' }]);
  assert.ok(r.offline && /inscritos/.test(r.texto));
  for (const [k, v] of Object.entries(M.rel.RELATORIOS)) { const d = v.fn(); assert.ok(Array.isArray(d.linhas), k); }
  assert.match(M.rel.csv(M.rel.RELATORIOS.financeiro.fn()), /^﻿Nome;/);
});

test('assistente com IA usa ferramentas e devolve rascunho de aviso sem enviar', async () => {
  let passo = 0;
  M.claude.setClaudeMock(async () => (passo++ === 0
    ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'rascunho_aviso', input: { corpo: 'Faltam {falta}', filtro: { pendente_pagamento: true } } }] }
    : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Rascunho pronto.' }] }));
  const antes = M.db.one(`SELECT COUNT(*) n FROM notices`).n;
  const r = await M.ass.perguntar([{ role: 'user', content: 'avise quem falta pagar' }]);
  assert.equal(r.texto, 'Rascunho pronto.');
  assert.ok(r.rascunho.total >= 1);
  assert.equal(M.db.one(`SELECT COUNT(*) n FROM notices`).n, antes);
});
