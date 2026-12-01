// Portal do participante: tudo que o acampante/responsável precisa, pelo celular, via link do WhatsApp.
const $ = (s, el = document) => el.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const token = location.pathname.split('/')[2];
let D = null;
const toast = (m) => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), 4500); };

async function call(path, { method = 'GET', body, form } = {}) {
  const o = { method, headers: {} }; if (form) o.body = form; else if (body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body); }
  let r; try { r = await fetch(`/api/portal/${token}${path}`, o); } catch { throw new Error('Sem internet. Tente novamente quando a conexão voltar.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erro || 'Erro ' + r.status); return j;
}
/** Reduz fotos de celular (3–8 MB) antes de enviar; PDFs passam direto. */
async function reduzir(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/heic') return file;
  try {
    const bmp = await createImageBitmap(file); const s = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = bmp.width * s; c.height = bmp.height * s; c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85)); return new File([b], 'foto.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}
async function enviarArquivo(path, campos, file) { const fd = new FormData(); for (const [k, v] of Object.entries(campos)) fd.append(k, v); fd.append('arquivo', await reduzir(file)); return call(path, { method: 'POST', form: fd }); }
const dmy = (d) => (d ? String(d).split('-').reverse().join('/') : '');
const pill = (t, c = '') => `<span class="pill ${c}">${h(t)}</span>`;

async function load() {
  try { D = await call(''); } catch (e) { $('#app').innerHTML = `<main style="max-width:480px"><div class="card"><h1>Link inválido</h1><p>${h(e.message)}</p><p class="mut small">Peça um novo link pelo WhatsApp da organização.</p></div></main>`; return; }
  draw();
}

const diasDoEvento = (ini, fim) => { const nomes = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']; const out = []; const f = new Date(fim + 'T12:00:00'); for (let d = new Date(ini + 'T12:00:00'); d <= f && out.length < 15; d.setDate(d.getDate() + 1)) out.push(`${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} (${nomes[d.getDay()]})`); return out; };
function pessoaForm(p, dep) {
  const sel = (n, opts, cur) => `<select name="${n}"><option value=""></option>${opts.map((o) => `<option ${o === cur ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  const dias = diasDoEvento(D.evento.inicio, D.evento.fim);
  return `<label>Nome completo*</label><input name="nome" value="${h(p.nome || '')}" autocomplete="${dep ? 'off' : 'name'}">
  <div class="grid g2"><div><label>Data de nascimento*</label><input type="date" name="nascimento" value="${h(p.nascimento || '')}"></div><div><label>Sexo</label>${sel('sexo', ['Feminino', 'Masculino'], p.sexo)}</div>
  ${dep ? '' : `<div><label>WhatsApp*</label><input name="whatsapp" inputmode="tel" value="${h(p.whatsapp || '')}"></div><div><label>E-mail</label><input name="email" type="email" value="${h(p.email || '')}"></div>`}
  <div><label>CPF ${dep ? '(se tiver)' : '*'}</label><input name="cpf" inputmode="numeric" value="${h(p.cpf || '')}"></div><div><label>RG</label><input name="rg_numero" value="${h(p.rg_numero || '')}"></div>
  <div><label>Alergia / restrição alimentar</label><input name="alergias" value="${h(p.alergias || '')}" placeholder="Nenhuma"></div><div><label>Toma medicamento?</label><input name="medicamento" value="${h(p.medicamento || '')}" placeholder="Nenhum"></div>
  <div><label>Plano de saúde</label><input name="plano_saude" value="${h(p.plano_saude || '')}"></div><div><label>Tipo sanguíneo</label><input name="tipo_sanguineo" value="${h(p.tipo_sanguineo || '')}"></div>
  <div><label>Contato de emergência (nome)</label><input name="contato_emerg_nome" value="${h(p.contato_emerg_nome || '')}"></div><div><label>Telefone de emergência</label><input name="contato_emerg_tel" inputmode="tel" value="${h(p.contato_emerg_tel || '')}"></div>
  ${dep ? '' : `<div><label>Como vai?</label>${sel('transporte', ['Carro', 'Ônibus na sede', 'Moto'], p.transporte)}</div><div><label>Acomodação</label>${sel('acomodacao', ['Alojamento', 'Barraca'], p.acomodacao)}</div>`}</div>
  ${dep ? '' : `<label>Quais dias ficará?</label><div class="row">${dias.map((d) => `<label class="row small" style="margin:0"><input type="checkbox" class="dia" value="${d}" style="width:auto" ${(p.dias || []).includes(d) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
  <label>Pode ajudar na organização? (opcional)</label><input name="colaborar" value="${h(p.colaborar || '')}" placeholder="Limpeza, Cozinha, Servir, Infantil…">`}`;
}

function draw() {
  const p = D.pessoa, e = D.evento, fam = D.familia; const eu = fam.find((x) => x.titular);
  const total = fam.reduce((a, x) => a + x.financeiro.falta, 0);
  const pend = fam.flatMap((x) => x.pendencias.filter((q) => q.codigo !== 'pagamento').map((q) => `${x.nome.split(' ')[0]}: ${q.texto}`));
  $('#app').innerHTML = `<header class="top"><b>🏕️ ${h(e.nome)}</b></header><main style="max-width:680px">
  <div class="card"><h1>Olá, ${h(p.nome.split(' ')[0])}! 👋</h1><p class="small mut">${dmy(e.inicio)} a ${dmy(e.fim)}${e.local ? ' · ' + h(e.local) : ''}</p>
    ${pend.length ? `<div class="alert"><b>Falta enviar:</b><br>${pend.map(h).join('<br>')}</div>` : '<p class="ok">✅ Documentos e cadastro completos!</p>'}
    ${total > 0 ? `<div class="alert">💰 Falta pagar <b>${R(total)}</b> — envie o comprovante na seção Pagamento.</div>` : '<p class="ok">✅ Pagamento em dia.</p>'}
    <div class="row">${fam.map((x) => `${pill(x.nome.split(' ')[0] + ': ' + x.status, x.status === 'Finalizado' ? '' : 'warn')}`).join('')}</div></div>

  <details class="card" id="dados" ${!p.nascimento ? 'open' : ''}><summary><b>1. Meus dados</b></summary><form id="fd">${pessoaForm(p, false)}
    <label class="row small"><input type="checkbox" name="consentimento" style="width:auto" ${p.consentimento_lgpd ? 'checked' : ''}> Autorizo o uso dos meus dados e documentos apenas para a organização do evento (LGPD).</label><p><button>Salvar meus dados</button></p></form>
    <h3>Meus documentos</h3>${docs(eu)}</details>

  <details class="card" id="dependentes"><summary><b>2. Filhos, crianças e bebês</b> ${fam.length > 1 ? pill(fam.length - 1) : ''}</summary>
    ${fam.filter((x) => !x.titular).map((x) => `<div class="card" style="background:var(--bg)"><div class="row"><b class="sp">${h(x.nome)}</b>${pill(x.tipo)} ${pill(x.idade + ' anos')}<button class="sm sec" data-edit="${x.id}">Editar</button><button class="sm bad" data-rm="${x.id}">Remover</button></div>
      <p class="small mut">Valor: ${R(x.financeiro.valor)} · ${x.financeiro.quitado ? '✅ pago' : 'falta ' + R(x.financeiro.falta)}</p>${docs(x)}</div>`).join('') || '<p class="mut small">Nenhum dependente cadastrado.</p>'}
    <button id="addDep" class="sec">+ Cadastrar filho(a) / bebê</button></details>

  <details class="card" id="pagamento"><summary><b>3. Pagamento</b></summary>
    <p>Valores: adulto ${R(e.precos.adulto)} · adolescente ${R(e.precos.adolescente)} · criança ${R(e.precos.crianca)} · bebê ${R(e.precos.bebe)}</p>
    ${e.pix_chave ? `<div class="alert" style="background:var(--pri2);color:var(--ink)">Pix: <b id="pix">${h(e.pix_chave)}</b> <button class="sm sec" id="cp">copiar</button><br><span class="small">Favorecido: ${h(e.pix_nome)}</span></div>` : ''}
    <p><b>Falta pagar: ${R(total)}</b> ${fam.some((x) => x.financeiro.em_revisao) ? pill('comprovante em conferência', 'warn') : ''}</p>
    <label>Enviar comprovante (foto/print ou PDF)</label><input type="file" id="comp" accept="image/*,application/pdf"><label class="row small"><input type="checkbox" id="cantina" style="width:auto"> É crédito da cantina</label>
    <p><button id="envComp">Enviar comprovante</button></p><div id="resComp"></div>
    <p class="small mut">O comprovante é lido automaticamente. Se estiver tudo certo, a baixa é imediata; caso contrário, a organização confere e avisa você pelo WhatsApp.</p></details>

  ${fam.some((x) => x.exige_autorizacao) ? `<details class="card" id="autorizacao" open><summary><b>4. Autorização de menores</b></summary><p class="small">Para participantes a partir de ${e.autorizacao_idade_minima} anos e menores de 18, a lei (ECA, arts. 83–85; Res. CNJ 295/2019) exige autorização do pai/mãe/responsável legal.</p>
    ${fam.filter((x) => x.exige_autorizacao).map((x) => `<div class="card" style="background:var(--bg)"><div class="row"><b class="sp">${h(x.nome)}</b>${x.autorizacao === 'Autorizado' ? pill('Autorizado', '') : x.autorizacao ? pill(x.autorizacao, 'warn') : pill('pendente', 'warn')}${x.autorizacao !== 'Autorizado' ? `<button class="sm" data-aut="${x.id}">Assinar autorização</button>` : ''}</div></div>`).join('')}</details>` : ''}

  ${(D.cardapio || []).length ? `<details class="card" id="cardapio"><summary><b>🍽️ Cardápio</b></summary>${D.cardapio.map((d) => `<div class="card" style="background:var(--bg)"><b>${h(d.titulo)}</b>${d.refeicoes.map((r) => `<p style="margin:6px 0"><b>${h(r.refeicao)}:</b> ${h(r.descricao)}${r.observacao ? ` <span class="mut small">(${h(r.observacao)})</span>` : ''}</p>`).join('')}</div>`).join('')}</details>` : ''}
  ${(D.informacoes || []).length ? `<details class="card" id="informacoes"><summary><b>ℹ️ Informações do evento</b></summary>${D.informacoes.map((i) => `<div class="card" style="background:var(--bg)"><div class="row"><b class="sp">${i.fixado ? '📌 ' : ''}${h(i.titulo)}</b>${pill(i.categoria || '', 'mut')}</div><p style="white-space:pre-wrap;margin:8px 0">${h(i.corpo)}</p>${i.imagem ? `<img class="thumb" src="/api/portal/${token}/info-img/${i.id}" loading="lazy">` : ''}</div>`).join('')}</details>` : ''}
  <details class="card"><summary><b>Dúvidas</b></summary><p style="white-space:pre-wrap">${h(e.faq)}</p></details>
  <p class="small mut" style="text-align:center">Seus dados são usados somente para a organização do evento e ficam protegidos (LGPD).</p></main>`;
  wire();
  if (location.hash) { const el = document.getElementById(location.hash.slice(1)); if (el) { el.open = true; el.scrollIntoView(); } }
}

function docs(x) {
  const bebe = x.tipo === 'bebe';
  return `<div class="row small">${bebe ? 'Certidão' : 'RG/Certidão'}: ${x.tem_rg ? pill('enviado ✓') : pill('falta', 'warn')} ${!bebe ? 'Foto do rosto: ' + (x.tem_rosto ? pill('enviada ✓') : pill('falta', 'warn')) : ''}</div>
  <div class="row" style="margin-top:6px"><label class="btn sec sm" style="margin:0">📷 ${bebe ? 'Certidão' : 'RG / certidão'}<input type="file" hidden accept="image/*,application/pdf" data-up="rg" data-id="${x.id}"></label>${!bebe ? `<label class="btn sec sm" style="margin:0">🙂 Foto do rosto<input type="file" hidden accept="image/*" capture="user" data-up="rosto" data-id="${x.id}"></label>` : ''}</div>`;
}

function dadosForm(f) { const d = Object.fromEntries([...f.querySelectorAll('[name]')].map((i) => [i.name, i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value])); const dias = [...f.querySelectorAll('.dia:checked')].map((i) => i.value); if (f.querySelector('.dia')) d.dias = dias; return d; }

function wire() {
  $('#fd').onsubmit = async (ev) => { ev.preventDefault(); try { D = await call(`/pessoa/${D.pessoa.id}`, { method: 'PUT', body: dadosForm(ev.target) }); toast('Dados salvos ✅'); draw(); } catch (e) { toast(e.message); } };
  document.querySelectorAll('[data-up]').forEach((i) => (i.onchange = async () => { if (!i.files[0]) return; toast('Enviando…'); try { D = await enviarArquivo('/arquivo', { campo: i.dataset.up, pessoa_id: i.dataset.id }, i.files[0]); toast('Recebido ✅'); keep(); } catch (e) { toast(e.message); } }));
  $('#addDep').onclick = () => depModal();
  document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => depModal(D.familia.find((x) => x.id === b.dataset.edit))));
  document.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => { if (confirm('Remover este dependente?')) try { D = await call(`/dependentes/${b.dataset.rm}`, { method: 'DELETE' }); keep(); } catch (e) { toast(e.message); } }));
  $('#cp')?.addEventListener('click', () => { navigator.clipboard?.writeText($('#pix').textContent); toast('Chave copiada'); });
  $('#envComp').onclick = async () => { const f = $('#comp').files[0]; if (!f) return toast('Escolha o comprovante'); $('#envComp').disabled = true; $('#resComp').textContent = 'Lendo comprovante…';
    try { const r = await enviarArquivo('/comprovante', { motivo: $('#cantina').checked ? 'Cantina' : 'Inscrição' }, f); D = r;
      const msg = { baixa: `✅ Pagamento de ${R(r.valor)} confirmado!`, revisao: '🙏 Recebemos! A organização vai conferir e avisar você pelo WhatsApp.', duplicado: 'Este comprovante já foi enviado antes ✅', nao_comprovante: 'Não identificamos um comprovante nesta imagem. Envie uma foto inteira e nítida.' }[r.resultado]; keep(); setTimeout(() => toast(msg), 200); }
    catch (e) { $('#resComp').innerHTML = `<div class="alert">${h(e.message)}</div>`; } $('#envComp').disabled = false; };
  document.querySelectorAll('[data-aut]').forEach((b) => (b.onclick = () => autModal(D.familia.find((x) => x.id === b.dataset.aut))));
}
function keep() { const open = [...document.querySelectorAll('details[open]')].map((d) => d.id); draw(); open.forEach((i) => { const el = document.getElementById(i); if (el) el.open = true; }); }

function modal(html) { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div>${html}</div>`; document.body.append(m); return m; }
function depModal(x) {
  const m = modal(`<h2>${x ? 'Editar' : 'Cadastrar'} filho(a) / bebê</h2><form id="fm">${pessoaForm(x ? { ...x } : {}, true)}<p class="small mut">Para bebês e crianças, envie a foto da certidão de nascimento depois de salvar.</p><p class="row"><button>Salvar</button><button type="button" class="sec" id="x">Cancelar</button></p></form>`);
  $('#x', m).onclick = () => m.remove();
  $('#fm', m).onsubmit = async (ev) => { ev.preventDefault(); try { D = x ? await call(`/pessoa/${x.id}`, { method: 'PUT', body: dadosForm(ev.target) }) : await call('/dependentes', { method: 'POST', body: dadosForm(ev.target) }); m.remove(); toast('Salvo ✅'); keep(); } catch (e) { toast(e.message); } };
}

function autModal(menor) {
  const m = modal(`<h2>Autorização — ${h(menor.nome)}</h2><form id="fa">
    <label>Nome completo do responsável (pai/mãe/responsável legal)*</label><input name="responsavel_nome" value="${h(D.pessoa.nome)}">
    <div class="grid g2"><div><label>CPF*</label><input name="responsavel_cpf" inputmode="numeric" value="${h(D.pessoa.cpf || '')}"></div><div><label>RG</label><input name="responsavel_rg" value="${h(D.pessoa.rg_numero || '')}"></div>
    <div><label>Parentesco*</label><select name="parentesco"><option>Mãe</option><option>Pai</option><option>Responsável legal</option></select></div><div><label>Telefone</label><input name="responsavel_tel" value="${h(D.pessoa.whatsapp || '')}"></div></div>
    <label>Acompanhante no evento (se o responsável não for)</label><input name="acompanhante" placeholder="Nome de quem acompanhará o menor">
    <details style="margin-top:8px"><summary class="small">📄 Ler o termo</summary><pre id="termo" style="white-space:pre-wrap;font:13px/1.4 inherit"></pre></details>
    <label>Foto do documento do responsável (RG/CNH)*</label><input type="file" name="doc_responsavel" accept="image/*,application/pdf">
    ${D.evento.exigir_firma ? '<div class="alert">A organização exige termo com firma reconhecida ou assinatura gov.br: envie o termo assinado abaixo.</div>' : ''}
    <label>Assine com o dedo ✍️</label><canvas class="sig" id="sig"></canvas><button type="button" class="sec sm" id="lim">limpar</button>
    <label>— ou envie o termo assinado (foto/PDF; firma reconhecida ou gov.br)</label><input type="file" name="termo_assinado" accept="image/*,application/pdf">
    <label class="row small"><input type="checkbox" name="aceite" value="1" style="width:auto"> Declaro que sou o responsável legal e autorizo expressamente a participação, conforme o termo.</label>
    <p class="row"><button>Enviar autorização</button><button type="button" class="sec" id="x">Cancelar</button></p></form>`);
  const c = $('#sig', m), ctx = c.getContext('2d'); const fit = () => { c.width = c.clientWidth * 2; c.height = c.clientHeight * 2; ctx.scale(2, 2); ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#111'; }; fit();
  let dn = false, tem = false; const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.onpointerdown = (e) => { dn = true; tem = true; ctx.beginPath(); ctx.moveTo(...pos(e)); c.setPointerCapture(e.pointerId); }; c.onpointermove = (e) => { if (dn) { ctx.lineTo(...pos(e)); ctx.stroke(); } }; c.onpointerup = () => (dn = false);
  $('#lim', m).onclick = () => { ctx.clearRect(0, 0, c.width, c.height); tem = false; };
  const fa = $('#fa', m);
  const q = () => new URLSearchParams(Object.fromEntries(['responsavel_nome', 'responsavel_cpf', 'responsavel_rg', 'parentesco', 'responsavel_tel', 'acompanhante'].map((k) => [k === 'responsavel_nome' ? 'nome' : k === 'responsavel_cpf' ? 'cpf' : k === 'responsavel_rg' ? 'rg' : k === 'responsavel_tel' ? 'tel' : k, fa[k].value])));
  const termo = async () => { try { $('#termo', m).textContent = await (await fetch(`/api/portal/${token}/termo/${menor.id}?${q()}`)).text(); } catch {} }; fa.onchange = termo; termo();
  $('#x', m).onclick = () => m.remove();
  fa.onsubmit = async (ev) => { ev.preventDefault(); const fd = new FormData(fa); if (tem) fd.set('assinatura', c.toDataURL('image/png')); if (!fd.get('aceite')) fd.set('aceite', '0');
    for (const k of ['doc_responsavel', 'termo_assinado']) { const f = fa[k].files[0]; fd.delete(k); if (f) fd.append(k, await reduzir(f)); }
    try { D = await call(`/autorizacao/${menor.id}`, { method: 'POST', form: fd }); m.remove(); toast('Autorização enviada ✅'); keep(); } catch (e) { toast(e.message); } };
}
load();
