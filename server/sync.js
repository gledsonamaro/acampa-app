// Sincronização local ⇄ nuvem (último-a-escrever-vence por registro, baseado em updated_at).
// A instância local (no notebook/Wi-Fi do acampamento) empurra e puxa de SYNC_REMOTE_URL quando há internet.
import fs from 'node:fs';
import path from 'node:path';
import { db, all, get, one, run, SYNC_TABLES, columns, FILES_DIR, now } from './db.js';

const FILE_COLS = {
  people: ['foto_rg', 'foto_rg_verso', 'foto_rosto'], payments: ['comprovante'],
  authorizations: ['responsavel_doc', 'assinatura', 'documento'], notices: ['imagem'], tarefas: ['imagem'], infos: ['imagem'], reembolsos: ['comprovante'], site_secoes: ['imagem'], site_fotos: ['arquivo'], notice_deliveries: ['imagem'], messages: ['midia'],
};
const meta = (k, d = null) => one('SELECT v FROM sync_meta WHERE k=?', k)?.v ?? d;
const setMeta = (k, v) => run('INSERT INTO sync_meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));

export function mudancasDesde(since) {
  const out = {};
  for (const t of SYNC_TABLES) out[t] = all(`SELECT * FROM ${t} WHERE updated_at>? ORDER BY updated_at LIMIT 2000`, since);
  return out;
}
export function arquivosDe(rows) {
  const s = new Set();
  for (const [t, rs] of Object.entries(rows)) for (const r of rs) for (const c of FILE_COLS[t] || []) if (r[c]) s.add(r[c]);
  return [...s];
}

/** Aplica linhas recebidas: só sobrescreve se a versão recebida for mais nova. */
export function aplicar(rows) {
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const [t, rs] of Object.entries(rows || {})) {
      if (!SYNC_TABLES.includes(t)) continue;
      const cols = columns(t);
      for (const r of rs) {
        const cur = one(`SELECT updated_at FROM ${t} WHERE id=?`, r.id);
        if (cur && cur.updated_at >= r.updated_at) continue;
        const keys = Object.keys(r).filter((k) => cols.includes(k));
        run(`INSERT OR REPLACE INTO ${t}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`, ...keys.map((k) => r[k]));
        n++;
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}

const auth = () => ({ authorization: `Bearer ${process.env.SYNC_TOKEN || ''}`, 'content-type': 'application/json' });

export async function sincronizar() {
  const base = (process.env.SYNC_REMOTE_URL || '').replace(/\/$/, '');
  if (!base) return { ativo: false };
  const t0 = now();
  try {
    // 1) empurra o que mudou localmente
    const lastPush = Number(meta('last_push', 0));
    const mud = mudancasDesde(lastPush);
    const total = Object.values(mud).reduce((a, r) => a + r.length, 0);
    let enviados = 0;
    if (total) {
      const files = arquivosDe(mud).filter((f) => fs.existsSync(path.join(FILES_DIR, f)));
      const r = await fetch(`${base}/api/sync/push`, { method: 'POST', headers: auth(), body: JSON.stringify({ rows: mud, files: files }), signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`push ${r.status}`);
      const { precisaArquivos = [] } = await r.json();
      for (const f of precisaArquivos) {
        await fetch(`${base}/api/sync/file/${encodeURIComponent(f)}`, { method: 'PUT', headers: { authorization: auth().authorization }, body: fs.readFileSync(path.join(FILES_DIR, f)), signal: AbortSignal.timeout(120000) });
      }
      enviados = total;
    }
    setMeta('last_push', t0 - 1000);
    // 2) puxa o que mudou na nuvem (ex.: comprovantes/mensagens do WhatsApp)
    const lastPull = Number(meta('last_pull', 0));
    const pr = await fetch(`${base}/api/sync/pull?since=${lastPull}`, { headers: auth(), signal: AbortSignal.timeout(60000) });
    if (!pr.ok) throw new Error(`pull ${pr.status}`);
    const { rows, serverTime } = await pr.json();
    const recebidos = aplicar(rows);
    for (const f of arquivosDe(rows)) {
      if (fs.existsSync(path.join(FILES_DIR, f))) continue;
      const fr = await fetch(`${base}/api/sync/file/${encodeURIComponent(f)}`, { headers: { authorization: auth().authorization }, signal: AbortSignal.timeout(120000) });
      if (fr.ok) fs.writeFileSync(path.join(FILES_DIR, path.basename(f)), Buffer.from(await fr.arrayBuffer()));
    }
    setMeta('last_pull', (serverTime || t0) - 1000);
    setMeta('last_ok', now());
    return { ativo: true, online: true, enviados, recebidos };
  } catch (e) {
    return { ativo: true, online: false, erro: e.message };
  }
}
export const statusSync = () => ({ remoto: process.env.SYNC_REMOTE_URL || null, ultimo_ok: Number(meta('last_ok', 0)) || null });
