// Banco local (SQLite embutido no Node) + rastreio de mudanças para sincronização.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
export const FILES_DIR = path.join(DATA_DIR, 'files');
fs.mkdirSync(FILES_DIR, { recursive: true });

export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'acampa.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

// Tabelas sincronizáveis: todas têm id (uuid), updated_at (ms) e deleted.
export const SYNC_TABLES = ['people', 'payments', 'authorizations', 'notices', 'notice_deliveries',
  'messages', 'cantina', 'settings', 'setores', 'tarefas', 'infos',
  'setor_membros', 'subtarefas', 'listas_compra', 'itens_compra', 'reembolsos', 'cardapio', 'site_secoes', 'site_fotos'];

db.exec(`
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, token TEXT UNIQUE,
  nome TEXT NOT NULL, whatsapp TEXT, email TEXT, nascimento TEXT, cpf TEXT, rg_numero TEXT, sexo TEXT,
  tipo TEXT,                         -- adulto | adolescente | crianca | bebe (calculado pela idade)
  responsavel_id TEXT, responsavel_nome TEXT,
  status TEXT DEFAULT 'Em análise',  -- Em análise|Aprovado|Enviado Secretaria|Finalizado|Bloqueado|Cancelado|Lista de espera
  complemento TEXT, obs TEXT,
  foto_rg TEXT, foto_rg_verso TEXT, foto_rosto TEXT,
  transporte TEXT, dias TEXT, motorista INTEGER DEFAULT 0, veiculo_marca TEXT, veiculo_modelo TEXT, veiculo_placa TEXT,
  acomodacao TEXT, barraca_tamanho TEXT, barraca_num TEXT,
  plano_saude TEXT, medicamento TEXT, alergias TEXT, tipo_sanguineo TEXT,
  contato_emerg_nome TEXT, contato_emerg_tel TEXT, camiseta TEXT, dieta TEXT,
  membro INTEGER DEFAULT 1, departamento TEXT, colaborar TEXT,
  forma_pagamento TEXT, parcelamento TEXT,
  valor_inscricao REAL DEFAULT 0, isento INTEGER DEFAULT 0, isento_motivo TEXT, isento_por TEXT,
  checkin_chegada TEXT, checkin_saida TEXT,
  consentimento_lgpd TEXT, origem TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_people_wa ON people(whatsapp);
CREATE INDEX IF NOT EXISTS ix_people_cpf ON people(cpf);
CREATE INDEX IF NOT EXISTS ix_people_resp ON people(responsavel_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, group_id TEXT, person_id TEXT NOT NULL,
  data TEXT, valor REAL NOT NULL, forma TEXT, motivo TEXT DEFAULT 'Inscrição', pago_por TEXT, obs TEXT,
  comprovante TEXT, comprovante_hash TEXT, txid TEXT,
  origem TEXT DEFAULT 'manual',      -- manual | whatsapp-ia | portal-ia | importado
  confianca REAL, alertas TEXT, extraido TEXT,
  status TEXT DEFAULT 'confirmado',  -- confirmado | em_revisao | rejeitado
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_pay_person ON payments(person_id);
CREATE INDEX IF NOT EXISTS ix_pay_tx ON payments(txid);
CREATE INDEX IF NOT EXISTS ix_pay_hash ON payments(comprovante_hash);

CREATE TABLE IF NOT EXISTS authorizations (
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL,         -- o menor
  responsavel_nome TEXT, responsavel_cpf TEXT, responsavel_rg TEXT, parentesco TEXT, responsavel_tel TEXT,
  responsavel_doc TEXT,        -- foto do RG/CNH do responsável
  assinatura TEXT,             -- imagem da assinatura desenhada
  documento TEXT,              -- termo assinado (foto/PDF) / gov.br / firma reconhecida
  modo TEXT,                   -- digital | upload | presencial
  acompanhado INTEGER DEFAULT 0, acompanhante_nome TEXT,
  status TEXT DEFAULT 'Pendente',   -- Pendente | Autorizado | Não autorizado
  versao_termo TEXT, ip TEXT, assinado_em TEXT, obs TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, direcao TEXT, telefone TEXT, person_id TEXT, tipo TEXT, corpo TEXT, midia TEXT,
  wa_id TEXT, status TEXT, meta TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_msg_tel ON messages(telefone, created_at);

CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY, titulo TEXT, corpo TEXT, imagem TEXT, alvo TEXT, filtro TEXT, person_id TEXT,
  fixado INTEGER DEFAULT 0, enviar_whatsapp INTEGER DEFAULT 1, total INTEGER DEFAULT 0, enviados INTEGER DEFAULT 0,
  autor TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notice_deliveries (
  id TEXT PRIMARY KEY, notice_id TEXT, person_id TEXT, telefone TEXT, corpo TEXT, imagem TEXT,
  status TEXT DEFAULT 'pendente',  -- pendente | enviado | falhou | sem_whatsapp
  erro TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_nd_status ON notice_deliveries(status);

CREATE TABLE IF NOT EXISTS cantina (
  id TEXT PRIMARY KEY, person_id TEXT, valor REAL, descricao TEXT, data TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS setores (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, responsavel_id TEXT, responsavel_nome TEXT, responsavel_tel TEXT, obs TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tarefas (
  id TEXT PRIMARY KEY, numero INTEGER, setor_id TEXT, titulo TEXT NOT NULL, descricao TEXT, prazo TEXT, imagem TEXT,
  status TEXT DEFAULT 'pendente',   -- pendente | em_andamento | feita
  enviada_em INTEGER, concluida_em INTEGER, concluida_por TEXT, autor TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS infos (
  id TEXT PRIMARY KEY, titulo TEXT NOT NULL, categoria TEXT, corpo TEXT, imagem TEXT,
  fixado INTEGER DEFAULT 0, publicado INTEGER DEFAULT 0, ordem INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS setor_membros (
  id TEXT PRIMARY KEY, setor_id TEXT NOT NULL, person_id TEXT, nome TEXT NOT NULL, whatsapp TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subtarefas (
  id TEXT PRIMARY KEY, tarefa_id TEXT NOT NULL, titulo TEXT NOT NULL, numero INTEGER, feita INTEGER DEFAULT 0, feita_em INTEGER, feita_por TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS listas_compra (
  id TEXT PRIMARY KEY, setor_id TEXT, titulo TEXT, token TEXT UNIQUE,
  status TEXT DEFAULT 'pendente',   -- pendente (aguarda aprovação) | aprovada | comprada | fechada
  obs TEXT, origem TEXT, autor TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS itens_compra (
  id TEXT PRIMARY KEY, lista_id TEXT NOT NULL, item TEXT NOT NULL, quantidade TEXT, comprado INTEGER DEFAULT 0, ordem INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reembolsos (
  id TEXT PRIMARY KEY, lista_id TEXT, nome TEXT NOT NULL, whatsapp TEXT, pix TEXT, valor REAL, descricao TEXT,
  comprovante TEXT, comprovante_hash TEXT, estabelecimento TEXT, data TEXT, extraido TEXT,
  status TEXT DEFAULT 'pendente',   -- pendente | aprovado | pago | recusado
  obs TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cardapio (
  id TEXT PRIMARY KEY, dia TEXT NOT NULL, refeicao TEXT NOT NULL, descricao TEXT, observacao TEXT,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS site_secoes (
  id TEXT PRIMARY KEY, titulo TEXT NOT NULL, corpo TEXT, imagem TEXT, ordem INTEGER DEFAULT 0, visivel INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS site_fotos (
  id TEXT PRIMARY KEY, arquivo TEXT NOT NULL, legenda TEXT, ordem INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS usuarios (   -- editores convidados pelo administrador (nunca sincronizada: contém hashes)
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, nome TEXT, whatsapp TEXT, papel TEXT DEFAULT 'editor',
  status TEXT DEFAULT 'convidado',  -- convidado | ativo | revogado
  convite_hash TEXT, convite_expira INTEGER, senha_hash TEXT, senha_salt TEXT, convidado_por TEXT,
  ultimo_login INTEGER, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY, valor TEXT, created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS segredos (chave TEXT PRIMARY KEY, valor TEXT, updated_at INTEGER);  -- chaves de integração: nunca sincronizadas
CREATE TABLE IF NOT EXISTS bot_state (telefone TEXT PRIMARY KEY, estado TEXT, dados TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS sync_meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, quem TEXT, acao TEXT, detalhe TEXT);
`);

try { db.exec('ALTER TABLE people ADD COLUMN confirmado_em TEXT'); } catch { /* já existe */ }
export const now = () => Date.now();
export const uid = () => crypto.randomUUID();
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function audit(quem, acao, detalhe) {
  db.prepare('INSERT INTO audit(ts,quem,acao,detalhe) VALUES(?,?,?,?)')
    .run(now(), quem || 'sistema', acao, typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe ?? {}));
}

const colsCache = {};
export function columns(table) {
  return (colsCache[table] ??= db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
}

/** Insere/atualiza uma linha. Sempre carimba updated_at (base da sincronização). */
export function save(table, row) {
  const cols = columns(table);
  const existing = row.id ? db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(row.id) : null;
  const t = now();
  if (!existing) {
    const r = { ...row, id: row.id || uid(), created_at: row.created_at || t, updated_at: t };
    const keys = Object.keys(r).filter((k) => cols.includes(k));
    db.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`)
      .run(...keys.map((k) => norm(r[k])));
    bus.emit('change', { table, id: r.id, op: 'insert' });
    return r.id;
  }
  const r = { ...row, updated_at: t };
  const keys = Object.keys(r).filter((k) => cols.includes(k) && k !== 'id' && k !== 'created_at');
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`)
    .run(...keys.map((k) => norm(r[k])), row.id);
  bus.emit('change', { table, id: row.id, op: 'update' });
  return row.id;
}
function norm(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v === 'object') return JSON.stringify(v);
  return v;
}

export const get = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id=? AND deleted=0`).get(id);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);
export const tx = (fn) => {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
};
export const softDelete = (table, id) => save(table, { id, deleted: 1 });

// ---- configurações (chave/valor, sincronizadas) ----
export const DEFAULT_SETTINGS = {
  evento_nome: 'Acampamento Carnaval 2027',
  evento_inicio: '2027-02-05', evento_fim: '2027-02-09',
  evento_local: '', evento_mapa: '',
  pix_chave: '', pix_nome: '', pix_banco: '',
  preco_bebe: 0, preco_crianca: 105, preco_adolescente: 160, preco_adulto: 210,
  idade_bebe_ate: 3, idade_crianca_ate: 11, idade_adolescente_ate: 17,
  autorizacao_idade_minima: 12, autorizacao_exigir_firma: 0,
  vagas_alojamento_masc: 0, vagas_alojamento_fem: 0, vagas_onibus: 0,   // 0 = não configurado
  auto_baixa: 1, auto_baixa_confianca_minima: 0.85, auto_baixa_valor_maximo: 1000, comprovante_max_dias: 120,
  admin_telefones: '',          // números que recebem alertas (comprovantes em revisão)
  wa_template_aviso: '',        // nome do template aprovado p/ avisos fora da janela de 24h
  faq: 'Horário de chegada: a partir das 14h de sexta.\nLevar: colchão, roupa de cama, toalha, itens de higiene, lanterna.',
  termo_versao: 'v1',
  site_publicado: 0, site_titulo: '', site_subtitulo: '', site_whatsapp: '', site_hero_imagem: '', site_rodape: '',
  cardapio_publicado: 0,   // 1 = cardápio visível no portal e no WhatsApp
  wa_limite_diario: 150,   // Evolution (não oficial): máx. de avisos/tarefas enviados por dia, para reduzir risco de bloqueio
};
export function setting(key) {
  const row = db.prepare('SELECT valor FROM settings WHERE id=? AND deleted=0').get(key);
  if (row) { try { return JSON.parse(row.valor); } catch { return row.valor; } }
  return DEFAULT_SETTINGS[key];
}
export function setSetting(key, value) { save('settings', { id: key, valor: JSON.stringify(value) }); }
export const allSettings = () => Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, setting(k)]));

// ---- regras de negócio comuns ----
export function idade(nasc, ref = new Date()) {
  if (!nasc) return null;
  const d = new Date(nasc);
  if (isNaN(d)) return null;
  let a = ref.getFullYear() - d.getFullYear();
  const m = ref.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < d.getDate())) a--;
  return a;
}
export function tipoPorIdade(age) {
  if (age == null) return 'adulto';
  if (age <= setting('idade_bebe_ate')) return 'bebe';
  if (age <= setting('idade_crianca_ate')) return 'crianca';
  if (age <= setting('idade_adolescente_ate')) return 'adolescente';
  return 'adulto';
}
export function precoPorTipo(tipo) {
  return Number(setting({ bebe: 'preco_bebe', crianca: 'preco_crianca', adolescente: 'preco_adolescente' }[tipo] || 'preco_adulto')) || 0;
}
export const soDigitos = (s) => String(s ?? '').replace(/\D/g, '');
/** Normaliza telefone BR para formato E.164 sem '+', ex.: 5511999998888 */
export function normTel(s) {
  let d = soDigitos(s);
  if (!d) return '';
  if (d.startsWith('55') && d.length >= 12) return d;
  if (d.length === 10 || d.length === 11) return '55' + d;
  return d;
}
/** Compara telefones ignorando o 9º dígito (WhatsApp às vezes omite). */
export function telKey(s) { const d = normTel(s); return d.length === 13 ? d.slice(0, 4) + d.slice(5) : d; }

export function finance(personId) {
  const p = get('people', personId);
  if (!p) return null;
  const pagos = one(`SELECT COALESCE(SUM(valor),0) v FROM payments WHERE person_id=? AND deleted=0 AND status='confirmado' AND motivo IN ('Inscrição','Doação')`, personId).v;
  const emRevisao = one(`SELECT COALESCE(SUM(valor),0) v FROM payments WHERE person_id=? AND deleted=0 AND status='em_revisao'`, personId).v;
  const devido = p.isento ? 0 : (p.valor_inscricao || 0);
  const cantinaCred = one(`SELECT COALESCE(SUM(valor),0) v FROM payments WHERE person_id=? AND deleted=0 AND status='confirmado' AND motivo='Cantina'`, personId).v;
  const cantinaDeb = one(`SELECT COALESCE(SUM(valor),0) v FROM cantina WHERE person_id=? AND deleted=0`, personId).v;
  return {
    valor: p.valor_inscricao || 0, isento: !!p.isento, devido, pago: pagos, falta: Math.max(0, devido - pagos),
    em_revisao: emRevisao, quitado: devido - pagos <= 0.001,
    cantina_saldo: cantinaCred - cantinaDeb,
  };
}

// ---- chaves de integração (guardadas só no servidor; não entram na sincronização) ----
export const SEGREDOS = ['GEMINI_API_KEY', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'EVOLUTION_URL', 'EVOLUTION_KEY', 'EVOLUTION_INSTANCE', 'EVOLUTION_WEBHOOK_TOKEN', 'EVOLUTION_WEBHOOK_BASE',
  'WA_TOKEN', 'WA_PHONE_ID', 'WA_APP_SECRET', 'WA_VERIFY_TOKEN'];
export function carregarSegredos() {
  for (const r of db.prepare('SELECT chave,valor FROM segredos').all()) if (SEGREDOS.includes(r.chave) && !process.env[r.chave]) process.env[r.chave] = r.valor;
}
export function gravarSegredo(chave, valor) {
  if (!SEGREDOS.includes(chave)) throw new Error('Chave desconhecida: ' + chave);
  if (valor == null || String(valor).trim() === '') { db.prepare('DELETE FROM segredos WHERE chave=?').run(chave); delete process.env[chave]; return; }
  const v = String(valor).trim();
  db.prepare('INSERT INTO segredos(chave,valor,updated_at) VALUES(?,?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=excluded.updated_at').run(chave, v, Date.now());
  process.env[chave] = v;
}
export function listarSegredos() {
  return SEGREDOS.map((k) => { const v = process.env[k]; const secreto = /KEY|TOKEN|SECRET/.test(k); return { chave: k, definido: !!v, valor: v ? (secreto ? '••••' + v.slice(-4) : v) : '', secreto }; });
}
