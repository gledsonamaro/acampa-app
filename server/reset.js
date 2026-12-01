// Limpa tudo do evento (pagamentos, mensagens, avisos, tarefas, escolhas) e mantém só os dados das pessoas.
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR, all, run, audit, now } from './db.js';

export function resetarEvento(quem = 'admin') {
  const dir = path.join(DATA_DIR, 'backups'); fs.mkdirSync(dir, { recursive: true });
  const bkp = path.join(dir, `antes-da-limpeza-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${bkp.replace(/'/g, "''")}'`); // cópia de segurança completa antes de apagar
  const t = now();
  const antes = { pagamentos: all('SELECT COUNT(*) n FROM payments')[0].n, pessoas: all('SELECT COUNT(*) n FROM people WHERE deleted=0')[0].n };
  db.exec('BEGIN');
  try {
    for (const tab of ['payments', 'authorizations', 'messages', 'notices', 'notice_deliveries', 'cantina', 'tarefas', 'subtarefas', 'listas_compra', 'itens_compra', 'reembolsos', 'cardapio']) run(`UPDATE ${tab} SET deleted=1, updated_at=? WHERE deleted=0`, t);
    run('DELETE FROM bot_state'); run('DELETE FROM otp');
    run(`UPDATE people SET status='Pré-cadastro', complemento=NULL, obs=NULL, transporte=NULL, dias=NULL, motorista=0, veiculo_marca=NULL, veiculo_modelo=NULL, veiculo_placa=NULL,
      acomodacao=NULL, barraca_tamanho=NULL, barraca_num=NULL, colaborar=NULL, forma_pagamento=NULL, parcelamento=NULL, isento=0, isento_motivo=NULL, isento_por=NULL,
      checkin_chegada=NULL, checkin_saida=NULL, confirmado_em=NULL, updated_at=? WHERE deleted=0`, t);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  audit(quem, 'limpar_evento', { backup: path.basename(bkp), ...antes });
  return { ...antes, backup: path.basename(bkp) };
}
