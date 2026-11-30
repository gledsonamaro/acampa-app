// Central de informações: textos (com imagem) para os acampantes — portal, WhatsApp e avisos.
import { all, get, one, save, setting } from './db.js';

export const CATEGORIAS = ['Chegada e saída', 'Acomodação', 'Inscrição e pagamento', 'Menores e autorização', 'Voluntários', 'O que levar', 'Programação', 'Refeições', 'Regras e convivência', 'Saúde e segurança', 'Local e mapa', 'Transporte', 'Cantina', 'Contatos', 'Outros'];

const dmy = (d) => (d ? d.split('-').reverse().join('/') : '__/__');
/** Modelos de partida — entram como RASCUNHO (não publicados), com lacunas a preencher. Nada é inventado. */
export function modelos() {
  const ini = dmy(setting('evento_inicio')), fim = dmy(setting('evento_fim'));
  const pix = setting('pix_chave') ? `${setting('pix_chave')}${setting('pix_nome') ? ' (' + setting('pix_nome') + ')' : ''}` : '__';
  // Conteúdo baseado nas opções do formulário/planilha de inscrição; o que não consta lá fica como "__" para você preencher.
  return [
    ['Chegada e saída', 'Chegada e saída', `Evento: ${ini} a ${fim} (sexta a terça).\nA maior parte do grupo chega na sexta e sai na terça; quem vier por menos dias informou isso na inscrição.\nHorário de chegada: a partir das __h.\nHorário de saída: até às __h.\nRecepção/portaria: __ (responsável: __).`],
    ['Acomodação', 'Alojamentos e barracas', 'Alojamento: separado por sexo (masculino e feminino). Leve colchão e roupa de cama.\nBarraca: quem vai acampar deve informar à organização o tamanho e as dimensões da barraca (depois da confirmação da inscrição) para reservar o espaço.\nO número da sua barraca/alojamento será informado na chegada: __.'],
    ['Transporte', 'Transporte: carro e ônibus', 'Carro: informe marca, modelo e placa na inscrição. Na chegada, retire a tag do veículo na portaria. Estacionamento: __.\nÔnibus: saída na sede às __h (ida) e retorno às __h (volta). Chegue com 30 minutos de antecedência e leve documento com foto.'],
    ['Inscrição e pagamento', 'Pagamento da inscrição', `Valores: adulto R$ ${setting('preco_adulto')}, adolescente R$ ${setting('preco_adolescente')}, criança R$ ${setting('preco_crianca')}, bebê R$ ${setting('preco_bebe')}.\nPix: ${pix}.\nPara dar baixa, envie a foto ou o PDF do comprovante aqui no WhatsApp: o sistema lê e confirma. Se algo não bater, a organização confere e avisa você.\nParcelamento: __ (datas limite: __).`],
    ['Menores e autorização', 'Crianças, bebês e adolescentes', `Bebês e crianças são inscritos pelos pais/responsáveis, com certidão de nascimento.\nAdolescentes a partir de ${setting('autorizacao_idade_minima')} anos precisam da autorização do pai, mãe ou responsável legal (assinada na tela ou termo assinado), com foto do documento do responsável (ECA, arts. 83 a 85).\nMenores ficam sempre sob a responsabilidade do responsável ou do acompanhante informado.`],
    ['O que levar', 'O que levar', 'Documento com foto (RG/CNH); para menores, certidão de nascimento.\nColchão/colchonete, roupa de cama e toalhas.\nHigiene pessoal, lanterna, repelente e protetor solar.\nRoupas para frio e para chuva.\nMedicamentos de uso contínuo (com receita).\nQuem vai de barraca: a barraca e o que for necessário para montá-la.'],
    ['Refeições', 'Refeições e restrições alimentares', 'Horários: café __h · almoço __h · jantar __h.\nAlergias e restrições informadas na inscrição são repassadas à cozinha. Se algo mudou, avise a organização.'],
    ['Programação', 'Programação do evento', 'Sexta: __\nSábado: __\nDomingo: __\nSegunda: __\nTerça: __'],
    ['Voluntários', 'Voluntários: como ajudar', 'Há equipes de Limpeza, Cozinha, Servir durante as refeições e Infantil. Quem se inscreveu como voluntário receberá as tarefas pelo WhatsApp do responsável do setor.\nPara entrar em uma equipe, fale com a organização: __.'],
    ['Cantina', 'Como funciona a cantina', 'O crédito da cantina é pré-pago, por Pix ou cartão.\nPara colocar crédito por Pix, envie o comprovante aqui no WhatsApp e escreva "cantina".\nO saldo é lançado na sua conta e abatido a cada consumo. Saldo não utilizado: __.'],
    ['Regras e convivência', 'Regras e convivência', 'Respeito aos horários de silêncio (__h às __h).\nAlojamentos separados por sexo.\nÁlcool e fumo: __.\nCuide do espaço: descarte o lixo nos locais indicados.'],
    ['Saúde e segurança', 'Saúde e segurança', 'Enfermaria/primeiros socorros: __ (responsável: __).\nMedicamentos, alergias e plano de saúde informados na inscrição ficam com a equipe de saúde.\nEm emergência, procure imediatamente a organização: __.\nHospital mais próximo: __.'],
    ['Local e mapa', 'Como chegar e mapa do local', `Local: ${setting('evento_local') || 'chácara __'}\nEndereço/ponto de referência: __\nLink do mapa: ${setting('evento_mapa') || '__'}`],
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
