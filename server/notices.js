// Central de avisos: envio em massa/segmentado/individual pelo WhatsApp com imagem opcional.
import { all, get, save, one, tx, now, normTel, soDigitos, db } from './db.js';
import { send, provider } from './whatsapp.js';
import { setting } from './db.js';
import { idadeDe, ehMenor, precisaAutorizacao, autorizacaoDe, pendencias } from './people.js';
import { finance } from './db.js';

/** Filtros: status, tipo, acomodacao, transporte, sexo, dia, departamento, pendente_pagamento, sem_rg, menor_sem_autorizacao */
export function selecionar(filtro = {}) {
  let ps = all('SELECT * FROM people WHERE deleted=0');
  const f = filtro;
  if (f.status?.length) ps = ps.filter((p) => f.status.includes(p.status));
  else ps = ps.filter((p) => !['Cancelado', 'Bloqueado'].includes(p.status));
  if (f.tipo?.length) ps = ps.filter((p) => f.tipo.includes(p.tipo));
  if (f.acomodacao) ps = ps.filter((p) => p.acomodacao === f.acomodacao);
  if (f.transporte) ps = ps.filter((p) => (p.transporte || '').includes(f.transporte));
  if (f.sexo) ps = ps.filter((p) => p.sexo === f.sexo);
  if (f.dia) ps = ps.filter((p) => (p.dias || '').includes(f.dia));
  if (f.departamento) ps = ps.filter((p) => (p.departamento || '').toLowerCase().includes(f.departamento.toLowerCase()) || (p.colaborar || '').toLowerCase().includes(f.departamento.toLowerCase()));
  if (f.pendente_pagamento) ps = ps.filter((p) => { const x = finance(p.id); return x && !x.quitado; });
  if (f.sem_rg) ps = ps.filter((p) => !p.foto_rg);
  if (f.menor_sem_autorizacao) ps = ps.filter((p) => precisaAutorizacao(p) && autorizacaoDe(p.id)?.status !== 'Autorizado');
  if (f.ids?.length) ps = ps.filter((p) => f.ids.includes(p.id));
  return ps;
}

/** Quem recebe: menores/bebês sem telefone próprio recebem no WhatsApp do responsável (1 mensagem por telefone). */
export function destinatarios(ps) {
  const porTel = new Map();
  for (const p of ps) {
    let tel = p.whatsapp;
    if (!tel && p.responsavel_id) tel = get('people', p.responsavel_id)?.whatsapp;
    tel = normTel(tel);
    const chave = tel || 'sem:' + p.id;
    if (!porTel.has(chave)) porTel.set(chave, { tel, pessoas: [] });
    porTel.get(chave).pessoas.push(p);
  }
  return [...porTel.values()];
}

const personalizar = (txt, p) => txt.replaceAll('{nome}', p.nome.split(' ')[0]).replaceAll('{nome_completo}', p.nome)
  .replaceAll('{falta}', () => 'R$ ' + (finance(p.id)?.falta ?? 0).toFixed(2).replace('.', ','));

export function criarAviso({ titulo, corpo, imagem, filtro, person_id, enviar_whatsapp = 1, fixado = 0, autor }) {
  const ps = person_id ? [get('people', person_id)].filter(Boolean) : selecionar(filtro || {});
  const dest = destinatarios(ps);
  const id = tx(() => {
    const nid = save('notices', { titulo, corpo, imagem: imagem || null, alvo: person_id ? 'pessoa' : (filtro && Object.keys(filtro).length ? 'filtro' : 'todos'), filtro: filtro || {}, person_id: person_id || null, enviar_whatsapp: enviar_whatsapp ? 1 : 0, fixado: fixado ? 1 : 0, total: dest.length, autor });
    if (enviar_whatsapp) for (const d of dest) {
      const p = d.pessoas[0];
      const nomes = d.pessoas.length > 1 ? d.pessoas.map((x) => x.nome.split(' ')[0]).join(', ') : null;
      let msg = personalizar(corpo, p);
      if (nomes && !corpo.includes('{')) msg = `(${nomes})\n` + msg;
      save('notice_deliveries', { notice_id: nid, person_id: p.id, telefone: d.tel || null, corpo: (titulo ? `*${titulo}*\n` : '') + msg, imagem: imagem || null, status: d.tel ? 'pendente' : 'sem_whatsapp' });
    }
    return nid;
  });
  return { id, total: dest.length, sem_whatsapp: dest.filter((d) => !d.tel).length };
}

let rodando = false;
/** Despacha a fila de pendentes. Chamado após criar aviso e periodicamente (retoma quando a internet volta). */
export async function despachar({ limite = 200, pausaMs } = {}) {
  const cautela = provider() === 'evolution'; // WhatsApp não oficial: ritmo humano e limite diário
  const espera = () => (pausaMs !== undefined ? pausaMs : cautela ? 4000 + Math.random() * 5000 : 1200);
  if (rodando) return { ocupado: true };
  rodando = true;
  let ok = 0, falhas = 0;
  try {
    let restante = limite;
    if (cautela) { const hoje = new Date(); hoje.setHours(0, 0, 0, 0); const feitos = one(`SELECT COUNT(*) n FROM notice_deliveries WHERE status='enviado' AND updated_at>=?`, hoje.getTime()).n; restante = Math.min(limite, Math.max(0, Number(setting('wa_limite_diario')) - feitos)); }
    const fila = all(`SELECT * FROM notice_deliveries WHERE status='pendente' AND deleted=0 ORDER BY created_at LIMIT ?`, restante);
    for (const d of fila) {
      try {
        await send(d.telefone, d.corpo, { imagem: d.imagem, person_id: d.person_id });
        save('notice_deliveries', { id: d.id, status: 'enviado', erro: null }); ok++;
      } catch (e) {
        const rede = /fetch failed|ENOTFOUND|ETIMEDOUT|ECONN|timeout|aborted/i.test(e.message);
        save('notice_deliveries', { id: d.id, status: rede ? 'pendente' : 'falhou', erro: e.message.slice(0, 300) }); falhas++;
        if (rede) break; // sem internet: para e tenta depois
      }
      const w = espera(); if (w) await new Promise((r) => setTimeout(r, w)); // evita bloqueio por rajada
    }
    for (const n of all(`SELECT id FROM notices WHERE deleted=0 AND enviar_whatsapp=1`)) {
      const c = one(`SELECT COUNT(*) t, SUM(status='enviado') e FROM notice_deliveries WHERE notice_id=? AND deleted=0`, n.id);
      save('notices', { id: n.id, enviados: c.e || 0 });
    }
  } finally { rodando = false; }
  return { ok, falhas };
}
