// Central de informações: textos (com imagem) para os acampantes — portal, WhatsApp e avisos.
import { all, get, one, save, setting } from './db.js';

export const CATEGORIAS = ['Chegada e saída', 'O que levar', 'Programação', 'Refeições', 'Regras e convivência', 'Saúde e segurança', 'Local e mapa', 'Transporte', 'Cantina', 'Contatos', 'Outros'];

const dmy = (d) => (d ? d.split('-').reverse().join('/') : '__/__');
/** Modelos de partida — entram como RASCUNHO (não publicados), com lacunas a preencher. Nada é inventado. */
export function modelos() {
  const ini = dmy(setting('evento_inicio')), fim = dmy(setting('evento_fim'));
  return [
    ['Chegada e saída', 'Horários de chegada e saída', `Evento: ${ini} a ${fim}.\nChegada: a partir das __h do dia __.\nSaída: até às __h do dia __.\nPortaria/recepção: __ (responsável: __).`],
    ['O que levar', 'O que levar', 'Documento com foto (RG/CNH) e, para menores, certidão.\nColchão/colchonete, roupa de cama e toalhas.\nItens de higiene pessoal, lanterna, repelente e protetor solar.\nRoupas para frio e para chuva.\nMedicamentos de uso contínuo (com receita).\nBarraca (quem for acampar): tamanho informado à organização.'],
    ['Programação', 'Programação do evento', 'Sexta: __\nSábado: __\nDomingo: __\nSegunda: __\nTerça: __'],
    ['Refeições', 'Refeições e restrições alimentares', 'Horários: café __h · almoço __h · jantar __h.\nAlergias e restrições já informadas na inscrição são repassadas à cozinha. Avise a organização se algo mudou.'],
    ['Regras e convivência', 'Regras e convivência', 'Respeito aos horários de silêncio (__h às __h).\nAlojamentos separados por sexo.\nMenores sempre sob a responsabilidade do seu responsável/acompanhante.\nÁlcool e fumo: __.'],
    ['Saúde e segurança', 'Saúde e segurança', 'Enfermaria/primeiros socorros: __ (responsável: __).\nEm emergência, procure imediatamente a organização: __.\nHospital mais próximo: __.'],
    ['Local e mapa', 'Como chegar e mapa do local', `Local: ${setting('evento_local') || '__'}\nLink do mapa: ${setting('evento_mapa') || '__'}\nEstacionamento: __.`],
    ['Transporte', 'Transporte (carro e ônibus)', 'Ônibus: saída da sede às __h; volta às __h.\nCarros: apresente a tag na portaria; estacionamento em __.'],
    ['Cantina', 'Como funciona a cantina', 'Crédito pré-pago por Pix (envie o comprovante aqui no WhatsApp e escreva "cantina").\nO saldo é consultado na hora pelo responsável da cantina.\nSaldo não utilizado: __.'],
    ['Contatos', 'Contatos da organização', 'Organização geral: __\nSecretaria: __\nEmergência: __'],
  ];
}
export function semear() {
  if (one('SELECT COUNT(*) n FROM infos WHERE deleted=0').n) return 0;
  let n = 0;
  for (const [categoria, titulo, corpo] of modelos()) save('infos', { categoria, titulo, corpo, publicado: 0, ordem: n++ });
  return n;
}
export const publicadas = () => all('SELECT * FROM infos WHERE deleted=0 AND publicado=1 ORDER BY fixado DESC, ordem, titulo COLLATE NOCASE');
export const temLacuna = (i) => /__/.test(i.corpo || '');

export function salvarInfo(d) {
  if (!d.titulo?.trim() || !d.corpo?.trim()) throw new Error('Título e texto são obrigatórios');
  const r = { id: d.id, titulo: d.titulo.trim(), categoria: d.categoria || 'Outros', corpo: d.corpo.trim(), fixado: d.fixado ? 1 : 0, publicado: d.publicado ? 1 : 0, ordem: Number(d.ordem) || 0 };
  if (d.imagem !== undefined) r.imagem = d.imagem;
  return get('infos', save('infos', r));
}
