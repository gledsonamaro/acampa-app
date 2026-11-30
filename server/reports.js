// Relatórios operacionais equivalentes às abas da planilha (alojamento, ônibus, carros, barracas...).
import { all, finance, setting } from './db.js';
import { telefoneDoSetor, voluntariosDe } from './setores.js';
import { idadeDe, autorizacaoDe, precisaAutorizacao, dependentes } from './people.js';

const ativos = () => all(`SELECT * FROM people WHERE deleted=0 AND status NOT IN ('Cancelado','Bloqueado','Lista de espera') ORDER BY nome COLLATE NOCASE`);
const dias = (p) => { try { return JSON.parse(p.dias || '[]'); } catch { return []; } };
const dia = (s) => (s || '').split(' ')[0];
const primeiro = (p) => dia(dias(p)[0]);
const ultimo = (p) => dia(dias(p).at(-1));

export const RELATORIOS = {
  alojamento_masc: { titulo: 'Alojamento masculino', fn: () => alojamento('Masculino', 'vagas_alojamento_masc') },
  alojamento_fem: { titulo: 'Alojamento feminino', fn: () => alojamento('Feminino', 'vagas_alojamento_fem') },
  onibus: { titulo: 'Ônibus (ida/volta)', fn: () => {
    const l = ativos().filter((p) => /ônibus|onibus/i.test(p.transporte || ''));
    return { colunas: ['Nome', 'Idade', 'WhatsApp', 'Ida', 'Volta'], linhas: l.map((p) => [p.nome, idadeDe(p), p.whatsapp, primeiro(p), ultimo(p)]), resumo: `${l.length} passageiros · ${setting('vagas_onibus')} lugares` };
  } },
  carros: { titulo: 'Carros e tags', fn: () => {
    const l = ativos().filter((p) => p.motorista);
    const chegada = {}, saida = {};
    l.forEach((p) => { chegada[primeiro(p)] = (chegada[primeiro(p)] || 0) + 1; saida[ultimo(p)] = (saida[ultimo(p)] || 0) + 1; });
    return { colunas: ['Motorista', 'Marca', 'Modelo', 'Placa', 'Chegada', 'Saída', 'Tag entregue'], linhas: l.map((p) => [p.nome, p.veiculo_marca, p.veiculo_modelo, p.veiculo_placa, primeiro(p), ultimo(p), '']), resumo: `${l.length} carros · chegadas: ${JSON.stringify(chegada)} · saídas: ${JSON.stringify(saida)}` };
  } },
  barracas: { titulo: 'Barracas', fn: () => {
    const l = ativos().filter((p) => p.acomodacao === 'Barraca');
    return { colunas: ['Nome', 'Idade', 'Nº barraca', 'Tamanho', 'Obs'], linhas: l.map((p) => [p.nome, idadeDe(p), p.barraca_num, p.barraca_tamanho, p.obs]), resumo: `${l.length} pessoas em barraca · ${l.filter((p) => !p.barraca_tamanho).length} sem informar tamanho` };
  } },
  cantina: { titulo: 'Contas da cantina', fn: () => {
    const l = ativos().map((p) => ({ p, f: finance(p.id) })).filter((x) => x.f.cantina_saldo !== 0 || all(`SELECT 1 FROM payments WHERE person_id=? AND motivo='Cantina' AND deleted=0`, x.p.id).length);
    return { colunas: ['Nome', 'Idade', 'Saldo'], linhas: l.map(({ p, f }) => [p.nome, idadeDe(p), f.cantina_saldo.toFixed(2)]), resumo: `${l.length} contas · saldo total R$ ${l.reduce((a, x) => a + x.f.cantina_saldo, 0).toFixed(2)}` };
  } },
  medico: { titulo: 'Dados médicos', fn: () => {
    const l = ativos().filter((p) => [p.medicamento, p.alergias, p.dieta].some((v) => v && !/^(n[aã]o|nenhum|nada|-)\s*\.?$/i.test(v.trim())));
    return { colunas: ['Nome', 'Idade', 'Medicamento', 'Alergia/Restrição', 'Dieta', 'Plano', 'Tipo sang.', 'Contato emergência'], linhas: l.map((p) => [p.nome, idadeDe(p), p.medicamento, p.alergias, p.dieta, p.plano_saude, p.tipo_sanguineo, [p.contato_emerg_nome, p.contato_emerg_tel].filter(Boolean).join(' ')]), resumo: `${l.length} pessoas com informação médica/alimentar relevante`, sensivel: true };
  } },
  menores: { titulo: 'Menores e autorizações', fn: () => {
    const l = ativos().filter((p) => idadeDe(p) != null && idadeDe(p) < 18);
    return { colunas: ['Nome', 'Idade', 'Tipo', 'Responsável', 'Telefone', 'Acomodação', 'Autorização', 'Status'], linhas: l.map((p) => { const a = autorizacaoDe(p.id); const r = p.responsavel_nome || a?.responsavel_nome; return [p.nome, idadeDe(p), p.tipo, r, p.whatsapp || a?.responsavel_tel, p.acomodacao, precisaAutorizacao(p) ? (a?.status || 'Pendente') : 'Não aplica', p.status]; }), resumo: `${l.length} menores · ${l.filter((p) => precisaAutorizacao(p) && autorizacaoDe(p.id)?.status !== 'Autorizado').length} sem autorização válida`, sensivel: true };
  } },
  colaboradores: { titulo: 'Colaboradores por função', fn: () => {
    const l = ativos().filter((p) => p.colaborar && !/^n[aã]o/i.test(p.colaborar));
    const cont = {};
    l.forEach((p) => p.colaborar.split(',').forEach((f) => { f = f.trim(); cont[f] = (cont[f] || 0) + 1; }));
    return { colunas: ['Nome', 'WhatsApp', 'Idade', 'Funções'], linhas: l.map((p) => [p.nome, p.whatsapp, idadeDe(p), p.colaborar]), resumo: Object.entries(cont).map(([k, v]) => `${k}: ${v}`).join(' · ') };
  } },
  refeicoes: { titulo: 'Presença/refeições por dia', fn: () => {
    const porDia = {}; const restr = [];
    ativos().forEach((p) => { dias(p).forEach((d) => { const k = d.split(' (')[0] + ' ' + (d.match(/\((.*?)\)/)?.[1] || ''); porDia[k.trim()] = (porDia[k.trim()] || 0) + 1; }); if (p.alergias && !/^n[aã]o/i.test(p.alergias.trim()) || p.dieta) restr.push(p); });
    return { colunas: ['Dia', 'Pessoas'], linhas: Object.entries(porDia).sort().map(([d, n]) => [d, n]), resumo: `${restr.length} pessoas com restrição alimentar/alergia — veja o relatório Dados médicos` };
  } },
  nao_membros: { titulo: 'Não membros', fn: () => { const l = ativos().filter((p) => !p.membro); return { colunas: ['Nome', 'Idade', 'Status'], linhas: l.map((p) => [p.nome, idadeDe(p), p.status]), resumo: `${l.length} não membros` }; } },
  setores: { titulo: 'Setores e responsáveis', fn: () => {
    const l = all('SELECT * FROM setores WHERE deleted=0 ORDER BY nome COLLATE NOCASE');
    return { colunas: ['Setor', 'Responsável', 'WhatsApp', 'Voluntários', 'Tarefas pendentes'], linhas: l.map((s) => [s.nome, s.responsavel_nome, telefoneDoSetor(s), voluntariosDe(s).length, all(`SELECT 1 FROM tarefas WHERE setor_id=? AND deleted=0 AND status!='feita'`, s.id).length]), resumo: `${l.length} setores · ${l.filter((s) => !telefoneDoSetor(s)).length} sem responsável com WhatsApp` };
  } },
  financeiro: { titulo: 'Financeiro por pessoa', fn: () => {
    const l = ativos().map((p) => ({ p, f: finance(p.id) }));
    return { colunas: ['Nome', 'Tipo', 'Valor', 'Pago', 'Falta', 'Isento', 'Status'], linhas: l.map(({ p, f }) => [p.nome, p.tipo, f.valor, f.pago, f.falta, f.isento ? 'sim' : '', p.status]), resumo: `Esperado R$ ${l.reduce((a, x) => a + x.f.devido, 0).toFixed(2)} · recebido R$ ${l.reduce((a, x) => a + x.f.pago, 0).toFixed(2)}` };
  } },
};

function alojamento(sexo, vagasKey) {
  const l = ativos().filter((p) => p.acomodacao === 'Alojamento' && p.sexo === sexo);
  const vagas = Number(setting(vagasKey));
  return { colunas: ['Nome', 'Idade', 'WhatsApp', 'Chegada', 'Saída'], linhas: l.map((p) => [p.nome, idadeDe(p), p.whatsapp, primeiro(p), ultimo(p)]), resumo: `${l.length} de ${vagas} vagas${l.length > vagas ? ` ⚠️ excede em ${l.length - vagas}` : ''}` };
}

export function csv(rel) {
  const esc = (v) => { v = v == null ? '' : String(v); return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  return '﻿' + [rel.colunas, ...rel.linhas].map((r) => r.map(esc).join(';')).join('\r\n');
}
