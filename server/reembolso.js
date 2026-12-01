// Página pública de reembolso: quem comprou algo para um setor envia a nota/comprovante por um link.
import express from 'express';
import fs from 'node:fs';
import { one, get, save, sha256, audit, normTel, soDigitos, setting, now, all } from './db.js';
import { upload, lerArquivo } from './api.js';
import { extractFromFile, claudeEnabled } from './claude.js';
import { itensDe, INSTRUCAO_NOTA } from './compras.js';
import { alertarAdmins } from './bot.js';
import { salvarArquivo } from './whatsapp.js';

const hits = new Map();
const limitar = (req, res, next) => { const h = (hits.get(req.ip) || []).filter((t) => now() - t < 60000); h.push(now()); hits.set(req.ip, h); h.length > 20 ? res.status(429).json({ erro: 'Muitas tentativas, aguarde um minuto' }) : next(); };

export function reembolsoRouter() {
  const r = express.Router();
  r.use(limitar);
  const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch((e) => res.status(e.status || 400).json({ erro: e.message }));
  const lista = (req, res, next) => { const l = one('SELECT * FROM listas_compra WHERE token=? AND deleted=0', req.params.token); if (!l) return res.status(404).json({ erro: 'Link inválido' }); req.l = l; next(); };

  r.get('/:token', lista, (req, res) => {
    const s = req.l.setor_id ? get('setores', req.l.setor_id) : null;
    res.json({ titulo: req.l.titulo, setor: s?.nome || null, evento: setting('evento_nome'), status: req.l.status, itens: itensDe(req.l.id).map((i) => ({ item: i.item, quantidade: i.quantidade, comprado: !!i.comprado })), fechada: req.l.status === 'fechada' });
  });

  r.post('/:token', lista, upload.single('arquivo'), wrap(async (req, res) => {
    if (req.l.status === 'fechada') throw new Error('Esta lista já foi encerrada. Fale com a organização.');
    const b = req.body;
    if (!b.nome?.trim()) throw new Error('Informe seu nome');
    if (soDigitos(b.whatsapp).length < 10) throw new Error('Informe seu WhatsApp com DDD');
    if (!b.pix?.trim()) throw new Error('Informe a chave Pix para receber o reembolso');
    if (!req.file) throw new Error('Anexe a foto/PDF da nota ou do comprovante');
    const buf = lerArquivo(req.file); const hash = sha256(buf);
    if (one(`SELECT id FROM reembolsos WHERE comprovante_hash=? AND deleted=0 AND status!='recusado'`, hash)) { fs.rmSync(req.file.path, { force: true }); throw new Error('Este comprovante já foi enviado.'); }
    let ext = null;
    if (claudeEnabled()) { try { ext = await extractFromFile(buf, req.file.mimetype, INSTRUCAO_NOTA); } catch { /* segue sem leitura automática */ } }
    let valor = Number(String(b.valor || '').replace(',', '.'));
    if (!(valor > 0)) valor = Number(ext?.valor) || 0;
    if (!(valor > 0)) throw new Error('Não consegui identificar o valor. Digite o valor total da nota.');
    const aviso = ext && ext.valor && Math.abs(Number(ext.valor) - valor) > 0.01 ? `Valor informado (R$ ${valor.toFixed(2)}) difere do lido na nota (R$ ${Number(ext.valor).toFixed(2)})` : null;
    const id = save('reembolsos', { lista_id: req.l.id, nome: b.nome.trim(), whatsapp: normTel(b.whatsapp), pix: b.pix.trim(), valor, descricao: b.descricao?.trim() || null, comprovante: req.file.filename, comprovante_hash: hash, estabelecimento: ext?.estabelecimento || null, data: ext?.data || null, extraido: ext ? JSON.stringify(ext) : null, status: 'pendente', obs: aviso });
    audit('reembolso', 'novo', { id, valor });
    alertarAdmins(`💸 Reembolso de ${b.nome.trim()} — R$ ${valor.toFixed(2).replace('.', ',')} (${req.l.titulo}). Confira em Compras.`).catch(() => {});
    res.json({ ok: true, id, valor, lido: !!ext, aviso });
  }));
  return r;
}
