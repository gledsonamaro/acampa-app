// Setores (áreas) do acampamento, seus responsáveis e as tarefas enviadas pelo WhatsApp.
import { all, one, get, save, tx, normTel, telKey, now, audit, softDelete } from './db.js';

export const SETORES_PADRAO = ['Limpeza', 'Cozinha', 'Servir durante as refeições', 'Infantil', 'Portaria / Check-in', 'Cantina', 'Transporte', 'Saúde / Enfermaria', 'Louvor / Música', 'Segurança'];
const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function semear() {
  if (one('SELECT COUNT(*) n FROM setores WHERE deleted=0').n) return 0;
  // setores padrão + departamentos citados nas inscrições
  const nomes = new Set(SETORES_PADRAO);
  for (const p of all(`SELECT departamento FROM people WHERE deleted=0 AND departamento IS NOT NULL`)) {
    const d = p.departamento.trim(); if (d && !/^n[aã]o\b/i.test(d) && d.length < 40) nomes.add(d.replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase()));
  }
  const vistos = new Set();
  let n = 0;
  for (const nome of nomes) { const k = sem(nome); if (vistos.has(k)) continue; vistos.add(k); save('setores', { nome }); n++; }
  return n;
}

export function voluntarios(setor) {
  const k = sem(setor.nome).split(/[\s/]+/).filter((x) => x.length > 3)[0] || sem(setor.nome);
  return all(`SELECT id,nome,whatsapp FROM people WHERE deleted=0 AND status NOT IN ('Cancelado','Bloqueado') AND (colaborar IS NOT NULL OR departamento IS NOT NULL)`)
    .filter((p) => { const t = sem(`${p.colaborar || ''} ${p.departamento || ''}`); return t.includes(k); });
}
export function voluntariosDe(setor) {
  const k = sem(setor.nome).split(/[\s/]+/).filter((x) => x.length > 3)[0] || sem(setor.nome);
  return all(`SELECT id,nome,whatsapp,colaborar,departamento FROM people WHERE deleted=0 AND status NOT IN ('Cancelado','Bloqueado')`)
    .filter((p) => sem(`${p.colaborar || ''} ${p.departamento || ''}`).includes(k));
}

export function telefoneDoSetor(s) {
  if (s.responsavel_id) { const p = get('people', s.responsavel_id); if (p?.whatsapp) return normTel(p.whatsapp); }
  return normTel(s.responsavel_tel) || '';
}
const norm = (n) => sem(n).replace(/\s+/g, ' ').trim();
/** Em quais OUTROS setores essa pessoa já aparece (como responsável ou time)? Compara por cadastro, WhatsApp ou nome. */
export function setoresDaPessoa({ person_id, nome, whatsapp }, exceto) {
  const out = []; const nk = norm(nome || ''); const tk = whatsapp ? telKey(whatsapp) : '';
  for (const st of all('SELECT * FROM setores WHERE deleted=0')) {
    if (st.id === exceto) continue;
    const refs = [{ person_id: st.responsavel_id, nome: st.responsavel_nome, whatsapp: telefoneDoSetor(st) }, ...all('SELECT * FROM setor_membros WHERE setor_id=? AND deleted=0', st.id)];
    if (refs.some((r) => (person_id && r.person_id === person_id) || (nk && r.nome && norm(r.nome) === nk) || (tk && r.whatsapp && telKey(r.whatsapp) === tk))) out.push(st.nome);
  }
  return out;
}
function exigirConfirmacao(pessoa, exceto, confirmar) {
  const onde = setoresDaPessoa(pessoa, exceto);
  if (onde.length && !confirmar) throw Object.assign(new Error(`${pessoa.nome} já está em: ${onde.join(', ')}. Adicionar também a este setor?`), { status: 409, extra: { conflito: true, setores: onde } });
}
export const membrosDe = (setorId) => all('SELECT * FROM setor_membros WHERE setor_id=? AND deleted=0 ORDER BY nome COLLATE NOCASE', setorId);
export function adicionarMembro({ setor_id, person_id, nome, whatsapp, confirmar }) {
  if (!get('setores', setor_id)) throw new Error('Setor não encontrado');
  let p = { person_id: person_id || null, nome: (nome || '').trim(), whatsapp: whatsapp ? normTel(whatsapp) : null };
  if (person_id) { const c = get('people', person_id); if (!c) throw new Error('Pessoa não encontrada'); p = { person_id, nome: c.nome, whatsapp: c.whatsapp }; }
  if (!p.nome) throw new Error('Informe o nome do membro');
  if (membrosDe(setor_id).some((m) => (p.person_id && m.person_id === p.person_id) || norm(m.nome) === norm(p.nome))) throw new Error('Esta pessoa já está no time deste setor');
  const s0 = get('setores', setor_id);
  if ((s0.responsavel_id && s0.responsavel_id === p.person_id) || (s0.responsavel_nome && norm(s0.responsavel_nome) === norm(p.nome))) throw new Error('Esta pessoa já é a responsável deste setor');
  exigirConfirmacao(p, setor_id, confirmar);
  return get('setor_membros', save('setor_membros', { setor_id, ...p }));
}
export const removerMembro = (id) => softDelete('setor_membros', id);

export function salvarSetor(d, { confirmar = false } = {}) {
  if (!d.nome?.trim()) throw new Error('Nome do setor é obrigatório');
  const r = { id: d.id, nome: d.nome.trim(), obs: d.obs ?? null, responsavel_id: d.responsavel_id || null, responsavel_nome: d.responsavel_nome || null, responsavel_tel: d.responsavel_tel ? normTel(d.responsavel_tel) : null };
  if (r.responsavel_id) { const p = get('people', r.responsavel_id); if (!p) throw new Error('Pessoa responsável não encontrada'); r.responsavel_nome = p.nome; r.responsavel_tel = p.whatsapp || r.responsavel_tel; }
  const atual = d.id ? get('setores', d.id) : null;
  const mudou = !atual || (r.responsavel_id || null) !== (atual.responsavel_id || null) || norm(r.responsavel_nome || '') !== norm(atual.responsavel_nome || '');
  if (mudou && (r.responsavel_nome || r.responsavel_id)) exigirConfirmacao({ person_id: r.responsavel_id, nome: r.responsavel_nome, whatsapp: r.responsavel_tel }, d.id, confirmar);
  const id = save('setores', r); return get('setores', id);
}

const prox = () => (one('SELECT COALESCE(MAX(numero),0)+1 n FROM tarefas').n);
const fmtPrazo = (p) => { if (!p) return ''; const [d, h] = String(p).split('T'); return d.split('-').reverse().join('/') + (h ? ' às ' + h.slice(0, 5) : ''); };
export const subtarefasDe = (tid) => all('SELECT * FROM subtarefas WHERE tarefa_id=? AND deleted=0 ORDER BY numero', tid);
export function textoTarefa(t, setor) {
  const subs = subtarefasDe(t.id);
  return `📋 *Tarefa #${t.numero} — ${setor.nome}*\n*${t.titulo}*${t.descricao ? '\n' + t.descricao : ''}${t.prazo ? `\n⏰ Prazo: ${fmtPrazo(t.prazo)}` : ''}${subs.length ? `\n\nSubtarefas:\n${subs.map((x) => `${x.feita ? '✅' : '▫️'} ${t.numero}.${x.numero} ${x.titulo}`).join('\n')}` : ''}\n\nResponda *FEITO ${t.numero}* quando concluir${subs.length ? ` (ou *FEITO ${t.numero}.1* para cada subtarefa)` : ''}, *ANDAMENTO ${t.numero}* se já começou, ou *TAREFAS* para ver suas pendências.`;
}
const telefonesDoTime = (setorId) => [...new Set(membrosDe(setorId).map((m) => (m.person_id ? get('people', m.person_id)?.whatsapp : null) || m.whatsapp).filter(Boolean).map(normTel))];

/** Cria a tarefa (com subtarefas) para cada setor; opcionalmente envia ao responsável e ao time pelo WhatsApp. */
export function enviarTarefa({ setor_ids, titulo, descricao, prazo, imagem, autor, subtarefas = [], enviar = true, incluir_time = false }) {
  if (!titulo?.trim()) throw new Error('Escreva o título da tarefa');
  if (!setor_ids?.length) throw new Error('Escolha ao menos um setor');
  const res = [];
  tx(() => {
    for (const sid of setor_ids) {
      const s = get('setores', sid); if (!s) continue;
      const tel = telefoneDoSetor(s);
      const t = { setor_id: sid, numero: prox(), titulo: titulo.trim(), descricao: descricao?.trim() || null, prazo: prazo || null, imagem: imagem || null, status: 'pendente', autor };
      const id = save('tarefas', t); t.id = id;
      (subtarefas || []).map((x) => String(x).trim()).filter(Boolean).forEach((x, i) => save('subtarefas', { tarefa_id: id, titulo: x, numero: i + 1 }));
      let enviadas = 0;
      if (enviar) {
        const destinos = [...new Set([tel, ...(incluir_time ? telefonesDoTime(sid) : [])].filter(Boolean))];
        for (const d of destinos) { save('notice_deliveries', { notice_id: 'tarefa:' + id, person_id: d === tel ? s.responsavel_id || null : null, telefone: d, corpo: textoTarefa(t, s), imagem: imagem || null, status: 'pendente' }); enviadas++; }
        if (enviadas) save('tarefas', { id, enviada_em: now() });
      }
      res.push({ setor: s.nome, numero: t.numero, enviada: enviadas > 0, mensagens: enviadas, motivo: enviar && !enviadas ? 'setor sem responsável com WhatsApp' : null });
    }
  });
  audit(autor, 'tarefa', res);
  return res;
}

/** Quem responde por tarefas neste telefone: responsáveis e membros do time. */
export const tarefasPendentesDoTel = (tel) => {
  const k = telKey(tel);
  const ss = all('SELECT * FROM setores WHERE deleted=0').filter((s) => telKey(telefoneDoSetor(s)) === k
    || membrosDe(s.id).some((m) => telKey((m.person_id ? get('people', m.person_id)?.whatsapp : null) || m.whatsapp || '') === k));
  if (!ss.length) return null;
  return { setores: ss, tarefas: ss.flatMap((s) => all(`SELECT * FROM tarefas WHERE setor_id=? AND deleted=0 AND status!='feita' ORDER BY numero`, s.id).map((t) => ({ ...t, setor: s.nome, subtarefas: subtarefasDe(t.id) }))) };
};
export const responsavelPorTel = (tel) => { const k = telKey(tel); return all('SELECT * FROM setores WHERE deleted=0').find((s) => telKey(telefoneDoSetor(s)) === k) || null; };

export function atualizarTarefa(id, status, por) {
  const t = get('tarefas', id); if (!t) throw new Error('Tarefa não encontrada');
  if (!['pendente', 'em_andamento', 'feita'].includes(status)) throw new Error('Status inválido');
  save('tarefas', { id, status, concluida_em: status === 'feita' ? now() : null, concluida_por: status === 'feita' ? por : null });
  if (status === 'feita') for (const sb of subtarefasDe(id).filter((x) => !x.feita)) save('subtarefas', { id: sb.id, feita: 1, feita_em: now(), feita_por: por });
  return get('tarefas', id);
}
/** Marca/desmarca uma subtarefa e recalcula a tarefa: tudo feito → concluída; algo feito → em andamento. */
export function marcarSubtarefa(id, feita, por) {
  const sb = get('subtarefas', id); if (!sb) throw new Error('Subtarefa não encontrada');
  save('subtarefas', { id, feita: feita ? 1 : 0, feita_em: feita ? now() : null, feita_por: feita ? por : null });
  const subs = subtarefasDe(sb.tarefa_id); const t = get('tarefas', sb.tarefa_id);
  const todas = subs.every((x) => x.feita), alguma = subs.some((x) => x.feita);
  const novo = todas ? 'feita' : alguma ? 'em_andamento' : 'pendente';
  if (novo !== t.status) save('tarefas', { id: t.id, status: novo, concluida_em: novo === 'feita' ? now() : null, concluida_por: novo === 'feita' ? por : null });
  return { tarefa: get('tarefas', t.id), subtarefas: subs.map((x) => get('subtarefas', x.id)) };
}
export function adicionarSubtarefa(tarefa_id, titulo) {
  if (!get('tarefas', tarefa_id)) throw new Error('Tarefa não encontrada'); if (!titulo?.trim()) throw new Error('Escreva a subtarefa');
  const n = one('SELECT COALESCE(MAX(numero),0)+1 n FROM subtarefas WHERE tarefa_id=?', tarefa_id).n;
  const t = get('tarefas', tarefa_id); if (t.status === 'feita') save('tarefas', { id: tarefa_id, status: 'em_andamento', concluida_em: null });
  return get('subtarefas', save('subtarefas', { tarefa_id, titulo: titulo.trim(), numero: n }));
}
