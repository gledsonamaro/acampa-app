// Portal público do participante (link único enviado pelo WhatsApp): dados, documentos, dependentes, comprovante, autorização.
import express from 'express';
import fs from 'node:fs';
import { all, one, get, save, setting, finance, audit, FILES_DIR, normTel, soDigitos } from './db.js';
import { marcarIniciou, salvarPessoa, familia, dependentes, pendencias, autorizacaoDe, precisaAutorizacao, idadeDe, reavaliarStatus, termoAutorizacao } from './people.js';
import { processarComprovante } from './receipts.js';
import { upload, lerArquivo } from './api.js';
import { alertarAdmins } from './bot.js';
import { salvarArquivo } from './whatsapp.js';
import { publicadas } from './infos.js';
import * as cardapioMod from './cardapio.js';
import path from 'node:path';

const CAMPOS = ['nome', 'email', 'nascimento', 'cpf', 'rg_numero', 'sexo', 'responsavel_nome', 'transporte', 'dias', 'motorista', 'veiculo_marca', 'veiculo_modelo', 'veiculo_placa',
  'acomodacao', 'barraca_tamanho', 'plano_saude', 'medicamento', 'alergias', 'tipo_sanguineo', 'contato_emerg_nome', 'contato_emerg_tel', 'camiseta', 'dieta', 'membro', 'departamento', 'colaborar', 'forma_pagamento', 'parcelamento'];
const pick = (o, ks) => Object.fromEntries(ks.filter((k) => k in o).map((k) => [k, o[k]]));

const hits = new Map();
const limitar = (req, res, next) => { const k = req.ip; const h = (hits.get(k) || []).filter((t) => Date.now() - t < 60000); h.push(Date.now()); hits.set(k, h); h.length > 60 ? res.status(429).json({ erro: 'Muitas requisições, aguarde um minuto' }) : next(); };

export function portalRouter() {
  const r = express.Router();
  r.use(limitar);
  r.use(express.json({ limit: '2mb' }));
  const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch((e) => res.status(e.status || 400).json({ erro: e.message }));
  const titular = (req, res, next) => {
    const p = one('SELECT * FROM people WHERE token=? AND deleted=0', req.params.token);
    if (!p) return res.status(404).json({ erro: 'Link inválido ou expirado' });
    req.p = p.responsavel_id ? get('people', p.responsavel_id) || p : p; // o link de dependente abre o titular
    next();
  };
  const daFamilia = (req, id) => { const x = familia(req.p).find((y) => y.id === id); if (!x) throw Object.assign(new Error('Pessoa não pertence ao seu cadastro'), { status: 403 }); return x; };

  const visao = (p) => ({
    pessoa: { ...p, token: undefined, dias: (() => { try { return JSON.parse(p.dias || '[]'); } catch { return []; } })() },
    familia: familia(p).map((x) => ({ id: x.id, nome: x.nome, tipo: x.tipo, idade: idadeDe(x), nascimento: x.nascimento, sexo: x.sexo, status: x.status, titular: x.id === p.id, tem_rg: !!x.foto_rg, tem_rosto: !!x.foto_rosto, alergias: x.alergias, medicamento: x.medicamento, financeiro: finance(x.id), pendencias: pendencias(x), exige_autorizacao: precisaAutorizacao(x), autorizacao: autorizacaoDe(x.id)?.status || null })),
    cardapio: cardapioMod.publicado() ? cardapioMod.porDia() : [],
    informacoes: publicadas().map((i) => ({ id: i.id, titulo: i.titulo, categoria: i.categoria, corpo: i.corpo, fixado: !!i.fixado, imagem: !!i.imagem })),
    evento: { nome: setting('evento_nome'), inicio: setting('evento_inicio'), fim: setting('evento_fim'), local: setting('evento_local'), pix_chave: setting('pix_chave'), pix_nome: setting('pix_nome'), faq: setting('faq'), autorizacao_idade_minima: setting('autorizacao_idade_minima'), exigir_firma: !!Number(setting('autorizacao_exigir_firma')),
      precos: { adulto: setting('preco_adulto'), adolescente: setting('preco_adolescente'), crianca: setting('preco_crianca'), bebe: setting('preco_bebe') } },
  });

  r.get('/:token/info-img/:id', titular, (req, res) => { const i = publicadas().find((x) => x.id === req.params.id); if (!i?.imagem) return res.sendStatus(404); res.set('Cache-Control', 'private, max-age=3600'); res.sendFile(path.join(FILES_DIR, path.basename(i.imagem))); });

  r.get('/:token', titular, (req, res) => res.json(visao(req.p)));

  r.put('/:token/pessoa/:id', titular, wrap((req, res) => {
    const alvo = daFamilia(req, req.params.id);
    const dados = pick(req.body, CAMPOS);
    delete dados.valor_inscricao; // preço nunca vem do cliente
    if (alvo.id === req.p.id && req.body.whatsapp) dados.whatsapp = req.body.whatsapp;
    if (req.body.consentimento) dados.consentimento_lgpd = new Date().toISOString();
    salvarPessoa({ ...dados, id: alvo.id }); marcarIniciou(alvo.id);
    reavaliarStatus(alvo.id);
    res.json(visao(get('people', req.p.id)));
  }));

  r.post('/:token/dependentes', titular, wrap((req, res) => {
    const d = pick(req.body, CAMPOS);
    if (!d.nascimento) throw new Error('Informe a data de nascimento');
    const idade = idadeDe({ nascimento: d.nascimento });
    if (idade == null || idade >= 18) throw new Error('Dependentes são menores de 18 anos. Adultos devem se inscrever com o próprio WhatsApp.');
    const novo = salvarPessoa({ ...d, status: req.p.status, responsavel_id: req.p.id, responsavel_nome: req.p.nome, acomodacao: d.acomodacao || req.p.acomodacao, transporte: d.transporte || req.p.transporte, dias: d.dias || req.p.dias, origem: 'portal', consentimento_lgpd: new Date().toISOString() });
    audit('portal', 'dependente', { titular: req.p.id, id: novo.id });
    alertarAdmins(`${req.p.nome} cadastrou ${novo.nome} (${novo.tipo}).`).catch(() => {});
    res.json(visao(get('people', req.p.id)));
  }));
  r.delete('/:token/dependentes/:id', titular, wrap((req, res) => {
    const x = daFamilia(req, req.params.id); if (x.id === req.p.id) throw new Error('Não é possível remover o titular');
    if (finance(x.id).pago > 0) throw new Error('Já há pagamento neste cadastro; fale com a organização para cancelar');
    save('people', { id: x.id, deleted: 1 }); res.json(visao(get('people', req.p.id)));
  }));

  r.post('/:token/arquivo', titular, upload.single('arquivo'), wrap((req, res) => {
    const alvo = daFamilia(req, req.body.pessoa_id || req.p.id);
    const campo = { rg: 'foto_rg', rg_verso: 'foto_rg_verso', rosto: 'foto_rosto' }[req.body.campo];
    if (!campo || !req.file) throw new Error('Arquivo inválido');
    save('people', { id: alvo.id, [campo]: req.file.filename }); reavaliarStatus(alvo.id);
    res.json(visao(get('people', req.p.id)));
  }));

  r.post('/:token/comprovante', titular, upload.single('arquivo'), wrap(async (req, res) => {
    if (!req.file) throw new Error('Envie o comprovante');
    marcarIniciou(req.p.id);
    const out = await processarComprovante({ buf: lerArquivo(req.file), mime: req.file.mimetype, pagador: req.p, canal: 'portal-ia', motivo: req.body.motivo === 'Cantina' ? 'Cantina' : 'Inscrição' });
    fs.rmSync(req.file.path, { force: true });
    if (out.resultado === 'revisao') alertarAdmins(`Comprovante de ${req.p.nome} no portal precisa de conferência.`).catch(() => {});
    res.json({ resultado: out.resultado, valor: out.valor, partes: out.partes, alertas: out.resultado === 'revisao' ? undefined : out.alertas, ...visao(get('people', req.p.id)) });
  }));

  r.get('/:token/termo/:id', titular, wrap((req, res) => {
    const m = daFamilia(req, req.params.id);
    res.type('text/plain').send(termoAutorizacao(m, { nome: req.query.nome, cpf: req.query.cpf, rg: req.query.rg, parentesco: req.query.parentesco, tel: req.query.tel, acompanhante: req.query.acompanhante }));
  }));

  /** Assinatura digital + documento do responsável, ou upload do termo assinado (gov.br / firma reconhecida). */
  r.post('/:token/autorizacao/:id', titular, upload.fields([{ name: 'doc_responsavel', maxCount: 1 }, { name: 'termo_assinado', maxCount: 1 }]), wrap((req, res) => {
    const menor = daFamilia(req, req.params.id);
    const b = req.body;
    if (!precisaAutorizacao(menor) && idadeDe(menor) >= 18) throw new Error('Esta pessoa é maior de idade');
    if (!b.responsavel_nome?.trim() || soDigitos(b.responsavel_cpf).length !== 11) throw new Error('Informe nome e CPF (11 dígitos) do responsável');
    if (b.aceite !== '1') throw new Error('É necessário aceitar o termo');
    const docResp = req.files?.doc_responsavel?.[0]?.filename;
    const termo = req.files?.termo_assinado?.[0]?.filename;
    let assinatura = null;
    if (b.assinatura?.startsWith('data:image/png;base64,') && b.assinatura.length < 600000) assinatura = salvarArquivo(Buffer.from(b.assinatura.split(',')[1], 'base64'), 'image/png', 'ass');
    if (!assinatura && !termo) throw new Error('Assine na tela ou envie o termo assinado');
    const exigeFirma = !!Number(setting('autorizacao_exigir_firma'));
    const anterior = autorizacaoDe(menor.id);
    // Assinatura desenhada + documento do responsável = válida para a organização; com "exigir firma" fica pendente p/ conferência humana.
    const auto = !exigeFirma && assinatura && (docResp || anterior?.responsavel_doc);
    save('authorizations', {
      id: anterior?.id, person_id: menor.id, responsavel_nome: b.responsavel_nome.trim(), responsavel_cpf: soDigitos(b.responsavel_cpf), responsavel_rg: b.responsavel_rg, parentesco: b.parentesco, responsavel_tel: normTel(b.responsavel_tel || req.p.whatsapp),
      responsavel_doc: docResp || anterior?.responsavel_doc, assinatura, documento: termo || null, modo: termo ? 'upload' : 'digital', acompanhado: b.acompanhante ? 1 : 0, acompanhante_nome: b.acompanhante || null,
      status: auto ? 'Autorizado' : 'Pendente', versao_termo: setting('termo_versao'), ip: req.ip, assinado_em: new Date().toISOString(), obs: auto ? 'Assinatura digital + documento do responsável' : 'Aguardando conferência da organização',
    });
    save('people', { id: menor.id, responsavel_nome: b.responsavel_nome.trim() });
    audit('portal', 'autorizacao', { menor: menor.id, ip: req.ip });
    reavaliarStatus(menor.id);
    if (!auto) alertarAdmins(`Autorização de ${menor.nome} aguardando conferência.`).catch(() => {});
    res.json(visao(get('people', req.p.id)));
  }));
  return r;
}
