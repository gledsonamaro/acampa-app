const $ = (s, el = document) => el.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? d.split('-').reverse().join('/') : '');
const img = (f) => '/site-img/' + encodeURIComponent(f);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const dateOf = (iso) => new Date(iso + 'T00:00:00');
const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }; // pseudo-aleatório estável

/** Texto simples → parágrafos e lista (linhas iniciadas por "- "). Tudo escapado. */
function corpo(t) {
  const out = []; let lista = [];
  const fecha = () => { if (lista.length) { out.push(`<ul>${lista.map((x) => `<li>${h(x)}</li>`).join('')}</ul>`); lista = []; } };
  for (const l of String(t || '').split(/\r?\n/)) { if (/^\s*[-•*]\s+/.test(l)) lista.push(l.replace(/^\s*[-•*]\s+/, '')); else { fecha(); if (l.trim()) out.push(`<p>${h(l)}</p>`); } }
  fecha(); return out.join('');
}
/** "Sexta: chegada" → cartões de trilha (um por dia). Só se a maioria das linhas tiver esse formato. */
function timeline(t) {
  const ls = String(t || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const itens = ls.map((l) => l.match(/^([^:]{2,28}):\s*(.+)$/)).filter(Boolean);
  if (ls.length < 2 || itens.length < ls.length * 0.6) return null;
  const cab = ['plaid', 'plaid g', '', ''], cor = ['', '', 'background:var(--navy)', 'background:var(--wood)'];
  return `<div class="tl">${itens.map((m, i) => { const t1 = m[2].split(/[.;]/)[0].slice(0, 70); const resto = m[2].slice(t1.length).replace(/^[.;]\s*/, '');
    return `<div class="day rv"><div class="hd ${cab[i % 4]}" style="${cor[i % 4]}">${h(m[1])}</div><div class="bd"><h3>${h(t1)}</h3>${resto ? `<p>${h(resto)}</p>` : ''}</div></div>`; }).join('')}</div>`;
}
/** "Pergunta? Resposta" (mesma linha ou seguinte) → sanfona. */
function faq(t) {
  const qs = [];
  for (const l of String(t || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    const m = l.match(/^(.+?\?)\s*(.*)$/);
    if (m) qs.push([m[1], m[2]]); else if (qs.length) qs.at(-1)[1] += (qs.at(-1)[1] ? ' ' : '') + l;
  }
  if (!qs.length) return null;
  return `<div class="faq">${qs.map(([q, a]) => `<details class="rv"><summary>${h(q)}</summary><p>${h(a || 'Fale com a organização para mais detalhes.')}</p></details>`).join('')}</div>`;
}

// ---------- ilustrações (estilo pôster de parque nacional) ----------
const pine = (x, y, s, c) => `<g fill="${c}"><rect x="${x - 4 * s}" y="${y}" width="${8 * s}" height="${24 * s}"/><path d="M${x} ${y - 124 * s} l${-44 * s} ${72 * s} h${88 * s}z M${x} ${y - 82 * s} l${-54 * s} ${82 * s} h${108 * s}z M${x} ${y - 36 * s} l${-64 * s} ${66 * s} h${128 * s}z"/></g>`;
/** Linha de pinheiros para as bordas das seções. */
const TREES = (cor) => { let p = ''; for (let x = -20, i = 0; x < 1480; x += 34, i++) { const a = 40 + rnd(i) * 70, w = 20 + rnd(i + 9) * 12; p += `M${x} 140 L${x + w / 2} ${140 - a} L${x + w} 140 Z `; } return `<div class="pines"><svg viewBox="0 0 1440 140" preserveAspectRatio="none" aria-hidden="true"><path fill="${cor}" d="${p}M0 130 H1440 V140 H0Z"/></svg></div>`; };
const CENA = `<svg class="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs>
 <linearGradient id="ceu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f3a5a"/><stop offset=".34" stop-color="#3b7b84"/><stop offset=".6" stop-color="#f0c98a"/><stop offset=".82" stop-color="#f3a85a"/><stop offset="1" stop-color="#e9884a"/></linearGradient>
 <linearGradient id="lago" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1b46c"/><stop offset=".5" stop-color="#6aa0a0"/><stop offset="1" stop-color="#2c6a6a"/></linearGradient></defs>
 <g class="lay sky"><rect width="1600" height="900" fill="url(#ceu)"/>
  <circle cx="1010" cy="560" r="230" fill="#fff1c4" opacity=".18"/><circle cx="1010" cy="560" r="165" fill="#fff1c4" opacity=".3"/><circle cx="1010" cy="560" r="105" fill="#fff4cf"/>
  <g class="cloud" fill="#fbf1d6" opacity=".92"><ellipse cx="330" cy="190" rx="120" ry="24"/><ellipse cx="400" cy="172" rx="70" ry="22"/><ellipse cx="1250" cy="150" rx="150" ry="26"/><ellipse cx="1320" cy="132" rx="80" ry="22"/></g>
  <g fill="none" stroke="#1f3a5a" stroke-width="3" stroke-linecap="round"><path d="M520 300 q14 -14 28 0 q14 -14 28 0"/><path d="M610 340 q10 -10 20 0 q10 -10 20 0"/><path d="M1380 280 q12 -12 24 0 q12 -12 24 0"/></g></g>
 <g class="lay far"><path d="M0 640 L170 450 L300 580 L520 330 L760 610 L990 440 L1210 630 L1430 400 L1600 600 V720 H0Z" fill="#3f6b86"/><g fill="#f4efe0"><path d="M520 330 l-44 60 l30 -14 l24 22 l22 -24 l32 14z"/><path d="M1430 400 l-40 54 l28 -12 l22 20 l20 -22 l28 12z"/><path d="M990 440 l-34 46 l24 -10 l18 16 l18 -18 l22 10z"/></g></g>
 <g class="lay mid"><path d="M0 720 L230 540 L420 670 L650 500 L900 700 L1150 540 L1400 700 L1600 580 V780 H0Z" fill="#2f5d55"/><path d="M0 780 L260 650 L520 760 L760 660 L1000 770 L1260 670 L1600 770 V820 H0Z" fill="#244a42"/></g>
 <g class="lay lake"><rect y="745" width="1600" height="120" fill="url(#lago)"/><g stroke="#fff" stroke-opacity=".4" stroke-width="3" stroke-linecap="round" class="ripple"><path d="M200 780 h120"/><path d="M420 800 h90"/><path d="M1000 770 h150"/><path d="M1260 800 h110"/><path d="M700 790 h80"/></g></g>
 <g class="lay near"><path d="M0 830 Q320 800 640 835 T1280 830 T1600 820 V900 H0Z" fill="#1d3b30"/><path d="M0 860 Q400 840 800 862 T1600 855 V900 H0Z" fill="#14291f"/>
  <g transform="translate(1140 764)"><path d="M-80 0 Q0 26 80 0 L66 12 Q0 30 -66 12Z" fill="#b8432f"/><path d="M-62 4 h124" stroke="#f4efe0" stroke-width="3"/><circle cx="-8" cy="-14" r="10" fill="#e5a63a"/><path d="M-8 -4 v14" stroke="#1d3047" stroke-width="6" stroke-linecap="round"/></g>
  <g transform="translate(620 840)"><path d="M-110 0 L0 -112 L110 0Z" fill="#e5a63a"/><path d="M-110 0 L0 -112 L-22 0Z" fill="#c98622"/><path d="M-26 0 L0 -64 L26 0Z" fill="#3a2412"/><path d="M0 -112 V0" stroke="#8c2f22" stroke-width="5"/><path d="M-76 -36 L76 -36" stroke="#b8432f" stroke-width="9"/></g>
  <g transform="translate(900 842)"><path d="M-46 0 l92 -14 M-46 -14 l92 14" stroke="#5b3820" stroke-width="12" stroke-linecap="round"/><path class="flame" d="M0 -10 q-26 -36 0 -76 q12 34 32 28 q-8 34 -32 48z" fill="#ff7a21"/><path class="flame" style="animation-delay:.25s" d="M-4 -10 q-14 -22 2 -46 q6 22 18 20 q-4 18 -20 26z" fill="#ffd166"/></g>
  ${[[70, 880, 2.4], [215, 868, 1.8], [340, 858, 1.25], [1540, 880, 2.4], [1395, 870, 1.9], [1275, 858, 1.3], [480, 850, .8], [1170, 850, .85]].map(([x, y, s]) => pine(x, y, s, '#10241a')).join('')}</g></svg>`;
const PATCH = (titulo, sub, ano) => { const base = [titulo, sub].filter(Boolean).join('  ✦  ').toUpperCase().slice(0, 56); const fs = base.length > 34 ? 12 : 15;
  return `<svg class="patch" viewBox="0 0 200 200" role="img" aria-label="${h(titulo)}"><defs><path id="circ" d="M100,100 m-70,0 a70,70 0 1,1 140,0 a70,70 0 1,1 -140,0"/></defs>
  <circle cx="100" cy="100" r="96" fill="#b8432f" stroke="#2a2018" stroke-width="4"/><circle cx="100" cy="100" r="88" fill="none" stroke="#f7f0dc" stroke-width="2.5" stroke-dasharray="7 5"/>
  <circle cx="100" cy="100" r="53" fill="#1f3a2c" stroke="#f7f0dc" stroke-width="3"/><text font-family="Oswald,Impact,sans-serif" font-weight="600" font-size="${fs}" fill="#f7f0dc" letter-spacing="2"><textPath href="#circ" textLength="428" lengthAdjust="spacing">${h(base)}</textPath></text>
  <text x="100" y="86" text-anchor="middle" font-size="22">⛺</text><text x="100" y="118" text-anchor="middle" font-family="Alfa Slab One,Georgia,serif" font-size="30" fill="#e5a63a">${h(ano || '')}</text><text x="100" y="134" text-anchor="middle" font-family="Oswald,sans-serif" font-size="10" letter-spacing="3" fill="#f7f0dc">EDIÇÃO</text></svg>`; };

(async () => {
  const prev = new URLSearchParams(location.search).get('preview') === '1';
  const d = await (await fetch('/api/site-publico' + (prev ? '?preview=1' : ''))).json();
  const app = $('#app');
  if (!d.publicado && !d.preview) { document.title = d.evento.nome; app.innerHTML = `<div class="soon"><div><div style="font-size:72px">⛺</div><h1>${h(d.evento.nome)}</h1><p>Em breve, tudo sobre o acampamento por aqui!</p></div></div>`; return; }
  document.title = d.titulo;
  const e = d.evento;
  const wa = d.whatsapp ? `https://wa.me/${d.whatsapp}?text=${encodeURIComponent('Olá! Quero me inscrever no ' + d.titulo)}` : null;
  const ini = e.inicio ? dateOf(e.inicio) : null, fim = e.fim ? dateOf(e.fim) : null;
  const ndias = ini && fim ? Math.round((fim - ini) / 864e5) + 1 : 0;
  const ano = ini ? String(ini.getFullYear()) : (d.titulo.match(/20\d\d/) || [''])[0];
  const palavras = d.titulo.trim().split(/\s+/); const destaque = (() => { for (let i = palavras.length - 1; i >= 0; i--) if (/^(20\d\d|carnaval|acampamento)$/i.test(palavras[i])) return i; return palavras.length - 1; })();
  const titulo = palavras.map((w, i) => `<span class="w" style="animation-delay:${0.2 + i * 0.13}s">${i === destaque ? `<em>${h(w)}</em>` : h(w)}</span>`).join(' ');
  const itensMq = [d.titulo, d.subtitulo, ini ? `${dmy(e.inicio).slice(0, 5)} a ${dmy(e.fim).slice(0, 5)}` : '', e.local, 'Para toda a família'].filter(Boolean);
  const faixa = itensMq.map((t) => `<span>${h(t)}</span><i>✦</i>`).join('');
  const nav = d.secoes.slice(0, 2).map((s, i) => `<a class="l" href="#s${i}">${h(s.titulo.length > 18 ? s.titulo.slice(0, 16) + '…' : s.titulo)}</a>`).join('') + (d.fotos.length ? '<a class="l" href="#fotos">Álbum</a>' : '') + '<a class="l" href="#inscricao">Como participar</a>';
  const stats = [ndias ? ['🗓️', ndias, 'dias de acampamento'] : null, ini && fim ? ['⏰', `${DIAS[ini.getDay()].slice(0, 3)} a ${DIAS[fim.getDay()].slice(0, 3)}`, `${dmy(e.inicio).slice(0, 5)} a ${dmy(e.fim).slice(0, 5)}`] : null, e.local ? ['📍', 'Local', e.local] : null, ['👨‍👩‍👧', 'Família', 'todas as idades']].filter(Boolean);

  app.innerHTML = `<div class="progress" id="prog"></div>
  <nav class="top" id="nav"><a class="logo" href="#topo">⛺ <span>${h(d.titulo)}</span></a>${nav}${wa ? `<a class="btn p sm" href="${wa}">Inscrever-se</a>` : '<a class="btn p sm" href="/consulta.html">Minha inscrição</a>'}</nav>
  <header class="hero" id="topo">${d.hero ? `<div class="bg" style="background-image:url('${img(d.hero)}')"></div>` : CENA}
   ${Array.from({ length: 14 }, (_, i) => `<span class="fly" style="left:${(i * 61 + 9) % 94}%;top:${50 + ((i * 29) % 40)}%;animation-delay:${(i * 0.9) % 9}s;animation-duration:${7 + (i % 5)}s"></span>`).join('')}
   <div class="in">${PATCH(d.titulo, d.subtitulo, ano)}<span class="eyebrow">${ini ? `${dmy(e.inicio)} a ${dmy(e.fim)}` : 'Acampamento'}</span><h1>${titulo}</h1>${d.subtitulo ? `<div><span class="tape">${h(d.subtitulo)}</span></div>` : ''}
    <div class="pills">${e.local ? `<span>📍 ${h(e.local)}</span>` : ''}${ndias ? `<span>🗓️ ${ndias} dias</span>` : ''}<span>👨‍👩‍👧 Para toda a família</span></div>
    <div class="cta">${wa ? `<a class="btn p" href="${wa}">💬 Quero me inscrever</a>` : ''}<a class="btn s" href="/consulta.html">🔎 Consultar minha inscrição</a></div><div id="count"></div></div>
   ${TREES('#f7f0dc')}</header>
  <div class="mqw" aria-hidden="true"><div class="mq"><div>${faixa}${faixa}${faixa}</div><div>${faixa}${faixa}${faixa}</div></div></div>
  <div class="stats">${stats.map(([ic, a, b]) => `<div class="stat rv"><div class="ic">${ic}</div><b>${h(a)}</b><span>${h(b)}</span></div>`).join('')}</div>
  ${d.secoes.map((s, i) => { const t = /programa/i.test(s.titulo) ? timeline(s.corpo) : /pergunta|d[úu]vida|faq/i.test(s.titulo) ? faq(s.corpo) : null;
    return `<section class="s ${i % 2 ? 'alt' : ''}" id="s${i}"><div class="wrap">${t ? `<div class="rv"><span class="label">Trilha ${String(i + 1).padStart(2, '0')}</span><h2>${h(s.titulo)}</h2></div>${t}` : `<div class="two ${s.imagem ? 'img' : ''} ${i % 2 ? 'rev' : ''}"><div class="txt rv"><span class="label">Trilha ${String(i + 1).padStart(2, '0')}</span><h2>${h(s.titulo)}</h2>${corpo(s.corpo)}</div>${s.imagem ? `<figure class="ph rv" style="margin:0"><img loading="lazy" src="${img(s.imagem)}" alt="${h(s.titulo)}"><figcaption>${h(s.titulo)}</figcaption></figure>` : ''}</div>`}</div></section>`; }).join('')}
  <section class="s alt" id="inscricao"><div class="wrap"><div class="rv"><span class="label">Inscrição</span><h2>Como entrar no acampamento</h2></div>
   <div class="steps"><div class="step rv"><span class="n">1</span><div class="ico">💬</div><h3>Chame no WhatsApp</h3><p>Mande uma mensagem e informe seu CPF. Se você já participou, é só confirmar os dados que já temos.</p></div>
   <div class="step rv"><span class="n">2</span><div class="ico">🪪</div><h3>Complete o cadastro</h3><p>Receba seu link pessoal para preencher os dados, enviar o documento e cadastrar filhos e bebês.</p></div>
   <div class="step rv"><span class="n">3</span><div class="ico">✅</div><h3>Envie o comprovante</h3><p>Pague e mande a foto do comprovante no mesmo WhatsApp. A confirmação vem por lá.</p></div></div>
   <div class="cta rv" style="margin-top:42px;justify-content:flex-start">${wa ? `<a class="btn p" href="${wa}">💬 Começar minha inscrição</a>` : ''}<a class="btn s" href="/consulta.html">🔎 Consultar minha inscrição</a></div></div></section>
  ${d.fotos.length ? `<section class="s" id="fotos"><div class="wrap"><div class="rv"><span class="label">Álbum</span><h2>Momentos do acampamento</h2></div><div class="gal">${d.fotos.map((f, i) => `<figure class="rv" data-i="${i}"><img loading="lazy" src="${img(f.arquivo)}" alt="${h(f.legenda || 'Foto do acampamento')}">${f.legenda ? `<figcaption>${h(f.legenda)}</figcaption>` : ''}</figure>`).join('')}</div></div></section>` : ''}
  <div class="final plaid g"><div class="board rv"><h2>Vem pro acampamento!</h2><p>${wa ? 'Faça sua inscrição em poucos minutos, direto pelo WhatsApp. Já se inscreveu? Consulte a situação com seu CPF.' : 'Já se inscreveu? Consulte a situação da sua inscrição com o seu CPF.'}</p><div class="cta">${wa ? `<a class="btn p" href="${wa}">💬 Inscrever pelo WhatsApp</a>` : ''}<a class="btn s" href="/consulta.html">🔎 Consultar minha inscrição</a></div></div>${TREES('#162d22')}</div>
  <footer><b>${h(d.titulo)}</b><br>${ini ? `${dmy(e.inicio)} a ${dmy(e.fim)}` : ''}${e.local ? ` · ${h(e.local)}` : ''}${e.mapa ? ` · <a href="${h(e.mapa)}" target="_blank" rel="noopener">Como chegar</a>` : ''}<br><small>${h(d.rodape || '')}</small></footer>
  ${wa ? `<a class="wa" href="${wa}" aria-label="Falar no WhatsApp">💬 <span>Inscrição pelo WhatsApp</span></a>` : ''}${d.preview ? '<div class="prev">Pré-visualização — esta página ainda não está publicada</div>' : ''}`;

  // progresso, menu e paralaxe
  const pr = $('#prog'), sc = $('.hero .scene'); let busy = false;
  const onScroll = () => { if (busy) return; busy = true; requestAnimationFrame(() => { busy = false; const max = document.documentElement.scrollHeight - innerHeight; pr.style.width = (max > 0 ? (scrollY / max) * 100 : 0) + '%'; if (sc && scrollY < innerHeight * 1.2) sc.style.setProperty('--p', scrollY); }); };
  onScroll(); addEventListener('scroll', onScroll, { passive: true });
  // contagem regressiva (placa pendurada)
  const ct = $('#count');
  if (ini) { const tick = () => { const agora = new Date(); if (agora > new Date(fim.getTime() + 864e5)) { ct.innerHTML = '<div class="sign msg">Até o próximo acampamento!</div>'; return; } if (agora >= ini) { ct.innerHTML = '<div class="sign msg">🔥 O acampamento começou!</div>'; return; }
      const ms = ini - agora, dd = Math.floor(ms / 864e5), hh = Math.floor(ms / 36e5) % 24, mm = Math.floor(ms / 6e4) % 60;
      ct.innerHTML = `<div class="sign"><small>Faltam para o acampamento</small><div class="count"><div><b>${dd}</b><span>dias</span></div><div><b>${hh}</b><span>horas</span></div><div><b>${mm}</b><span>min</span></div></div></div>`; };
    tick(); setInterval(tick, 30000); }
  // revelar ao rolar
  const io = new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }), { threshold: 0.1 });
  document.querySelectorAll('.rv').forEach((el, i) => { el.style.transitionDelay = (i % 4) * 70 + 'ms'; io.observe(el); });
  // galeria com navegação
  let gi = 0; const fl = d.fotos;
  const abre = (i) => { gi = (i + fl.length) % fl.length; let lb = $('.lb'); if (!lb) { lb = document.createElement('div'); lb.className = 'lb'; lb.innerHTML = '<button class="x" aria-label="Fechar">✕</button><button class="pv" aria-label="Anterior">‹</button><img alt=""><p></p><button class="nx" aria-label="Próxima">›</button>'; document.body.append(lb);
      lb.onclick = (ev) => { if (ev.target.closest('.x') || ev.target === lb) lb.remove(); else if (ev.target.closest('.pv')) abre(gi - 1); else if (ev.target.closest('.nx')) abre(gi + 1); }; }
    $('img', lb).src = img(fl[gi].arquivo); $('p', lb).textContent = fl[gi].legenda || ''; };
  $('.gal')?.addEventListener('click', (ev) => { const f = ev.target.closest('figure'); if (f) abre(Number(f.dataset.i)); });
  addEventListener('keydown', (ev) => { const lb = $('.lb'); if (!lb) return; if (ev.key === 'Escape') lb.remove(); if (ev.key === 'ArrowRight') abre(gi + 1); if (ev.key === 'ArrowLeft') abre(gi - 1); });
})();
