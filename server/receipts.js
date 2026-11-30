// Leitura de comprovantes (Pix/TED) por IA + validações + baixa automática.
import { all, one, get, save, uid, sha256, setting, finance, softDelete, tx, audit, now } from './db.js';
import { extractFromFile, claudeEnabled } from './claude.js';
import { salvarArquivo } from './whatsapp.js';
import { familia, reavaliarStatus } from './people.js';

const INSTRUCAO = `Analise a imagem/PDF. Diga se é um COMPROVANTE de pagamento/transferência (Pix, TED, DOC, cartão). Responda JSON:
{
 "eh_comprovante": boolean,
 "tipo_documento": "comprovante_pagamento" | "agendamento" | "extrato" | "outro",
 "pagamento_concluido": boolean|null,   // false se for agendamento, pendente, erro ou "em processamento"
 "valor": number|null,                  // em reais, ex.: 210.5
 "data": "YYYY-MM-DD"|null,
 "hora": "HH:MM"|null,
 "forma": "Pix"|"TED"|"Cartão"|"Dinheiro"|"Outro"|null,
 "pagador_nome": string|null,
 "destinatario_nome": string|null,
 "destinatario_chave": string|null,     // chave Pix/CPF/CNPJ/conta como aparece (pode estar mascarada)
 "id_transacao": string|null,           // ID/E2E/autenticação/código do comprovante
 "banco": string|null,
 "legibilidade": number,                // 0 a 1: quão legível e consistente está a imagem
 "suspeita_edicao": boolean,            // fontes/alinhamentos inconsistentes, recortes, valores sobrepostos
 "observacao": string|null
}`;

const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
export function similaridade(a, b) {
  const A = new Set(sem(a).split(' ').filter((x) => x.length > 2)), B = new Set(sem(b).split(' ').filter((x) => x.length > 2));
  if (!A.size || !B.size) return 0;
  let c = 0; for (const t of A) if (B.has(t)) c++;
  return c / Math.min(A.size, B.size);
}
const dig = (s) => String(s || '').replace(/\D/g, '');

/** Divide o valor entre o pagador e seus dependentes (quem deve mais antigo primeiro). */
export function distribuir(valor, pagador) {
  const fam = familia(pagador);
  const ordem = [pagador, ...fam.filter((x) => x.id !== pagador.id)];
  let resto = Math.round(valor * 100) / 100;
  const out = [];
  let devidoTotal = 0;
  for (const p of ordem) {
    const f = finance(p.id);
    devidoTotal += f.falta;
    if (resto <= 0 || f.falta <= 0) continue;
    const v = Math.min(f.falta, resto);
    out.push({ person: p, valor: Math.round(v * 100) / 100 });
    resto = Math.round((resto - v) * 100) / 100;
  }
  return { partes: out, sobra: resto, devidoTotal };
}

function validar(x, h) {
  const alertas = [];
  if (!x.eh_comprovante || x.tipo_documento !== 'comprovante_pagamento') alertas.push('Não parece um comprovante de pagamento');
  if (x.pagamento_concluido === false) alertas.push('Pagamento não concluído (agendado/pendente)');
  if (!(x.valor > 0)) alertas.push('Valor não identificado');
  if (x.suspeita_edicao) alertas.push('Possível edição na imagem');
  if ((x.legibilidade ?? 0) < 0.6) alertas.push('Imagem pouco legível');
  if (!x.id_transacao) alertas.push('Sem ID da transação');

  // data
  if (x.data) {
    const d = new Date(x.data + 'T12:00:00');
    const dias = (Date.now() - d.getTime()) / 86400000;
    if (dias < -1) alertas.push('Data no futuro');
    if (dias > Number(setting('comprovante_max_dias'))) alertas.push(`Data muito antiga (${Math.round(dias)} dias)`);
  } else alertas.push('Data não identificada');

  // destinatário
  const nomeOk = setting('pix_nome') && similaridade(x.destinatario_nome, setting('pix_nome')) >= 0.6;
  const chave = dig(setting('pix_chave'));
  const chaveEx = dig(x.destinatario_chave);
  const chaveOk = !!chave && chaveEx.length >= 4 && (chave.includes(chaveEx) || chaveEx.includes(chave) || chave.slice(-chaveEx.length) === chaveEx);
  const chaveTexto = setting('pix_chave') && String(x.destinatario_chave || '').toLowerCase() === String(setting('pix_chave')).toLowerCase();
  if (!setting('pix_nome') && !setting('pix_chave')) alertas.push('Conta de destino não configurada');
  else if (!(nomeOk || chaveOk || chaveTexto)) alertas.push('Destinatário diferente da conta do evento');

  // duplicidade
  if (h.duplicadoHash) alertas.push('Mesma imagem já enviada');
  if (x.id_transacao) {
    const d = one(`SELECT person_id FROM payments WHERE txid=? AND deleted=0 AND status!='rejeitado'`, String(x.id_transacao));
    if (d) alertas.push('ID da transação já registrado');
  }
  return alertas;
}

/**
 * Processa um comprovante recebido.
 * @returns {Promise<{resultado:'baixa'|'revisao'|'duplicado'|'nao_comprovante', ...}>}
 */
export async function processarComprovante({ buf, mime, pagador, canal = 'whatsapp-ia', motivo = 'Inscrição' }) {
  const hash = sha256(buf);
  const dup = one(`SELECT * FROM payments WHERE comprovante_hash=? AND deleted=0 AND status!='rejeitado'`, hash);
  if (dup) return { resultado: 'duplicado', pagamento: dup };

  const arquivo = salvarArquivo(buf, mime, 'comp');
  let x = null, erroIA = null;
  if (claudeEnabled()) {
    try { x = await extractFromFile(buf, mime, INSTRUCAO); } catch (e) { erroIA = e.message; }
  } else erroIA = 'IA indisponível (offline)';

  if (!x) { // sem IA: guarda para conferência manual — nada se perde
    const id = save('payments', { person_id: pagador.id, group_id: uid(), valor: 0, motivo, forma: 'Pix', pago_por: pagador.nome, comprovante: arquivo, comprovante_hash: hash, origem: canal, status: 'em_revisao', alertas: JSON.stringify([`IA indisponível: ${erroIA}. Conferir manualmente`]), confianca: 0, data: new Date().toISOString().slice(0, 10) });
    return { resultado: 'revisao', pagamento: get('payments', id), alertas: ['IA indisponível'] };
  }

  if (!x.eh_comprovante) {
    return { resultado: 'nao_comprovante', extraido: x, arquivo };
  }

  const alertas = validar(x, { duplicadoHash: false });
  const valor = Number(x.valor) || 0;
  const { partes, sobra, devidoTotal } = distribuir(valor, pagador);
  if (motivo === 'Inscrição') {
    if (devidoTotal <= 0) alertas.push('Nada a pagar neste cadastro (já quitado/isento)');
    else if (sobra > 0.009) alertas.push(`Valor maior que o devido (sobra R$ ${sobra.toFixed(2)})`);
  }
  if (valor > Number(setting('auto_baixa_valor_maximo'))) alertas.push('Valor acima do limite de baixa automática');

  const confianca = Math.max(0, Math.min(1, (x.legibilidade ?? 0.5) * (alertas.length ? 0.7 : 1)));
  const auto = Number(setting('auto_baixa')) === 1 && !alertas.length && confianca >= Number(setting('auto_baixa_confianca_minima'));

  const base = {
    group_id: uid(), data: x.data || new Date().toISOString().slice(0, 10), forma: x.forma || 'Pix', motivo,
    pago_por: x.pagador_nome || pagador.nome, comprovante: arquivo, comprovante_hash: hash,
    txid: x.id_transacao ? String(x.id_transacao) : null, origem: canal, confianca, alertas: JSON.stringify(alertas), extraido: JSON.stringify(x),
  };

  if (auto && motivo === 'Inscrição') {
    const ids = tx(() => partes.map((pt) => save('payments', { ...base, person_id: pt.person.id, valor: pt.valor, status: 'confirmado', obs: 'baixa automática por IA' })));
    audit('ia', 'baixa_automatica', { valor, pessoas: partes.map((p) => p.person.id), txid: base.txid });
    partes.forEach((pt) => reavaliarStatus(pt.person.id));
    return { resultado: 'baixa', valor, partes: partes.map((p) => ({ nome: p.person.nome, valor: p.valor, falta: finance(p.person.id).falta })), ids, extraido: x };
  }
  if (auto && motivo === 'Cantina') {
    const id = save('payments', { ...base, person_id: pagador.id, valor, status: 'confirmado', obs: 'crédito de cantina (IA)' });
    return { resultado: 'baixa', valor, partes: [{ nome: pagador.nome, valor, falta: 0 }], ids: [id], extraido: x, cantina: true };
  }
  const id = save('payments', { ...base, person_id: pagador.id, valor, status: 'em_revisao' });
  return { resultado: 'revisao', valor, alertas, pagamento: get('payments', id), extraido: x };
}

/** Aprova um pagamento em revisão: redistribui entre a família e marca como confirmado. */
export function aprovarRevisao(paymentId, { personId, valor, quem = 'admin' } = {}) {
  const pg = get('payments', paymentId);
  if (!pg || pg.status !== 'em_revisao') throw new Error('Pagamento não está em revisão');
  const alvo = get('people', personId || pg.person_id);
  const v = Number(valor ?? pg.valor);
  if (!(v > 0)) throw new Error('Informe o valor do comprovante');
  const ids = tx(() => {
    softDelete('payments', pg.id);
    if (pg.motivo !== 'Inscrição') return [save('payments', { ...pg, id: undefined, person_id: alvo.id, valor: v, status: 'confirmado', obs: `aprovado por ${quem}` })];
    const { partes, sobra } = distribuir(v, alvo);
    const out = partes.map((pt) => save('payments', { ...pg, id: undefined, person_id: pt.person.id, valor: pt.valor, status: 'confirmado', obs: `aprovado por ${quem}` }));
    if (sobra > 0.009) out.push(save('payments', { ...pg, id: undefined, person_id: alvo.id, valor: sobra, motivo: 'Doação', status: 'confirmado', obs: `excedente aprovado por ${quem}` }));
    return out;
  });
  audit(quem, 'aprovar_pagamento', { paymentId, v });
  ids.forEach((id) => { const p = get('payments', id); if (p) reavaliarStatus(p.person_id); });
  return ids;
}

export function rejeitarRevisao(paymentId, motivo = '', quem = 'admin') {
  save('payments', { id: paymentId, status: 'rejeitado', obs: `rejeitado por ${quem}: ${motivo}` });
  audit(quem, 'rejeitar_pagamento', { paymentId, motivo });
}
