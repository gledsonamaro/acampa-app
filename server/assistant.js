// Assistente de IA do painel: consulta o banco local por "ferramentas" (somente leitura) e redige avisos.
// Sem internet/chave: cai num modo local com buscas determinísticas.
import { all, one, get, finance, setting, allSettings } from './db.js';
import { claude, claudeEnabled, textOf } from './claude.js';
import { pendencias, familia, precisaAutorizacao, autorizacaoDe, idadeDe } from './people.js';
import { selecionar } from './notices.js';

const sem = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ativos = () => all(`SELECT * FROM people WHERE deleted=0 AND status NOT IN ('Cancelado')`);
const brief = (p) => { const f = finance(p.id); return { id: p.id, nome: p.nome, idade: idadeDe(p), tipo: p.tipo, status: p.status, whatsapp: p.whatsapp, acomodacao: p.acomodacao, transporte: p.transporte, falta: f.falta, isento: f.isento, pendencias: pendencias(p).map((x) => x.texto) }; };

export function buscar(q, lim = 15) {
  const t = sem(q);
  return all('SELECT * FROM people WHERE deleted=0').filter((p) => sem(p.nome).includes(t) || (p.whatsapp || '').includes(t.replace(/\D/g, '') || '§') || (p.cpf || '').includes(t.replace(/\D/g, '') || '§')).slice(0, lim);
}

export function resumoGeral() {
  const ps = ativos();
  const por = (fn) => ps.reduce((a, p) => { const k = fn(p) || '—'; a[k] = (a[k] || 0) + 1; return a; }, {});
  let esperado = 0, recebido = 0, quitados = 0, pendentes = 0, isentos = 0;
  for (const p of ps) { const f = finance(p.id); esperado += f.devido; recebido += f.pago; if (f.isento) isentos++; else if (f.quitado) quitados++; else pendentes++; }
  const rev = one(`SELECT COUNT(*) n FROM payments WHERE status='em_revisao' AND deleted=0`).n;
  const dias = {};
  for (const p of ps) { try { for (const d of JSON.parse(p.dias || '[]')) { const k = d.split(' ')[0]; dias[k] = (dias[k] || 0) + 1; } } catch {} }
  return {
    inscritos: ps.length, por_status: por((p) => p.status), por_tipo: por((p) => p.tipo), por_sexo: por((p) => p.sexo), por_acomodacao: por((p) => p.acomodacao), por_transporte: por((p) => p.transporte),
    financeiro: { esperado, recebido, a_receber: Math.max(0, esperado - recebido), quitados, pendentes, isentos, comprovantes_em_revisao: rev }, presentes_por_dia: dias,
    menores_sem_autorizacao: ps.filter((p) => precisaAutorizacao(p) && autorizacaoDe(p.id)?.status !== 'Autorizado').length,
    sem_rg: ps.filter((p) => !p.foto_rg && p.tipo !== 'bebe').length,
  };
}

const TOOLS = [
  { name: 'buscar_pessoas', description: 'Busca pessoas por nome, telefone ou CPF.', input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] } },
  { name: 'situacao_pessoa', description: 'Situação completa (financeiro, documentos, família) de uma pessoa pelo id.', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'resumo_geral', description: 'Totais do evento: inscritos, financeiro, acomodação, transporte, pendências.', input_schema: { type: 'object', properties: {} } },
  { name: 'listar_pessoas', description: 'Lista pessoas filtradas. Filtros opcionais: status[], tipo[], acomodacao, transporte, sexo, dia, departamento, pendente_pagamento, sem_rg, menor_sem_autorizacao.', input_schema: { type: 'object', properties: { filtro: { type: 'object' }, limite: { type: 'number' } } } },
  { name: 'comprovantes_em_revisao', description: 'Pagamentos aguardando conferência humana, com alertas da IA.', input_schema: { type: 'object', properties: {} } },
  { name: 'rascunho_aviso', description: 'Prepara (NÃO envia) um aviso de WhatsApp para o painel exibir ao organizador. Use {nome} e {falta} como variáveis.', input_schema: { type: 'object', properties: { titulo: { type: 'string' }, corpo: { type: 'string' }, filtro: { type: 'object' } }, required: ['corpo'] } },
];

function executar(nome, input, ctx) {
  if (typeof input.filtro === 'string') { try { input = { ...input, filtro: JSON.parse(input.filtro) }; } catch { input = { ...input, filtro: {} }; } }
  switch (nome) {
    case 'buscar_pessoas': return buscar(input.consulta).map(brief);
    case 'situacao_pessoa': { const p = get('people', input.id); if (!p) return { erro: 'não encontrada' }; return { ...brief(p), financeiro: finance(p.id), familia: familia(p).map(brief), autorizacao: autorizacaoDe(p.id)?.status || null, medico: { medicamento: p.medicamento, alergias: p.alergias } }; }
    case 'resumo_geral': return resumoGeral();
    case 'listar_pessoas': { const ps = selecionar(input.filtro || {}); return { total: ps.length, pessoas: ps.slice(0, input.limite || 25).map(brief) }; }
    case 'comprovantes_em_revisao': return all(`SELECT p.id, p.valor, p.pago_por, p.alertas, p.data, pe.nome FROM payments p JOIN people pe ON pe.id=p.person_id WHERE p.status='em_revisao' AND p.deleted=0`);
    case 'rascunho_aviso': { const ps = selecionar(input.filtro || {}); ctx.rascunho = { titulo: input.titulo || '', corpo: input.corpo, filtro: input.filtro || {}, total: ps.length }; return { ok: true, destinatarios: ps.length }; }
    default: return { erro: 'ferramenta desconhecida' };
  }
}

function localFallback(texto) {
  const t = sem(texto);
  const r = resumoGeral();
  if (/resumo|geral|quantos|total/.test(t)) return `📊 (modo offline) ${r.inscritos} inscritos · recebido R$ ${r.financeiro.recebido.toFixed(2)} de R$ ${r.financeiro.esperado.toFixed(2)} · ${r.financeiro.pendentes} com pagamento pendente · ${r.financeiro.comprovantes_em_revisao} comprovantes em revisão · ${r.menores_sem_autorizacao} menores sem autorização.`;
  if (/falta|pendente|devendo|deve/.test(t)) { const l = selecionar({ pendente_pagamento: true }).slice(0, 20); return `💰 (modo offline) ${l.length}${l.length === 20 ? '+' : ''} com pagamento pendente:\n` + l.map((p) => `• ${p.nome} — R$ ${finance(p.id).falta.toFixed(2)}`).join('\n'); }
  if (/autoriza/.test(t)) { const l = selecionar({ menor_sem_autorizacao: true }); return `📄 (modo offline) ${l.length} menores sem autorização:\n` + l.slice(0, 30).map((p) => `• ${p.nome} (${idadeDe(p)} anos)`).join('\n'); }
  const achados = buscar(texto.replace(/^(buscar|procurar|quem é|situação de)\s*/i, ''));
  if (achados.length) return '🔎 (modo offline)\n' + achados.map((p) => { const b = brief(p); return `• ${b.nome} — ${b.status}, falta R$ ${b.falta.toFixed(2)}${b.pendencias.length ? ' · ' + b.pendencias.join(', ') : ''}`; }).join('\n');
  return 'Sem internet, só consigo: "resumo", "quem falta pagar", "autorizações pendentes" ou buscar por nome. Quando a conexão voltar, respondo qualquer pergunta com IA.';
}

export async function perguntar(historico) {
  const ultima = historico[historico.length - 1]?.content || '';
  if (!claudeEnabled()) return { texto: localFallback(ultima), offline: true };
  const ctx = {};
  const msgs = historico.map((m) => ({ role: m.role, content: m.content }));
  const system = `Você é o assistente de gestão do acampamento "${setting('evento_nome')}" (${setting('evento_inicio')} a ${setting('evento_fim')}), falando com a organização em português do Brasil. Use as ferramentas para responder com dados reais; nunca invente números. Seja direto e use listas curtas. Você NÃO envia mensagens nem altera pagamentos: para avisos, crie um rascunho com a ferramenta e diga ao organizador para revisar e enviar. Dados pessoais (CPF, saúde) só quando realmente necessário.`;
  try {
    for (let i = 0; i < 6; i++) {
      const r = await claude({ system, messages: msgs, tools: TOOLS, maxTokens: 1200 });
      const usos = (r.content || []).filter((b) => b.type === 'tool_use');
      if (!usos.length || r.stop_reason !== 'tool_use') return { texto: textOf(r), rascunho: ctx.rascunho };
      msgs.push({ role: 'assistant', content: r.content });
      msgs.push({ role: 'user', content: usos.map((u) => ({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(executar(u.name, u.input || {}, ctx)).slice(0, 12000) })) });
    }
    return { texto: 'Não consegui concluir a consulta. Tente reformular.' };
  } catch (e) {
    return { texto: localFallback(ultima) + `\n\n(IA indisponível agora: ${e.message.slice(0, 80)})`, offline: true };
  }
}
