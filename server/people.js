// Regras de pessoas/família/autorização de menores.
import crypto from 'node:crypto';
import { all, one, get, save, idade, tipoPorIdade, precoPorTipo, normTel, finance, setting } from './db.js';

export const STATUS = ['Pré-cadastro', 'Em análise', 'Aprovado', 'Enviado Secretaria', 'Finalizado', 'Bloqueado', 'Cancelado', 'Lista de espera'];

export const novoToken = () => crypto.randomBytes(9).toString('base64url');

/** Cria ou atualiza pessoa recalculando idade/tipo/valor. */
export function salvarPessoa(dados) {
  const atual = dados.id ? get('people', dados.id) : null;
  const p = { ...atual, ...dados };
  if (!p.nome?.trim()) throw new Error('Nome é obrigatório');
  p.nome = p.nome.trim().replace(/\s+/g, ' ');
  p.whatsapp = p.whatsapp ? normTel(p.whatsapp) : null;
  if (p.cpf) p.cpf = String(p.cpf).replace(/\D/g, '') || null;
  p.token ||= novoToken();
  const age = idade(p.nascimento);
  p.tipo = tipoPorIdade(age);
  if (Array.isArray(p.dias)) p.dias = JSON.stringify(p.dias);
  if (dados.valor_inscricao === undefined && (!atual || atual.nascimento !== p.nascimento)) p.valor_inscricao = precoPorTipo(p.tipo);
  p.status ||= ['whatsapp', 'portal'].includes(p.origem) ? 'Pré-cadastro' : 'Em análise';
  const id = save('people', p);
  return get('people', id);
}

export const idadeDe = (p) => idade(p.nascimento);
export const ehMenor = (p) => { const a = idadeDe(p); return a != null && a < 18; };
export const precisaAutorizacao = (p) => {
  const a = idadeDe(p);
  if (a == null || a >= 18) return false;
  // Bebês/crianças inscritos pelos pais são cobertos pelo cadastro do responsável (aceite no portal);
  // a partir da idade mínima configurada (12 por padrão) exige termo de autorização.
  return a >= Number(setting('autorizacao_idade_minima'));
};

/** Regra de status: "Em análise" = a pessoa confirmou ou enviou algo (dados, documento, comprovante) e a organização precisa aprovar.
 *  Quem só mandou mensagem, ou só deu o nome, continua em "Pré-cadastro". O titular e seus dependentes andam juntos. */
export function marcarIniciou(personId) {
  const p = get('people', personId); if (!p) return;
  const raiz = p.responsavel_id ? get('people', p.responsavel_id) || p : p;
  for (const x of [raiz, ...dependentes(raiz.id)]) if (x.status === 'Pré-cadastro') save('people', { id: x.id, status: 'Em análise' });
}
export const dependentes = (id) => all('SELECT * FROM people WHERE responsavel_id=? AND deleted=0 ORDER BY nascimento', id);
export const familia = (p) => {
  const raiz = p.responsavel_id ? get('people', p.responsavel_id) || p : p;
  return [raiz, ...dependentes(raiz.id)];
};

export function autorizacaoDe(personId) {
  return one(`SELECT * FROM authorizations WHERE person_id=? AND deleted=0 ORDER BY created_at DESC`, personId);
}

/** Lista de pendências de documentos/cadastro de uma pessoa (usada pelo bot e pelo painel). */
export function pendencias(p) {
  const out = [];
  const bebe = p.tipo === 'bebe';
  if (!bebe && !p.foto_rg) out.push({ codigo: 'rg', texto: p.tipo === 'adulto' ? 'Foto do RG/CNH' : 'Foto do RG ou certidão de nascimento' });
  if (bebe && !p.foto_rg) out.push({ codigo: 'rg', texto: 'Foto da certidão de nascimento' });
  if (!p.cpf && p.tipo === 'adulto') out.push({ codigo: 'cpf', texto: 'CPF' });
  if (!p.foto_rosto && !bebe) out.push({ codigo: 'rosto', texto: 'Foto do rosto' });
  if (precisaAutorizacao(p)) {
    const a = autorizacaoDe(p.id);
    if (!a || a.status !== 'Autorizado') out.push({ codigo: 'autorizacao', texto: 'Autorização assinada pelo responsável' });
  }
  const f = finance(p.id);
  if (f && !f.quitado) out.push({ codigo: 'pagamento', texto: `Pagamento (faltam R$ ${f.falta.toFixed(2).replace('.', ',')})` });
  return out;
}

/** Promove para "Finalizado" quando pago/isento + documentos ok (regra da planilha: só após o pagamento). */
export function reavaliarStatus(personId) {
  const p = get('people', personId);
  if (!p || ['Bloqueado', 'Cancelado', 'Lista de espera'].includes(p.status)) return p;
  const f = finance(personId);
  const pend = pendencias(p).filter((x) => x.codigo !== 'pagamento');
  if (f.quitado && !pend.length && ['Pré-cadastro', 'Em análise', 'Aprovado', 'Enviado Secretaria', 'mensagem enviada'].includes(p.status)) {
    save('people', { id: personId, status: 'Finalizado' });
  }
  return get('people', personId);
}

export function termoAutorizacao(menor, resp = {}) {
  const ev = { nome: setting('evento_nome'), ini: setting('evento_inicio'), fim: setting('evento_fim'), local: setting('evento_local') };
  const fmt = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('pt-BR') : '__/__/____');
  return `TERMO DE AUTORIZAÇÃO E RESPONSABILIDADE – ${ev.nome.toUpperCase()}

Eu, ${resp.nome || '____________________'}, CPF ${resp.cpf || '______________'}, RG ${resp.rg || '______________'}, na qualidade de ${resp.parentesco || 'responsável legal'} de ${menor.nome}, nascido(a) em ${menor.nascimento ? new Date(menor.nascimento + 'T12:00:00').toLocaleDateString('pt-BR') : '__/__/____'}, AUTORIZO expressamente a participação do(a) menor no evento "${ev.nome}", de ${fmt(ev.ini)} a ${fmt(ev.fim)}${ev.local ? `, em ${ev.local}` : ''}, incluindo deslocamento, hospedagem, alimentação e atividades programadas, ${resp.acompanhante ? `acompanhado(a) por ${resp.acompanhante}` : 'sob os cuidados da organização do evento'}.

Declaro que:
1. As informações de saúde, alergias e medicamentos fornecidas na inscrição são verdadeiras e autorizo a organização a acionar atendimento médico de urgência, se necessário, comunicando-me imediatamente.
2. Estou ciente das regras do evento e me responsabilizo por eventuais danos causados pelo(a) menor.
3. Autorizo o tratamento dos dados pessoais do(a) menor (inclusive foto de documento) exclusivamente para a organização do evento, nos termos da LGPD (Lei 13.709/2018, art. 14), podendo revogar esta autorização a qualquer momento mediante contato com a organização.
4. Meu telefone de contato durante o evento: ${resp.tel || '____________________'}.

Fundamento: Estatuto da Criança e do Adolescente (Lei 8.069/1990, arts. 83 a 85) e Resolução CNJ 295/2019.

Data: ${new Date().toLocaleDateString('pt-BR')}`;
}
