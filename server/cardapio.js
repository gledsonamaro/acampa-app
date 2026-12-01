// Cardápio por dia e refeição; publicado no portal e no WhatsApp quando liberado.
import { all, get, save, one, setting } from './db.js';

export const REFEICOES = ['Café da manhã', 'Almoço', 'Lanche da tarde', 'Jantar', 'Ceia'];
export function diasDoEvento() {
  const out = []; const ini = setting('evento_inicio'), fim = setting('evento_fim'); if (!ini || !fim) return out;
  for (let d = new Date(ini + 'T12:00:00'); d <= new Date(fim + 'T12:00:00') && out.length < 21; d.setDate(d.getDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}
export const nomeDia = (iso) => { const n = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']; const d = new Date(iso + 'T12:00:00'); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} (${n[d.getDay()]})`; };
export function salvarRefeicao({ dia, refeicao, descricao, observacao }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || '') || !REFEICOES.includes(refeicao)) throw new Error('Dia ou refeição inválidos');
  const atual = one('SELECT id FROM cardapio WHERE dia=? AND refeicao=? AND deleted=0', dia, refeicao);
  if (!String(descricao || '').trim() && !String(observacao || '').trim()) { if (atual) save('cardapio', { id: atual.id, deleted: 1 }); return null; }
  return get('cardapio', save('cardapio', { id: atual?.id, dia, refeicao, descricao: String(descricao || '').trim(), observacao: String(observacao || '').trim() || null }));
}
export const todos = () => all('SELECT * FROM cardapio WHERE deleted=0 ORDER BY dia, refeicao');
export const publicado = () => Number(setting('cardapio_publicado')) === 1;
/** Estrutura por dia para exibir (só o que tem conteúdo). */
export function porDia() {
  const m = todos(); const dias = [...new Set(m.map((x) => x.dia))].sort();
  return dias.map((d) => ({ dia: d, titulo: nomeDia(d), refeicoes: REFEICOES.map((r) => m.find((x) => x.dia === d && x.refeicao === r)).filter(Boolean).map((x) => ({ refeicao: x.refeicao, descricao: x.descricao, observacao: x.observacao })) }));
}
export const textoCardapio = () => { const l = porDia(); return l.length ? `🍽️ *Cardápio*\n\n${l.map((d) => `*${d.titulo}*\n${d.refeicoes.map((r) => `• ${r.refeicao}: ${r.descricao}${r.observacao ? ` (${r.observacao})` : ''}`).join('\n')}`).join('\n\n')}` : null; };
