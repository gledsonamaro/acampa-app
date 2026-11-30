// Consulta pública por CPF: confirma, via código no WhatsApp cadastrado, se a pessoa já tem inscrição ativa.
// O código evita que qualquer um descubra quem está inscrito só digitando CPFs.
import express from 'express';
import crypto from 'node:crypto';
import { db, one, run, now, soDigitos, setting, finance, audit } from './db.js';
import { send } from './whatsapp.js';
import { pendencias } from './people.js';

db.exec(`CREATE TABLE IF NOT EXISTS otp (cpf TEXT PRIMARY KEY, hash TEXT, expira INTEGER, tentativas INTEGER DEFAULT 0, criado INTEGER);
CREATE TABLE IF NOT EXISTS tentativas (chave TEXT, ts INTEGER);`);

export function cpfValido(c) {
  c = soDigitos(c);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
const h = (cpf, cod) => crypto.createHash('sha256').update(`${cpf}:${cod}:${process.env.ADMIN_PASSWORD || ''}`).digest('hex');
function limite(chave, max, janelaMs) {
  run('DELETE FROM tentativas WHERE ts<?', now() - 3600e3);
  const n = one('SELECT COUNT(*) n FROM tentativas WHERE chave=? AND ts>?', chave, now() - janelaMs).n;
  if (n >= max) return false;
  run('INSERT INTO tentativas(chave,ts) VALUES(?,?)', chave, now()); return true;
}

export function publicoRouter() {
  const r = express.Router();
  r.use(express.json({ limit: '10kb' }));

  r.post('/consulta', async (req, res) => {
    const cpf = soDigitos(req.body.cpf);
    if (!cpfValido(cpf)) return res.status(400).json({ erro: 'CPF inválido. Confira os 11 números.' });
    if (!limite('ip:' + req.ip, 10, 3600e3) || !limite('cpf:' + cpf, 3, 3600e3)) return res.status(429).json({ erro: 'Muitas tentativas. Aguarde um pouco e tente de novo.' });
    const p = one(`SELECT * FROM people WHERE cpf=? AND deleted=0 AND whatsapp IS NOT NULL ORDER BY responsavel_id IS NOT NULL LIMIT 1`, cpf);
    if (p) {
      const cod = String(crypto.randomInt(100000, 1000000));
      run('INSERT INTO otp(cpf,hash,expira,tentativas,criado) VALUES(?,?,?,0,?) ON CONFLICT(cpf) DO UPDATE SET hash=excluded.hash,expira=excluded.expira,tentativas=0,criado=excluded.criado', cpf, h(cpf, cod), now() + 10 * 60e3, now());
      try { await send(p.whatsapp, `Seu código para consultar a inscrição no ${setting('evento_nome')}: *${cod}*\nVale por 10 minutos. Se não foi você, ignore.`, { person_id: p.id }); }
      catch (e) { audit('publico', 'falha_envio_codigo', e.message); }
    }
    // Resposta idêntica com ou sem cadastro (não revela quem está inscrito).
    res.json({ ok: true, mensagem: 'Se este CPF tiver cadastro, enviamos um código de 6 dígitos para o WhatsApp cadastrado. Digite-o abaixo.' });
  });

  r.post('/verificar', (req, res) => {
    const cpf = soDigitos(req.body.cpf), cod = String(req.body.codigo || '').replace(/\D/g, '');
    const o = one('SELECT * FROM otp WHERE cpf=?', cpf);
    if (!o || o.expira < now() || o.tentativas >= 5) return res.status(400).json({ erro: 'Código inválido ou expirado. Peça um novo.' });
    run('UPDATE otp SET tentativas=tentativas+1 WHERE cpf=?', cpf);
    const ok = cod.length === 6 && crypto.timingSafeEqual(Buffer.from(h(cpf, cod)), Buffer.from(o.hash));
    if (!ok) return res.status(400).json({ erro: 'Código incorreto.' });
    run('DELETE FROM otp WHERE cpf=?', cpf);
    const p = one(`SELECT * FROM people WHERE cpf=? AND deleted=0 ORDER BY responsavel_id IS NOT NULL LIMIT 1`, cpf);
    const f = finance(p.id);
    const ativo = !['Cancelado', 'Bloqueado', 'Lista de espera'].includes(p.status);
    res.json({ ativo, nome: p.nome.split(' ')[0], status: p.status, falta: f.falta, isento: f.isento, pendencias: pendencias(p).map((x) => x.texto), portal: `/p/${p.token}` });
  });
  return r;
}
