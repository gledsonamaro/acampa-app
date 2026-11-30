// Importa a planilha de inscrição existente (abas: dados, pagInscr, PAGTOS, Menores, Barracas).
// Uso: npm run import -- caminho/planilha.xlsx [--simular]
import ExcelJS from 'exceljs';
import { db, all, one, save, tx, setSetting, normTel, soDigitos, setting } from './db.js';
import { salvarPessoa } from './people.js';
import { similaridade } from './receipts.js';

const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const val = (c) => { let v = c?.value; if (v && typeof v === 'object' && 'result' in v) v = v.result; if (v && typeof v === 'object' && 'text' in v) v = v.text; if (v && typeof v === 'object' && 'richText' in v) v = v.richText.map((t) => t.text).join(''); return v === undefined || (typeof v === 'string' && /^#(N\/A|REF!|VALUE!)/.test(v)) ? null : v; };
const iso = (d) => (d instanceof Date && !isNaN(d) ? d.toISOString().slice(0, 10) : (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null));
const txt = (v) => (v == null ? null : String(v).trim() || null);
const sim = (v) => /^s/i.test(String(v || '').trim());

const STATUS_OK = { 'em análise': 'Em análise', aprovado: 'Aprovado', 'enviado secretaria': 'Enviado Secretaria', finalizado: 'Finalizado', bloqueado: 'Bloqueado', cancelado: 'Cancelado', 'mensagem enviada': 'Aprovado' };

export async function importar(arquivo, { simular = false, soPessoas = false } = {}) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(arquivo);
  const rel = { pessoas: 0, pagamentos: 0, pagamentos_sem_pessoa: [], menores: 0, ignoradas: 0 };

  const ws = wb.getWorksheet('dados');
  if (!ws) throw new Error('Aba "dados" não encontrada');
  const porNome = new Map();
  const linhas = [];
  ws.eachRow((row, n) => {
    if (n < 3) return;
    const c = (i) => val(row.getCell(i + 1));
    const nome = txt(c(4));
    if (!nome) return;
    linhas.push({ n, c, nome });
  });

  // valores de inscrição por nome (aba pagInscr)
  const valores = new Map();
  const wp = wb.getWorksheet('pagInscr');
  wp?.eachRow((row, n) => { if (n < 3) return; const nome = txt(val(row.getCell(2))); const v = Number(val(row.getCell(5))); if (nome && !isNaN(v)) valores.set(sem(nome), v); });

  const feitos = () => {
    for (const { c, nome } of linhas) {
      const chave = sem(nome);
      if (porNome.has(chave)) { rel.ignoradas++; continue; } // duplicata
      const st = soPessoas ? 'Pré-cadastro' : (STATUS_OK[sem(c(0))] || 'Em análise');
      const dias = txt(c(15)) ? txt(c(15)).split(/,\s*/).filter(Boolean) : [];
      const valor = soPessoas ? undefined : valores.get(chave);
      const dados = {
        nome, status: st, complemento: txt(c(2)), obs: txt(c(3)), whatsapp: c(5) ? normTel(c(5)) : null, email: txt(c(7)), nascimento: iso(c(8)), cpf: soDigitos(c(9)) || null,
        foto_rg: txt(c(10)), sexo: txt(c(11)), responsavel_nome: txt(c(12)), foto_rosto: txt(c(13)), transporte: txt(c(14)), dias, motorista: sim(c(16)) ? 1 : 0,
        veiculo_marca: txt(c(17)), veiculo_modelo: txt(c(18)), veiculo_placa: txt(c(19)), acomodacao: txt(c(20)), plano_saude: txt(c(21)), medicamento: txt(c(22)), alergias: txt(c(23)),
        colaborar: txt(c(24)), forma_pagamento: txt(c(25)), parcelamento: txt(c(26)), membro: sim(c(27)) ? 1 : 0, departamento: txt(c(29)), origem: 'planilha',
      };
      if (soPessoas) { // mantém só quem a pessoa é; escolhas do evento anterior são descartadas
        Object.assign(dados, { complemento: null, obs: null, transporte: null, dias: [], motorista: 0, veiculo_marca: null, veiculo_modelo: null, veiculo_placa: null, acomodacao: null, colaborar: null, forma_pagamento: null, parcelamento: null, origem: 'planilha (só pessoas)' });
      }
      if (valor !== undefined) { dados.valor_inscricao = valor; if (valor === 0) { dados.isento = 1; dados.isento_motivo = 'Importado da planilha (valor 0)'; dados.isento_por = 'importação'; } }
      const p = salvarPessoa(dados);
      porNome.set(chave, p); rel.pessoas++;
    }
    // vincular menores aos responsáveis (por nome)
    for (const p of porNome.values()) {
      if (p.responsavel_nome && p.tipo !== 'adulto') { const r = porNome.get(sem(p.responsavel_nome)); if (r && r.id !== p.id) save('people', { id: p.id, responsavel_id: r.id }); }
    }
    // pagamentos
    const wsP = soPessoas ? null : wb.getWorksheet('PAGTOS');
    wsP?.eachRow((row, n) => {
      if (n < 6) return;
      const c = (i) => val(row.getCell(i + 1));
      const valor = Number(c(2)); const nome = txt(c(1));
      if (!nome || !(valor > 0)) return;
      let p = porNome.get(sem(nome));
      if (!p) { // tentativa por semelhança de nome (acentos, nomes do meio) — só se houver um único candidato forte
        const cand = [...porNome.values()].map((x) => [x, similaridade(nome, x.nome)]).filter(([, s]) => s >= 0.8).sort((a, b) => b[1] - a[1]);
        if (cand.length && (cand.length === 1 || cand[0][1] > cand[1][1])) p = cand[0][0];
      }
      if (!p) { rel.pagamentos_sem_pessoa.push(nome); return; }
      save('payments', { person_id: p.id, data: iso(c(0)), valor, forma: txt(c(3)) || 'Pix', motivo: txt(c(4)) || 'Inscrição', pago_por: txt(c(5)), obs: txt(c(6)), origem: 'importado', status: 'confirmado' });
      rel.pagamentos++;
    });
    // autorização de menores
    if (!soPessoas) wb.getWorksheet('Menores')?.eachRow((row, n) => {
      if (n < 2) return;
      const nome = txt(val(row.getCell(1))); const aut = sem(val(row.getCell(2)));
      const p = nome && porNome.get(sem(nome)); if (!p) return;
      const status = aut.startsWith('autoriz') ? 'Autorizado' : aut.startsWith('nao autoriz') ? 'Não autorizado' : null;
      if (status) { save('authorizations', { person_id: p.id, responsavel_nome: txt(val(row.getCell(3))), status, modo: 'presencial', obs: 'Importado da planilha' }); rel.menores++; }
    });
    // barracas
    if (!soPessoas) wb.getWorksheet('Barracas')?.eachRow((row, n) => {
      if (n < 2) return; const p = porNome.get(sem(txt(val(row.getCell(1))))); if (!p) return;
      save('people', { id: p.id, barraca_num: txt(val(row.getCell(3))), barraca_tamanho: txt(val(row.getCell(4))) });
    });
  };
  if (simular) { db.exec('BEGIN'); try { feitos(); } finally { db.exec('ROLLBACK'); } } else tx(feitos);
  return rel;
}

if (process.argv[1]?.endsWith('server/import.js')) {
  const arq = process.argv[2];
  if (!arq) { console.error('Uso: npm run import -- planilha.xlsx [--simular]'); process.exit(1); }
  importar(arq, { simular: process.argv.includes('--simular'), soPessoas: process.argv.includes('--so-pessoas') }).then((r) => { console.log(JSON.stringify({ ...r, pagamentos_sem_pessoa: r.pagamentos_sem_pessoa }, null, 2)); }).catch((e) => { console.error(e.message); process.exit(1); });
}
