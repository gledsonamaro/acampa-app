// Atendente do WhatsApp: menu, cadastro, comprovantes, documentos, autorização e dúvidas (IA).
import { all, one, get, save, run, now, setting, finance, normTel, audit, db } from './db.js';
import { send, registrarEntrada, pessoaPorTelefone, pessoasPorTelefone, salvarArquivo } from './whatsapp.js';
import { claude, textOf, extractFromFile, claudeEnabled } from './claude.js';
import { processarComprovante } from './receipts.js';
import { marcarIniciou, salvarPessoa, dependentes, familia, pendencias, precisaAutorizacao, autorizacaoDe, reavaliarStatus, idadeDe } from './people.js';
import { similaridade } from './receipts.js';
import { cpfValido } from './publico.js';
import { tarefasPendentesDoTel, atualizarTarefa, marcarSubtarefa, responsavelPorTel } from './setores.js';
import { criarLista, parseItens } from './compras.js';
import { textoCardapio, publicado as cardapioPublicado } from './cardapio.js';
import { publicadas as infosPublicadas } from './infos.js';
import crypto from 'node:crypto';
import { telKey, soDigitos } from './db.js';

const URL_BASE = () => (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const reais = (v) => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const sem = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const estado = (tel) => { const r = one('SELECT * FROM bot_state WHERE telefone=?', tel); return r ? { estado: r.estado, dados: JSON.parse(r.dados || '{}'), updated_at: r.updated_at } : { estado: null, dados: {} }; };
const setEstado = (tel, e, dados = {}) => run('INSERT INTO bot_state(telefone,estado,dados,updated_at) VALUES(?,?,?,?) ON CONFLICT(telefone) DO UPDATE SET estado=excluded.estado,dados=excluded.dados,updated_at=excluded.updated_at', tel, e, JSON.stringify(dados), now());

export async function alertarAdmins(texto) {
  for (const t of String(setting('admin_telefones') || '').split(/[,;\s]+/).filter(Boolean)) {
    try { await send(t, '🔔 ' + texto); } catch (e) { audit('bot', 'falha_alerta', e.message); }
  }
}

const MENU = () => `Olá! Sou o assistente do *${setting('evento_nome')}* 🏕️
Responda com o número:

1️⃣ Fazer minha inscrição
2️⃣ Enviar comprovante de pagamento
3️⃣ Ver minha situação / quanto falta pagar
4️⃣ Inscrever filho(a) ou bebê
5️⃣ Autorização de menor
6️⃣ Falar com a organização
7️⃣ Informações do evento (chegada, o que levar, regras…)
8️⃣ Cardápio

Também pode mandar direto a *foto do comprovante* ou do *RG* que eu leio e confiro. 📸`;

export function linkPortal(p, secao = '') { return `${URL_BASE()}/p/${p.token}${secao ? '#' + secao : ''}`; }

function resumoSituacao(p) {
  const fam = familia(p);
  const linhas = fam.map((x) => {
    const f = finance(x.id); const pend = pendencias(x).filter((q) => q.codigo !== 'pagamento');
    const st = x.isento ? '🎟️ isento' : f.quitado ? '✅ quitado' : `💰 falta ${reais(f.falta)}`;
    return `• *${x.nome}* — ${x.status} · ${st}${f.em_revisao ? ` (comprovante de ${reais(f.em_revisao)} em análise)` : ''}${pend.length ? `\n   ⚠️ Falta: ${pend.map((q) => q.texto).join(', ')}` : ''}`;
  });
  return `Sua situação:\n${linhas.join('\n')}\n\nAtualize seus dados/documentos: ${linkPortal(p)}`;
}

/** Quem é o "responsável financeiro" do número: o titular (sem responsavel_id). */
function titularDoTelefone(tel) {
  const ps = pessoasPorTelefone(tel);
  return ps.find((p) => !p.responsavel_id) || ps[0] || null;
}


const dmy = (d) => (d ? d.split('-').reverse().join('/') : '—');
const mascaraTel = (t) => (t ? '(**) *****-' + String(t).slice(-4) : '—');

function dadosParaConfirmar(p) {
  const f = finance(p.id);
  return `Encontrei seu cadastro! 🎉\n\n👤 *${p.nome}*\n🎂 Nascimento: ${dmy(p.nascimento)}\n📱 WhatsApp: ${mascaraTel(p.whatsapp)}\n🛏️ ${p.acomodacao || 'acomodação não informada'} · 🚗 ${p.transporte || 'transporte não informado'}\n📌 Status: *${p.status}*\n${p.isento ? '🎟️ Isento de pagamento' : f.quitado ? '✅ Pagamento em dia' : '💰 Falta pagar ' + reais(f.falta)}\n\nOs dados estão corretos?\n1️⃣ Sim, confirmar\n2️⃣ Preciso corrigir`;
}

/** Fluxo da inscrição: pergunta o CPF; se já existe cadastro, só confirma os dados; senão, cria. */
async function fluxoInscricao(tel, m, st, p) {
  const texto = String(m.texto || '').trim();
  const sn = sem(texto);

  if (st.estado === 'aguardando_cpf') {
    const cpf = soDigitos(texto);
    if (!cpfValido(cpf)) return send(tel, 'Esse CPF não parece válido 🤔. Envie só os 11 números do seu CPF.');
    const achado = one(`SELECT * FROM people WHERE cpf=? AND deleted=0 ORDER BY responsavel_id IS NOT NULL LIMIT 1`, cpf);
    if (!achado) { setEstado(tel, 'aguardando_nome', { cpf }); return send(tel, 'Não encontrei inscrição com esse CPF. Vamos fazer a sua agora! Qual é o seu *nome completo*?'); }
    if (achado.whatsapp && telKey(achado.whatsapp) === telKey(tel)) { setEstado(tel, 'confirmando', { id: achado.id }); return send(tel, dadosParaConfirmar(achado), { person_id: achado.id }); }
    if (!achado.whatsapp) { setEstado(tel, 'confirmando', { id: achado.id, vincular: true }); return send(tel, dadosParaConfirmar(achado) + '\n\n(vamos vincular este número ao seu cadastro)', { person_id: achado.id }); }
    // número diferente do cadastrado: confirma por código enviado ao WhatsApp que está no cadastro
    const cod = String(crypto.randomInt(100000, 1000000));
    setEstado(tel, 'aguardando_codigo', { id: achado.id, hash: crypto.createHash('sha256').update(cod + achado.id).digest('hex'), tentativas: 0, expira: now() + 10 * 60e3 });
    await send(achado.whatsapp, `Alguém pediu para acessar sua inscrição no ${setting('evento_nome')}. Código: *${cod}*. Se não foi você, ignore.`, { person_id: achado.id }).catch(() => {});
    return send(tel, `Achei uma inscrição com esse CPF 👍. Por segurança, enviei um código de 6 dígitos para o WhatsApp cadastrado (${mascaraTel(achado.whatsapp)}). Digite o código aqui.`);
  }

  if (st.estado === 'aguardando_codigo') {
    const d = st.dados;
    if (now() > d.expira || d.tentativas >= 5) { setEstado(tel, null); return send(tel, 'Código expirado. Envie "1" para começar de novo.'); }
    if (crypto.createHash('sha256').update(sn.replace(/\D/g, '') + d.id).digest('hex') !== d.hash) { setEstado(tel, 'aguardando_codigo', { ...d, tentativas: d.tentativas + 1 }); return send(tel, 'Código incorreto. Tente de novo.'); }
    setEstado(tel, 'confirmando', { id: d.id, vincular: false, trocarTel: true });
    return send(tel, dadosParaConfirmar(get('people', d.id)), { person_id: d.id });
  }

  if (st.estado === 'confirmando') {
    const alvo = get('people', st.dados.id);
    if (/^(1|sim|s|correto|confirmo|ok)$/.test(sn)) {
      const upd = { id: alvo.id, confirmado_em: new Date().toISOString() };
      if (st.dados.vincular) upd.whatsapp = tel;
      save('people', upd); marcarIniciou(alvo.id); setEstado(tel, null);
      const pend = pendencias(get('people', alvo.id));
      return send(tel, `Confirmado, ${alvo.nome.split(' ')[0]}! ✅${st.dados.vincular ? ' Seu número foi vinculado.' : ''}${pend.length ? `\n\nAinda falta:\n${pend.map((x) => '• ' + x.texto).join('\n')}\n\nEnvie aqui a foto do comprovante/documento ou use:\n${linkPortal(alvo)}` : '\n\nTudo certo com a sua inscrição! 🎉'}`, { person_id: alvo.id });
    }
    if (/^(2|nao|corrigir|errado)$/.test(sn)) { setEstado(tel, null); return send(tel, `Sem problema! Corrija seus dados neste link:\n${linkPortal(alvo)}`, { person_id: alvo.id }); }
    return send(tel, 'Responda *1* para confirmar ou *2* para corrigir.');
  }
  return null;
}

export async function receberMensagem(m) {
  // m: {telefone, nome, tipo, texto, buf?, mime?, wa_id}
  const tel = normTel(m.telefone);
  let arquivo = null;
  if (m.buf) arquivo = salvarArquivo(m.buf, m.mime, 'in');
  registrarEntrada({ telefone: tel, tipo: m.tipo, corpo: m.texto, midia: arquivo, wa_id: m.wa_id });
  try { await decidir(tel, m, arquivo); }
  catch (e) {
    audit('bot', 'erro', e.stack || e.message);
    await send(tel, 'Tive um problema ao processar sua mensagem 😕. A organização já foi avisada e vai te responder.').catch(() => {});
    await alertarAdmins(`Erro no bot com ${tel}: ${e.message}`);
  }
}

async function decidir(tel, m, arquivo) {
  const st = estado(tel);
  if (st.estado === 'humano' && now() - st.updated_at < 12 * 3600e3) return; // atendimento humano em andamento
  const p = titularDoTelefone(tel);
  const texto = sem(m.texto);

  if (m.buf) return tratarMidia(tel, m, arquivo, p, st);

  // Responsável de setor manda "Lista de compras: ..." → vira lista na aba Compras, com link de reembolso
  const lc = String(m.texto || '').match(/^\s*(lista\s+de\s+compras?|compras?)\s*[:\-–]?\s*([\s\S]*)$/i);
  if (lc) {
    const setor = responsavelPorTel(tel);
    if (setor) {
      const itens = parseItens(lc[2]);
      if (!itens.length) return send(tel, 'Para enviar a lista de compras, escreva assim:\n*Lista de compras*\n2 kg arroz\n3 óleo\nsal\n(um item por linha)');
      const l = criarLista({ setor_id: setor.id, titulo: `Compras — ${setor.nome}`, itens, origem: 'whatsapp', autor: setor.responsavel_nome || tel });
      await alertarAdmins(`🛒 ${setor.responsavel_nome || tel} (${setor.nome}) enviou uma lista de compras com ${itens.length} itens. Veja na aba Compras.`);
      return send(tel, `🛒 Lista de compras do setor *${setor.nome}* recebida (${itens.length} itens). A organização vai analisar.\n\nQuem comprar do próprio bolso envia a nota para reembolso neste link:\n${URL_BASE()}/reembolso/${l.token}`);
    }
  }
  if (texto === '8' || /^(cardapio|menu do evento|comida)$/.test(texto)) {
    const t = cardapioPublicado() ? textoCardapio() : null;
    return send(tel, t || 'O cardápio ainda não foi divulgado. Em breve a organização publica por aqui! 🍽️', { person_id: p?.id });
  }

  // Responsáveis de setor: FEITO 12 / ANDAMENTO 12 / TAREFAS
  const cmd = texto.match(/^(feito|feita|conclu[ií]d[oa]|pronto|andamento|iniciei|tarefas?|pendencias|pendências)\s*#?(\d+)?(?:\.(\d+))?\s*$/);
  if (cmd) {
    const resp = tarefasPendentesDoTel(tel);
    if (resp) {
      const verbo = /^(andamento|iniciei)/.test(cmd[1]) ? 'em_andamento' : /^(tarefa|pend)/.test(cmd[1]) ? 'lista' : 'feita';
      if (verbo === 'lista') return send(tel, resp.tarefas.length ? `📋 Suas tarefas pendentes:\n${resp.tarefas.map((t) => `• #${t.numero} ${t.titulo} (${t.setor})${t.status === 'em_andamento' ? ' 🔧' : ''}${t.subtarefas.length ? ` [${t.subtarefas.filter((x) => x.feita).length}/${t.subtarefas.length}]` : ''}${t.prazo ? ' ⏰ ' + t.prazo : ''}`).join('\n')}\n\nResponda FEITO <número> ao concluir.` : 'Você não tem tarefas pendentes 🎉');
      let alvo = cmd[2] ? resp.tarefas.find((t) => t.numero === Number(cmd[2])) : (resp.tarefas.length === 1 ? resp.tarefas[0] : null);
      if (alvo && cmd[3] && verbo === 'feita') { // FEITO 12.2 → só a subtarefa
        const sb = alvo.subtarefas.find((x) => x.numero === Number(cmd[3]));
        if (!sb) return send(tel, `Não encontrei a subtarefa ${alvo.numero}.${cmd[3]}.`);
        const r2 = marcarSubtarefa(sb.id, true, resp.setores[0].responsavel_nome || tel);
        if (r2.tarefa.status === 'feita') await alertarAdmins(`✅ Tarefa #${alvo.numero} "${alvo.titulo}" (${alvo.setor}) concluída (todas as subtarefas).`);
        const falta = r2.subtarefas.filter((x) => !x.feita).length;
        return send(tel, `✅ ${alvo.numero}.${sb.numero} concluída: ${sb.titulo}\n${falta ? `Faltam ${falta} subtarefa(s).` : `Todas concluídas — tarefa #${alvo.numero} finalizada! 🎉`}`);
      }
      if (!alvo) return send(tel, resp.tarefas.length ? `Qual tarefa? Responda assim: *${verbo === 'feita' ? 'FEITO' : 'ANDAMENTO'} ${resp.tarefas[0].numero}*\n${resp.tarefas.map((t) => `• #${t.numero} ${t.titulo}`).join('\n')}` : 'Você não tem tarefas pendentes 🎉');
      atualizarTarefa(alvo.id, verbo, resp.setores[0].responsavel_nome || tel);
      if (verbo === 'feita') await alertarAdmins(`✅ Tarefa #${alvo.numero} "${alvo.titulo}" (${alvo.setor}) concluída por ${resp.setores[0].responsavel_nome || tel}.`);
      return send(tel, verbo === 'feita' ? `✅ Tarefa #${alvo.numero} marcada como concluída. Obrigado!` : `🔧 Tarefa #${alvo.numero} em andamento. Quando terminar, responda FEITO ${alvo.numero}.`);
    }
  }

  if (st.estado === 'lendo_info') {
    const lista = infosPublicadas(); const n = Number(texto);
    if (/^(menu|0)$/.test(texto)) setEstado(tel, null);
    else if (n >= 1 && n <= lista.length) { const i = lista[n - 1]; await send(tel, `*${i.titulo}*\n\n${i.corpo}\n\n(Responda outro número para ver mais, ou *menu*)`, { imagem: i.imagem || undefined, person_id: p?.id }); return; }
    else if (texto) { /* texto livre: sai do modo de leitura e segue o fluxo normal */ setEstado(tel, null); }
  }
  if (['aguardando_cpf', 'aguardando_codigo', 'confirmando'].includes(st.estado)) { if (/^(menu|0)$/.test(texto)) setEstado(tel, null); else return fluxoInscricao(tel, m, st, p); }

  if (st.estado === 'aguardando_nome') {
    const nome = String(m.texto || '').trim();
    if (nome.split(/\s+/).length < 2) return send(tel, 'Por favor, envie seu *nome completo* (nome e sobrenome).');
    const novo = salvarPessoa({ nome, whatsapp: tel, cpf: st.dados?.cpf, origem: 'whatsapp' }); // só deu o nome: continua em Pré-cadastro até confirmar/enviar dados
    setEstado(tel, null);
    return send(tel, `Prazer, ${nome.split(' ')[0]}! 🙌 Complete sua inscrição neste link (dados, RG e dependentes):\n${linkPortal(novo)}\n\nDepois é só mandar aqui a foto do comprovante do Pix que eu confiro. 😉`, { person_id: novo.id });
  }

  if (/^(menu|oi|ola|ajuda|0|bom dia|boa tarde|boa noite|inicio)\b/.test(texto) || !texto) return send(tel, MENU());

  if (texto === '1' || /inscri/.test(texto) && texto.length < 30) {
    if (p && !p.confirmado_em) { setEstado(tel, 'confirmando', { id: p.id }); return send(tel, dadosParaConfirmar(p), { person_id: p.id }); }
    if (p) return send(tel, `Você já tem cadastro 👍\n${resumoSituacao(p)}`, { person_id: p.id });
    setEstado(tel, 'aguardando_cpf'); return send(tel, 'Vamos lá! 😊 Para começar, digite o seu *CPF* (só números). Se você já estiver inscrito, eu só confirmo seus dados.');
  }
  if (texto === '2' || /^comprovante/.test(texto)) {
    if (!p) { setEstado(tel, 'aguardando_cpf'); return send(tel, 'Antes do comprovante preciso localizar o seu cadastro. Digite o seu *CPF* (só números).'); }
    setEstado(tel, 'aguardando_comprovante', { motivo: 'Inscrição' });
    const f = finance(p.id);
    return send(tel, `Pode enviar a *foto ou PDF do comprovante* 📎\n${setting('pix_chave') ? `Pix: *${setting('pix_chave')}* (${setting('pix_nome')})\n` : ''}${f.devido ? `Faltam ${reais(f.falta)} no seu cadastro.` : ''}\nSe for pagamento da *cantina*, escreva "cantina" antes.`);
  }
  if (/cantina/.test(texto) && texto.length < 40) {
    if (!p) return send(tel, 'Não encontrei seu cadastro. Envie "1" para se inscrever.');
    setEstado(tel, 'aguardando_comprovante', { motivo: 'Cantina' });
    return send(tel, 'Certo! Envie o comprovante do crédito da *cantina* 🍔');
  }
  if (texto === '3' || /situacao|saldo|quanto falta|status/.test(texto)) {
    if (!p) return send(tel, 'Não encontrei cadastro neste número. Envie "1" para se inscrever.');
    return send(tel, resumoSituacao(p), { person_id: p.id });
  }
  if (texto === '4' || /filho|filha|crian|bebe/.test(texto) && texto.length < 40) {
    if (!p) { setEstado(tel, 'aguardando_cpf'); return send(tel, 'Primeiro o seu cadastro. Digite o seu *CPF* (só números).'); }
    return send(tel, `Cadastre seus filhos e bebês aqui (nome, nascimento, certidão, alergias):\n${linkPortal(p, 'dependentes')}`, { person_id: p.id });
  }
  if (texto === '5' || /autoriza/.test(texto)) {
    if (!p) return send(tel, 'Não encontrei seu cadastro. Envie "1" para se inscrever.');
    const menores = familia(p).filter(precisaAutorizacao).filter((x) => autorizacaoDe(x.id)?.status !== 'Autorizado');
    if (!menores.length) return send(tel, 'Não há autorizações pendentes no seu cadastro ✅');
    return send(tel, `Autorização pendente para: ${menores.map((x) => x.nome).join(', ')}.\nAssine digitalmente (ou envie o termo assinado) aqui:\n${linkPortal(p, 'autorizacao')}\n\nNa lei brasileira (ECA arts. 83–85) a autorização é do pai/mãe/responsável; anexe também a foto do documento dele(a).`);
  }
  if (texto === '7' || /^(info|informa[cç][oõ]es?|informativo)$/.test(texto)) {
    const lista = infosPublicadas();
    if (!lista.length) return send(tel, 'Ainda não há informações publicadas. Em breve a organização publica por aqui! 🙏');
    setEstado(tel, 'lendo_info');
    return send(tel, `ℹ️ *Informações do ${setting('evento_nome')}*\nResponda com o número:\n\n${lista.map((i, k) => `${k + 1}️⃣ ${i.titulo}`).join('\n')}`, { person_id: p?.id });
  }
  if (texto === '6' || /atendente|humano|pessoa|organiza/.test(texto) && texto.length < 40) {
    setEstado(tel, 'humano');
    await alertarAdmins(`${p?.nome || tel} pediu atendimento humano no WhatsApp.`);
    return send(tel, 'Certo! Já avisei a organização, alguém vai te responder por aqui 🙏');
  }

  // Dúvida livre → IA (se online), com contexto do evento e da pessoa
  if (claudeEnabled()) {
    try {
      const ctx = `Evento: ${setting('evento_nome')} (${setting('evento_inicio')} a ${setting('evento_fim')}) ${setting('evento_local')}.\nInformações oficiais (use SOMENTE isto):\n${setting('faq')}\n${infosPublicadas().map((i) => `## ${i.titulo}\n${i.corpo}`).join('\n\n')}\nValores: adulto ${reais(setting('preco_adulto'))}, adolescente ${reais(setting('preco_adolescente'))}, criança ${reais(setting('preco_crianca'))}, bebê ${reais(setting('preco_bebe'))}.\nPix: ${setting('pix_chave')} (${setting('pix_nome')}).\n${p ? 'Situação da pessoa:\n' + resumoSituacao(p) : 'Pessoa ainda sem cadastro.'}`;
      const r = await claude({ system: `Você é o atendente do WhatsApp de um acampamento. Responda em português, curto (máx. 5 linhas), cordial. Use só as informações fornecidas; se não souber, diga que vai chamar a organização. Nunca confirme pagamentos nem prometa isenções.\n${ctx}`, messages: [{ role: 'user', content: m.texto }], maxTokens: 400 });
      return send(tel, textOf(r) + '\n\n(Digite *menu* para ver as opções)', { person_id: p?.id });
    } catch { /* cai no menu */ }
  }
  return send(tel, MENU());
}

const INSTR_CLASSIFICA = `Classifique o documento e extraia dados. JSON:
{"tipo":"comprovante_pagamento"|"documento_identidade"|"certidao_nascimento"|"autorizacao_assinada"|"foto_pessoa"|"outro",
 "nome":string|null,"cpf":string|null,"rg":string|null,"nascimento":"YYYY-MM-DD"|null,
 "nome_menor":string|null,"assinatura_presente":boolean|null,"legivel":boolean}`;

async function tratarMidia(tel, m, arquivo, p, st) {
  const mime = m.mime || 'image/jpeg';
  let tipo = null, info = {};
  if (st.estado === 'aguardando_comprovante') tipo = 'comprovante_pagamento';
  else if (claudeEnabled()) {
    try { info = await extractFromFile(m.buf, mime, INSTR_CLASSIFICA); tipo = info.tipo; } catch { /* manual */ }
  }
  if (!tipo) { // sem IA: se o contato tem cadastro assume comprovante pendente de revisão manual
    if (!p) return send(tel, 'Recebi o arquivo 📎. Para continuar preciso do seu cadastro: envie "1".');
    tipo = 'comprovante_pagamento';
  }

  if (tipo === 'comprovante_pagamento') {
    if (!p) { setEstado(tel, 'aguardando_nome'); return send(tel, 'Recebi o comprovante 📎, mas não achei cadastro neste número. Qual é o seu *nome completo*? (depois reenvie o comprovante)'); }
    const motivo = st.dados?.motivo || 'Inscrição';
    marcarIniciou(p.id);
    const r = await processarComprovante({ buf: m.buf, mime, pagador: p, canal: 'whatsapp-ia', motivo });
    if (st.estado === 'aguardando_comprovante') setEstado(tel, null);
    if (r.resultado === 'duplicado') return send(tel, 'Esse comprovante já foi recebido antes ✅. Se achar que há erro, digite 6 para falar com a organização.');
    if (r.resultado === 'baixa') {
      const linhas = r.partes.map((x) => `• ${x.nome}: ${reais(x.valor)}${x.falta > 0 ? ` (ainda faltam ${reais(x.falta)})` : ' ✅ quitado'}`).join('\n');
      const pend = pendencias(get('people', p.id)).filter((q) => q.codigo !== 'pagamento');
      return send(tel, r.cantina ? `✅ Crédito de cantina de ${reais(r.valor)} confirmado!` : `✅ Pagamento de *${reais(r.valor)}* confirmado!\n${linhas}${pend.length ? `\n\nAinda falta: ${pend.map((q) => q.texto).join(', ')}.\nEnvie aqui mesmo a foto ou use ${linkPortal(p)}` : '\n\nTudo certo com sua inscrição! 🎉'}`, { person_id: p.id });
    }
    if (r.resultado === 'revisao') {
      await alertarAdmins(`Comprovante de ${p.nome} (${r.valor != null ? reais(r.valor) : 'valor?'}) precisa de conferência: ${(r.alertas || []).join('; ')}. Abra o painel → Pagamentos.`);
      return send(tel, 'Recebi seu comprovante 🙏. Preciso que a organização confira — te aviso por aqui assim que for confirmado!', { person_id: p.id });
    }
    return send(tel, 'Não consegui identificar um comprovante nessa imagem 🤔. Pode enviar outra foto, mais nítida e inteira?');
  }

  if (tipo === 'documento_identidade' || tipo === 'certidao_nascimento') return anexarDocumento(tel, m, arquivo, p, info);
  if (tipo === 'autorizacao_assinada') return anexarAutorizacao(tel, arquivo, p, info);
  if (tipo === 'foto_pessoa') {
    if (p && !p.foto_rosto) { save('people', { id: p.id, foto_rosto: arquivo }); return send(tel, 'Foto do rosto recebida ✅', { person_id: p.id }); }
  }
  await alertarAdmins(`Arquivo sem classificação de ${p?.nome || tel}. Veja em WhatsApp → conversas.`);
  return send(tel, 'Recebi o arquivo 📎. A organização vai analisar e te retorna se precisar de algo.');
}

async function anexarDocumento(tel, m, arquivo, p, info) {
  if (!p) return send(tel, 'Recebi o documento 📎. Para vincular preciso do seu cadastro: envie "1".');
  const fam = familia(p);
  // descobre de quem é o documento pelo nome lido
  let dono = null, melhor = 0;
  for (const x of fam) { const s = similaridade(info.nome, x.nome); if (s > melhor) { melhor = s; dono = x; } }
  if (!dono || melhor < 0.6) {
    const semRg = fam.filter((x) => !x.foto_rg);
    dono = semRg.length === 1 ? semRg[0] : (info.nome ? null : p);
  }
  if (!dono) {
    await alertarAdmins(`Documento de "${info.nome || '?'}" enviado por ${p.nome} sem correspondência no cadastro.`);
    return send(tel, `Recebi o documento${info.nome ? ' de ' + info.nome : ''}, mas não consegui ligar a ninguém do seu cadastro. A organização vai conferir 🙏`);
  }
  const campos = { id: dono.id, foto_rg: arquivo };
  if (dono.foto_rg) campos.foto_rg_verso = arquivo, delete campos.foto_rg; // segunda foto = verso
  if (!dono.cpf && info.cpf) campos.cpf = String(info.cpf).replace(/\D/g, '');
  if (!dono.rg_numero && info.rg) campos.rg_numero = info.rg;
  if (!dono.nascimento && info.nascimento) campos.nascimento = info.nascimento;
  save('people', campos);
  const atual = reavaliarStatus(dono.id);
  const pend = pendencias(get('people', dono.id)).filter((q) => q.codigo !== 'pagamento');
  return send(tel, `Documento de *${dono.nome}* recebido ✅${pend.length ? `\nAinda falta: ${pend.map((q) => q.texto).join(', ')}.` : ''}`, { person_id: dono.id });
}

async function anexarAutorizacao(tel, arquivo, p, info) {
  if (!p) return send(tel, 'Recebi o termo 📎. Preciso do cadastro do responsável: envie "1".');
  const menores = familia(p).filter(precisaAutorizacao);
  let alvo = null, melhor = 0;
  for (const x of menores) { const s = similaridade(info.nome_menor, x.nome); if (s > melhor) { melhor = s; alvo = x; } }
  if (!alvo || melhor < 0.6) alvo = menores.length === 1 ? menores[0] : null;
  if (!alvo) {
    await alertarAdmins(`Termo de autorização enviado por ${p.nome} sem menor identificado (${info.nome_menor || '?'}).`);
    return send(tel, 'Recebi o termo 📎, mas não identifiquei de qual menor é. A organização vai vincular e te avisa.');
  }
  const a = autorizacaoDe(alvo.id);
  // Termo enviado por foto fica "Pendente" até conferência humana: assinatura/firma não é verificável pela IA.
  save('authorizations', { id: a?.id, person_id: alvo.id, documento: arquivo, modo: 'upload', responsavel_nome: a?.responsavel_nome || p.nome, status: 'Pendente', assinado_em: new Date().toISOString(), obs: info.assinatura_presente === false ? 'IA: assinatura não identificada' : 'Recebido por WhatsApp — conferir assinatura' });
  await alertarAdmins(`Termo de autorização de ${alvo.nome} recebido via WhatsApp (de ${p.nome}). Conferir em Menores.`);
  return send(tel, `Termo de *${alvo.nome}* recebido 📄. A organização vai conferir a assinatura e confirmar por aqui.`, { person_id: alvo.id });
}

/** Avisa o pagador quando o admin aprova/rejeita um comprovante em revisão. */
export async function notificarRevisao(pagamento, aprovado, motivo = '') {
  const p = get('people', pagamento.person_id);
  if (!p?.whatsapp) return;
  const f = finance(p.id);
  const msg = aprovado
    ? `✅ Seu pagamento foi confirmado! ${f.devido ? (f.quitado ? 'Inscrição quitada 🎉' : `Ainda faltam ${reais(f.falta)}.`) : ''}`
    : `⚠️ Não conseguimos confirmar o comprovante enviado${motivo ? ': ' + motivo : ''}. Pode reenviar ou falar com a organização (digite 6).`;
  await send(p.whatsapp, msg, { person_id: p.id }).catch(() => {});
}
