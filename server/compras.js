// Lista de compras dos setores + reembolsos (pessoas que pagaram do próprio bolso enviam o comprovante por um link).
import crypto from 'node:crypto';
import { all, one, get, save, tx, now, audit, normTel } from './db.js';

export const novoToken = () => crypto.randomBytes(9).toString('base64url');

/** "Lista de compras:\n2 kg arroz\n- feijão\n3x detergente, esponja" → [{item, quantidade}] */
export function parseItens(texto) {
  const partes = String(texto || '').split(/\r?\n|;|,(?=\s*\S)/).map((l) => l.replace(/^\s*(?:[-–•*·]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  const out = [];
  for (const l of partes) {
    let m = l.match(/^(\d+(?:[.,]\d+)?\s*(?:x|kg|g|l|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|dz|duzias?|latas?|pcts?)?)\s+(?:de\s+)?(.+)$/i);
    if (m) { out.push({ quantidade: m[1].trim(), item: m[2].trim() }); continue; }
    m = l.match(/^(.+?)\s*[-–:]\s*(\d+(?:[.,]\d+)?\s*(?:x|kg|g|l|ml|un|und|unid|unidades?|pct|pacotes?|cx|caixas?|dz|latas?)?)$/i);
    out.push(m ? { item: m[1].trim(), quantidade: m[2].trim() } : { item: l, quantidade: null });
  }
  return out.filter((x) => x.item && x.item.length <= 120).slice(0, 200);
}

export function criarLista({ setor_id, titulo, itens, texto, origem = 'painel', autor }) {
  const lista = itens?.length ? itens : parseItens(texto);
  if (!lista.length) throw new Error('A lista está vazia');
  const st = setor_id ? get('setores', setor_id) : null;
  return tx(() => {
    const id = save('listas_compra', { setor_id: setor_id || null, titulo: titulo?.trim() || `Compras${st ? ' — ' + st.nome : ''}`, token: novoToken(), status: origem === 'painel' ? 'aprovada' : 'pendente', origem, autor });
    lista.forEach((i, k) => save('itens_compra', { lista_id: id, item: i.item, quantidade: i.quantidade || null, ordem: k }));
    return get('listas_compra', id);
  });
}
export const itensDe = (lid) => all('SELECT * FROM itens_compra WHERE lista_id=? AND deleted=0 ORDER BY ordem', lid);
export const reembolsosDe = (lid) => all('SELECT * FROM reembolsos WHERE lista_id=? AND deleted=0 ORDER BY created_at DESC', lid);

export function listasComTotais() {
  return all('SELECT l.*, s.nome setor, s.responsavel_nome FROM listas_compra l LEFT JOIN setores s ON s.id=l.setor_id WHERE l.deleted=0 ORDER BY l.created_at DESC').map((l) => {
    const itens = itensDe(l.id), rs = reembolsosDe(l.id).filter((r) => r.status !== 'recusado');
    return { ...l, itens, reembolsos: reembolsosDe(l.id), total_reembolso: rs.reduce((a, r) => a + (r.valor || 0), 0), pago: rs.filter((r) => r.status === 'pago').reduce((a, r) => a + (r.valor || 0), 0) };
  });
}

const INSTR = `Leia a nota fiscal/cupom/comprovante de compra. Responda JSON: {"eh_comprovante": boolean, "valor": number|null, "data": "YYYY-MM-DD"|null, "estabelecimento": string|null, "legivel": boolean}`;
export { INSTR as INSTRUCAO_NOTA };

export function statusReembolso(id, status, obs, quem) {
  if (!['pendente', 'aprovado', 'pago', 'recusado'].includes(status)) throw new Error('Status inválido');
  const r = get('reembolsos', id); if (!r) throw new Error('Reembolso não encontrado');
  save('reembolsos', { id, status, obs: obs ?? r.obs }); audit(quem, 'reembolso_' + status, { id, valor: r.valor });
  return get('reembolsos', id);
}
