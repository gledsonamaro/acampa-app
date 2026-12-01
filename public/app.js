// Painel da organização (PWA). Funciona sem internet quando o servidor local está na mesma rede.
const $ = (s, el = document) => el.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const fileUrl = (v) => (!v ? '' : /^https?:/.test(v) ? v : '/files/' + v);
const dprazo = (p) => { if (!p) return ''; const [d, hh] = String(p).split('T'); return d.split('-').reverse().join('/') + (hh ? ' ' + hh.slice(0, 5) : ''); };
const dt = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const st = { me: null, status: null, cfg: null };

// ---------- API com fila offline (escritas JSON ficam guardadas e são reenviadas) ----------
const fila = () => { try { return JSON.parse(localStorage.getItem('fila') || '[]'); } catch { return []; } };
const setFila = (f) => { localStorage.setItem('fila', JSON.stringify(f)); renderOffline(); };
async function api(path, { method = 'GET', body, form, queue = true } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (form) opts.body = form; else if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch('/api' + path, opts); }
  catch (e) {
    if (method !== 'GET' && !form && queue) { setFila([...fila(), { path, method, body }]); toast('📴 Sem conexão — salvo no aparelho e será enviado quando voltar'); return { _fila: true }; }
    throw new Error('Sem conexão com o servidor');
  }
  if (res.status === 401 && path !== '/login') { const era = !!st.me; st.me = null; if (era) render(); throw new Error('Faça login'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.erro || 'Erro ' + res.status);
  return data;
}
async function flush() {
  let f = fila(); if (!f.length) return;
  const resto = [];
  for (const it of f) { try { await api(it.path, { method: it.method, body: it.body, queue: false }); } catch (e) { if (/conexão/i.test(e.message)) { resto.push(it); } } }
  setFila(resto); if (resto.length < f.length) toast(`✅ ${f.length - resto.length} alteração(ões) enviada(s)`);
}
setInterval(flush, 15000); addEventListener('online', flush);
function renderOffline() { const n = fila().length, off = !navigator.onLine; const el = $('#offbar'); if (el) { el.hidden = !n && !off; el.textContent = `${off ? '📴 Sem internet (a IA e o WhatsApp só voltam com conexão). ' : ''}${n ? n + ' alteração(ões) aguardando envio.' : ''}`; } }
addEventListener('online', renderOffline); addEventListener('offline', renderOffline);

function toast(msg, ms = 3500) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), ms); }
function modal(html) { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div>${html}</div>`; m.onclick = (e) => { if (e.target === m) m.remove(); }; document.body.append(m); return m; }
const pillStatus = (s) => `<span class="pill ${{ Finalizado: '', Aprovado: '', 'Em análise': 'warn', Bloqueado: 'bad', Cancelado: 'bad', 'Lista de espera': 'mut' }[s] ?? 'warn'}">${h(s)}</span>`;
const vals = (el) => Object.fromEntries([...el.querySelectorAll('[name]')].filter((i) => i.type !== 'file').map((i) => [i.name, i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value]));

// ---------- tempo real (SSE) ----------
let es;
function live() {
  if (es || !st.me) return;
  es = new EventSource('/api/stream');
  es.onmessage = (ev) => {
    const e = JSON.parse(ev.data);
    const txt = { payments: '💰 Pagamento atualizado', messages: '💬 Nova mensagem no WhatsApp', authorizations: '📄 Autorização atualizada', people: null, notice_deliveries: null }[e.table];
    if (txt && e.op) { while ($('#live').children.length >= 3) $('#live').firstChild.remove(); const d = document.createElement('div'); d.textContent = txt; $('#live').append(d); setTimeout(() => d.remove(), 4000); }
    clearTimeout(live.t); live.t = setTimeout(() => { if (!document.querySelector('.modal') && !document.activeElement?.matches('input,textarea,select')) render(true); }, 800);
  };
  es.onerror = () => { es.close(); es = null; setTimeout(live, 5000); };
}

// ---------- shell ----------
const TABS = [['painel', '📊 Painel'], ['site', '🌐 Site'], ['pessoas', '👥 Pessoas'], ['pagamentos', '💰 Pagamentos'], ['menores', '🧒 Menores'], ['avisos', '📣 Avisos'], ['setores', '🧭 Setores'], ['tarefas', '✅ Tarefas'], ['compras', '🛒 Compras'], ['cardapio', '🍽️ Cardápio'], ['informacoes', 'ℹ️ Informações'], ['whatsapp', '💬 WhatsApp'], ['checkin', '✅ Check-in'], ['relatorios', '📋 Relatórios'], ['ia', '🤖 IA'], ['equipe', '🔑 Editores'], ['config', '⚙️ Config']];
const TABS_EDITOR = ['site', 'informacoes', 'cardapio'];
const ehEditor = () => st.status?.papel === 'editor';
const tabsDoPapel = () => (ehEditor() ? TABS.filter(([k]) => TABS_EDITOR.includes(k)) : TABS);
const route = () => { const [a, b] = location.hash.slice(2).split('/'); return { a: a || (ehEditor() ? 'site' : 'painel'), b }; };

async function render() {
  const app = $('#app');
  if (!st.me) {
    try { st.status = await api('/status'); st.me = st.status.usuario; } catch { return loginView(app); }
  }
  live();
  const { a, b } = route();
  if (!$('nav.tabs')) app.innerHTML = `<header class="top"><b>🏕️ <span id="evt">${h(st.status?.evento || 'Acampa')}</span></b><span class="pill" id="pia"></span><span class="pill" id="pwa"></span><button class="sec sm" id="sair">Sair</button></header><div id="offbar" class="offline-bar" hidden></div><nav class="tabs"></nav><main id="view"></main>`;
  $('nav.tabs').innerHTML = tabsDoPapel().map(([k, t]) => `<a href="#/${k}" class="${a === k || (a === 'pessoa' && k === 'pessoas') ? 'on' : ''}">${t}</a>`).join('');
  if (ehEditor()) { $('#pia').textContent = '✏️ Editor'; $('#pwa').textContent = st.status.usuario; } else { $('#pia').textContent = st.status.ia ? '🤖 IA on' : '🤖 IA off'; $('#pwa').textContent = 'WhatsApp: ' + st.status.whatsapp; }
  $('#sair').onclick = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); (await caches.keys()).forEach((k) => caches.delete(k)); st.me = null; st.status = null; location.hash = ''; render(); };
  renderOffline();
  const v = $('#view');
  if (ehEditor() && !TABS_EDITOR.includes(a)) { location.hash = '#/site'; return; }
  try { await (VIEWS[a] || (ehEditor() ? VIEWS.site : VIEWS.painel))(v, b); } catch (e) { v.innerHTML = `<div class="card alert">${h(e.message)}</div>`; }
}
addEventListener('hashchange', () => render());

function loginView(app) {
  const editor = location.pathname.startsWith('/editor');
  app.innerHTML = `<main style="max-width:380px;margin-top:12vh"><div class="card"><h1>🏕️ ${editor ? 'Área do editor' : 'Acampa'}</h1><p class="mut">${editor ? 'Entre com o e-mail liberado pelo administrador' : 'Área da organização'}</p>${editor ? '<label>E-mail</label><input id="n" type="email" autocomplete="email">' : '<label>Seu nome</label><input id="n" autocomplete="name">'}<label>Senha</label><input id="s" type="password" autocomplete="current-password"><p></p><button id="go" style="width:100%">Entrar</button><p id="e" class="bad-t small"></p>${editor ? '' : '<p class="small mut"><a href="/editor">Sou editor →</a></p>'}</div></main>`;
  const go = async () => { try { if (editor) await api('/editor/login', { method: 'POST', body: { email: $('#n').value, senha: $('#s').value }, queue: false }); else await api('/login', { method: 'POST', body: { senha: $('#s').value, nome: $('#n').value || 'organizador' }, queue: false }); st.me = null; st.status = null; render(); } catch (e) { $('#e').textContent = e.message; } };
  $('#go').onclick = go; $('#s').onkeydown = (e) => e.key === 'Enter' && go();
}

// ---------- views ----------
const VIEWS = {};

VIEWS.painel = async (v) => {
  const d = await api('/dashboard'); const f = d.financeiro; const c = d.capacidade;
  const bar = (n, max) => !max ? `<div class="small mut">${n} ocupadas — <a href="#/config">defina o nº de vagas</a></div>` : `<div class="bar ${n > max ? 'over' : ''}"><i style="width:${Math.min(100, max ? (n / max) * 100 : 0)}%"></i></div><div class="small mut">${n} de ${max} vagas${n > max ? ' ⚠️ acima do limite' : ''}</div>`;
  v.innerHTML = `
  <div class="grid g4">
    <div class="card kpi"><div class="n">${d.inscritos}</div><div class="l">inscritos ativos</div></div>
    <div class="card kpi"><div class="n">${R(f.recebido)}</div><div class="l">recebido de ${R(f.esperado)}</div></div>
    <div class="card kpi"><div class="n">${R(f.a_receber)}</div><div class="l">a receber (${f.pendentes} pessoas)</div></div>
    <div class="card kpi"><div class="n">${f.isentos}</div><div class="l">isentos</div></div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>⚡ Precisa da sua atenção</h2>
      ${f.comprovantes_em_revisao ? `<p><a href="#/pagamentos">💰 ${f.comprovantes_em_revisao} comprovante(s) para conferir</a></p>` : ''}
      ${d.menores_sem_autorizacao ? `<p><a href="#/menores">🧒 ${d.menores_sem_autorizacao} menor(es) sem autorização válida</a></p>` : ''}
      ${d.sem_rg ? `<p><a href="#/pessoas">🪪 ${d.sem_rg} sem foto de documento</a></p>` : ''}
      ${!f.comprovantes_em_revisao && !d.menores_sem_autorizacao && !d.sem_rg ? '<p class="ok">Tudo em dia ✅</p>' : ''}
    </div>
    <div class="card"><h2>🛏️ Vagas</h2><div class="small">Alojamento masculino</div>${bar(c.ocup_masc, c.masc)}<div class="small" style="margin-top:8px">Alojamento feminino</div>${bar(c.ocup_fem, c.fem)}<div class="small" style="margin-top:8px">Ônibus</div>${bar(c.ocup_onibus, c.onibus)}</div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>👥 Perfil</h2><div class="small">${Object.entries(d.por_tipo).map(([k, n]) => `<span class="pill">${h(k)}: ${n}</span>`).join(' ')}</div><h3>Status</h3><div class="small">${Object.entries(d.por_status).map(([k, n]) => `<span class="pill mut">${h(k)}: ${n}</span>`).join(' ')}</div><h3>Presença por dia</h3><div class="small">${Object.entries(d.presentes_por_dia).map(([k, n]) => `<span class="pill mut">${h(k)}: ${n}</span>`).join(' ') || '—'}</div></div>
    <div class="card"><h2>🧾 Últimos pagamentos</h2>${d.ultimos.map((p) => `<div class="row small"><span class="sp">${h(p.nome)}</span><b>${R(p.valor)}</b><span class="pill ${p.status === 'confirmado' ? '' : 'warn'}">${h(p.status)}</span></div>`).join('') || '<span class="mut">Nenhum ainda</span>'}</div>
  </div>`;
};

VIEWS.pessoas = async (v) => {
  v.innerHTML = `<div class="row"><h1 class="sp">Pessoas</h1><button id="nova">+ Nova inscrição</button></div>
  <div class="card"><div class="row"><input id="q" placeholder="Buscar nome, telefone ou CPF" style="flex:2;min-width:180px"><select id="fs" style="flex:1"><option value="">Todos status</option>${st.status.statuses.map((s) => `<option>${s}</option>`).join('')}</select><select id="ft" style="flex:1"><option value="">Todos tipos</option><option value="adulto">Adultos</option><option value="adolescente">Adolescentes</option><option value="crianca">Crianças</option><option value="bebe">Bebês</option></select></div></div>
  <div class="card tablewrap"><table><thead><tr><th>Nome</th><th>Status</th><th class="hide-s">Tipo</th><th>Falta</th><th>Pend.</th></tr></thead><tbody id="lista"></tbody></table><p id="cont" class="mut small"></p></div>`;
  const load = async () => {
    const p = new URLSearchParams({ q: $('#q').value, status: $('#fs').value, tipo: $('#ft').value });
    const l = await api('/people?' + p);
    $('#lista').innerHTML = l.map((x) => `<tr class="click" data-id="${x.id}"><td>${x.responsavel_id ? '↳ ' : ''}<b>${h(x.nome)}</b><div class="small mut">${x.idade ?? '?'} anos${x.whatsapp ? ' · ' + h(x.whatsapp) : ''}</div></td><td>${pillStatus(x.status)}${x.em_revisao ? ' <span class="pill warn">comprovante</span>' : ''}</td><td class="hide-s">${h(x.tipo)}</td><td>${x.isento ? '<span class="pill">isento</span>' : x.quitado ? '<span class="ok">✔</span>' : R(x.falta)}</td><td>${x.pend ? `<span class="pill warn">${x.pend}</span>` : ''}</td></tr>`).join('');
    $('#cont').textContent = l.length + ' resultado(s)' + (l.length === 500 ? ' (mostrando 500 — refine a busca)' : '');
    $('#lista').onclick = (e) => { const tr = e.target.closest('tr'); if (tr) location.hash = '#/pessoa/' + tr.dataset.id; };
  };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); }; $('#fs').onchange = $('#ft').onchange = load; load();
  $('#nova').onclick = () => editarPessoa(null);
};

const diasDoEvento = (ini, fim) => { const nomes = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']; const out = []; const f = new Date(fim + 'T12:00:00'); for (let d = new Date(ini + 'T12:00:00'); d <= f && out.length < 15; d.setDate(d.getDate() + 1)) out.push(`${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} (${nomes[d.getDay()]})`); return out; };
function formPessoa(p = {}) {
  const dias = diasDoEvento(st.status.evento_inicio, st.status.evento_fim);
  const sel = (n, opts, cur) => `<select name="${n}"><option value=""></option>${opts.map((o) => `<option ${o === cur ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  return `<div class="grid g2"><div><label>Nome completo*</label><input name="nome" value="${h(p.nome)}"></div><div><label>WhatsApp</label><input name="whatsapp" inputmode="tel" value="${h(p.whatsapp)}"></div>
  <div><label>Nascimento</label><input type="date" name="nascimento" value="${h(p.nascimento)}"></div><div><label>Sexo</label>${sel('sexo', ['Feminino', 'Masculino'], p.sexo)}</div>
  <div><label>CPF</label><input name="cpf" inputmode="numeric" value="${h(p.cpf)}"></div><div><label>RG</label><input name="rg_numero" value="${h(p.rg_numero)}"></div>
  <div><label>E-mail</label><input name="email" type="email" value="${h(p.email)}"></div><div><label>Responsável (menores)</label><input name="responsavel_nome" value="${h(p.responsavel_nome)}"></div>
  <div><label>Transporte</label>${sel('transporte', ['Carro', 'Ônibus na sede', 'Moto'], p.transporte)}</div><div><label>Acomodação</label>${sel('acomodacao', ['Alojamento', 'Barraca'], p.acomodacao)}</div>
  <div><label>Contato de emergência</label><input name="contato_emerg_nome" value="${h(p.contato_emerg_nome)}" placeholder="Nome"></div><div><label>Telefone emergência</label><input name="contato_emerg_tel" value="${h(p.contato_emerg_tel)}"></div>
  <div><label>Medicamentos</label><input name="medicamento" value="${h(p.medicamento)}"></div><div><label>Alergias / restrições</label><input name="alergias" value="${h(p.alergias)}"></div>
  <div><label>Plano de saúde</label><input name="plano_saude" value="${h(p.plano_saude)}"></div><div><label>Tipo sanguíneo</label><input name="tipo_sanguineo" value="${h(p.tipo_sanguineo)}"></div>
  <div><label>Colabora em</label><input name="colaborar" value="${h(p.colaborar)}" placeholder="Limpeza, Cozinha..."></div><div><label>Departamento</label><input name="departamento" value="${h(p.departamento)}"></div>
  <div><label>Placa</label><input name="veiculo_placa" value="${h(p.veiculo_placa)}"></div><div><label>Barraca (nº / tamanho)</label><div class="row"><input name="barraca_num" value="${h(p.barraca_num)}" style="width:45%"><input name="barraca_tamanho" value="${h(p.barraca_tamanho)}" style="width:50%"></div></div></div>
  <label>Dias</label><div class="row">${dias.map((d) => `<label class="row small" style="margin:0"><input type="checkbox" class="dia" value="${d}" style="width:auto" ${(p.dias || []).includes(d) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
  <label class="row small"><input type="checkbox" name="motorista" style="width:auto" ${p.motorista ? 'checked' : ''}> Motorista do veículo</label><label class="row small"><input type="checkbox" name="membro" style="width:auto" ${p.membro !== 0 ? 'checked' : ''}> Membro</label>
  <label>Observações</label><textarea name="obs">${h(p.obs)}</textarea>`;
}
function editarPessoa(p) {
  const m = modal(`<h2>${p ? 'Editar' : 'Nova inscrição'}</h2>${formPessoa(p || {})}<p class="row"><button id="ok">Salvar</button><button class="sec" id="x">Cancelar</button></p>`);
  $('#x', m).onclick = () => m.remove();
  $('#ok', m).onclick = async () => {
    const d = vals(m); d.dias = [...m.querySelectorAll('.dia:checked')].map((i) => i.value);
    try { const r = await api(p ? '/people/' + p.id : '/people', { method: p ? 'PUT' : 'POST', body: d }); m.remove(); if (!r._fila) location.hash = '#/pessoa/' + r.id; else render(); } catch (e) { toast(e.message); }
  };
}

VIEWS.pessoa = async (v, id) => {
  const p = await api('/people/' + id); const f = p.financeiro;
  const img = (t, f) => f ? `<div><div class="small mut">${t}</div>${/\.pdf$/i.test(f) ? `<a href="${fileUrl(f)}" target="_blank">📄 abrir PDF</a>` : `<a href="${fileUrl(f)}" target="_blank"><img class="thumb" loading="lazy" src="${fileUrl(f)}"></a>`}</div>` : `<div><div class="small mut">${t}</div><span class="pill warn">não enviado</span></div>`;
  v.innerHTML = `<p><a href="#/pessoas">← voltar</a></p>
  <div class="card"><div class="row"><h1 class="sp">${h(p.nome)}</h1>${pillStatus(p.status)}</div>
    <p class="small mut">${p.idade ?? '?'} anos · ${h(p.tipo)} · ${h(p.whatsapp || 'sem WhatsApp')} ${p.acomodacao ? '· ' + h(p.acomodacao) : ''} ${p.transporte ? '· ' + h(p.transporte) : ''}</p>
    ${p.pendencias.length ? `<div class="alert">⚠️ Pendências: ${p.pendencias.map((x) => h(x.texto)).join(' · ')}</div>` : '<p class="ok">✅ Cadastro completo</p>'}
    <div class="row"><button class="sec sm" id="ed">✏️ Editar</button>
    <select id="stt" style="width:auto">${st.status.statuses.map((s) => `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
    ${p.whatsapp ? '<button class="sec sm" id="conv">📲 Enviar link de inscrição</button>' : ''}
    <button class="sec sm" id="qr">🔳 QR/pulseira</button><button class="sec sm bad" id="del" style="background:var(--badbg);color:var(--bad)">Excluir</button></div></div>
  <div class="grid g2">
   <div class="card"><h2>💰 Financeiro</h2><p>Valor: <b>${f.isento ? 'ISENTO' : R(f.valor)}</b> · Pago: <b>${R(f.pago)}</b> · Falta: <b class="${f.falta ? 'bad-t' : 'ok'}">${R(f.falta)}</b>${f.em_revisao ? `<br><span class="pill warn">${R(f.em_revisao)} em conferência</span>` : ''}</p>
     ${p.isento ? `<p class="small">🎟️ Isenção: ${h(p.isento_motivo)} <span class="mut">(por ${h(p.isento_por)})</span></p><button class="sm sec" id="isoff">Remover isenção</button>` : '<button class="sm sec" id="ison">🎟️ Autorizar sem pagar</button>'}
     <button class="sm" id="pg">+ Pagamento</button><button class="sm sec" id="cp">📎 Comprovante (IA)</button>
     <h3>Cantina — saldo ${R(f.cantina_saldo)}</h3><button class="sm sec" id="cant">Lançar consumo</button>
     <h3>Pagamentos</h3>${p.pagamentos.map((x) => `<div class="small row"><span>${h(x.data)} · ${h(x.motivo)}</span><span class="sp"></span><b>${R(x.valor)}</b><span class="pill ${x.status === 'confirmado' ? '' : 'warn'}">${h(x.status)}</span>${x.comprovante ? `<a href="${fileUrl(x.comprovante)}" target="_blank">🧾</a>` : ''}</div>`).join('') || '<span class="mut small">nenhum</span>'}</div>
   <div class="card"><h2>🪪 Documentos</h2><div class="grid g2">${img('RG / certidão (frente)', p.foto_rg)}${img('Verso', p.foto_rg_verso)}${img('Foto do rosto', p.foto_rosto)}</div>
     <p class="row"><select id="campo" style="width:auto"><option value="rg">RG frente</option><option value="rg_verso">RG verso</option><option value="rosto">Rosto</option></select><input type="file" id="arq" accept="image/*,application/pdf" style="width:auto"><button class="sm" id="up">Enviar</button></p>
     ${p.exige_autorizacao || p.autorizacao ? `<h3>Autorização do responsável</h3><p>${p.autorizacao ? pillStatus(p.autorizacao.status) : '<span class="pill warn">sem termo</span>'} <a href="#/menores">gerenciar</a></p>` : ''}
     <h3>Saúde</h3><p class="small">Medicamento: ${h(p.medicamento || '—')}<br>Alergias: ${h(p.alergias || '—')}<br>Emergência: ${h(p.contato_emerg_nome || '—')} ${h(p.contato_emerg_tel || '')}</p>
     <h3>Check-in</h3><p class="small">Chegada: ${p.checkin_chegada ? dt(p.checkin_chegada) : '—'} · Saída: ${p.checkin_saida ? dt(p.checkin_saida) : '—'}</p><button class="sm sec" id="cin">${p.checkin_chegada ? 'Desfazer chegada' : '✅ Registrar chegada'}</button> <button class="sm sec" id="cout">${p.checkin_saida ? 'Desfazer saída' : '🚪 Registrar saída'}</button></div></div>
  ${p.familia.length ? `<div class="card"><h2>👨‍👩‍👧 Família</h2>${p.familia.map((x) => `<a class="pill" href="#/pessoa/${x.id}">${h(x.nome)} (${x.idade ?? '?'})</a> `).join('')}</div>` : ''}
  ${p.mensagens.length ? `<div class="card"><h2>💬 Últimas mensagens</h2><div class="chat">${p.mensagens.slice().reverse().map((m) => `<div class="msg ${m.direcao}">${h(m.corpo || '[' + m.tipo + ']')}<small>${dt(m.created_at)}</small></div>`).join('')}</div></div>` : ''}`;
  const run = (sel, fn) => { const el = $(sel, v); if (el) el.onclick = fn; };
  run('#ed', () => editarPessoa(p));
  $('#stt', v).onchange = async (e) => { await api(`/people/${id}/status`, { method: 'POST', body: { status: e.target.value } }); toast('Status atualizado'); render(); };
  run('#conv', async () => { try { await api(`/people/${id}/convite`, { method: 'POST' }); toast('Link enviado pelo WhatsApp'); } catch (e) { toast(e.message); } });
  run('#qr', () => { const m = modal(`<h2>${h(p.nome)}</h2><img src="/api/people/${id}/qr.svg" style="width:260px;max-width:100%"><p class="small mut">Imprima na pulseira/crachá. Escaneie em Check-in.</p><button onclick="window.print()">Imprimir</button>`); });
  run('#del', async () => { if (confirm('Excluir ' + p.nome + '? (pagamentos são mantidos no histórico)')) { await api('/people/' + id, { method: 'DELETE' }); location.hash = '#/pessoas'; } });
  run('#ison', () => { const m = modal(`<h2>Autorizar sem pagar</h2><label>Motivo / quem autorizou*</label><input id="mot" placeholder="Ex.: cortesia — autorizado pelo Pr. João"><p class="row"><button id="ok">Confirmar isenção</button></p>`); $('#ok', m).onclick = async () => { try { await api(`/people/${id}/isencao`, { method: 'POST', body: { isento: true, motivo: $('#mot', m).value } }); m.remove(); render(); } catch (e) { toast(e.message); } }; });
  run('#isoff', async () => { await api(`/people/${id}/isencao`, { method: 'POST', body: { isento: false } }); render(); });
  run('#pg', () => { const m = modal(`<h2>Registrar pagamento</h2><label>Valor</label><input id="v" type="number" step="0.01" value="${f.falta || ''}"><label>Forma</label><select id="fm"><option>Pix</option><option>Dinheiro</option><option>Cartão</option></select><label>Motivo</label><select id="mt"><option>Inscrição</option><option>Cantina</option><option>Doação</option></select><label>Obs</label><input id="ob"><p><button id="ok">Salvar</button></p>`); $('#ok', m).onclick = async () => { try { await api('/payments', { method: 'POST', body: { person_id: id, valor: $('#v', m).value, forma: $('#fm', m).value, motivo: $('#mt', m).value, obs: $('#ob', m).value } }); m.remove(); render(); } catch (e) { toast(e.message); } }; });
  run('#cp', () => enviarComprovante(id));
  run('#cant', () => { const m = modal(`<h2>Consumo na cantina</h2><label>Valor</label><input id="v" type="number" step="0.01"><label>Descrição</label><input id="d"><p><button id="ok">Lançar</button></p>`); $('#ok', m).onclick = async () => { try { await api('/cantina', { method: 'POST', body: { person_id: id, valor: $('#v', m).value, descricao: $('#d', m).value } }); m.remove(); render(); } catch (e) { toast(e.message); } }; });
  run('#up', async () => { const file = $('#arq', v).files[0]; if (!file) return toast('Escolha um arquivo'); const fd = new FormData(); fd.append('campo', $('#campo', v).value); fd.append('arquivo', file); try { await api(`/people/${id}/arquivo`, { method: 'POST', form: fd }); render(); } catch (e) { toast(e.message); } });
  run('#cin', async () => { await api(`/people/${id}/checkin`, { method: 'POST', body: { tipo: 'chegada', desfazer: !!p.checkin_chegada } }); render(); });
  run('#cout', async () => { await api(`/people/${id}/checkin`, { method: 'POST', body: { tipo: 'saida', desfazer: !!p.checkin_saida } }); render(); });
};

function enviarComprovante(personId) {
  const m = modal(`<h2>Ler comprovante com IA</h2><input type="file" id="f" accept="image/*,application/pdf"><label>Motivo</label><select id="mt"><option>Inscrição</option><option>Cantina</option></select><p><button id="ok">Ler e dar baixa</button></p><div id="res"></div>`);
  $('#ok', m).onclick = async () => { const file = $('#f', m).files[0]; if (!file) return; const fd = new FormData(); fd.append('person_id', personId); fd.append('motivo', $('#mt', m).value); fd.append('arquivo', file); $('#ok', m).disabled = true; $('#res', m).textContent = 'Lendo…';
    try { const r = await api('/payments/comprovante', { method: 'POST', form: fd }); $('#res', m).innerHTML = { baixa: `<div class="ok">✅ Baixa feita: ${R(r.valor)}</div>`, revisao: `<div class="alert">Enviado para conferência: ${(r.alertas || []).map(h).join('; ')}</div>`, duplicado: '<div class="alert">Comprovante já registrado.</div>', nao_comprovante: '<div class="alert">Não parece um comprovante.</div>' }[r.resultado]; } catch (e) { $('#res', m).innerHTML = `<div class="alert">${h(e.message)}</div>`; } $('#ok', m).disabled = false; };
}

VIEWS.pagamentos = async (v) => {
  const [rev, todos] = await Promise.all([api('/payments?status=em_revisao'), api('/payments')]);
  v.innerHTML = `<h1>Pagamentos</h1>
  <h2>🔎 Comprovantes para conferir (${rev.length})</h2>
  ${rev.map((p) => `<div class="card" data-id="${p.id}"><div class="row"><b class="sp">${h(p.nome)}</b><span class="pill warn">${p.origem}</span></div>
    <div class="grid g2"><div>${p.comprovante ? (/\.pdf$/i.test(p.comprovante) ? `<a href="${fileUrl(p.comprovante)}" target="_blank">📄 PDF</a>` : `<a href="${fileUrl(p.comprovante)}" target="_blank"><img class="thumb" loading="lazy" src="${fileUrl(p.comprovante)}"></a>`) : ''}</div>
    <div class="small">${p.extraido ? `Lido pela IA: <b>${R(p.extraido.valor)}</b> em ${h(p.extraido.data || '?')} · de ${h(p.extraido.pagador_nome || '?')} → ${h(p.extraido.destinatario_nome || '?')}<br>ID: ${h(p.extraido.id_transacao || '—')} · confiança ${(p.confianca * 100).toFixed(0)}%` : ''}
    ${p.alertas.map((a) => `<div class="alert">⚠️ ${h(a)}</div>`).join('')}
    <label>Valor a confirmar</label><input class="vv" type="number" step="0.01" value="${p.valor || ''}"><div class="row" style="margin-top:8px"><button class="ap sm">✅ Confirmar</button><button class="rj sm bad">✖ Rejeitar</button><a class="sm btn sec" href="#/pessoa/${p.person_id}">Ver pessoa</a></div></div></div></div>`).join('') || '<div class="card ok">Nada para conferir 🎉</div>'}
  <h2>Histórico</h2><div class="card tablewrap"><table><thead><tr><th>Data</th><th>Pessoa</th><th>Valor</th><th class="hide-s">Forma</th><th class="hide-s">Motivo</th><th>Status</th></tr></thead><tbody>${todos.map((p) => `<tr><td>${h(p.data)}</td><td>${h(p.nome)}${p.origem === 'whatsapp-ia' ? ' 🤖' : ''}</td><td>${R(p.valor)}</td><td class="hide-s">${h(p.forma)}</td><td class="hide-s">${h(p.motivo)}</td><td><span class="pill ${p.status === 'confirmado' ? '' : p.status === 'rejeitado' ? 'bad' : 'warn'}">${h(p.status)}</span></td></tr>`).join('')}</tbody></table></div>`;
  v.onclick = async (e) => {
    const c = e.target.closest('.card[data-id]'); if (!c) return;
    try {
      if (e.target.classList.contains('ap')) { await api(`/payments/${c.dataset.id}/aprovar`, { method: 'POST', body: { valor: c.querySelector('.vv').value } }); toast('Confirmado e pessoa avisada'); render(); }
      if (e.target.classList.contains('rj')) { const mot = prompt('Motivo da rejeição (será enviado à pessoa):', ''); if (mot === null) return; await api(`/payments/${c.dataset.id}/rejeitar`, { method: 'POST', body: { motivo: mot } }); render(); }
    } catch (er) { toast(er.message); }
  };
};

VIEWS.menores = async (v) => {
  const l = await api('/menores');
  v.innerHTML = `<h1>Menores e autorizações</h1><p class="mut small">Autorização exigida a partir dos ${st.cfg?.autorizacao_idade_minima ?? 12} anos (ECA arts. 83–85 / Res. CNJ 295/2019). Crianças menores entram pelo cadastro do responsável.</p>
  <div class="card tablewrap"><table><thead><tr><th>Menor</th><th>Responsável</th><th>Autorização</th><th></th></tr></thead><tbody>${l.map((m) => `<tr><td><a href="#/pessoa/${m.id}">${h(m.nome)}</a><div class="small mut">${m.idade} anos · ${h(m.tipo)}</div></td><td class="small">${h(m.responsavel || '—')}</td><td>${!m.exige ? '<span class="pill mut">não exige</span>' : m.autorizacao ? pillStatus(m.autorizacao.status) : '<span class="pill warn">sem termo</span>'}</td><td>${m.autorizacao ? `<button class="sm sec" data-a="${m.id}">Conferir</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  v.onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; const m = l.find((x) => x.id === b.dataset.a); const a = m.autorizacao;
    const mo = modal(`<h2>${h(m.nome)}</h2><p class="small">Responsável: <b>${h(a.responsavel_nome)}</b> (${h(a.parentesco || '—')}) · CPF ${h(a.responsavel_cpf || '—')} · RG ${h(a.responsavel_rg || '—')}<br>Tel: ${h(a.responsavel_tel || '—')} · Modo: ${h(a.modo)} · ${h(a.assinado_em ? dt(a.assinado_em) : '')}${a.ip ? ' · IP ' + h(a.ip) : ''}<br>${h(a.obs || '')}</p>
      <div class="grid g2">${a.assinatura ? `<div><div class="small mut">Assinatura</div><img class="thumb" style="background:#fff" src="${fileUrl(a.assinatura)}"></div>` : ''}${a.responsavel_doc ? `<div><div class="small mut">Documento do responsável</div><a href="${fileUrl(a.responsavel_doc)}" target="_blank"><img class="thumb" src="${fileUrl(a.responsavel_doc)}"></a></div>` : ''}${a.documento ? `<div><div class="small mut">Termo assinado</div><a target="_blank" href="${fileUrl(a.documento)}">${/\.pdf$/i.test(a.documento) ? '📄 abrir PDF' : `<img class="thumb" src="${fileUrl(a.documento)}">`}</a></div>` : ''}</div>
      <p><a target="_blank" href="/api/termo/${m.id}">Ver texto do termo</a></p><div class="row"><button id="a1">✅ Autorizar</button><button id="a2" class="bad">Não autorizar</button><button id="a3" class="sec">Pendente</button></div>`);
    for (const [id, s] of [['a1', 'Autorizado'], ['a2', 'Não autorizado'], ['a3', 'Pendente']]) $('#' + id, mo).onclick = async () => { await api(`/authorizations/${a.id}/status`, { method: 'POST', body: { status: s } }); mo.remove(); render(); }; };
};

VIEWS.avisos = async (v) => {
  const hist = await api('/notices');
  v.innerHTML = `<h1>📣 Central de avisos</h1>
  <div class="card"><h2>Novo aviso</h2>
    <label>Destinatários</label><select id="alvo"><option value="todos">Todos os inscritos ativos</option><option value="filtro">Filtrar…</option><option value="pessoa">Uma pessoa</option></select>
    <div id="filtros" hidden class="grid g2"><div><label>Pagamento</label><select id="f_pg"><option value="">—</option><option value="1">Só quem falta pagar</option></select></div><div><label>Status</label><select id="f_st"><option value="">Todos ativos</option>${st.status.statuses.map((s) => `<option>${s}</option>`).join('')}</select></div><div><label>Acomodação</label><select id="f_ac"><option value="">—</option><option>Alojamento</option><option>Barraca</option></select></div><div><label>Transporte</label><select id="f_tr"><option value="">—</option><option>Carro</option><option>Ônibus</option></select></div><div><label>Sexo</label><select id="f_sx"><option value="">—</option><option>Feminino</option><option>Masculino</option></select></div><div><label>Colabora em</label><input id="f_dp" placeholder="Cozinha, Limpeza…"></div><div><label>Pendência</label><select id="f_pd"><option value="">—</option><option value="rg">Sem foto de documento</option><option value="aut">Menor sem autorização</option></select></div></div>
    <div id="pbox" hidden><label>Pessoa</label><input id="pq" placeholder="Digite o nome"><div id="psug" class="small"></div></div>
    <p id="previa" class="small mut"></p>
    <label>Título (opcional)</label><input id="tit"><label>Mensagem — use {nome} e {falta}</label><textarea id="msg" placeholder="Olá {nome}! ..."></textarea>
    <label>Imagem (opcional)</label><input type="file" id="img" accept="image/*">
    <p class="row"><button id="ia" class="sec sm">🤖 Pedir sugestão à IA</button><span class="sp"></span><button id="env">Enviar pelo WhatsApp</button></p></div>
  <h2>Histórico</h2>${hist.map((n) => `<div class="card"><div class="row"><b class="sp">${h(n.titulo || '(sem título)')}</b><span class="pill">${n.enviados}/${n.total} enviados</span></div><div class="small mut">${dt(n.created_at)} · ${h(n.alvo)} · ${h(n.autor || '')}</div><div class="small" style="white-space:pre-wrap">${h(n.corpo)}</div>${n.imagem ? `<img class="thumb" style="max-height:80px" src="${fileUrl(n.imagem)}">` : ''}<button class="sm sec" data-n="${n.id}">Ver entregas</button></div>`).join('') || '<p class="mut">Nenhum aviso ainda.</p>'}`;
  let personId = null;
  const filtro = () => { const f = {}; if ($('#f_pg').value) f.pendente_pagamento = true; if ($('#f_st').value) f.status = [$('#f_st').value]; if ($('#f_ac').value) f.acomodacao = $('#f_ac').value; if ($('#f_tr').value) f.transporte = $('#f_tr').value; if ($('#f_sx').value) f.sexo = $('#f_sx').value; if ($('#f_dp').value) f.departamento = $('#f_dp').value; if ($('#f_pd').value === 'rg') f.sem_rg = true; if ($('#f_pd').value === 'aut') f.menor_sem_autorizacao = true; return f; };
  const previa = async () => { const a = $('#alvo').value; const body = a === 'pessoa' ? { person_id: personId } : { filtro: a === 'todos' ? {} : filtro() }; if (a === 'pessoa' && !personId) { $('#previa').textContent = ''; return; } try { const r = await api('/notices/previa', { method: 'POST', body }); $('#previa').innerHTML = `👥 <b>${r.pessoas}</b> pessoa(s) → <b>${r.mensagens}</b> mensagem(ns) (menores/bebês recebem no WhatsApp do responsável)${r.sem_whatsapp ? ` · <span class="bad-t">${r.sem_whatsapp} sem WhatsApp</span>` : ''}<br>${r.amostra.map(h).join(', ')}…`; } catch (e) { $('#previa').textContent = e.message; } };
  $('#alvo').onchange = () => { $('#filtros').hidden = $('#alvo').value !== 'filtro'; $('#pbox').hidden = $('#alvo').value !== 'pessoa'; previa(); };
  v.querySelectorAll('#filtros select,#filtros input').forEach((i) => (i.onchange = previa)); previa();
  $('#pq').oninput = async () => { const l = (await api('/people?q=' + encodeURIComponent($('#pq').value))).slice(0, 6); $('#psug').innerHTML = l.map((x) => `<button class="sec sm" data-p="${x.id}">${h(x.nome)}</button>`).join(' '); };
  $('#psug').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { personId = b.dataset.p; $('#pq').value = b.textContent; $('#psug').innerHTML = ''; previa(); } };
  $('#ia').onclick = async () => { const ideia = prompt('Sobre o que é o aviso? (ex.: lembrar de levar colchão e roupa de cama)'); if (!ideia) return; const r = await api('/ia', { method: 'POST', body: { historico: [{ role: 'user', content: `Escreva uma mensagem curta e simpática de WhatsApp para os acampantes sobre: ${ideia}. Responda só com o texto da mensagem, usando {nome} se fizer sentido.` }] } }); $('#msg').value = r.texto; };
  $('#env').onclick = async () => {
    const a = $('#alvo').value; if (!$('#msg').value.trim()) return toast('Escreva a mensagem'); if (a === 'pessoa' && !personId) return toast('Escolha a pessoa');
    if (!confirm('Enviar este aviso agora?\n\n' + $('#previa').textContent.split('\n')[0])) return;
    const fd = new FormData(); fd.append('titulo', $('#tit').value); fd.append('corpo', $('#msg').value); fd.append('filtro', JSON.stringify(a === 'filtro' ? filtro() : {})); if (a === 'pessoa') fd.append('person_id', personId); if ($('#img').files[0]) fd.append('imagem', $('#img').files[0]);
    try { const r = await api('/notices', { method: 'POST', form: fd }); toast(`Aviso criado: ${r.total} mensagem(ns) na fila de envio`); render(); } catch (e) { toast(e.message); }
  };
  v.onclick = async (e) => { const b = e.target.closest('[data-n]'); if (!b) return; const d = await api('/notices/' + b.dataset.n); modal(`<h2>Entregas</h2><div class="small">${d.entregas.map((x) => `<div class="row"><span class="sp">${h(x.nome || x.telefone)}</span><span class="pill ${x.status === 'enviado' ? '' : x.status === 'pendente' ? 'warn' : 'bad'}">${h(x.status)}</span>${x.erro ? `<span class="bad-t">${h(x.erro)}</span>` : ''}</div>`).join('')}</div><p><button id="re" class="sec sm">Reenviar falhas</button></p>`).querySelector('#re').onclick = async () => { await api('/notices/reenviar', { method: 'POST' }); toast('Reenviando…'); }; };
};

// ---- ações que podem exigir confirmação quando a pessoa já está em outro setor ----
async function comConfirmacao(fn) {
  try { return await fn(false); }
  catch (e) { if (e.conflito && confirm(e.message)) return fn(true); if (!e.conflito) throw e; return null; }
}
async function apiC(path, opts) { // api() que preserva o payload de conflito (409)
  const res = await fetch('/api' + path, { method: opts.method || 'GET', headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
  const d = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(d.erro || 'Erro ' + res.status), { conflito: !!d.conflito, setores: d.setores }); return d;
}
function modalTarefa(ss, pre, depois) {
  const m = modal(`<h2>Nova tarefa</h2><label>Setores (marque um ou mais)</label><div class="row small" style="max-height:140px;overflow:auto">${ss.map((s) => `<label class="row" style="margin:0 10px 0 0"><input type="checkbox" class="sx" value="${s.id}" style="width:auto" ${s.id === pre ? 'checked' : ''}> ${h(s.nome)}${s.telefone ? '' : ' <span class="mut">(sem WhatsApp)</span>'}</label>`).join('')}</div>
    <label>Tarefa*</label><input id="tt" placeholder="Ex.: Montar o refeitório"><label>Detalhes</label><textarea id="td" placeholder="O que precisa ser feito, onde, com quem…" style="min-height:70px"></textarea>
    <label>Subtarefas (uma por linha)</label><textarea id="ts" placeholder="Varrer o salão&#10;Montar as mesas&#10;Colocar as toalhas" style="min-height:90px"></textarea>
    <label>Prazo</label><input id="tp" type="datetime-local"><label>Imagem (opcional)</label><input type="file" id="ti" accept="image/*">
    <label class="row small"><input type="checkbox" id="te" checked style="width:auto"> Enviar pelo WhatsApp agora</label><label class="row small"><input type="checkbox" id="tm" style="width:auto"> Enviar também para o time do setor</label>
    <p class="row"><button id="ok">Criar tarefa</button><button class="sec" id="ia">🤖 Melhorar texto</button></p>`);
  $('#ia', m).onclick = async () => { const t = $('#tt', m).value; if (!t) return toast('Escreva a tarefa'); const r = await api('/ia', { method: 'POST', body: { historico: [{ role: 'user', content: `Reescreva como instrução curta, clara e educada de WhatsApp (máx. 4 linhas). Responda só com o texto. Tarefa: ${t}. ${$('#td', m).value}` }] }, queue: false }); if (!r.offline) $('#td', m).value = r.texto; else toast('A IA precisa de internet/chave'); };
  $('#ok', m).onclick = async () => { const ids = [...m.querySelectorAll('.sx:checked')].map((i) => i.value); if (!ids.length) return toast('Escolha um setor'); const fd = new FormData(); fd.append('setor_ids', JSON.stringify(ids)); fd.append('titulo', $('#tt', m).value); fd.append('descricao', $('#td', m).value); fd.append('subtarefas', $('#ts', m).value); fd.append('prazo', $('#tp', m).value); fd.append('enviar', $('#te', m).checked ? '1' : '0'); fd.append('incluir_time', $('#tm', m).checked ? '1' : '0'); if ($('#ti', m).files[0]) fd.append('imagem', $('#ti', m).files[0]);
    try { const r = await api('/tarefas', { method: 'POST', form: fd, queue: false }); toast(r.some((x) => x.enviada) ? `Tarefa criada e enviada (${r.reduce((a, x) => a + x.mensagens, 0)} mensagem(ns))` : 'Tarefa criada'); m.remove(); depois(); } catch (er) { toast(er.message); } };
}

VIEWS.setores = async (v) => {
  const [ss, ts] = await Promise.all([api('/setores'), api('/tarefas')]);
  v.innerHTML = `<div class="row"><h1 class="sp">🧭 Setores e times</h1><button id="novoSetor" class="sec">+ Setor</button><button id="novaTarefa">📋 Nova tarefa</button></div>
  <p class="mut small">Defina o <b>responsável</b> e o <b>time</b> de cada área. Se a mesma pessoa for colocada em outro setor, o sistema pergunta antes. As tarefas ficam na aba <a href="#/tarefas">Tarefas</a>.</p>
  <div class="grid g2">${ss.map((s) => `<div class="card"><div class="row"><b class="sp">${h(s.nome)}</b>${s.pendentes ? `<span class="pill warn">${s.pendentes} pendente(s)</span>` : ''}${s.feitas ? `<span class="pill">${s.feitas} feita(s)</span>` : ''}</div>
    <p class="small">${s.responsavel_nome ? `👤 <b>${h(s.responsavel_nome)}</b> <span class="mut">(responsável)</span><br>📱 ${h(s.telefone || 'sem WhatsApp')}` : '<span class="bad-t">⚠️ Sem responsável definido</span>'}</p>
    <div class="small"><b>Time (${s.time.length})</b> ${s.time.map((t) => `<span class="pill mut" style="margin:2px">${h(t.nome)} <a href="#" data-rm="${s.id}|${t.id}" style="text-decoration:none;color:var(--bad)">✕</a></span>`).join('') || '<span class="mut">ninguém ainda</span>'}</div>
    <p class="small mut">${s.voluntarios} voluntário(s) inscrito(s) para esta área</p>
    <div class="row"><button class="sm sec" data-ed="${s.id}">Responsável</button><button class="sm sec" data-tm="${s.id}">+ Time</button><button class="sm" data-t="${s.id}">Enviar tarefa</button></div></div>`).join('')}</div>
  <h2>Últimas tarefas</h2><div class="card small">${ts.slice(0, 6).map((t) => `<div class="row"><span class="pill ${t.status === 'feita' ? '' : 'warn'}">${t.status === 'feita' ? 'feita' : t.status === 'em_andamento' ? 'andamento' : 'pendente'}</span><b class="sp">#${t.numero} ${h(t.titulo)}</b><span class="mut">${h(t.setor)}</span></div>`).join('') || '<span class="mut">Nenhuma ainda.</span>'}<p><a href="#/tarefas">Ver todas as tarefas e subtarefas →</a></p></div>`;

  const escolherPessoa = (m, aoEscolher) => { // busca em inscritos
    $('#pq', m).oninput = async () => { const l = (await api('/people?q=' + encodeURIComponent($('#pq', m).value))).filter((x) => !x.responsavel_id && x.idade >= 14).slice(0, 6); $('#psug', m).innerHTML = l.map((x) => `<button class="sec sm" data-p="${x.id}" data-n="${h(x.nome)}" data-w="${h(x.whatsapp || '')}">${h(x.nome)}</button>`).join(' '); };
    $('#psug', m).onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { aoEscolher(b.dataset); $('#psug', m).innerHTML = ''; } };
  };
  const responsavel = (s) => { const m = modal(`<h2>Responsável de ${h(s.nome)}</h2><label>Buscar nos inscritos</label><input id="pq" placeholder="Digite o nome"><div id="psug" class="small"></div><label>Nome</label><input id="rn" value="${h(s.responsavel_nome || '')}"><label>WhatsApp</label><input id="rt" inputmode="tel" value="${h(s.telefone || '')}"><p class="small mut">Se escolher um inscrito, usamos o WhatsApp do cadastro dele.</p><p class="row"><button id="ok">Salvar</button></p>`);
    let pid = s.responsavel_id || null; escolherPessoa(m, (d) => { pid = d.p; $('#rn', m).value = d.n; $('#rt', m).value = d.w; });
    $('#ok', m).onclick = async () => { try { const r = await comConfirmacao((c) => apiC('/setores/' + s.id, { method: 'PUT', body: { nome: s.nome, responsavel_id: pid, responsavel_nome: $('#rn', m).value, responsavel_tel: $('#rt', m).value, confirmar: c } })); if (r) { m.remove(); render(); } } catch (er) { toast(er.message); } }; };
  const novoMembro = (s) => { const m = modal(`<h2>Time de ${h(s.nome)}</h2><label>Buscar nos inscritos</label><input id="pq" placeholder="Digite o nome"><div id="psug" class="small"></div><div class="small mut" style="margin-top:8px"><b>Voluntários inscritos nesta área:</b> <span id="vol"></span></div><label>Nome</label><input id="rn"><label>WhatsApp (opcional)</label><input id="rt" inputmode="tel"><p class="row"><button id="ok">Adicionar ao time</button></p>`);
    let pid = null; escolherPessoa(m, (d) => { pid = d.p; $('#rn', m).value = d.n; $('#rt', m).value = d.w; });
    api('/setores/' + s.id).then((d) => { $('#vol', m).innerHTML = d.voluntarios.slice(0, 12).map((x) => `<button class="sec sm" data-p="${x.id}" data-n="${h(x.nome)}" data-w="${h(x.whatsapp || '')}">${h(x.nome)}</button>`).join(' ') || '—'; $('#vol', m).onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { pid = b.dataset.p; $('#rn', m).value = b.dataset.n; $('#rt', m).value = b.dataset.w; } }; });
    $('#ok', m).onclick = async () => { try { const r = await comConfirmacao((c) => apiC(`/setores/${s.id}/time`, { method: 'POST', body: { person_id: pid, nome: $('#rn', m).value, whatsapp: $('#rt', m).value, confirmar: c } })); if (r) { m.remove(); render(); } } catch (er) { toast(er.message); } }; };
  $('#novoSetor').onclick = () => { const m = modal(`<h2>Novo setor</h2><label>Nome</label><input id="nm"><p><button id="ok">Criar</button></p>`); $('#ok', m).onclick = async () => { try { await api('/setores', { method: 'POST', body: { nome: $('#nm', m).value }, queue: false }); m.remove(); render(); } catch (e) { toast(e.message); } }; };
  $('#novaTarefa').onclick = () => modalTarefa(ss, null, () => { location.hash = '#/tarefas'; });
  v.onclick = async (e) => { const a = e.target.closest('[data-ed]'), t = e.target.closest('[data-t]'), tm = e.target.closest('[data-tm]'), rm = e.target.closest('[data-rm]');
    if (a) responsavel(ss.find((x) => x.id === a.dataset.ed)); if (tm) novoMembro(ss.find((x) => x.id === tm.dataset.tm)); if (t) modalTarefa(ss, t.dataset.t, () => { location.hash = '#/tarefas'; });
    if (rm) { e.preventDefault(); const [sid, mid] = rm.dataset.rm.split('|'); if (confirm('Remover do time?')) { await api(`/setores/${sid}/time/${mid}`, { method: 'DELETE' }); render(); } } };
};

VIEWS.tarefas = async (v) => {
  const [ss, ts] = await Promise.all([api('/setores'), api('/tarefas')]);
  let fs = '', fst = '';
  const col = (titulo, cor, lista) => `<div><h2>${titulo} <span class="pill ${cor}">${lista.length}</span></h2>${lista.map((t) => { const n = t.subtarefas.length, f = t.subtarefas.filter((x) => x.feita).length; return `<div class="card"><div class="row"><b class="sp">#${t.numero} ${h(t.titulo)}</b></div><div class="small mut">${h(t.setor)}${t.responsavel_nome ? ' · ' + h(t.responsavel_nome) : ''}${t.prazo ? ' · ⏰ ' + h(dprazo(t.prazo)) : ''}</div>${t.descricao ? `<p class="small" style="margin:6px 0">${h(t.descricao)}</p>` : ''}
      ${n ? `<div class="bar" style="margin:8px 0"><i style="width:${Math.round((f / n) * 100)}%"></i></div><div class="small mut">${f}/${n} subtarefas</div>` : ''}
      ${t.subtarefas.map((x) => `<label class="row small" style="margin:2px 0"><input type="checkbox" data-sb="${x.id}" ${x.feita ? 'checked' : ''} style="width:auto"> <span style="${x.feita ? 'text-decoration:line-through;opacity:.6' : ''}">${t.numero}.${x.numero} ${h(x.titulo)}</span></label>`).join('')}
      <div class="row" style="margin-top:8px"><input data-addsub="${t.id}" placeholder="+ subtarefa (Enter)" style="flex:1;padding:6px 10px">${t.status !== 'feita' ? `<button class="sm" data-done="${t.id}">Concluir</button>` : `<button class="sm sec" data-reopen="${t.id}">Reabrir</button>`}<button class="sm sec" data-deltask="${t.id}" title="Excluir">🗑</button></div></div>`; }).join('') || '<div class="mut small">—</div>'}</div>`;
  const draw = () => {
    const l = ts.filter((t) => (!fs || t.setor_id === fs) && (!fst || t.status === fst));
    v.innerHTML = `<div class="row"><h1 class="sp">✅ Tarefas</h1><select id="fsetor" style="width:auto"><option value="">Todos os setores</option>${ss.map((s) => `<option value="${s.id}" ${s.id === fs ? 'selected' : ''}>${h(s.nome)}</option>`).join('')}</select><button id="nova">+ Nova tarefa</button></div>
    <p class="mut small">Quem recebe a tarefa responde no WhatsApp <b>FEITO 12</b> (tarefa inteira) ou <b>FEITO 12.2</b> (uma subtarefa). Quando todas as subtarefas são marcadas, a tarefa conclui sozinha.</p>
    <div class="grid g2" style="grid-template-columns:repeat(auto-fit,minmax(290px,1fr));align-items:start">${col('A fazer', 'warn', l.filter((t) => t.status === 'pendente'))}${col('Em andamento', '', l.filter((t) => t.status === 'em_andamento'))}${col('Concluídas', 'mut', l.filter((t) => t.status === 'feita'))}</div>`;
    $('#fsetor').onchange = (e) => { fs = e.target.value; draw(); }; $('#nova').onclick = () => modalTarefa(ss, fs || null, () => render());
  };
  draw();
  const refresh = async () => { const nv = await api('/tarefas'); ts.splice(0, ts.length, ...nv); draw(); };
  v.onchange = async (e) => { const c = e.target.closest('[data-sb]'); if (c) { await api(`/subtarefas/${c.dataset.sb}/marcar`, { method: 'POST', body: { feita: c.checked } }); refresh(); } };
  v.onkeydown = async (e) => { const i = e.target.closest('[data-addsub]'); if (i && e.key === 'Enter' && i.value.trim()) { await api(`/tarefas/${i.dataset.addsub}/subtarefas`, { method: 'POST', body: { titulo: i.value } }); refresh(); } };
  v.onclick = async (e) => { const d = e.target.closest('[data-done]'), r = e.target.closest('[data-reopen]'), x = e.target.closest('[data-deltask]');
    if (d) { await api(`/tarefas/${d.dataset.done}/status`, { method: 'POST', body: { status: 'feita' } }); refresh(); }
    if (r) { await api(`/tarefas/${r.dataset.reopen}/status`, { method: 'POST', body: { status: 'pendente' } }); refresh(); }
    if (x && confirm('Excluir esta tarefa?')) { await api('/tarefas/' + x.dataset.deltask, { method: 'DELETE' }); refresh(); } };
};

VIEWS.compras = async (v) => {
  const [ls, ss] = await Promise.all([api('/compras'), api('/setores')]);
  const stt = { pendente: 'aguardando aprovação', aprovada: 'aprovada', comprada: 'comprada', fechada: 'encerrada' };
  const rst = { pendente: ['pendente', 'warn'], aprovado: ['aprovado', ''], pago: ['pago ✓', ''], recusado: ['recusado', 'bad'] };
  v.innerHTML = `<div class="row"><h1 class="sp">🛒 Lista de compras</h1><button id="nova">+ Nova lista</button></div>
  <p class="mut small">O responsável do setor pode mandar no WhatsApp: <b>"Lista de compras"</b> seguido dos itens (um por linha) e a lista aparece aqui. Cada lista tem um <b>link de reembolso</b>: quem comprou do próprio bolso envia a nota e a chave Pix por ele.</p>
  ${ls.map((l) => `<div class="card"><div class="row"><b class="sp">${h(l.titulo)}</b><span class="pill ${l.status === 'pendente' ? 'warn' : ''}">${stt[l.status]}</span>${l.origem === 'whatsapp' ? '<span class="pill mut">via WhatsApp</span>' : ''}<select data-st="${l.id}" style="width:auto;padding:4px">${Object.entries(stt).map(([k, t]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="small mut">${h(l.setor || '')}${l.responsavel_nome ? ' · ' + h(l.responsavel_nome) : ''}</div>
    <div style="margin:8px 0">${l.itens.map((i) => `<label class="row small" style="margin:2px 0"><input type="checkbox" data-it="${i.id}" ${i.comprado ? 'checked' : ''} style="width:auto"> <span style="${i.comprado ? 'text-decoration:line-through;opacity:.6' : ''}">${i.quantidade ? '<b>' + h(i.quantidade) + '</b> ' : ''}${h(i.item)}</span></label>`).join('')}<input data-addit="${l.id}" placeholder="+ itens (Enter) — vários separados por vírgula ou linha" style="margin-top:6px"></div>
    <div class="alert" style="background:var(--pri2);color:var(--ink)">🔗 Link de reembolso: <a href="${h(l.link)}" target="_blank">${h(l.link)}</a> <button class="sm sec" data-cp="${h(l.link)}">copiar</button></div>
    <h3>Reembolsos — total pedido ${R(l.total_reembolso)} · pago ${R(l.pago)}</h3>
    ${l.reembolsos.map((r) => `<div class="card" style="background:var(--bg)"><div class="row"><b class="sp">${h(r.nome)}</b><b>${R(r.valor)}</b><span class="pill ${rst[r.status][1]}">${rst[r.status][0]}</span></div><div class="small">📱 ${h(r.whatsapp || '')} · Pix: <b>${h(r.pix)}</b> <button class="sm sec" data-cp="${h(r.pix)}">copiar</button><br>${h(r.descricao || '')}${r.estabelecimento ? ' · ' + h(r.estabelecimento) : ''}${r.data ? ' · ' + h(r.data) : ''}</div>${r.obs ? `<div class="alert">${h(r.obs)}</div>` : ''}
      <div class="row" style="margin-top:6px"><a class="btn sec sm" target="_blank" href="${fileUrl(r.comprovante)}">🧾 Ver nota</a>${r.status === 'pendente' ? `<button class="sm" data-rb="${r.id}|aprovado">Aprovar</button>` : ''}${['pendente', 'aprovado'].includes(r.status) ? `<button class="sm" data-rb="${r.id}|pago">Marcar como pago</button><button class="sm bad" data-rb="${r.id}|recusado">Recusar</button>` : ''}</div></div>`).join('') || '<div class="small mut">Nenhum reembolso enviado.</div>'}
    <div class="row" style="margin-top:8px"><button class="sm sec bad" data-dl="${l.id}" style="background:var(--badbg);color:var(--bad);box-shadow:none">Excluir lista</button></div></div>`).join('') || '<div class="card mut">Nenhuma lista ainda. Crie uma ou peça ao responsável do setor para mandar pelo WhatsApp.</div>'}`;
  $('#nova').onclick = () => { const m = modal(`<h2>Nova lista de compras</h2><label>Setor</label><select id="s"><option value="">(sem setor)</option>${ss.map((s) => `<option value="${s.id}">${h(s.nome)}</option>`).join('')}</select><label>Título</label><input id="t" placeholder="Compras da cozinha"><label>Itens (um por linha, ex.: 2 kg arroz)</label><textarea id="i" style="min-height:140px"></textarea><p><button id="ok">Criar lista</button></p>`);
    $('#ok', m).onclick = async () => { try { await api('/compras', { method: 'POST', body: { setor_id: $('#s', m).value || null, titulo: $('#t', m).value, texto: $('#i', m).value }, queue: false }); m.remove(); render(); } catch (e) { toast(e.message); } }; };
  v.onchange = async (e) => { const it = e.target.closest('[data-it]'), st = e.target.closest('[data-st]'); if (it) await api(`/compras/itens/${it.dataset.it}/marcar`, { method: 'POST', body: { comprado: it.checked } }); if (st) { await api('/compras/' + st.dataset.st, { method: 'PUT', body: { status: st.value } }); render(); } };
  v.onkeydown = async (e) => { const i = e.target.closest('[data-addit]'); if (i && e.key === 'Enter' && i.value.trim()) { await api(`/compras/${i.dataset.addit}/itens`, { method: 'POST', body: { texto: i.value } }); render(); } };
  v.onclick = async (e) => { const cp = e.target.closest('[data-cp]'), rb = e.target.closest('[data-rb]'), dl = e.target.closest('[data-dl]');
    if (cp) { navigator.clipboard?.writeText(cp.dataset.cp); toast('Copiado'); }
    if (rb) { const [id, status] = rb.dataset.rb.split('|'); let obs; if (status === 'recusado') { obs = prompt('Motivo (será enviado à pessoa):', ''); if (obs === null) return; } if (status === 'pago' && !confirm('Confirma que o Pix foi feito?')) return; try { await api(`/reembolsos/${id}/status`, { method: 'POST', body: { status, obs }, queue: false }); render(); } catch (er) { toast(er.message); } }
    if (dl && confirm('Excluir esta lista?')) { await api('/compras/' + dl.dataset.dl, { method: 'DELETE' }); render(); } };
};

VIEWS.cardapio = async (v) => {
  const d = await api('/cardapio');
  const get = (dia, ref) => d.itens.find((x) => x.dia === dia && x.refeicao === ref) || {};
  v.innerHTML = `<div class="row"><h1 class="sp">🍽️ Cardápio</h1><span class="pill ${d.publicado ? '' : 'warn'}">${d.publicado ? 'publicado' : 'rascunho'}</span><button id="pub" class="${d.publicado ? 'sec' : ''}">${d.publicado ? 'Despublicar' : 'Publicar para os acampantes'}</button></div>
  <p class="mut small">Preencha cada refeição (salva ao sair do campo). Publicado, o cardápio aparece no portal e no WhatsApp (opção <b>8</b>). Use a coluna “restrições” para avisar sobre opções sem glúten, vegetarianas etc. As datas vêm de Configurações.</p>
  ${d.dias.map((x) => `<div class="card"><div class="row"><b class="sp">${h(x.titulo)}</b><span class="pill mut">${x.presentes} pessoas presentes</span></div>${d.refeicoes.map((r) => { const i = get(x.dia, r); return `<div class="grid g2" style="grid-template-columns:130px 1fr 1fr;align-items:center;gap:8px;margin-top:6px"><span class="small"><b>${h(r)}</b></span><input data-d="${x.dia}" data-r="${h(r)}" data-f="descricao" value="${h(i.descricao || '')}" placeholder="O que será servido"><input data-d="${x.dia}" data-r="${h(r)}" data-f="observacao" value="${h(i.observacao || '')}" placeholder="Restrições/observação"></div>`; }).join('')}</div>`).join('') || '<div class="card alert">Defina as datas do evento em Configurações.</div>'}`;
  const salvar = async (el) => { const dia = el.dataset.d, ref = el.dataset.r; const linha = [...v.querySelectorAll(`[data-d="${dia}"]`)].filter((i) => i.dataset.r === ref); const body = { dia, refeicao: ref }; linha.forEach((i) => (body[i.dataset.f] = i.value)); try { await api('/cardapio', { method: 'PUT', body, queue: true }); el.style.borderColor = 'var(--ok)'; setTimeout(() => (el.style.borderColor = ''), 900); } catch (e) { toast(e.message); } };
  v.onchange = (e) => { if (e.target.dataset.d) salvar(e.target); };
  $('#pub')?.addEventListener('click', async () => { await api('/cardapio/publicar', { method: 'POST', body: { publicado: !d.publicado } }); render(); });
};

VIEWS.informacoes = async (v) => {
  let d = await api('/infos');
  const draw = () => {
    const pub = d.itens.filter((i) => i.publicado).length;
    v.innerHTML = `<div class="row"><h1 class="sp">ℹ️ Central de informações</h1>${d.itens.length ? '' : '<button class="sec" id="modelos">Criar modelos prontos</button>'}<button id="novo">+ Nova informação</button></div>
    <p class="mut small">Textos para os acampantes. Os <b>publicados</b> aparecem no portal da pessoa e no WhatsApp (opção 7 do menu); o bot também usa esses textos para responder dúvidas. ${pub} publicado(s) de ${d.itens.length}.</p>
    ${d.itens.map((i) => `<div class="card"><div class="row"><b class="sp">${i.fixado ? '📌 ' : ''}${h(i.titulo)}</b><span class="pill mut">${h(i.categoria || '')}</span><span class="pill ${i.publicado ? '' : 'warn'}">${i.publicado ? 'publicado' : 'rascunho'}</span>${i.lacuna ? '<span class="pill bad">tem lacunas (__)</span>' : ''}</div>
      <p class="small" style="white-space:pre-wrap;margin:8px 0">${h(i.corpo)}</p>${i.imagem ? `<img class="thumb" style="max-height:110px" src="${fileUrl(i.imagem)}">` : ''}
      <div class="row" style="margin-top:8px"><button class="sm sec" data-ed="${i.id}">Editar</button><button class="sm ${i.publicado ? 'sec' : ''}" data-pub="${i.id}">${i.publicado ? 'Despublicar' : 'Publicar'}</button><button class="sm sec" data-env="${i.id}">📣 Enviar aos acampantes</button><button class="sm bad" data-del="${i.id}" style="background:var(--badbg);color:var(--bad);box-shadow:none">Excluir</button></div></div>`).join('') || '<div class="card mut">Nenhuma informação ainda. Crie os modelos prontos ou uma nova.</div>'}`;
  };
  const editar = (i) => {
    const m = modal(`<h2>${i ? 'Editar' : 'Nova'} informação</h2><label>Título</label><input id="t" value="${h(i?.titulo || '')}"><label>Categoria</label><select id="c">${d.categorias.map((c) => `<option ${c === (i?.categoria || 'Outros') ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <label>Texto (substitua os trechos __ pelas informações reais)</label><textarea id="b" style="min-height:180px">${h(i?.corpo || '')}</textarea><label>Imagem (mapa, cardápio, programação…)</label><input type="file" id="im" accept="image/*">${i?.imagem ? '<label class="row small"><input type="checkbox" id="rm" style="width:auto"> remover a imagem atual</label>' : ''}
      <label class="row small"><input type="checkbox" id="fx" style="width:auto" ${i?.fixado ? 'checked' : ''}> 📌 Fixar no topo</label><label class="row small"><input type="checkbox" id="pb" style="width:auto" ${i?.publicado ? 'checked' : ''}> Publicar (visível aos acampantes)</label>
      <p class="row"><button id="ok">Salvar</button><button class="sec" id="ia">🤖 Melhorar texto</button></p>`);
    $('#ia', m).onclick = async () => { const r = await api('/ia', { method: 'POST', body: { historico: [{ role: 'user', content: `Reescreva este texto informativo para acampantes: claro, organizado em tópicos curtos, tom acolhedor, sem inventar informações novas e mantendo qualquer trecho "__" como está:\n${$('#b', m).value}` }] }, queue: false }); if (r.offline) return toast('A IA precisa de internet/chave'); $('#b', m).value = r.texto; };
    $('#ok', m).onclick = async () => { const fd = new FormData(); fd.append('titulo', $('#t', m).value); fd.append('categoria', $('#c', m).value); fd.append('corpo', $('#b', m).value); fd.append('fixado', $('#fx', m).checked ? '1' : '0'); fd.append('publicado', $('#pb', m).checked ? '1' : '0'); if ($('#im', m).files[0]) fd.append('imagem', $('#im', m).files[0]); if ($('#rm', m)?.checked) fd.append('remover_imagem', '1');
      try { await api(i ? '/infos/' + i.id : '/infos', { method: i ? 'PUT' : 'POST', form: fd, queue: false }); m.remove(); d = await api('/infos'); draw(); wire(); } catch (e) { toast(e.message); } };
  };
  const wire = () => {
    $('#novo', v).onclick = () => editar(null);
    $('#modelos', v)?.addEventListener('click', async () => { await api('/infos/modelos', { method: 'POST' }); d = await api('/infos'); draw(); wire(); });
    v.onclick = async (e) => {
      const g = (a) => e.target.closest(`[${a}]`)?.getAttribute(a); const ed = g('data-ed'), pub = g('data-pub'), env = g('data-env'), del = g('data-del');
      try {
        if (ed) editar(d.itens.find((x) => x.id === ed));
        if (pub) { const it = d.itens.find((x) => x.id === pub); await api(`/infos/${pub}/publicar`, { method: 'POST', body: { publicado: !it.publicado } }); d = await api('/infos'); draw(); }
        if (del && confirm('Excluir esta informação?')) { await api('/infos/' + del, { method: 'DELETE' }); d = await api('/infos'); draw(); }
        if (env) { const it = d.itens.find((x) => x.id === env); if (confirm(`Enviar "${it.titulo}" pelo WhatsApp para todos os inscritos ativos?`)) { const r = await api(`/infos/${env}/enviar`, { method: 'POST', body: {} }); toast(`Enviando: ${r.total} mensagem(ns) na fila`); } }
      } catch (er) { toast(er.message); }
    };
  };
  draw(); wire();
};
VIEWS.site = async (v) => {
  let d = await api('/site');
  const draw = () => {
    const c = d.config;
    v.innerHTML = `<div class="row"><h1 class="sp">🌐 Página do acampamento</h1><span class="pill ${c.publicado ? '' : 'warn'}">${c.publicado ? 'publicada' : 'rascunho'}</span><a class="btn sec sm" href="/?preview=1" target="_blank">👀 Pré-visualizar</a><button id="pub" class="${c.publicado ? 'sec' : ''}">${c.publicado ? 'Despublicar' : 'Publicar página'}</button></div>
    <p class="mut small">É a página pública do evento (endereço principal do site). Só aparece para o público quando estiver <b>publicada</b>. Use “Pré-visualizar” para ver antes.</p>
    <div class="card"><h2>Topo da página</h2><div class="grid g2"><div><label>Título (se vazio, usa o nome do evento)</label><input id="ti" value="${h(c.titulo)}"></div><div><label>Frase de apoio</label><input id="su" value="${h(c.subtitulo)}" placeholder="Uma frase curta que convida"></div><div><label>WhatsApp do botão “Quero me inscrever” (com DDD)</label><input id="wa" inputmode="tel" value="${h(c.whatsapp)}" placeholder="5511999998888"></div><div><label>Texto do rodapé</label><input id="ro" value="${h(c.rodape)}"></div></div>
      <label>Foto de capa</label><div class="row">${c.hero ? `<img class="thumb" style="max-height:90px" src="${fileUrl(c.hero)}">` : '<span class="mut small">sem foto (fundo verde)</span>'}<input type="file" id="hf" accept="image/*" style="width:auto"><button class="sm sec" id="hup">Enviar capa</button>${c.hero ? '<button class="sm sec" id="hrm">Remover</button>' : ''}</div><p><button id="cs">Salvar topo</button></p></div>
    <div class="row"><h2 class="sp">Seções (explique o que acontece)</h2>${d.secoes.length ? '' : '<button class="sec" id="mod">Criar seções de exemplo</button>'}<button id="ns">+ Nova seção</button></div>
    ${d.secoes.map((x, i) => `<div class="card"><div class="row"><b class="sp">${h(x.titulo)}</b><span class="pill ${x.visivel ? '' : 'warn'}">${x.visivel ? 'visível' : 'oculta'}</span><button class="sm sec" data-up="${x.id}" ${i === 0 ? 'disabled' : ''}>↑</button><button class="sm sec" data-dn="${x.id}" ${i === d.secoes.length - 1 ? 'disabled' : ''}>↓</button></div><p class="small" style="white-space:pre-wrap;margin:6px 0">${h(x.corpo)}</p>${x.imagem ? `<img class="thumb" style="max-height:90px" src="${fileUrl(x.imagem)}">` : ''}
      <div class="row" style="margin-top:6px"><button class="sm sec" data-ed="${x.id}">Editar</button><button class="sm ${x.visivel ? 'sec' : ''}" data-vis="${x.id}">${x.visivel ? 'Ocultar' : 'Mostrar'}</button><button class="sm sec" data-del="${x.id}" style="background:var(--badbg);color:var(--bad)">Excluir</button></div></div>`).join('')}
    <div class="card"><h2>📸 Fotos (galeria)</h2><p class="small mut">Envie várias de uma vez. Aparecem em grade na página, com ampliação ao clicar.</p><div class="row"><input type="file" id="ff" accept="image/*" multiple style="width:auto"><input id="fl" placeholder="Legenda (opcional)" style="flex:1"><button id="fup">Enviar fotos</button></div>
      <div class="grid g4" style="margin-top:12px">${d.fotos.map((f) => `<div><img class="thumb" style="height:120px;width:100%;object-fit:cover" src="${fileUrl(f.arquivo)}" loading="lazy"><input data-leg="${f.id}" value="${h(f.legenda || '')}" placeholder="legenda" style="padding:5px 8px;margin-top:4px;font-size:13px"><button class="sm sec" data-fdel="${f.id}" style="width:100%;margin-top:4px">Remover</button></div>`).join('') || '<span class="mut small">Nenhuma foto ainda.</span>'}</div></div>`;
  };
  const recarrega = async () => { d = await api('/site'); draw(); wire(); };
  const secao = (x) => { const m = modal(`<h2>${x ? 'Editar' : 'Nova'} seção</h2><label>Título</label><input id="t" value="${h(x?.titulo || '')}"><label>Texto (linhas começando com “- ” viram lista)</label><textarea id="b" style="min-height:190px">${h(x?.corpo || '')}</textarea><label>Imagem (opcional)</label><input type="file" id="im" accept="image/*">${x?.imagem ? '<label class="row small"><input type="checkbox" id="rm" style="width:auto"> remover a imagem atual</label>' : ''}<label class="row small"><input type="checkbox" id="vi" style="width:auto" ${x?.visivel ? 'checked' : ''}> Mostrar na página</label><p class="row"><button id="ok">Salvar</button></p>`);
    $('#ok', m).onclick = async () => { const fd = new FormData(); fd.append('titulo', $('#t', m).value); fd.append('corpo', $('#b', m).value); fd.append('visivel', $('#vi', m).checked ? '1' : '0'); if ($('#im', m).files[0]) fd.append('imagem', $('#im', m).files[0]); if ($('#rm', m)?.checked) fd.append('remover_imagem', '1'); try { await api(x ? '/site/secoes/' + x.id : '/site/secoes', { method: x ? 'PUT' : 'POST', form: fd, queue: false }); m.remove(); recarrega(); } catch (e) { toast(e.message); } }; };
  const wire = () => {
    $('#pub', v).onclick = async () => { await api('/site/config', { method: 'PUT', body: { publicado: !d.config.publicado }, queue: false }); recarrega(); };
    $('#cs', v).onclick = async () => { await api('/site/config', { method: 'PUT', body: { titulo: $('#ti').value, subtitulo: $('#su').value, whatsapp: $('#wa').value, rodape: $('#ro').value }, queue: false }); toast('Salvo ✅'); recarrega(); };
    $('#hup', v).onclick = async () => { const f = $('#hf').files[0]; if (!f) return toast('Escolha a foto'); const fd = new FormData(); fd.append('imagem', f); try { await api('/site/hero', { method: 'POST', form: fd, queue: false }); recarrega(); } catch (e) { toast(e.message); } };
    $('#hrm', v)?.addEventListener('click', async () => { await api('/site/hero', { method: 'DELETE', queue: false }); recarrega(); });
    $('#mod', v)?.addEventListener('click', async () => { await api('/site/modelos', { method: 'POST', body: {}, queue: false }); recarrega(); });
    $('#ns', v).onclick = () => secao(null);
    $('#fup', v).onclick = async () => { const fs = $('#ff').files; if (!fs.length) return toast('Escolha as fotos'); const fd = new FormData(); [...fs].forEach((f) => fd.append('fotos', f)); fd.append('legenda', $('#fl').value); toast('Enviando…'); try { await api('/site/fotos', { method: 'POST', form: fd, queue: false }); recarrega(); } catch (e) { toast(e.message); } };
    v.onclick = async (e) => { const g = (a) => e.target.closest(`[${a}]`)?.getAttribute(a); const ed = g('data-ed'), vis = g('data-vis'), del = g('data-del'), up = g('data-up'), dn = g('data-dn'), fd = g('data-fdel');
      try { if (ed) secao(d.secoes.find((x) => x.id === ed));
        if (vis) { const x = d.secoes.find((y) => y.id === vis); const f = new FormData(); f.append('titulo', x.titulo); f.append('corpo', x.corpo); f.append('visivel', x.visivel ? '0' : '1'); await api('/site/secoes/' + vis, { method: 'PUT', form: f, queue: false }); recarrega(); }
        if (del && confirm('Excluir esta seção?')) { await api('/site/secoes/' + del, { method: 'DELETE', queue: false }); recarrega(); }
        if (up) { await api(`/site/secoes/${up}/mover`, { method: 'POST', body: { dir: -1 }, queue: false }); recarrega(); } if (dn) { await api(`/site/secoes/${dn}/mover`, { method: 'POST', body: { dir: 1 }, queue: false }); recarrega(); }
        if (fd && confirm('Remover esta foto?')) { await api('/site/fotos/' + fd, { method: 'DELETE', queue: false }); recarrega(); } } catch (er) { toast(er.message); } };
    v.onchange = async (e) => { const l = e.target.closest('[data-leg]'); if (l) { await api('/site/fotos/' + l.dataset.leg, { method: 'PUT', body: { legenda: l.value }, queue: false }); toast('Legenda salva'); } };
  };
  draw(); wire();
};

VIEWS.equipe = async (v) => {
  const us = await api('/usuarios');
  const st2 = { convidado: ['aguardando aceite', 'warn'], ativo: ['ativo', ''], revogado: ['revogado', 'bad'] };
  v.innerHTML = `<div class="row"><h1 class="sp">🔑 Editores do site</h1><button id="novo">+ Convidar editor</button></div>
  <p class="mut small">Você libera o e-mail e envia um <b>link único</b> (uso único, vale 7 dias). A pessoa abre o link, confirma o e-mail liberado e cria a própria senha. Editores só mexem no <b>site</b>, nas <b>informações</b> e no <b>cardápio</b> — nunca em inscrições, pagamentos ou documentos.</p>
  ${us.map((u) => `<div class="card"><div class="row"><b class="sp">${h(u.nome || u.email)}</b><span class="pill ${st2[u.status][1]}">${st2[u.status][0]}</span></div><div class="small mut">${h(u.email)}${u.whatsapp ? ' · ' + h(u.whatsapp) : ''}${u.ultimo_login ? ' · último acesso ' + dt(u.ultimo_login) : ''}${u.status === 'convidado' && u.convite_expira ? ' · convite vale até ' + dt(u.convite_expira) : ''}</div>
    <div class="row" style="margin-top:8px">${u.status === 'convidado' ? `<button class="sm" data-nl="${u.id}">Gerar novo link</button>` : ''}${u.status !== 'revogado' ? `<button class="sm sec bad" data-rv="${u.id}" style="background:var(--badbg);color:var(--bad);box-shadow:none">Revogar acesso</button>` : `<button class="sm" data-nl="${u.id}">Convidar de novo</button>`}</div></div>`).join('') || '<div class="card mut">Nenhum editor ainda.</div>'}`;
  const mostrarLink = (r) => { const m = modal(`<h2>Link do convite</h2><p class="small">Para <b>${h(r.email)}</b>. Envie por WhatsApp ou onde preferir. <b>Este link aparece só agora</b> e funciona uma única vez (7 dias).</p><input id="lk" readonly value="${h(r.link)}" onclick="this.select()"><p class="row"><button id="cp">Copiar link</button><a class="btn sec" target="_blank" href="https://wa.me/?text=${encodeURIComponent('Você foi convidado(a) para editar o site do evento. Abra o link e crie sua senha usando o e-mail ' + r.email + ': ' + r.link)}">Enviar pelo WhatsApp</a></p>`); $('#cp', m).onclick = () => { navigator.clipboard?.writeText(r.link); toast('Link copiado'); }; };
  $('#novo').onclick = () => { const m = modal(`<h2>Convidar editor</h2><label>E-mail que será liberado*</label><input id="em" type="email"><label>Nome (opcional)</label><input id="nm"><label>WhatsApp (opcional, para enviar o link por aqui)</label><input id="wa" inputmode="tel"><label class="row small"><input type="checkbox" id="ew" style="width:auto"> Enviar o link pelo WhatsApp agora</label><p><button id="ok">Liberar e gerar link</button></p>`);
    $('#ok', m).onclick = async () => { try { const r = await api('/usuarios', { method: 'POST', body: { email: $('#em', m).value, nome: $('#nm', m).value, whatsapp: $('#wa', m).value, enviar_whatsapp: $('#ew', m).checked }, queue: false }); m.remove(); mostrarLink(r); } catch (e) { toast(e.message); } }; };
  v.onclick = async (e) => { const nl = e.target.closest('[data-nl]'), rv = e.target.closest('[data-rv]');
    try { if (nl) { mostrarLink(await api(`/usuarios/${nl.dataset.nl}/novo-link`, { method: 'POST', body: {}, queue: false })); render(); } if (rv && confirm('Revogar o acesso desta pessoa? Ela é desconectada na hora.')) { await api(`/usuarios/${rv.dataset.rv}/revogar`, { method: 'POST', body: {}, queue: false }); render(); } } catch (er) { toast(er.message); } };
};
VIEWS.whatsapp = async (v, tel) => {
  const inbox = await api('/inbox');
  const sim = st.status.whatsapp === 'sim';
  v.innerHTML = `<h1>💬 WhatsApp</h1><div class="grid g2"><div class="card"><h2>Conversas</h2>${inbox.map((c) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><a class="sp" href="#/whatsapp/${c.telefone}"><b>${h(c.nome || c.telefone)}</b>${c.humano ? ' <span class="pill warn">humano</span>' : ''}<div class="small mut">${h((c.previa || '').slice(0, 60))}</div></a><span class="small mut">${dt(c.ultimo)}</span></div>`).join('') || '<p class="mut">Sem conversas.</p>'}
  ${sim ? `<h3>Simulador (modo teste)</h3><input id="sim_t" placeholder="Telefone, ex. 11999998888"><textarea id="sim_m" placeholder="Mensagem do participante" style="min-height:60px"></textarea><input type="file" id="sim_f" accept="image/*,application/pdf"><p><button id="sim_b" class="sm">Simular recebimento</button></p>` : ''}</div>
  <div class="card" id="th"><h2>${tel ? h(tel) : 'Selecione uma conversa'}</h2></div></div>`;
  if (tel) {
    const ms = await api('/inbox/' + tel);
    $('#th').innerHTML = `<h2>${h(inbox.find((c) => c.telefone === tel)?.nome || tel)}</h2><div class="chat" id="ch">${ms.map((m) => `<div class="msg ${m.direcao}">${m.midia ? (/\.pdf$/i.test(m.midia) ? `<a href="${fileUrl(m.midia)}" target="_blank" style="color:inherit">📄 PDF</a>` : `<a target="_blank" href="${fileUrl(m.midia)}"><img src="${fileUrl(m.midia)}" style="max-width:160px;border-radius:8px"></a>`) + '<br>' : ''}${h(m.corpo)}<small>${dt(m.created_at)}</small></div>`).join('')}</div><div class="row" style="margin-top:8px"><input id="tx" class="sp" placeholder="Responder como organização"><button id="en">Enviar</button></div><p><button class="sec sm" id="bot">🤖 Devolver para o bot</button></p>`;
    $('#ch').scrollTop = 1e9;
    $('#en').onclick = async () => { try { await api(`/inbox/${tel}/enviar`, { method: 'POST', body: { texto: $('#tx').value } }); render(); } catch (e) { toast(e.message); } };
    $('#bot').onclick = async () => { await api(`/inbox/${tel}/bot`, { method: 'POST' }); toast('Bot reativado'); render(); };
  }
  if (sim) $('#sim_b').onclick = async () => { const fd = new FormData(); fd.append('telefone', $('#sim_t').value); fd.append('texto', $('#sim_m').value); if ($('#sim_f').files[0]) fd.append('arquivo', $('#sim_f').files[0]); try { await api('/wa/simular', { method: 'POST', form: fd }); location.hash = '#/whatsapp/' + $('#sim_t').value.replace(/\D/g, '').replace(/^(\d{10,11})$/, '55$1'); render(); } catch (e) { toast(e.message); } };
};

VIEWS.checkin = async (v) => {
  v.innerHTML = `<h1>✅ Check-in</h1><div class="card"><input id="q" placeholder="Nome, telefone ou código do QR" autofocus><p class="row"><button id="cam" class="sec sm">📷 Escanear QR</button></p><video id="vid" playsinline hidden style="width:100%;max-width:360px;border-radius:10px"></video></div><div id="res"></div>`;
  const mostra = async (p) => { $('#res').innerHTML = `<div class="card"><div class="row"><h2 class="sp">${h(p.nome)}</h2>${pillStatus(p.status)}</div><p class="small">${p.idade ?? '?'} anos · ${h(p.acomodacao || '')} · ${h(p.transporte || '')}</p>${p.financeiro.falta ? `<div class="alert">💰 Falta pagar ${R(p.financeiro.falta)}</div>` : ''}${p.pendencias.filter((x) => x.codigo !== 'pagamento').map((x) => `<div class="alert">⚠️ ${h(x.texto)}</div>`).join('')}${p.medicamento || p.alergias ? `<div class="alert">⚕️ ${h(p.medicamento || '')} ${h(p.alergias || '')}</div>` : ''}<div class="row"><button id="c1">✅ Chegada</button><button class="sec" id="c2">🚪 Saída</button><a class="btn sec" href="#/pessoa/${p.id}">Abrir</a></div><p class="small">${p.checkin_chegada ? 'Chegou: ' + dt(p.checkin_chegada) : ''}</p></div>`;
    $('#c1').onclick = async () => { const r = await api(`/people/${p.id}/checkin`, { method: 'POST', body: { tipo: 'chegada' } }); toast('Chegada registrada'); mostra(r); }; $('#c2').onclick = async () => { const r = await api(`/people/${p.id}/checkin`, { method: 'POST', body: { tipo: 'saida' } }); toast('Saída registrada'); mostra(r); }; };
  let t; $('#q').oninput = () => { clearTimeout(t); t = setTimeout(async () => { const q = $('#q').value.trim(); if (q.startsWith('ACAMPA:')) { try { return mostra(await api('/checkin/' + q)); } catch (e) { return toast(e.message); } } if (q.length < 2) return; const l = await api('/people?q=' + encodeURIComponent(q)); $('#res').innerHTML = l.slice(0, 8).map((x) => `<div class="card row"><b class="sp">${h(x.nome)}</b><button class="sm" data-id="${x.id}">Abrir</button></div>`).join(''); }, 250); };
  $('#res').onclick = async (e) => { const b = e.target.closest('[data-id]'); if (b) mostra(await api('/people/' + b.dataset.id)); };
  $('#cam').onclick = async () => { if (!('BarcodeDetector' in window)) return toast('Este navegador não lê QR. Use o Chrome no Android ou digite o nome.'); const vid = $('#vid'); vid.hidden = false; const stm = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); vid.srcObject = stm; await vid.play(); const det = new BarcodeDetector({ formats: ['qr_code'] }); const tick = async () => { if (!vid.srcObject) return; const c = await det.detect(vid).catch(() => []); if (c[0]) { stm.getTracks().forEach((x) => x.stop()); vid.srcObject = null; vid.hidden = true; try { mostra(await api('/checkin/' + c[0].rawValue)); } catch (e) { toast(e.message); } } else setTimeout(tick, 300); }; tick(); };
};

VIEWS.relatorios = async (v, nome) => {
  const lista = await api('/relatorios');
  v.innerHTML = `<h1>📋 Relatórios</h1><div class="row">${lista.map((r) => `<a class="btn ${r.chave === nome ? '' : 'sec'} sm" href="#/relatorios/${r.chave}">${h(r.titulo)}</a>`).join('')}</div><div id="rel"></div>`;
  if (!nome) return;
  const d = await api('/relatorios/' + nome);
  $('#rel').innerHTML = `<div class="card"><div class="row"><h2 class="sp">${h(d.titulo)}</h2><a class="btn sm sec" href="/api/relatorios/${nome}?csv=1">⬇️ CSV (Excel)</a><button class="sm sec" onclick="window.print()">Imprimir</button></div>${d.sensivel ? '<p class="small bad-t">🔒 Contém dados sensíveis (saúde/menores). Não compartilhe fora da organização.</p>' : ''}<p class="mut small">${h(d.resumo)}</p><div class="tablewrap"><table><thead><tr>${d.colunas.map((c) => `<th>${h(c)}</th>`).join('')}</tr></thead><tbody>${d.linhas.map((l) => `<tr>${l.map((c) => `<td>${h(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
};

const chat = [];
VIEWS.ia = async (v) => {
  v.innerHTML = `<h1>🤖 Assistente</h1><p class="mut small">${st.status.ia ? 'Pergunte sobre inscrições, pagamentos, pendências… Eu consulto os dados em tempo real.' : 'Sem chave/internet: modo local limitado (resumo, quem falta pagar, autorizações, busca por nome).'}</p><div class="card"><div class="chat" id="ch"></div><div class="row" style="margin-top:8px"><input id="q" class="sp" placeholder="Ex.: quem ainda não mandou RG? quantas vagas restam no alojamento feminino?"><button id="go">Enviar</button></div><div class="row small" style="margin-top:6px">${['Resumo geral', 'Quem falta pagar?', 'Menores sem autorização', 'Comprovantes para conferir'].map((s) => `<button class="sec sm">${s}</button>`).join('')}</div></div>`;
  const draw = () => { $('#ch').innerHTML = chat.map((m) => `<div class="msg ${m.role === 'user' ? 'out' : 'in'}">${h(m.content)}${m.rascunho ? `<br><button class="sm sec" data-r="1">📣 Abrir rascunho em Avisos (${m.rascunho.total} destinatários)</button>` : ''}</div>`).join(''); $('#ch').scrollTop = 1e9; };
  draw();
  const ask = async (t) => { if (!t.trim()) return; chat.push({ role: 'user', content: t }); $('#q').value = ''; draw(); const wait = { role: 'assistant', content: '…' }; chat.push(wait); draw(); try { const r = await api('/ia', { method: 'POST', body: { historico: chat.slice(0, -1).map(({ role, content }) => ({ role, content })) }, queue: false }); wait.content = r.texto + (r.offline ? '\n\n📴 (modo local)' : ''); wait.rascunho = r.rascunho; } catch (e) { wait.content = '⚠️ ' + e.message; } draw(); };
  $('#go').onclick = () => ask($('#q').value); $('#q').onkeydown = (e) => e.key === 'Enter' && ask($('#q').value);
  v.querySelectorAll('.row.small button').forEach((b) => (b.onclick = () => ask(b.textContent)));
  $('#ch').onclick = (e) => { if (e.target.dataset.r) { const m = [...chat].reverse().find((x) => x.rascunho); sessionStorage.setItem('rascunho', JSON.stringify(m.rascunho)); location.hash = '#/avisos'; setTimeout(() => { const r = JSON.parse(sessionStorage.getItem('rascunho') || 'null'); if (r && $('#msg')) { $('#msg').value = r.corpo; $('#tit').value = r.titulo || ''; } }, 600); } };
};

VIEWS.config = async (v) => {
  const c = await api('/config'); st.cfg = c;
  const campo = (k, rot, tipo = 'text') => `<div><label>${rot}</label>${tipo === 'area' ? `<textarea name="${k}">${h(c[k])}</textarea>` : `<input name="${k}" type="${tipo}" value="${h(c[k])}">`}</div>`;
  v.innerHTML = `<h1>⚙️ Configurações</h1>
  <div class="card"><h2>Estado do sistema</h2><p class="small">IA: <b>${st.status.ia ? 'ligada (' + h(st.status.ia_provedor) + ')' : 'desligada'}</b> · WhatsApp: <b>${h(st.status.whatsapp)}</b> · Sincronização: <b>${st.status.sync.remoto ? h(st.status.sync.remoto) : 'desativada (instância única)'}</b> ${st.status.sync.ultimo_ok ? '· último OK ' + dt(st.status.sync.ultimo_ok) : ''} ${st.status.sync.remoto ? '<button class="sm sec" id="sync">Sincronizar agora</button>' : ''}</p><p class="small mut">Link público do portal: ${h(st.status.publicUrl || 'defina PUBLIC_URL no .env')}</p></div>
  <div class="card"><h2>🔑 Integrações (IA e WhatsApp)</h2><p class="small mut">Cole as chaves aqui. Elas ficam só no servidor e valem na hora. Campos com •••• já estão preenchidos.</p><div id="integ" class="grid g2"></div><p class="row"><button id="integSalvar">Salvar integrações</button></p></div>
  ${st.status.whatsapp === 'evolution' ? '<div class="card"><h2>📱 Conectar WhatsApp (Evolution)</h2><p class="small mut">Escaneie o QR com o WhatsApp do número do evento (WhatsApp → Aparelhos conectados).</p><button id="evoQr">Gerar QR code</button><div id="evoBox" class="small" style="margin-top:10px"></div></div>' : ''}
  <div class="card"><h2>📥 Importar planilha de inscrições</h2><p class="small mut">Envie o .xlsx (abas dados, pagInscr, PAGTOS, Menores, Barracas). Pessoas repetidas são ignoradas.</p><label class="row small"><input type="checkbox" id="xp" checked style="width:auto"> Só dados das pessoas (nome, CPF, contatos, documentos, saúde) — descarta pagamentos, status, acomodação, transporte e dias</label><div class="row"><input type="file" id="xl" accept=".xlsx" style="width:auto"><button class="sec" id="xs">Simular</button><button id="xi">Importar</button></div><pre id="xr" class="small"></pre></div>
  <div class="card" style="border-color:var(--bad)"><h2>🧹 Limpar dados do evento</h2><p class="small mut">Apaga pagamentos, mensagens, avisos, tarefas, autorizações, status, acomodação, transporte, dias e check-ins. <b>Mantém</b> as pessoas: nome, CPF, contatos, documentos/fotos, dados de saúde e família. Todos voltam para <i>Pré-cadastro</i>. Uma cópia de segurança é salva antes.</p><div class="row"><input id="limpa" placeholder="Digite LIMPAR" style="max-width:200px"><button class="bad" id="limpaBtn">Limpar</button></div><pre id="limpaR" class="small"></pre></div>
  <form id="f" class="card grid g2"><div class="sp" style="grid-column:1/-1"><h2>Evento e pagamento</h2></div>${campo('evento_nome', 'Nome do evento')}${campo('evento_local', 'Local')}${campo('evento_inicio', 'Início', 'date')}${campo('evento_fim', 'Fim', 'date')}${campo('pix_chave', 'Chave Pix de destino')}${campo('pix_nome', 'Nome do recebedor (como aparece no comprovante)')}
  <div style="grid-column:1/-1"><h2>Valores (R$)</h2></div>${campo('preco_adulto', 'Adulto', 'number')}${campo('preco_adolescente', 'Adolescente', 'number')}${campo('preco_crianca', 'Criança', 'number')}${campo('preco_bebe', 'Bebê', 'number')}
  ${campo('idade_bebe_ate', 'Bebê até (anos)', 'number')}${campo('idade_crianca_ate', 'Criança até', 'number')}${campo('idade_adolescente_ate', 'Adolescente até', 'number')}${campo('autorizacao_idade_minima', 'Exigir autorização a partir de (anos)', 'number')}
  <div style="grid-column:1/-1"><h2>Baixa automática por IA</h2></div>${campo('auto_baixa', '1 = ligada, 0 = tudo vai para conferência', 'number')}${campo('auto_baixa_confianca_minima', 'Confiança mínima (0–1)', 'number')}${campo('auto_baixa_valor_maximo', 'Valor máximo p/ baixa automática', 'number')}${campo('comprovante_max_dias', 'Comprovante: idade máxima (dias)', 'number')}
  <div style="grid-column:1/-1"><h2>Vagas e avisos</h2></div>${campo('wa_limite_diario', 'Evolution: máx. de avisos por dia (reduz risco de bloqueio)', 'number')}${campo('vagas_alojamento_masc', 'Vagas alojamento masc.', 'number')}${campo('vagas_alojamento_fem', 'Vagas alojamento fem.', 'number')}${campo('vagas_onibus', 'Lugares no ônibus', 'number')}${campo('autorizacao_exigir_firma', 'Autorização: 1 = só vale após conferência humana (firma/gov.br)', 'number')}
  ${campo('admin_telefones', 'WhatsApp dos organizadores (alertas) — separe por vírgula')}${campo('wa_template_aviso', 'Template aprovado p/ avisos fora da janela de 24h')}<div style="grid-column:1/-1">${campo('faq', 'Informações para o bot responder dúvidas (FAQ)', 'area')}</div>
  <div style="grid-column:1/-1"><button>Salvar</button></div></form>`;
  $('#f').onsubmit = async (e) => { e.preventDefault(); const d = vals($('#f')); for (const k of Object.keys(d)) if (/^(preco|idade|auto|vagas|comprovante|wa_)/.test(k)) d[k] = Number(d[k]); try { await api('/config', { method: 'PUT', body: d }); toast('Salvo'); } catch (er) { toast(er.message); } };
  api('/integracoes').then((l) => { const dica = { GEMINI_API_KEY: 'Chave do Google AI Studio', GEMINI_MODEL: 'gemini-3.5-flash', EVOLUTION_URL: 'http://event-os-evolution-1:8080', EVOLUTION_INSTANCE: 'acampa', EVOLUTION_WEBHOOK_BASE: 'http://acampa-acampa-1:3000' };
    $('#integ').innerHTML = l.map((x) => `<div><label>${h(x.chave)}</label><input data-k="${x.chave}" type="${x.secreto ? 'password' : 'text'}" value="${h(x.valor)}" placeholder="${h(dica[x.chave] || '')}" autocomplete="off"></div>`).join('');
    $('#integSalvar').onclick = async () => { const body = {}; v.querySelectorAll('#integ [data-k]').forEach((i) => { if (i.value !== '' && !i.value.startsWith('••••')) body[i.dataset.k] = i.value; }); try { await api('/integracoes', { method: 'PUT', body, queue: false }); toast('Integrações salvas ✅'); st.status = await api('/status'); render(); } catch (e) { toast(e.message); } }; });
  $('#evoQr', v)?.addEventListener('click', async () => { $('#evoBox').textContent = 'Conectando…'; try { const r = await api('/wa/evolution/conectar', { method: 'POST', queue: false }); $('#evoBox').innerHTML = r.estado === 'open' ? '<span class="ok">✅ WhatsApp conectado</span>' : (r.qr ? `<img src="${r.qr}" style="width:260px;background:#fff;padding:8px;border-radius:12px"><p>Depois de escanear, atualize esta página.</p>` : 'Sem QR agora; tente de novo em alguns segundos.'); } catch (e) { $('#evoBox').textContent = e.message; } });
  $('#limpaBtn', v)?.addEventListener('click', async () => { try { const r = await api('/limpar-evento', { method: 'POST', body: { confirmar: $('#limpa').value }, queue: false }); $('#limpaR').textContent = `Pronto. ${r.pessoas} pessoas mantidas. Cópia de segurança: ${r.backup}`; } catch (e) { $('#limpaR').textContent = e.message; } });
  const imp = (sim) => async () => { const f = $('#xl').files[0]; if (!f) return toast('Escolha o arquivo .xlsx'); if (!sim && !confirm('Importar agora?')) return; const fd = new FormData(); fd.append('planilha', f); if (sim) fd.append('simular', '1'); if ($('#xp').checked) fd.append('so_pessoas', '1'); $('#xr').textContent = 'Processando…'; try { const r = await api('/importar', { method: 'POST', form: fd }); $('#xr').textContent = `${sim ? '(simulação) ' : ''}${r.pessoas} pessoas · ${r.pagamentos} pagamentos · ${r.menores} autorizações · ${r.ignoradas} repetidas\n${r.pagamentos_sem_pessoa.length} pagamentos sem pessoa correspondente${r.pagamentos_sem_pessoa.length ? ':\n' + r.pagamentos_sem_pessoa.slice(0, 30).join('\n') : ''}`; } catch (e) { $('#xr').textContent = e.message; } };
  $('#xs').onclick = imp(true); $('#xi').onclick = imp(false);
  $('#sync', v)?.addEventListener('click', async () => { const r = await api('/sync/agora', { method: 'POST' }); toast(r.online ? `Sincronizado: ${r.enviados} enviados, ${r.recebidos} recebidos` : 'Sem conexão: ' + (r.erro || '')); });
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
render();
