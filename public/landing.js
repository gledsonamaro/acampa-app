const $ = (s, el = document) => el.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '');
const img = (f) => '/site-img/' + encodeURIComponent(f);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const dateOf = (iso) => new Date(iso + 'T00:00:00');

/** Texto simples → parágrafos e lista (linhas iniciadas por "- "). Tudo escapado. */
function corpo(t) {
  const out = []; let lista = [];
  const fecha = () => { if (lista.length) { out.push(`<ul>${lista.map((x) => `<li>${h(x)}</li>`).join('')}</ul>`); lista = []; } };
  for (const l of String(t || '').split(/\r?\n/)) { if (/^\s*[-•*]\s+/.test(l)) lista.push(l.replace(/^\s*[-•*]\s+/, '')); else { fecha(); if (l.trim()) out.push(`<p>${h(l)}</p>`); } }
  fecha(); return out.join('');
}
/** "Sexta: chegada" → cartões de dia. Só vira linha do tempo se a maioria das linhas tiver esse formato. */
function timeline(t) {
  const ls = String(t || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const itens = ls.map((l) => l.match(/^([^:]{2,28}):\s*(.+)$/)).filter(Boolean);
  if (ls.length < 2 || itens.length < ls.length * 0.6) return null;
  return `<div class="tl">${itens.map((m) => `<div class="day rv"><span class="label" style="margin:0 0 4px;font-size:12px">${h(m[1])}</span><h3>${h(m[2].split(/[.;]/)[0].slice(0, 60))}</h3>${m[2].length > 60 || /[.;]/.test(m[2]) ? `<p>${h(m[2].slice(m[2].split(/[.;]/)[0].length).replace(/^[.;]\s*/, ''))}</p>` : ''}</div>`).join('')}</div>`;
}
/** "Pergunta? Resposta" (na mesma linha ou na seguinte) → sanfona. */
function faq(t) {
  const qs = [];
  for (const l of String(t || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    const m = l.match(/^(.+?\?)\s*(.*)$/);
    if (m) qs.push([m[1], m[2]]); else if (qs.length) qs.at(-1)[1] += (qs.at(-1)[1] ? ' ' : '') + l;
  }
  if (!qs.length) return null;
  return `<div class="faq">${qs.map(([q, a]) => `<details class="rv"><summary>${h(q)}</summary><p>${h(a || 'Fale com a organização para mais detalhes.')}</p></details>`).join('')}</div>`;
}
const CENA = `<svg class="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs>
 <linearGradient id="ceu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b2236"/><stop offset=".42" stop-color="#4b3f79"/><stop offset=".72" stop-color="#e08a52"/><stop offset="1" stop-color="#f7c873"/></linearGradient>
 <radialGradient id="sol" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff6c8"/><stop offset=".35" stop-color="#ffd37a" stop-opacity=".9"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
 <radialGradient id="fogo" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffb347" stop-opacity=".75"/><stop offset="1" stop-color="#ff6a1a" stop-opacity="0"/></radialGradient></defs>
 <g class="lay sky"><rect width="1600" height="900" fill="url(#ceu)"/><circle class="glow" cx="1180" cy="560" r="240" fill="url(#sol)"/>
  <g class="stars" fill="#fff">${Array.from({ length: 60 }, (_, i) => `<circle style="animation-delay:${(i * 0.37) % 3.4}s" cx="${(i * 197) % 1600}" cy="${(i * 83) % 380}" r="${i % 5 ? 1.2 : 2.1}"/>`).join('')}</g></g>
 <g class="lay far"><path d="M0 640 L180 470 L330 600 L520 400 L720 610 L900 480 L1100 640 L1300 450 L1600 640 V980 H0Z" fill="#3b3560" opacity=".8"/></g>
 <g class="lay mid"><path d="M0 720 L220 560 L400 690 L620 520 L860 700 L1080 560 L1330 720 L1600 600 V980 H0Z" fill="#244a43"/>
  <g fill="#16352b">${[60, 150, 250, 1350, 1450, 1540].map((x, i) => `<path d="M${x} ${790 - (i % 3) * 14} l-34 90 h68z M${x} ${745 - (i % 3) * 14} l-28 70 h56z M${x} ${705 - (i % 3) * 14} l-22 56 h44z"/>`).join('')}</g></g>
 <g class="lay near"><path d="M0 800 Q400 760 800 800 T1600 790 V980 H0Z" fill="#0f2a22"/>
  <circle cx="846" cy="780" r="150" fill="url(#fogo)" class="glow"/>
  <g><path d="M640 805 l100 -120 l100 120z" fill="#f4c542"/><path d="M740 685 l-26 120 h52z" fill="#b8721f"/><path d="M930 815 l80 -96 l80 96z" fill="#e8702a"/><path d="M1010 719 l-20 96 h40z" fill="#8f3f10"/><path d="M520 812 l60 -70 l60 70z" fill="#4f9a6c"/></g>
  <g transform="translate(838 800)"><path class="flame" d="M0 0 q-14 -28 0 -52 q8 22 22 20 q-6 18 -22 32z" fill="#ffb347"/><path class="flame" style="animation-delay:.3s" d="M-4 0 q-8 -16 2 -30 q4 14 12 14 q-2 10 -14 16z" fill="#ff6a1a"/></g></g></svg>`;
const WAVE = (cor) => `<div class="waves"><svg viewBox="0 0 1440 140" preserveAspectRatio="none" aria-hidden="true"><path fill="${cor}" d="M0 80 C 180 20 360 20 540 70 S 900 130 1080 80 S 1320 20 1440 60 V140 H0Z"/></svg></div>`;

(async () => {
  const prev = new URLSearchParams(location.search).get('preview') === '1';
  const d = await (await fetch('/api/site-publico' + (prev ? '?preview=1' : ''))).json();
  const app = $('#app');
  if (!d.publicado && !d.preview) { document.title = d.evento.nome; app.innerHTML = `<div class="soon"><div><div style="font-size:72px">🏕️</div><h1>${h(d.evento.nome)}</h1><p>Em breve, todas as informações por aqui.</p></div></div>`; return; }
  document.title = d.titulo;
  const e = d.evento;
  const wa = d.whatsapp ? `https://wa.me/${d.whatsapp}?text=${encodeURIComponent('Olá! Quero me inscrever no ' + d.titulo)}` : null;
  const ini = e.inicio ? dateOf(e.inicio) : null, fim = e.fim ? dateOf(e.fim) : null;
  const ndias = ini && fim ? Math.round((fim - ini) / 864e5) + 1 : 0;
  const palavras = d.titulo.trim().split(/\s+/); const destaque = (() => { for (let i = palavras.length - 1; i >= 0; i--) if (/^(20\d\d|carnaval|acampamento)$/i.test(palavras[i])) return i; return palavras.length - 1; })();
  const titulo = palavras.map((w, i) => `<span class="w" style="animation-delay:${0.15 + i * 0.12}s">${i === destaque ? `<em>${h(w)}</em>` : h(w)}</span>`).join(' ');
  const itensMq = [d.titulo, d.subtitulo, ini ? `${dmy(e.inicio).slice(0, 5)} a ${dmy(e.fim).slice(0, 5)}` : '', e.local, 'Para toda a família'].filter(Boolean);
  const faixa = itensMq.map((t) => `<span>${h(t)}</span><i>✦</i>`).join('');
  const nav = d.secoes.slice(0, 2).map((s, i) => `<a class="l" href="#s${i}">${h(s.titulo.length > 18 ? s.titulo.slice(0, 16) + '…' : s.titulo)}</a>`).join('') + (d.fotos.length ? '<a class="l" href="#fotos">Fotos</a>' : '') + '<a class="l" href="#inscricao">Como participar</a>';
  const stats = [ndias ? ['🗓️', ndias, 'dias de acampamento'] : null, ini && fim ? ['⏰', `${DIAS[ini.getDay()].slice(0, 3)} a ${DIAS[fim.getDay()].slice(0, 3)}`, `${dmy(e.inicio).slice(0, 5)} a ${dmy(e.fim).slice(0, 5)}`] : null, e.local ? ['📍', 'Local', e.local] : null, ['👨‍👩‍👧', 'Família', 'todas as idades']].filter(Boolean);

  app.innerHTML = `<nav class="top" id="nav"><a class="logo" href="#topo">🏕️ <span>${h(d.titulo)}</span></a>${nav}${wa ? `<a class="btn p sm" href="${wa}">Inscrever-se</a>` : '<a class="btn p sm" href="/consulta.html">Minha inscrição</a>'}</nav>
  <div class="progress" id="prog"></div><header class="hero" id="topo">${d.hero ? `<div class="bg" style="background-image:url('${img(d.hero)}')"></div>` : CENA}
   ${Array.from({ length: 18 }, (_, i) => `<span class="fly" style="left:${(i * 53 + 7) % 96}%;top:${42 + ((i * 37) % 50)}%;animation-delay:${(i * 0.9) % 9}s;animation-duration:${7 + (i % 5)}s"></span>`).join('')}
   <div class="in"><span class="eyebrow">${ini ? `🗓️ ${dmy(e.inicio)} a ${dmy(e.fim)}` : '🏕️ Acampamento'}</span><h1>${titulo}</h1>${d.subtitulo ? `<p class="sub">${h(d.subtitulo)}</p>` : ''}
    <div class="pills">${e.local ? `<span>📍 ${h(e.local)}</span>` : ''}${ndias ? `<span>⏳ ${ndias} dias</span>` : ''}<span>👨‍👩‍👧 Para toda a família</span></div>
    <div class="cta">${wa ? `<a class="btn p" href="${wa}">💬 Quero me inscrever</a>` : ''}<a class="btn g" href="/consulta.html">🔎 Consultar minha inscrição</a></div><div id="count"></div></div>
   <span class="scroll"></span>${WAVE('var(--sand)')}</header>
  <div class="mqw" aria-hidden="true"><div class="mq"><div>${faixa}${faixa}${faixa}</div><div>${faixa}${faixa}${faixa}</div></div></div>
  <div class="stats">${stats.map(([ic, a, b]) => `<div class="stat rv"><div class="ic">${ic}</div><b>${h(a)}</b><span>${h(b)}</span></div>`).join('')}</div>
  ${d.secoes.map((s, i) => { const t = /programa/i.test(s.titulo) ? timeline(s.corpo) : /pergunta|d[úu]vida|faq/i.test(s.titulo) ? faq(s.corpo) : null; const rich = t || null;
    return `<section class="s ${i % 2 ? 'alt' : ''}" id="s${i}"><div class="wrap">${rich ? `<div class="rv"><span class="label">${String(i + 1).padStart(2, '0')}</span><h2>${h(s.titulo)}</h2></div>${rich}` : `<div class="two ${s.imagem ? 'img' : ''} ${i % 2 ? 'rev' : ''}"><div class="txt rv"><span class="label">${String(i + 1).padStart(2, '0')}</span><h2>${h(s.titulo)}</h2>${corpo(s.corpo)}</div>${s.imagem ? `<div class="ph rv"><img loading="lazy" src="${img(s.imagem)}" alt="${h(s.titulo)}"></div>` : ''}</div>`}</div></section>`; }).join('')}
  <section class="s" id="inscricao"><div class="wrap"><div class="rv"><span class="label">Inscrição</span><h2>Como participar</h2></div>
   <div class="steps"><div class="step rv"><span class="n">1</span><div class="ico">💬</div><h3>Chame no WhatsApp</h3><p>Mande uma mensagem e informe seu CPF. Se você já participou, é só confirmar os dados que já temos.</p></div>
   <div class="step rv"><span class="n">2</span><div class="ico">🪪</div><h3>Complete seu cadastro</h3><p>Receba seu link pessoal para preencher os dados, enviar o documento e cadastrar filhos e bebês.</p></div>
   <div class="step rv"><span class="n">3</span><div class="ico">✅</div><h3>Envie o comprovante</h3><p>Pague e mande a foto do comprovante no mesmo WhatsApp. A confirmação vem por lá.</p></div></div>
   <div class="cta rv" style="margin-top:34px;justify-content:flex-start">${wa ? `<a class="btn p" href="${wa}" style="--x:1">💬 Começar minha inscrição</a>` : ''}<a class="btn" style="background:var(--f3);color:#fff" href="/consulta.html">🔎 Consultar minha inscrição</a></div></div></section>
  ${d.fotos.length ? `<section class="s alt" id="fotos"><div class="wrap"><div class="rv"><span class="label">Momentos</span><h2>Fotos que contam a história</h2></div><div class="gal ${d.fotos.length < 5 ? 'few' : ''}">${d.fotos.map((f, i) => `<figure class="rv" data-i="${i}"><img loading="lazy" src="${img(f.arquivo)}" alt="${h(f.legenda || 'Foto do acampamento')}">${f.legenda ? `<figcaption>${h(f.legenda)}</figcaption>` : ''}</figure>`).join('')}</div></div></section>` : ''}
  <div class="final"><h2 class="rv">Vem viver isso com a gente!</h2><p class="rv">${wa ? 'Faça sua inscrição em poucos minutos, direto pelo WhatsApp. Já se inscreveu? Consulte a situação com seu CPF.' : 'Já se inscreveu? Consulte a situação da sua inscrição com o seu CPF.'}</p><div class="cta rv">${wa ? `<a class="btn p" href="${wa}">💬 Inscrever pelo WhatsApp</a>` : ''}<a class="btn g" href="/consulta.html">🔎 Consultar minha inscrição</a></div></div>
  <div class="bunting"></div><footer><b>${h(d.titulo)}</b>${ini ? ` · ${dmy(e.inicio)} a ${dmy(e.fim)}` : ''}${e.local ? ` · ${h(e.local)}` : ''}${e.mapa ? ` · <a href="${h(e.mapa)}" target="_blank" rel="noopener">Como chegar</a>` : ''}<br><small>${h(d.rodape || '')}</small></footer>
  ${wa ? `<a class="wa" href="${wa}" aria-label="Falar no WhatsApp">💬 <span>Inscrição pelo WhatsApp</span></a>` : ''}${d.preview ? '<div class="prev">👀 Pré-visualização — esta página ainda não está publicada</div>' : ''}`;

  // barra de navegação sólida ao rolar
  const nv = $('#nav'), pr = $('#prog'), sc = $('.hero .scene'); let tick2 = false;
  const onScroll = () => { if (tick2) return; tick2 = true; requestAnimationFrame(() => { tick2 = false; nv.classList.toggle('solid', scrollY > 40); const max = document.documentElement.scrollHeight - innerHeight; pr.style.width = (max > 0 ? (scrollY / max) * 100 : 0) + '%'; if (sc && scrollY < innerHeight * 1.2) sc.style.setProperty('--p', scrollY); }); };
  onScroll(); addEventListener('scroll', onScroll, { passive: true });
  // contagem regressiva
  const ct = $('#count');
  if (ini) { const tick = () => { const agora = new Date(); if (agora > new Date(fim.getTime() + 864e5)) { ct.innerHTML = '<div class="count msg">Até o próximo! 🙏</div>'; return; } if (agora >= ini) { ct.innerHTML = '<div class="count msg">🔥 Está acontecendo agora!</div>'; return; }
      const ms = ini - agora, dd = Math.floor(ms / 864e5), hh = Math.floor(ms / 36e5) % 24, mm = Math.floor(ms / 6e4) % 60;
      ct.innerHTML = `<div class="count"><div><b>${dd}</b><small>dias</small></div><div><b>${hh}</b><small>horas</small></div><div><b>${mm}</b><small>min</small></div></div>`; };
    tick(); setInterval(tick, 30000); }
  // animação ao rolar
  const io = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { threshold: 0.12 });
  document.querySelectorAll('.rv').forEach((el, i) => { el.style.transitionDelay = (i % 4) * 70 + 'ms'; io.observe(el); });
  // galeria com navegação
  let gi = 0; const fl = d.fotos;
  const abre = (i) => { gi = (i + fl.length) % fl.length; let lb = $('.lb'); if (!lb) { lb = document.createElement('div'); lb.className = 'lb'; lb.innerHTML = '<button class="x" aria-label="Fechar">✕</button><button class="pv" aria-label="Anterior">‹</button><img alt=""><p></p><button class="nx" aria-label="Próxima">›</button>'; document.body.append(lb);
      lb.onclick = (ev) => { if (ev.target.closest('.x') || ev.target === lb) lb.remove(); else if (ev.target.closest('.pv')) abre(gi - 1); else if (ev.target.closest('.nx')) abre(gi + 1); }; }
    $('img', lb).src = img(fl[gi].arquivo); $('p', lb).textContent = fl[gi].legenda || ''; };
  $('.gal')?.addEventListener('click', (ev) => { const f = ev.target.closest('figure'); if (f) abre(Number(f.dataset.i)); });
  addEventListener('keydown', (ev) => { const lb = $('.lb'); if (!lb) return; if (ev.key === 'Escape') lb.remove(); if (ev.key === 'ArrowRight') abre(gi + 1); if (ev.key === 'ArrowLeft') abre(gi - 1); });
})();
