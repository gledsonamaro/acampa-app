// API administrativa (painel). Tudo exige login, exceto /login.
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { gravarSegredo, listarSegredos, SEGREDOS, db, all, one, get, save, softDelete, setting, setSetting, allSettings, DEFAULT_SETTINGS, finance, audit, FILES_DIR, bus, now, tx, normTel } from './db.js';
import { salvarPessoa, dependentes, familia, pendencias, autorizacaoDe, precisaAutorizacao, idadeDe, reavaliarStatus, STATUS, termoAutorizacao } from './people.js';
import { processarComprovante, aprovarRevisao, rejeitarRevisao } from './receipts.js';
import { selecionar, criarAviso, despachar, destinatarios } from './notices.js';
import { perguntar, resumoGeral } from './assistant.js';
import { RELATORIOS, csv } from './reports.js';
import { send, provider, salvarArquivo, extFromMime, evoConectar, evoEstado } from './whatsapp.js';
import { receberMensagem, linkPortal, notificarRevisao } from './bot.js';
import { claudeEnabled, aiProvider } from './claude.js';
import { sincronizar, statusSync } from './sync.js';
import { importar } from './import.js';
import { resetarEvento } from './reset.js';
import * as infosMod from './infos.js';
import { semear, salvarSetor, voluntariosDe, enviarTarefa, atualizarTarefa, telefoneDoSetor, membrosDe, adicionarMembro, removerMembro, marcarSubtarefa, adicionarSubtarefa, subtarefasDe } from './setores.js';
import * as compras from './compras.js';
import * as cardapioMod from './cardapio.js';
import * as usuariosMod from './usuarios.js';
import * as siteMod from './site.js';

const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD || 'dev').digest('hex');
const assinar = (u, papel = 'admin', uid = null) => { const b = Buffer.from(JSON.stringify({ u, papel, uid, exp: Date.now() + 14 * 864e5 })).toString('base64url'); return b + '.' + crypto.createHmac('sha256', SECRET).update(b).digest('base64url'); };
/** Sessão válida → { u, papel, uid }. Tokens antigos (sem papel) eram do administrador. Editor só vale se o usuário continuar ativo. */
export function sessaoDe(tok) {
  if (!tok) return null;
  const [b, s] = String(tok).split('.');
  if (!s || crypto.createHmac('sha256', SECRET).update(b).digest('base64url') !== s) return null;
  let d; try { d = JSON.parse(Buffer.from(b, 'base64url').toString()); } catch { return null; }
  if (!(d.exp > Date.now())) return null;
  const papel = d.papel || 'admin';
  if (papel === 'editor' && !usuariosMod.ativo(d.uid)) return null;
  return { u: d.u, papel, uid: d.uid || null };
}
export const verificarSessao = (tok) => { const x = sessaoDe(tok); return x && x.papel === 'admin' ? x.u : null; };
const permitidoEditor = (p) => !/^\/infos\/[^/]+\/enviar$/.test(p) && /^\/(status|logout|infos|cardapio|site)(\/|$)/.test(p);
const cookieTok = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === 'sess')?.[1] || req.headers['x-auth'];

export const MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'image/heic', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
export const upload = multer({
  storage: multer.diskStorage({ destination: FILES_DIR, filename: (req, f, cb) => cb(null, `u-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${extFromMime(f.mimetype)}`) }),
  limits: { fileSize: 15 * 1024 * 1024 }, fileFilter: (req, f, cb) => cb(MIMES.has(f.mimetype) ? null : new Error('Envie imagem (JPG/PNG/WebP) ou PDF'), MIMES.has(f.mimetype)),
});
export const lerArquivo = (f) => fs.readFileSync(f.path);

const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch((e) => { audit('api', 'erro', `${req.method} ${req.path}: ${e.message}`); res.status(e.status || 400).json({ erro: e.message, ...(e.extra || {}) }); });

export function pessoaCompleta(id) {
  const p = get('people', id);
  if (!p) return null;
  return {
    ...p, dias: (() => { try { return JSON.parse(p.dias || '[]'); } catch { return []; } })(), idade: idadeDe(p), financeiro: finance(id), pendencias: pendencias(p),
    familia: familia(p).filter((x) => x.id !== p.id).map((x) => ({ id: x.id, nome: x.nome, tipo: x.tipo, idade: idadeDe(x), responsavel_id: x.responsavel_id })),
    pagamentos: all('SELECT * FROM payments WHERE person_id=? AND deleted=0 ORDER BY created_at DESC', id),
    cantina: all('SELECT * FROM cantina WHERE person_id=? AND deleted=0 ORDER BY created_at DESC', id),
    autorizacao: autorizacaoDe(id), exige_autorizacao: precisaAutorizacao(p),
    mensagens: p.whatsapp ? all('SELECT * FROM messages WHERE telefone=? AND deleted=0 ORDER BY created_at DESC LIMIT 30', normTel(p.whatsapp)) : [],
  };
}

export function apiRouter() {
  const r = express.Router();

  r.post('/login', express.json(), (req, res) => {
    const senha = process.env.ADMIN_PASSWORD;
    if (!senha) return res.status(500).json({ erro: 'Defina ADMIN_PASSWORD no .env para usar o painel' });
    const a = Buffer.from(String(req.body.senha || '')), b = Buffer.from(senha);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { audit('login', 'falha', req.ip); return res.status(401).json({ erro: 'Senha incorreta' }); }
    const t = assinar(req.body.nome || 'organizador');
    res.setHeader('Set-Cookie', `sess=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${14 * 86400}`);
    res.json({ token: t });
  });
  r.post('/logout', (req, res) => { res.setHeader('Set-Cookie', 'sess=; Max-Age=0; Path=/'); res.json({ ok: true }); });

  // ---- tudo abaixo exige sessão ----
  r.post('/editor/login', express.json(), wrap((req, res) => {
    const u = usuariosMod.login(req.body.email, req.body.senha, req.ip);
    const t = assinar(u.nome || u.email, 'editor', u.id);
    res.setHeader('Set-Cookie', `sess=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${14 * 86400}`);
    res.json({ ok: true, nome: u.nome });
  }));
  r.get('/convite/:token', (req, res) => { const u = usuariosMod.conviteInfo(req.params.token); if (!u) return res.status(410).json({ erro: 'Convite inválido, já usado ou expirado. Peça um novo link ao administrador.' }); res.json({ nome: u.nome || '', evento: setting('evento_nome') }); });
  r.post('/convite/:token', express.json(), wrap((req, res) => {
    const u = usuariosMod.aceitar({ token: req.params.token, email: req.body.email, nome: req.body.nome, senha: req.body.senha });
    const t = assinar(u.nome || u.email, 'editor', u.id);
    res.setHeader('Set-Cookie', `sess=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${14 * 86400}`);
    res.json({ ok: true });
  }));
  r.use((req, res, next) => {
    const ses = sessaoDe(cookieTok(req)); if (!ses) return res.status(401).json({ erro: 'Faça login' });
    if (ses.papel === 'editor' && !permitidoEditor(req.path)) return res.status(403).json({ erro: 'Seu acesso é só para editar o site, as informações e o cardápio.' });
    req.user = ses.u; req.papel = ses.papel; next();
  });
  r.use(express.json({ limit: '2mb' }));

  r.get('/status', (req, res) => res.json({ ia: claudeEnabled(), ia_provedor: aiProvider(), whatsapp: provider(), sync: statusSync(), usuario: req.user, papel: req.papel, hora: now(), statuses: STATUS, evento: setting('evento_nome'), evento_inicio: setting('evento_inicio'), evento_fim: setting('evento_fim'), publicUrl: process.env.PUBLIC_URL || null }));

  r.get('/stream', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    const on = (e) => { if (['payments', 'messages', 'people', 'authorizations', 'notice_deliveries'].includes(e.table)) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    bus.on('change', on);
    const hb = setInterval(() => res.write(': hb\n\n'), 20000);
    req.on('close', () => { bus.off('change', on); clearInterval(hb); });
  });

  r.get('/dashboard', (req, res) => {
    const g = resumoGeral();
    const ultimos = all(`SELECT p.*, pe.nome FROM payments p JOIN people pe ON pe.id=p.person_id WHERE p.deleted=0 ORDER BY p.created_at DESC LIMIT 8`);
    const cap = { masc: Number(setting('vagas_alojamento_masc')), fem: Number(setting('vagas_alojamento_fem')), onibus: Number(setting('vagas_onibus')) };
    const aloj = (s) => one(`SELECT COUNT(*) n FROM people WHERE deleted=0 AND acomodacao='Alojamento' AND sexo=? AND status NOT IN ('Cancelado','Bloqueado','Lista de espera')`, s).n;
    const onibus = one(`SELECT COUNT(*) n FROM people WHERE deleted=0 AND transporte LIKE '%nibus%' AND status NOT IN ('Cancelado','Bloqueado','Lista de espera')`).n;
    const porForma = all(`SELECT forma, motivo, SUM(valor) v FROM payments WHERE deleted=0 AND status='confirmado' GROUP BY forma, motivo`);
    res.json({ ...g, ultimos, capacidade: { ...cap, ocup_masc: aloj('Masculino'), ocup_fem: aloj('Feminino'), ocup_onibus: onibus }, porForma });
  });

  // ---------- pessoas ----------
  r.get('/people', (req, res) => {
    const { q, status, tipo, filtro } = req.query;
    let ps = filtro ? selecionar(JSON.parse(filtro)) : all('SELECT * FROM people WHERE deleted=0 ORDER BY nome COLLATE NOCASE');
    if (status) ps = ps.filter((p) => p.status === status);
    if (tipo) ps = ps.filter((p) => p.tipo === tipo);
    if (q) { const t = String(q).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); const d = t.replace(/\D/g, ''); ps = ps.filter((p) => p.nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(t) || (d && ((p.whatsapp || '').includes(d) || (p.cpf || '').includes(d)))); }
    res.json(ps.slice(0, 500).map((p) => { const f = finance(p.id); return { id: p.id, nome: p.nome, idade: idadeDe(p), tipo: p.tipo, status: p.status, whatsapp: p.whatsapp, acomodacao: p.acomodacao, sexo: p.sexo, falta: f.falta, isento: f.isento, quitado: f.quitado, pend: pendencias(p).filter((x) => x.codigo !== 'pagamento').length, responsavel_id: p.responsavel_id, em_revisao: f.em_revisao > 0 }; }));
  });
  r.get('/people/:id', (req, res) => { const p = pessoaCompleta(req.params.id); p ? res.json(p) : res.status(404).json({ erro: 'não encontrado' }); });
  r.post('/people', wrap((req, res) => { const p = salvarPessoa({ ...req.body, id: undefined, origem: 'painel' }); audit(req.user, 'criar_pessoa', p.id); res.json(pessoaCompleta(p.id)); }));
  r.put('/people/:id', wrap((req, res) => {
    const { id, token, created_at, ...dados } = req.body;
    const p = salvarPessoa({ ...dados, id: req.params.id }); audit(req.user, 'editar_pessoa', req.params.id); reavaliarStatus(p.id); res.json(pessoaCompleta(p.id));
  }));
  r.delete('/people/:id', wrap((req, res) => { softDelete('people', req.params.id); audit(req.user, 'excluir_pessoa', req.params.id); res.json({ ok: true }); }));
  r.post('/people/:id/status', wrap((req, res) => { if (!STATUS.includes(req.body.status)) throw new Error('Status inválido'); save('people', { id: req.params.id, status: req.body.status }); audit(req.user, 'status', { id: req.params.id, ...req.body }); res.json(pessoaCompleta(req.params.id)); }));
  r.post('/people/:id/isencao', wrap((req, res) => {
    const { isento, motivo } = req.body;
    if (isento && !String(motivo || '').trim()) throw new Error('Informe o motivo/quem autorizou a isenção');
    save('people', { id: req.params.id, isento: isento ? 1 : 0, isento_motivo: isento ? motivo : null, isento_por: isento ? req.user : null });
    audit(req.user, isento ? 'isentar' : 'remover_isencao', { id: req.params.id, motivo });
    reavaliarStatus(req.params.id); res.json(pessoaCompleta(req.params.id));
  }));
  r.post('/people/:id/arquivo', upload.single('arquivo'), wrap((req, res) => {
    const campo = { rg: 'foto_rg', rg_verso: 'foto_rg_verso', rosto: 'foto_rosto' }[req.body.campo];
    if (!campo || !req.file) throw new Error('Campo/arquivo inválido');
    save('people', { id: req.params.id, [campo]: req.file.filename }); reavaliarStatus(req.params.id); res.json(pessoaCompleta(req.params.id));
  }));
  r.post('/people/:id/convite', wrap(async (req, res) => {
    const p = get('people', req.params.id);
    if (!p?.whatsapp) throw new Error('Pessoa sem WhatsApp');
    await send(p.whatsapp, `Olá, ${p.nome.split(' ')[0]}! Complete sua inscrição no ${setting('evento_nome')} neste link:\n${linkPortal(p)}`, { person_id: p.id });
    res.json({ ok: true });
  }));
  r.post('/people/:id/checkin', wrap((req, res) => { const c = req.body.tipo === 'saida' ? 'checkin_saida' : 'checkin_chegada'; save('people', { id: req.params.id, [c]: req.body.desfazer ? null : new Date().toISOString() }); res.json(pessoaCompleta(req.params.id)); }));
  r.get('/people/:id/qr.svg', wrap(async (req, res) => { const p = get('people', req.params.id); res.type('svg').send(await QRCode.toString(`ACAMPA:${p.token}`, { type: 'svg', margin: 1 })); }));
  r.get('/checkin/:codigo', wrap((req, res) => { const p = one('SELECT id FROM people WHERE token=? AND deleted=0', req.params.codigo.replace(/^ACAMPA:/, '')); p ? res.json(pessoaCompleta(p.id)) : res.status(404).json({ erro: 'QR não reconhecido' }); }));

  // ---------- pagamentos ----------
  r.get('/payments', (req, res) => {
    const st = req.query.status;
    res.json(all(`SELECT p.*, pe.nome FROM payments p JOIN people pe ON pe.id=p.person_id WHERE p.deleted=0 ${st ? 'AND p.status=?' : ''} ORDER BY p.created_at DESC LIMIT 500`, ...(st ? [st] : [])).map((x) => ({ ...x, alertas: JSON.parse(x.alertas || '[]'), extraido: x.extraido ? JSON.parse(x.extraido) : null })));
  });
  r.post('/payments', wrap((req, res) => {
    const { person_id, valor, forma, motivo, data, obs, pago_por } = req.body;
    if (!get('people', person_id) || !(Number(valor) > 0)) throw new Error('Pessoa e valor são obrigatórios');
    const id = save('payments', { person_id, valor: Number(valor), forma: forma || 'Pix', motivo: motivo || 'Inscrição', data: data || new Date().toISOString().slice(0, 10), obs, pago_por, origem: 'manual', status: 'confirmado' });
    audit(req.user, 'pagamento_manual', { id, valor }); reavaliarStatus(person_id); res.json(get('payments', id));
  }));
  r.post('/payments/comprovante', upload.single('arquivo'), wrap(async (req, res) => {
    const pagador = get('people', req.body.person_id); if (!pagador || !req.file) throw new Error('Pessoa e arquivo são obrigatórios');
    const out = await processarComprovante({ buf: lerArquivo(req.file), mime: req.file.mimetype, pagador, canal: 'painel-ia', motivo: req.body.motivo || 'Inscrição' });
    fs.rmSync(req.file.path, { force: true }); res.json(out);
  }));
  r.post('/payments/:id/aprovar', wrap(async (req, res) => {
    const ids = aprovarRevisao(req.params.id, { personId: req.body.person_id, valor: req.body.valor, quem: req.user });
    const novo = get('payments', ids[0]); notificarRevisao(novo, true); res.json({ ids });
  }));
  r.post('/payments/:id/rejeitar', wrap((req, res) => { const pg = get('payments', req.params.id); rejeitarRevisao(req.params.id, req.body.motivo, req.user); notificarRevisao(pg, false, req.body.motivo); res.json({ ok: true }); }));
  r.delete('/payments/:id', wrap((req, res) => { const pg = get('payments', req.params.id); softDelete('payments', req.params.id); audit(req.user, 'excluir_pagamento', pg); res.json({ ok: true }); }));
  r.post('/cantina', wrap((req, res) => { const { person_id, valor, descricao } = req.body; if (!(Number(valor) > 0)) throw new Error('Valor inválido'); save('cantina', { person_id, valor: Number(valor), descricao, data: new Date().toISOString() }); res.json(finance(person_id)); }));

  // ---------- menores / autorizações ----------
  r.get('/menores', (req, res) => {
    const l = all(`SELECT * FROM people WHERE deleted=0 AND status!='Cancelado'`).filter((p) => { const a = idadeDe(p); return a != null && a < 18; });
    res.json(l.map((p) => ({ id: p.id, nome: p.nome, idade: idadeDe(p), tipo: p.tipo, exige: precisaAutorizacao(p), responsavel: p.responsavel_nome || (p.responsavel_id && get('people', p.responsavel_id)?.nome), autorizacao: autorizacaoDe(p.id) })));
  });
  r.post('/authorizations/:id/status', wrap((req, res) => {
    if (!['Autorizado', 'Não autorizado', 'Pendente'].includes(req.body.status)) throw new Error('Status inválido');
    const a = get('authorizations', req.params.id); save('authorizations', { id: a.id, status: req.body.status, obs: req.body.obs || a.obs });
    audit(req.user, 'autorizacao_' + req.body.status, a.id); reavaliarStatus(a.person_id); res.json({ ok: true });
  }));
  r.get('/termo/:personId', (req, res) => { const m = get('people', req.params.personId); const a = autorizacaoDe(m.id); res.type('text/plain').send(termoAutorizacao(m, { nome: a?.responsavel_nome, cpf: a?.responsavel_cpf, rg: a?.responsavel_rg, parentesco: a?.parentesco, tel: a?.responsavel_tel })); });

  // ---------- avisos ----------
  r.get('/notices', (req, res) => res.json(all('SELECT * FROM notices WHERE deleted=0 ORDER BY created_at DESC LIMIT 100')));
  r.get('/notices/:id', (req, res) => res.json({ aviso: get('notices', req.params.id), entregas: all(`SELECT d.*, p.nome FROM notice_deliveries d LEFT JOIN people p ON p.id=d.person_id WHERE d.notice_id=? AND d.deleted=0`, req.params.id) }));
  r.post('/notices/previa', (req, res) => { const ps = req.body.person_id ? [get('people', req.body.person_id)] : selecionar(req.body.filtro || {}); const d = destinatarios(ps); res.json({ pessoas: ps.length, mensagens: d.length, sem_whatsapp: d.filter((x) => !x.tel).length, amostra: ps.slice(0, 8).map((p) => p.nome) }); });
  r.post('/notices', upload.single('imagem'), wrap(async (req, res) => {
    const b = req.body;
    const filtro = typeof b.filtro === 'string' ? JSON.parse(b.filtro || '{}') : (b.filtro || {});
    if (!b.corpo?.trim()) throw new Error('Escreva a mensagem');
    const out = criarAviso({ titulo: b.titulo, corpo: b.corpo, imagem: req.file?.filename, filtro, person_id: b.person_id || null, enviar_whatsapp: b.enviar_whatsapp !== '0' && b.enviar_whatsapp !== false, fixado: b.fixado === '1', autor: req.user });
    audit(req.user, 'aviso', out);
    if (process.env.WA_DISPATCH !== '0') despachar().catch((e) => audit('avisos', 'erro', e.message));
    res.json(out);
  }));
  r.post('/notices/reenviar', wrap(async (req, res) => { all(`SELECT id FROM notice_deliveries WHERE status='falhou' AND deleted=0`).forEach((d) => save('notice_deliveries', { id: d.id, status: 'pendente' })); res.json(await despachar()); }));

  // ---------- WhatsApp / inbox ----------
  r.get('/inbox', (req, res) => {
    const rows = all(`SELECT telefone, MAX(created_at) ultimo, COUNT(*) n FROM messages WHERE deleted=0 GROUP BY telefone ORDER BY ultimo DESC LIMIT 100`);
    res.json(rows.map((x) => { const m = one('SELECT corpo,tipo,direcao FROM messages WHERE telefone=? ORDER BY created_at DESC LIMIT 1', x.telefone); const p = one('SELECT nome FROM people WHERE deleted=0 AND whatsapp LIKE ?', '%' + x.telefone.slice(-8)); const st = one('SELECT estado FROM bot_state WHERE telefone=?', x.telefone); return { ...x, nome: p?.nome, previa: m?.corpo || `[${m?.tipo}]`, direcao: m?.direcao, humano: st?.estado === 'humano' }; }));
  });
  r.get('/inbox/:tel', (req, res) => res.json(all('SELECT * FROM messages WHERE telefone=? AND deleted=0 ORDER BY created_at LIMIT 300', normTel(req.params.tel))));
  r.post('/inbox/:tel/enviar', wrap(async (req, res) => { await send(req.params.tel, req.body.texto); res.json({ ok: true }); }));
  r.post('/inbox/:tel/bot', wrap((req, res) => { db.prepare('DELETE FROM bot_state WHERE telefone=?').run(normTel(req.params.tel)); res.json({ ok: true }); }));


  r.get('/integracoes', (req, res) => res.json(listarSegredos()));
  r.put('/integracoes', wrap((req, res) => {
    for (const [k, v] of Object.entries(req.body || {})) { if (!SEGREDOS.includes(k)) continue; if (v === '••••' || String(v).startsWith('••••')) continue; gravarSegredo(k, v); }
    if (process.env.EVOLUTION_KEY && !process.env.EVOLUTION_WEBHOOK_TOKEN) gravarSegredo('EVOLUTION_WEBHOOK_TOKEN', crypto.randomBytes(16).toString('hex'));
    audit(req.user, 'integracoes', Object.keys(req.body || {}).filter((k) => SEGREDOS.includes(k)));
    res.json(listarSegredos());
  }));
  r.get('/wa/evolution', wrap(async (req, res) => { if (provider() !== 'evolution') return res.json({ ativo: false }); res.json({ ativo: true, estado: await evoEstado() }); }));
  r.post('/wa/evolution/conectar', wrap(async (req, res) => {
    if (provider() !== 'evolution') throw new Error('Evolution não configurada (EVOLUTION_URL / EVOLUTION_KEY)');
    const interno = process.env.EVOLUTION_WEBHOOK_BASE || `http://${process.env.HOSTNAME || 'acampa'}:${process.env.PORT || 3000}`;
    res.json(await evoConectar(`${interno}/webhook/evolution?token=${process.env.EVOLUTION_WEBHOOK_TOKEN || ''}`));
  }));
  r.post('/wa/simular', upload.single('arquivo'), wrap(async (req, res) => {
    if (provider() !== 'sim') throw new Error('Simulador só no modo WA_PROVIDER=sim');
    await receberMensagem({ telefone: req.body.telefone, nome: req.body.nome, tipo: req.file ? 'image' : 'text', texto: req.body.texto || '', buf: req.file ? lerArquivo(req.file) : null, mime: req.file?.mimetype, wa_id: 'sim-in-' + crypto.randomBytes(4).toString('hex') });
    if (req.file) fs.rmSync(req.file.path, { force: true }); res.json({ ok: true });
  }));


  // ---------- setores e tarefas ----------
  r.get('/setores', (req, res) => {
    semear();
    res.json(all('SELECT * FROM setores WHERE deleted=0 ORDER BY nome COLLATE NOCASE').map((s) => ({ ...s, telefone: telefoneDoSetor(s), time: membrosDe(s.id), voluntarios: voluntariosDe(s).length,
      pendentes: one(`SELECT COUNT(*) n FROM tarefas WHERE setor_id=? AND deleted=0 AND status!='feita'`, s.id).n, feitas: one(`SELECT COUNT(*) n FROM tarefas WHERE setor_id=? AND deleted=0 AND status='feita'`, s.id).n })));
  });
  r.get('/setores/:id', (req, res) => { const s = get('setores', req.params.id); if (!s) return res.status(404).json({ erro: 'não encontrado' }); res.json({ ...s, telefone: telefoneDoSetor(s), time: membrosDe(s.id), voluntarios: voluntariosDe(s).map((p) => ({ id: p.id, nome: p.nome, whatsapp: p.whatsapp })) }); });
  r.post('/setores', wrap((req, res) => { const s = salvarSetor({ ...req.body, id: undefined }, { confirmar: !!req.body.confirmar }); audit(req.user, 'criar_setor', s.id); res.json(s); }));
  r.put('/setores/:id', wrap((req, res) => { const s = salvarSetor({ ...req.body, id: req.params.id }, { confirmar: !!req.body.confirmar }); audit(req.user, 'editar_setor', s.id); res.json(s); }));
  r.post('/setores/:id/time', wrap((req, res) => { const m = adicionarMembro({ ...req.body, setor_id: req.params.id, confirmar: !!req.body.confirmar }); audit(req.user, 'time_add', { setor: req.params.id, m: m.id }); res.json(m); }));
  r.delete('/setores/:id/time/:mid', wrap((req, res) => { removerMembro(req.params.mid); res.json({ ok: true }); }));
  r.delete('/setores/:id', wrap((req, res) => { softDelete('setores', req.params.id); res.json({ ok: true }); }));
  r.get('/tarefas', (req, res) => res.json(all(`SELECT t.*, s.nome setor, s.responsavel_nome FROM tarefas t JOIN setores s ON s.id=t.setor_id WHERE t.deleted=0 ${req.query.setor ? 'AND t.setor_id=?' : ''} ORDER BY t.numero DESC LIMIT 300`, ...(req.query.setor ? [req.query.setor] : [])).map((t) => ({ ...t, subtarefas: subtarefasDe(t.id) }))));
  r.post('/tarefas', upload.single('imagem'), wrap(async (req, res) => {
    const b = req.body; const ids = typeof b.setor_ids === 'string' ? JSON.parse(b.setor_ids) : b.setor_ids;
    const subs = typeof b.subtarefas === 'string' ? (b.subtarefas.trim().startsWith('[') ? JSON.parse(b.subtarefas) : b.subtarefas.split('\n')) : (b.subtarefas || []);
    const out = enviarTarefa({ setor_ids: ids, titulo: b.titulo, descricao: b.descricao, prazo: b.prazo, imagem: req.file?.filename, autor: req.user, subtarefas: subs, enviar: b.enviar !== '0', incluir_time: b.incluir_time === '1' });
    if (process.env.WA_DISPATCH !== '0') despachar({ pausaMs: 300 }).catch((e) => audit('tarefas', 'erro', e.message));
    res.json(out);
  }));
  r.post('/tarefas/:id/status', wrap((req, res) => res.json(atualizarTarefa(req.params.id, req.body.status, req.user))));
  r.post('/tarefas/:id/subtarefas', wrap((req, res) => res.json(adicionarSubtarefa(req.params.id, req.body.titulo))));
  r.post('/subtarefas/:id/marcar', wrap((req, res) => res.json(marcarSubtarefa(req.params.id, !!req.body.feita, req.user))));
  r.delete('/subtarefas/:id', wrap((req, res) => { softDelete('subtarefas', req.params.id); res.json({ ok: true }); }));
  r.delete('/tarefas/:id', wrap((req, res) => { softDelete('tarefas', req.params.id); res.json({ ok: true }); }));


  // ---------- central de informações ----------
  r.get('/infos', (req, res) => { res.json({ categorias: infosMod.CATEGORIAS, itens: all('SELECT * FROM infos WHERE deleted=0 ORDER BY publicado DESC, fixado DESC, ordem, titulo COLLATE NOCASE').map((i) => ({ ...i, lacuna: infosMod.temLacuna(i) })) }); });
  r.post('/infos/modelos', wrap((req, res) => res.json({ criados: infosMod.semear() })));
  r.post('/infos', upload.single('imagem'), wrap((req, res) => { const b = req.body; res.json(infosMod.salvarInfo({ ...b, id: undefined, fixado: b.fixado === '1', publicado: b.publicado === '1', imagem: req.file?.filename })); }));
  r.put('/infos/:id', upload.single('imagem'), wrap((req, res) => { const b = req.body; const d = { ...b, id: req.params.id, fixado: b.fixado === '1', publicado: b.publicado === '1' }; if (req.file) d.imagem = req.file.filename; else if (b.remover_imagem === '1') d.imagem = null; res.json(infosMod.salvarInfo(d)); }));
  r.post('/infos/:id/publicar', wrap((req, res) => { const i = get('infos', req.params.id); if (!i) throw new Error('Não encontrada'); save('infos', { id: i.id, publicado: req.body.publicado ? 1 : 0 }); res.json({ ok: true }); }));
  r.delete('/infos/:id', wrap((req, res) => { softDelete('infos', req.params.id); res.json({ ok: true }); }));
  r.post('/infos/:id/enviar', wrap(async (req, res) => {
    const i = get('infos', req.params.id); if (!i) throw new Error('Não encontrada');
    if (infosMod.temLacuna(i) && !req.body.forcar) throw new Error('Este texto ainda tem lacunas (__). Preencha antes de enviar.');
    const out = criarAviso({ titulo: i.titulo, corpo: i.corpo, imagem: i.imagem, filtro: req.body.filtro || {}, enviar_whatsapp: 1, autor: req.user });
    audit(req.user, 'info_enviada', { id: i.id, ...out });
    if (process.env.WA_DISPATCH !== '0') despachar().catch((e) => audit('infos', 'erro', e.message));
    res.json(out);
  }));


  // ---------- compras e reembolsos ----------
  r.get('/compras', (req, res) => res.json(compras.listasComTotais().map((l) => ({ ...l, link: `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/reembolso/${l.token}` }))));
  r.post('/compras', wrap((req, res) => { const l = compras.criarLista({ setor_id: req.body.setor_id, titulo: req.body.titulo, texto: req.body.texto, origem: 'painel', autor: req.user }); audit(req.user, 'lista_compra', l.id); res.json(l); }));
  r.put('/compras/:id', wrap((req, res) => { const l = get('listas_compra', req.params.id); if (!l) throw new Error('Não encontrada'); const st = req.body.status; if (st && !['pendente', 'aprovada', 'comprada', 'fechada'].includes(st)) throw new Error('Status inválido'); save('listas_compra', { id: l.id, ...(st ? { status: st } : {}), ...(req.body.titulo ? { titulo: req.body.titulo } : {}), ...(req.body.obs !== undefined ? { obs: req.body.obs } : {}) }); res.json(get('listas_compra', l.id)); }));
  r.post('/compras/:id/itens', wrap((req, res) => { const novos = compras.parseItens(req.body.texto); if (!novos.length) throw new Error('Escreva ao menos um item'); const n = compras.itensDe(req.params.id).length; novos.forEach((i, k) => save('itens_compra', { lista_id: req.params.id, item: i.item, quantidade: i.quantidade, ordem: n + k })); res.json({ ok: true, itens: novos.length }); }));
  r.post('/compras/itens/:id/marcar', wrap((req, res) => { save('itens_compra', { id: req.params.id, comprado: req.body.comprado ? 1 : 0 }); res.json({ ok: true }); }));
  r.delete('/compras/itens/:id', wrap((req, res) => { softDelete('itens_compra', req.params.id); res.json({ ok: true }); }));
  r.delete('/compras/:id', wrap((req, res) => { softDelete('listas_compra', req.params.id); res.json({ ok: true }); }));
  r.post('/reembolsos/:id/status', wrap(async (req, res) => {
    const rb = compras.statusReembolso(req.params.id, req.body.status, req.body.obs, req.user);
    if (rb.whatsapp && ['pago', 'recusado', 'aprovado'].includes(rb.status)) {
      const msg = { pago: `✅ Seu reembolso de R$ ${rb.valor.toFixed(2).replace('.', ',')} foi pago via Pix. Obrigado!`, aprovado: `👍 Seu reembolso de R$ ${rb.valor.toFixed(2).replace('.', ',')} foi aprovado e será pago em breve.`, recusado: `⚠️ Não foi possível aprovar seu reembolso${rb.obs ? ': ' + rb.obs : ''}. Fale com a organização.` }[rb.status];
      send(rb.whatsapp, msg).catch(() => {});
    }
    res.json(rb);
  }));

  // ---------- cardápio ----------
  r.get('/cardapio', (req, res) => {
    const dias = cardapioMod.diasDoEvento(); const itens = cardapioMod.todos(); const g = resumoGeral();
    res.json({ publicado: cardapioMod.publicado(), refeicoes: cardapioMod.REFEICOES, dias: dias.map((d) => ({ dia: d, titulo: cardapioMod.nomeDia(d), presentes: g.presentes_por_dia[cardapioMod.nomeDia(d).split(' ')[0]] || 0 })), itens });
  });
  r.put('/cardapio', wrap((req, res) => res.json(cardapioMod.salvarRefeicao(req.body) || { ok: true })));
  r.post('/cardapio/publicar', wrap((req, res) => { setSetting('cardapio_publicado', req.body.publicado ? 1 : 0); res.json({ publicado: !!req.body.publicado }); }));


  // ---------- equipe de editores (somente administrador: o editor é barrado pelo filtro acima) ----------
  const linkConvite = (t) => `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/convite/${t}`;
  r.get('/usuarios', (req, res) => res.json(usuariosMod.listar()));
  r.post('/usuarios', wrap((req, res) => {
    const c = usuariosMod.convidar({ email: req.body.email, nome: req.body.nome, whatsapp: req.body.whatsapp, por: req.user });
    const link = linkConvite(c.token);
    if (req.body.whatsapp && req.body.enviar_whatsapp) send(req.body.whatsapp, `Olá! Você foi convidado(a) para ser editor(a) do site do ${setting('evento_nome')}. Abra o link (vale 7 dias, uso único) e crie sua senha usando o e-mail ${c.email}:\n${link}`).catch(() => {});
    res.json({ id: c.id, email: c.email, link });
  }));
  r.post('/usuarios/:id/novo-link', wrap((req, res) => { const c = usuariosMod.novoLink(req.params.id, req.user); res.json({ id: c.id, email: c.email, link: linkConvite(c.token) }); }));
  r.post('/usuarios/:id/revogar', wrap((req, res) => { usuariosMod.revogar(req.params.id, req.user); res.json({ ok: true }); }));

  // ---------- site público (administrador e editores) ----------
  r.get('/site', (req, res) => res.json({ config: siteMod.config(), secoes: siteMod.secoes(false), fotos: siteMod.fotos() }));
  r.put('/site/config', wrap((req, res) => res.json(siteMod.salvarConfig(req.body))));
  r.post('/site/hero', upload.single('imagem'), wrap((req, res) => { if (!req.file) throw new Error('Envie a imagem'); setSetting('site_hero_imagem', req.file.filename); res.json(siteMod.config()); }));
  r.delete('/site/hero', wrap((req, res) => { setSetting('site_hero_imagem', ''); res.json(siteMod.config()); }));
  r.post('/site/modelos', wrap((req, res) => res.json({ criados: siteMod.semear() })));
  r.post('/site/secoes', upload.single('imagem'), wrap((req, res) => { const b = req.body; res.json(siteMod.salvarSecao({ ...b, id: undefined, visivel: b.visivel === '1', imagem: req.file?.filename })); }));
  r.put('/site/secoes/:id', upload.single('imagem'), wrap((req, res) => { const b = req.body; const d = { ...b, id: req.params.id, visivel: b.visivel === '1' }; if (req.file) d.imagem = req.file.filename; else if (b.remover_imagem === '1') d.imagem = null; res.json(siteMod.salvarSecao(d)); }));
  r.post('/site/secoes/:id/mover', wrap((req, res) => { siteMod.mover(req.params.id, Number(req.body.dir) < 0 ? -1 : 1); res.json({ ok: true }); }));
  r.delete('/site/secoes/:id', wrap((req, res) => { softDelete('site_secoes', req.params.id); res.json({ ok: true }); }));
  r.post('/site/fotos', upload.array('fotos', 12), wrap((req, res) => {
    if (!req.files?.length) throw new Error('Escolha ao menos uma foto');
    const base = one('SELECT COALESCE(MAX(ordem),0) n FROM site_fotos WHERE deleted=0').n;
    req.files.forEach((f, i) => { if (!f.mimetype.startsWith('image/')) return fs.rmSync(f.path, { force: true }); save('site_fotos', { arquivo: f.filename, legenda: req.body.legenda || null, ordem: base + i + 1 }); });
    res.json({ ok: true });
  }));
  r.put('/site/fotos/:id', wrap((req, res) => { save('site_fotos', { id: req.params.id, legenda: String(req.body.legenda || '').slice(0, 200) }); res.json({ ok: true }); }));
  r.delete('/site/fotos/:id', wrap((req, res) => { softDelete('site_fotos', req.params.id); res.json({ ok: true }); }));

  // ---------- relatórios / IA / config ----------
  r.get('/relatorios', (req, res) => res.json(Object.entries(RELATORIOS).map(([k, v]) => ({ chave: k, titulo: v.titulo }))));
  r.get('/relatorios/:nome', wrap((req, res) => {
    const rel = RELATORIOS[req.params.nome]; if (!rel) throw new Error('Relatório inexistente');
    const d = rel.fn();
    if (req.query.csv) { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${req.params.nome}.csv"` }); return res.send(csv(d)); }
    res.json({ titulo: rel.titulo, ...d });
  }));
  r.post('/ia', wrap(async (req, res) => res.json(await perguntar((req.body.historico || []).slice(-12)))));
  r.get('/config', (req, res) => res.json(allSettings()));
  r.put('/config', wrap((req, res) => { for (const [k, v] of Object.entries(req.body)) if (k in DEFAULT_SETTINGS) setSetting(k, v); audit(req.user, 'config', Object.keys(req.body)); res.json(allSettings()); }));
  r.post('/sync/agora', wrap(async (req, res) => res.json(await sincronizar())));

  r.post('/importar', upload.single('planilha'), wrap(async (req, res) => {
    if (!req.file) throw new Error('Envie o arquivo .xlsx');
    try { const out = await importar(req.file.path, { simular: req.body.simular === '1', soPessoas: req.body.so_pessoas === '1' }); audit(req.user, 'importar_planilha', { ...out, pagamentos_sem_pessoa: out.pagamentos_sem_pessoa.length }); res.json(out); }
    finally { fs.rmSync(req.file.path, { force: true }); }
  }));
  r.post('/limpar-evento', wrap((req, res) => { if (req.body.confirmar !== 'LIMPAR') throw new Error('Digite LIMPAR para confirmar'); res.json(resetarEvento(req.user)); }));
  r.get('/auditoria', (req, res) => res.json(all('SELECT * FROM audit ORDER BY id DESC LIMIT 200')));

  r.use((req, res) => res.status(404).json({ erro: 'rota inexistente' }));
  return r;
}
