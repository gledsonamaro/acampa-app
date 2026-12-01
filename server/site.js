// Página pública do acampamento (landing): textos, programação e fotos editáveis por administradores e editores.
import { all, one, get, save, setting, setSetting, softDelete, FILES_DIR } from './db.js';

export const SECOES_MODELO = [
  ['O que é o acampamento', 'Conte em poucas linhas o que é o acampamento, quem organiza e para quem ele é.'],
  ['O que acontece', '- Momentos de louvor e comunhão\n- Atividades para todas as idades\n- Espaço infantil\n- Refeições em conjunto\n- Noites especiais'],
  ['Programação', 'Sexta: chegada e acolhida\nSábado: __\nDomingo: __\nSegunda: __\nTerça: encerramento e retorno'],
  ['Hospedagem e alimentação', 'Alojamentos masculino e feminino, ou espaço para barracas. Refeições servidas no local.'],
  ['Como participar', 'Faça sua inscrição pelo WhatsApp: o bot pede seu CPF e confirma seus dados. Depois, envie o comprovante do pagamento por lá mesmo.'],
  ['Perguntas frequentes', 'Posso levar meus filhos? Sim! Bebês e crianças são inscritos pelos responsáveis.\nAdolescentes precisam de autorização do responsável.\nComo pago? Por Pix, enviando o comprovante no WhatsApp.'],
];
export function semear() {
  if (one('SELECT COUNT(*) n FROM site_secoes WHERE deleted=0').n) return 0;
  SECOES_MODELO.forEach(([titulo, corpo], i) => save('site_secoes', { titulo, corpo, ordem: i, visivel: 0 }));
  return SECOES_MODELO.length;
}
export const config = () => ({ publicado: Number(setting('site_publicado')) === 1, titulo: setting('site_titulo') || '', subtitulo: setting('site_subtitulo') || '', whatsapp: setting('site_whatsapp') || '', hero: setting('site_hero_imagem') || '', rodape: setting('site_rodape') || '' });
export function salvarConfig(c) {
  for (const k of ['titulo', 'subtitulo', 'whatsapp', 'rodape']) if (c[k] !== undefined) setSetting('site_' + k, String(c[k]).slice(0, 600));
  if (c.publicado !== undefined) setSetting('site_publicado', c.publicado ? 1 : 0);
  return config();
}
export const secoes = (soVisiveis) => all(`SELECT * FROM site_secoes WHERE deleted=0 ${soVisiveis ? 'AND visivel=1' : ''} ORDER BY ordem, created_at`);
export const fotos = () => all('SELECT * FROM site_fotos WHERE deleted=0 ORDER BY ordem, created_at');
export function salvarSecao(d) {
  if (!d.titulo?.trim()) throw new Error('Título é obrigatório');
  const r = { id: d.id, titulo: d.titulo.trim().slice(0, 120), corpo: String(d.corpo || '').slice(0, 6000), visivel: d.visivel ? 1 : 0 };
  if (!d.id) r.ordem = (one('SELECT COALESCE(MAX(ordem),0)+1 n FROM site_secoes WHERE deleted=0').n);
  if (d.imagem !== undefined) r.imagem = d.imagem;
  return get('site_secoes', save('site_secoes', r));
}
export function mover(id, dir) {
  const l = secoes(false); const i = l.findIndex((x) => x.id === id); const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.length) return;
  l.forEach((x, k) => { if (x.ordem !== k) save('site_secoes', { id: x.id, ordem: k }); });
  save('site_secoes', { id: l[i].id, ordem: j }); save('site_secoes', { id: l[j].id, ordem: i });
}
/** O que a página pública enxerga. Imagens vão por /site-img/<arquivo> (só arquivos que estão no site). */
export function publico(preview = false) {
  const c = config(); const ev = { nome: setting('evento_nome'), inicio: setting('evento_inicio'), fim: setting('evento_fim'), local: setting('evento_local'), mapa: setting('evento_mapa') };
  if (!c.publicado && !preview) return { publicado: false, evento: { nome: ev.nome } };
  return { publicado: c.publicado, preview: preview && !c.publicado, titulo: c.titulo || ev.nome, subtitulo: c.subtitulo, whatsapp: c.whatsapp.replace(/\D/g, ''), hero: c.hero || null, rodape: c.rodape, evento: ev,
    secoes: secoes(true).map((s) => ({ id: s.id, titulo: s.titulo, corpo: s.corpo, imagem: s.imagem || null })), fotos: fotos().map((f) => ({ arquivo: f.arquivo, legenda: f.legenda })) };
}
export const arquivoDoSite = (nome) => {
  if (!nome) return false;
  return setting('site_hero_imagem') === nome || !!one('SELECT 1 x FROM site_secoes WHERE imagem=? AND deleted=0', nome) || !!one('SELECT 1 x FROM site_fotos WHERE arquivo=? AND deleted=0', nome);
};
export const arquivoDeEditor = (nome) => arquivoDoSite(nome) || !!one('SELECT 1 x FROM infos WHERE imagem=? AND deleted=0', nome);
