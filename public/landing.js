const $ = (s) => document.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '');
const img = (f) => '/site-img/' + encodeURIComponent(f);
/** Texto simples → parágrafos e listas (linhas iniciadas por "- "). Tudo escapado. */
function corpo(t) {
  const out = []; let lista = [];
  const fecha = () => { if (lista.length) { out.push(`<ul>${lista.map((x) => `<li>${h(x)}</li>`).join('')}</ul>`); lista = []; } };
  for (const l of String(t || '').split(/\r?\n/)) { if (/^\s*[-•*]\s+/.test(l)) lista.push(l.replace(/^\s*[-•*]\s+/, '')); else { fecha(); if (l.trim()) out.push(`<p>${h(l)}</p>`); } }
  fecha(); return out.join('');
}
(async () => {
  const prev = new URLSearchParams(location.search).get('preview') === '1';
  const d = await (await fetch('/api/site-publico' + (prev ? '?preview=1' : ''))).json();
  if (!d.publicado && !d.preview) { document.title = d.evento.nome; $('#app').innerHTML = `<div class="soon"><div><div style="font-size:64px">🏕️</div><h1>${h(d.evento.nome)}</h1><p class="mut">Em breve, todas as informações por aqui.</p></div></div>`; return; }
  document.title = d.titulo;
  const e = d.evento;
  const wa = d.whatsapp ? `https://wa.me/${d.whatsapp}?text=${encodeURIComponent('Olá! Quero me inscrever no ' + d.titulo)}` : null;
  $('#app').innerHTML = `${d.preview ? '<div class="prev">👀 Pré-visualização — esta página ainda não está publicada</div>' : ''}
  <header class="hero" ${d.hero ? `style="background-image:url('${img(d.hero)}')"` : ''}><div><h1>${h(d.titulo)}</h1>${d.subtitulo ? `<p class="sub">${h(d.subtitulo)}</p>` : ''}
    <div class="chips">${e.inicio ? `<span>📅 ${dmy(e.inicio)} a ${dmy(e.fim)}</span>` : ''}${e.local ? `<span>📍 ${h(e.local)}</span>` : ''}</div>
    <div class="cta">${wa ? `<a class="p" href="${wa}">💬 Quero me inscrever</a>` : ''}<a class="s" href="/consulta.html">🔎 Consultar minha inscrição</a></div></div></header><div class="flags"></div>
  ${d.secoes.map((s, i) => `<section class="s" id="s${i}"><div class="row2 ${s.imagem ? 'img' : ''}"><div><h2>${h(s.titulo)}</h2><div class="t">${corpo(s.corpo)}</div></div>${s.imagem ? `<div class="im"><img loading="lazy" src="${img(s.imagem)}" alt="${h(s.titulo)}"></div>` : ''}</div></section>`).join('')}
  ${d.fotos.length ? `<section class="s"><h2>📸 Fotos</h2><div class="gal">${d.fotos.map((f) => `<figure data-f="${h(f.arquivo)}" data-l="${h(f.legenda || '')}"><img loading="lazy" src="${img(f.arquivo)}" alt="${h(f.legenda || 'Foto do acampamento')}">${f.legenda ? `<figcaption>${h(f.legenda)}</figcaption>` : ''}</figure>`).join('')}</div></section>` : ''}
  <div class="band"><h2 style="margin:0 0 10px;color:var(--pri)">Vem com a gente! 🏕️</h2><div class="cta">${wa ? `<a class="p" href="${wa}">💬 Inscrever pelo WhatsApp</a>` : ''}<a class="s" style="color:var(--pri);border-color:var(--pri)" href="/consulta.html">Consultar minha inscrição</a></div></div>
  <footer>${h(d.rodape || d.titulo)}${e.mapa ? ` · <a href="${h(e.mapa)}" target="_blank" rel="noopener">Como chegar</a>` : ''}</footer>`;
  document.querySelector('.gal')?.addEventListener('click', (ev) => { const f = ev.target.closest('figure'); if (!f) return; const lb = document.createElement('div'); lb.className = 'lb'; lb.innerHTML = `<img src="${img(f.dataset.f)}" alt="">${f.dataset.l ? `<p>${h(f.dataset.l)}</p>` : ''}`; lb.onclick = () => lb.remove(); document.body.append(lb); });
})();
