// Setores (áreas) do acampamento, seus responsáveis e as tarefas enviadas pelo WhatsApp.
import { all, one, get, save, tx, normTel, telKey, now, audit } from './db.js';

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
export function salvarSetor(d) {
  if (!d.nome?.trim()) throw new Error('Nome do setor é obrigatório');
  const r = { id: d.id, nome: d.nome.trim(), obs: d.obs ?? null, responsavel_id: d.responsavel_id || null, responsavel_nome: d.responsavel_nome || null, responsavel_tel: d.responsavel_tel ? normTel(d.responsavel_tel) : null };
  if (r.responsavel_id) { const p = get('people', r.responsavel_id); if (!p) throw new Error('Pessoa responsável não encontrada'); r.responsavel_nome = p.nome; r.responsavel_tel = p.whatsapp || r.responsavel_tel; }
  const id = save('setores', r); return get('setores', id);
}

const prox = () => (one('SELECT COALESCE(MAX(numero),0)+1 n FROM tarefas').n);
const fmtPrazo = (p) => { if (!p) return ''; const [d, h] = String(p).split('T'); return d.split('-').reverse().join('/') + (h ? ' às ' + h.slice(0, 5) : ''); };
export function textoTarefa(t, setor) {
  return `📋 *Tarefa #${t.numero} — ${setor.nome}*\n*${t.titulo}*${t.descricao ? '\n' + t.descricao : ''}${t.prazo ? `\n⏰ Prazo: ${fmtPrazo(t.prazo)}` : ''}\n\nResponda *FEITO ${t.numero}* quando concluir, *ANDAMENTO ${t.numero}* se já começou, ou *TAREFAS* para ver suas pendências.`;
}

/** Cria a tarefa para cada setor e enfileira a mensagem no WhatsApp do responsável. */
export function enviarTarefa({ setor_ids, titulo, descricao, prazo, imagem, autor }) {
  if (!titulo?.trim()) throw new Error('Escreva o título da tarefa');
  if (!setor_ids?.length) throw new Error('Escolha ao menos um setor');
  const res = [];
  tx(() => {
    for (const sid of setor_ids) {
      const s = get('setores', sid); if (!s) continue;
      const tel = telefoneDoSetor(s);
      const t = { setor_id: sid, numero: prox(), titulo: titulo.trim(), descricao: descricao?.trim() || null, prazo: prazo || null, imagem: imagem || null, status: 'pendente', autor };
      const id = save('tarefas', t); t.id = id;
      if (tel) { save('notice_deliveries', { notice_id: 'tarefa:' + id, person_id: s.responsavel_id || null, telefone: tel, corpo: textoTarefa(t, s), imagem: imagem || null, status: 'pendente' }); save('tarefas', { id, enviada_em: now() }); }
      res.push({ setor: s.nome, numero: t.numero, enviada: !!tel, motivo: tel ? null : 'setor sem responsável com WhatsApp' });
    }
  });
  audit(autor, 'tarefa', res);
  return res;
}

export const tarefasPendentesDoTel = (tel) => {
  const k = telKey(tel);
  const ss = all('SELECT * FROM setores WHERE deleted=0').filter((s) => telKey(telefoneDoSetor(s)) === k);
  if (!ss.length) return null;
  return { setores: ss, tarefas: ss.flatMap((s) => all(`SELECT * FROM tarefas WHERE setor_id=? AND deleted=0 AND status!='feita' ORDER BY numero`, s.id).map((t) => ({ ...t, setor: s.nome }))) };
};

export function atualizarTarefa(id, status, por) {
  const t = get('tarefas', id); if (!t) throw new Error('Tarefa não encontrada');
  if (!['pendente', 'em_andamento', 'feita'].includes(status)) throw new Error('Status inválido');
  save('tarefas', { id, status, concluida_em: status === 'feita' ? now() : null, concluida_por: status === 'feita' ? por : null });
  return get('tarefas', id);
}
