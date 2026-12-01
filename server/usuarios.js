// Editores: o administrador libera um e-mail, gera um link único (uso único, 7 dias) e a pessoa define a própria senha.
import crypto from 'node:crypto';
import { all, one, get, save, run, now, audit, normTel } from './db.js';

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const scrypt = (senha, salt) => crypto.scryptSync(senha, salt, 64).toString('hex');
export const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim());
const norm = (e) => String(e || '').trim().toLowerCase();

function novoConvite(id) {
  const token = crypto.randomBytes(24).toString('base64url');
  save('usuarios', { id, convite_hash: hashToken(token), convite_expira: now() + 7 * 864e5, status: 'convidado' });
  return token;
}
export function convidar({ email, nome, whatsapp, por }) {
  email = norm(email);
  if (!emailValido(email)) throw new Error('E-mail inválido');
  const ex = one('SELECT * FROM usuarios WHERE email=?', email);
  if (ex && ex.status === 'ativo') throw new Error('Este e-mail já é de um editor ativo');
  const id = save('usuarios', { id: ex?.id, email, nome: nome?.trim() || ex?.nome || null, whatsapp: whatsapp ? normTel(whatsapp) : ex?.whatsapp || null, papel: 'editor', convidado_por: por });
  const token = novoConvite(id); audit(por, 'convidar_editor', { email });
  return { id, email, token };
}
export const novoLink = (id, por) => { const u = get2(id); if (u.status === 'ativo') throw new Error('Este editor já está ativo'); audit(por, 'novo_link_editor', { id }); return { id, email: u.email, token: novoConvite(id) }; };
const get2 = (id) => { const u = one('SELECT * FROM usuarios WHERE id=?', id); if (!u) throw new Error('Usuário não encontrado'); return u; };
export const listar = () => all('SELECT id,email,nome,whatsapp,papel,status,convite_expira,ultimo_login,created_at FROM usuarios ORDER BY created_at DESC');
export function revogar(id, por) { get2(id); save('usuarios', { id, status: 'revogado', convite_hash: null, senha_hash: null, senha_salt: null }); audit(por, 'revogar_editor', { id }); }

export function conviteInfo(token) {
  const u = one('SELECT * FROM usuarios WHERE convite_hash=?', hashToken(String(token || '')));
  if (!u || u.status !== 'convidado' || u.convite_expira < now()) return null;
  return u;
}
/** Quem abre o link precisa digitar o e-mail liberado — se o link vazar, não adianta sem o e-mail. */
export function aceitar({ token, email, nome, senha }) {
  const u = conviteInfo(token);
  if (!u) throw Object.assign(new Error('Convite inválido, já usado ou expirado. Peça um novo link ao administrador.'), { status: 410 });
  if (norm(email) !== u.email) throw new Error('Este e-mail não é o que foi liberado para este convite.');
  if (String(senha || '').length < 10) throw new Error('A senha precisa ter ao menos 10 caracteres.');
  if (!String(nome || u.nome || '').trim()) throw new Error('Informe seu nome.');
  const salt = crypto.randomBytes(16).toString('hex');
  save('usuarios', { id: u.id, nome: String(nome || u.nome).trim(), senha_salt: salt, senha_hash: scrypt(senha, salt), status: 'ativo', convite_hash: null, convite_expira: null, ultimo_login: now() });
  audit(u.email, 'convite_aceito', { id: u.id });
  return one('SELECT * FROM usuarios WHERE id=?', u.id);
}
const falhas = new Map();
export function login(email, senha, ip) {
  const chave = `${ip}|${norm(email)}`; const f = (falhas.get(chave) || []).filter((t) => now() - t < 15 * 60e3);
  if (f.length >= 5) throw Object.assign(new Error('Muitas tentativas. Aguarde 15 minutos.'), { status: 429 });
  const u = one(`SELECT * FROM usuarios WHERE email=? AND status='ativo'`, norm(email));
  const ok = u && u.senha_hash && crypto.timingSafeEqual(Buffer.from(scrypt(String(senha || ''), u.senha_salt)), Buffer.from(u.senha_hash));
  if (!ok) { f.push(now()); falhas.set(chave, f); audit('login', 'falha_editor', { email: norm(email), ip }); throw Object.assign(new Error('E-mail ou senha incorretos.'), { status: 401 }); }
  falhas.delete(chave); save('usuarios', { id: u.id, ultimo_login: now() });
  return u;
}
export const ativo = (id) => { const u = one(`SELECT id,status FROM usuarios WHERE id=?`, id); return !!u && u.status === 'ativo'; };
