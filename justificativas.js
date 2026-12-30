/* =========================================================================
   Justificativas de alarmes · monitoramento CTT (SGPA)
   Fonte: base de justificativas (pop-ups do Tampermonkey), uma linha por alarme:
   id, início do alarme, pop-up, justificado em, turno, frota, equipamento, frente,
   alarme (Motor Ocioso / Sem Apontamento), operação, operador, motivo, tipo,
   acionado, comentário, justificado por, segundos alarme→justificativa e pop-up→justificativa.
   ========================================================================= */
(function () {
  'use strict';
  const J = {};
  const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
  const nf = (v, d = 0) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tit = s => String(s || '').trim().toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(Da|De|Do|Dos|Das|E)\b/g, x => x.toLowerCase());
  const frN = s => tit(String(s || '').replace(/^frente\s+/i, '')) || '—';
  const alN = s => (/ocioso/i.test(s) ? 'Motor ocioso' : 'Sem apontamento');
  const tmin = m => (m == null ? '—' : m < 1 ? `${nf(m * 60)} s` : m < 60 ? `${nf(m, m < 10 ? 1 : 0)} min` : m < 1440 ? `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}` : `${nf(m / 1440, 1)} dias`);
  const cls = m => (m <= 10 ? 'ok' : m <= 30 ? 'md' : 'al');
  const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), i = s.length / 2; return s.length % 2 ? s[Math.floor(i)] : (s[i - 1] + s[i]) / 2; };
  const pct = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dm = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  // dia operacional: o turno C que começa às 23h conta no dia seguinte
  const diaOp = d => { const x = new Date(d); if (x.getHours() >= 23) x.setDate(x.getDate() + 1); return ymd(x); };
  const ini = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  const GEN = /gen[eé]rico/i;
  const MAX_RESP = 120; // respostas acima de 2h = alarmes que ficaram acumulados

  const linha = r => ({
    id: r[0], ini: new Date(r[1]), pop: r[2] ? new Date(r[2]) : null, jus: new Date(r[3]), turno: r[4] || '',
    frota: String(r[5]), equip: tit(r[6]), frente: frN(r[7]), alarme: alN(r[8]), oper: tit(r[9]), operador: tit(r[10]),
    motivo: tit(r[11]) || '—', tipo: tit(r[12]) || '—', acion: tit(r[13]), coment: String(r[14] || '').trim(), por: GEN.test(r[15]) ? r[15] : (/\s/.test(String(r[15]).trim()) ? tit(r[15]) : String(r[15] || '').trim()),
    mA: (r[16] || 0) / 60, mP: (r[17] || 0) / 60,
  });

  let L = [], F = null, MOSTRA = 25, EL = null;
  const padrao = () => { const d = L.map(r => diaOp(r.ini)).sort(); return { de: d[0], ate: d[d.length - 1], turno: '', frente: '', alarme: '', por: '', q: '' }; };
  const filtrar = () => L.filter(r => { const d = diaOp(r.ini); return d >= F.de && d <= F.ate && (!F.turno || r.turno === F.turno) && (!F.frente || r.frente === F.frente) && (!F.alarme || r.alarme === F.alarme) && (!F.por || r.por === F.por); });
  const conta = (A, k) => { const m = new Map(); A.forEach(r => { const key = typeof k === 'function' ? k(r) : r[k]; const x = m.get(key) || m.set(key, { n: key, q: 0, sa: 0, mo: 0, rs: [] }).get(key); x.q++; x[r.alarme === 'Motor ocioso' ? 'mo' : 'sa']++; x.rs.push(r); }); return [...m.values()].sort((a, b) => b.q - a.q); };
  const crescer = raiz => requestAnimationFrame(() => requestAnimationFrame(() => $$('.jf-trk', raiz).forEach(n => n.classList.add('on'))));
  const opts = (vals, atual, todos) => `<option value="">${todos}</option>` + vals.map(v => `<option${v === atual ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const seg = (id, itens, atual) => `<div class="pv-seg" id="${id}" role="group"><span class="ind"></span>${itens.map(([v, t]) => `<button type="button" data-v="${v}"${v === atual ? ' class="is-on"' : ''}>${t}</button>`).join('')}</div>`;
  const mover = (s, ja) => { if (!s) return; const b = $('button.is-on', s), ind = $('.ind', s); if (!b || !ind) return; if (ja) ind.style.transition = 'none'; ind.style.left = b.offsetLeft + 'px'; ind.style.width = b.offsetWidth + 'px'; if (ja) { void ind.offsetWidth; ind.style.transition = ''; } };
  const barra = (i, nm, sub, partes, mx, v, vs) => `<div class="jf-b" style="--i:${i}"><span class="nm"><b title="${esc(nm)}">${esc(nm)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="jf-trk">${partes.map(([q, c]) => `<i class="${c}" style="--w:${(q / mx * 100).toFixed(2)}%"></i>`).join('')}</span><span class="v">${v}${vs != null ? `<small>${vs}</small>` : ''}</span></div>`;

  /* ---------------------------------------------------------------- montagem */
  J.montar = (el, rows) => {
    EL = el; L = (rows || []).map(linha).filter(r => !isNaN(r.ini)); F = F || padrao(); MOSTRA = 25;
    if (!L.length) { el.innerHTML = '<p class="hint">Nenhuma justificativa sincronizada ainda.</p>'; return; }
    const frentes = [...new Set(L.map(r => r.frente))].sort((a, b) => a.localeCompare(b, 'pt-BR')), pessoas = [...new Set(L.map(r => r.por))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const ult = L.reduce((m, r) => (r.jus > m ? r.jus : m), L[0].jus);
    el.innerHTML = `
      <div class="ph jf-ph">
        <div><small><span class="dot"></span><span>Última justificativa ${dm(ult)} às ${hm(ult)}</span></small><h1>Justificativas de alarmes</h1></div>
        <div class="filtros" aria-label="Filtros">
          <label class="fsel">De<input type="date" id="jfDe" value="${F.de}"></label>
          <label class="fsel">Até<input type="date" id="jfAte" value="${F.ate}"></label>
          ${seg('jfTurno', [['', 'Todos'], ['A', 'A'], ['B', 'B'], ['C', 'C']], F.turno)}
          <label class="fsel">Frente<select id="jfFrente">${opts(frentes, F.frente, 'Todas')}</select></label>
          <label class="fsel">Alarme<select id="jfAlarme">${opts(['Motor ocioso', 'Sem apontamento'], F.alarme, 'Todos')}</select></label>
          <label class="fsel">Justificado por<select id="jfPor">${opts(pessoas, F.por, 'Todos')}</select></label>
          <button class="ib" id="jfLimpar" aria-label="Limpar filtros"><i class="fa-solid fa-filter-circle-xmark"></i><span class="tip">Limpar filtros</span></button>
        </div>
      </div>
      <p class="jf-sub" id="jfSub"></p>
      <section class="section section--first" id="jfVisao" data-nome="Visão geral">
        <div class="jf-kpis" id="jfKpis"></div>
        <div class="jf-g2 l">
          <article class="card ps-card"><div class="ps-hd"><div><h3 class="ps-h"><i class="fa-solid fa-clock"></i>Alarmes por hora do dia</h3><p class="ps-hs">Hora em que o alarme começou no SGPA · faixas dos turnos A (07h–15h), B (15h–23h) e C (23h–07h)</p></div></div>
            <div id="jfHora"></div><div class="ps-leg"><span><i style="background:var(--jf-sa)"></i>Sem apontamento</span><span><i style="background:var(--jf-mo)"></i>Motor ocioso</span></div></article>
          <article class="card ps-card ps-leit"><h3 class="ps-h"><i class="fa-regular fa-lightbulb"></i>Leitura do período</h3><ul id="jfLeit"></ul></article>
        </div>
      </section>
      <section class="section" id="jfEquipe" data-nome="Equipe">
        <article class="card ps-card ps-full"><div class="ps-hd"><div><h3 class="ps-h"><i class="fa-solid fa-headset"></i>Tempo de resposta por usuário</h3><p class="ps-hs">Do pop-up aparecer na tela até a justificativa · mediana (o tempo típico, sem distorção dos alarmes acumulados)</p></div></div>
          <div class="jf-us" id="jfUs"></div><div class="ps-leg"><span><i style="background:var(--jf-ok)"></i>até 10 min</span><span><i style="background:#D9A441"></i>10 a 30 min</span><span><i style="background:var(--jf-al)"></i>acima de 30 min</span></div></article>
      </section>
      <section class="section" id="jfFrotas" data-nome="Frotas e operadores">
        <div class="jf-g2">
          <article class="card ps-card"><h3 class="ps-h"><i class="fa-solid fa-truck"></i>Frotas que mais repetem</h3><p class="ps-hs">Top 10 equipamentos com mais alarmes justificados</p><div class="jf-bars" id="jfFrota"></div>
            <div class="ps-leg"><span><i style="background:var(--jf-sa)"></i>Sem apontamento</span><span><i style="background:var(--jf-mo)"></i>Motor ocioso</span></div></article>
          <article class="card ps-card"><h3 class="ps-h"><i class="fa-solid fa-user-gear"></i>Operadores com mais alarmes</h3><p class="ps-hs">Top 10 pela matrícula logada no equipamento</p><div class="jf-bars" id="jfOper"></div><p class="ps-nota" id="jfGen"></p></article>
        </div>
        <article class="card ps-card ps-full"><h3 class="ps-h"><i class="fa-solid fa-layer-group"></i>Alarmes por frente</h3><p class="ps-hs">Quantidade e tempo típico até justificar (do início do alarme)</p><div class="jf-bars" id="jfFrente2"></div></article>
      </section>
      <section class="section" id="jfMotivos" data-nome="Motivos">
        <div class="jf-g2">
          <article class="card ps-card"><h3 class="ps-h"><i class="fa-solid fa-comment-dots"></i>Motivos mais usados</h3><p class="ps-hs">Justificativa escolhida no pop-up</p><div class="jf-bars" id="jfMot"></div></article>
          <article class="card ps-card"><h3 class="ps-h"><i class="fa-solid fa-tags"></i>Classificação e operação</h3><p class="ps-hs">Tipo marcado na justificativa</p><div id="jfTipo"></div>
            <p class="ps-hs" style="margin-top:14px">Operação apontada no equipamento quando o alarme começou</p><div class="jf-bars" id="jfOpe"></div></article>
        </div>
      </section>
      <section class="section" id="jfRegistros" data-nome="Registros">
        <article class="card ps-card ps-full"><div class="ps-hd"><div><h3 class="ps-h"><i class="fa-solid fa-table"></i>Registros</h3><p class="ps-hs" id="jfRegSub"></p></div>
          <label class="jf-busca"><i class="fa-solid fa-magnifying-glass"></i><input type="search" id="jfQ" placeholder="Frota, operador, motivo, comentário" value="${esc(F.q)}"></label></div>
          <div class="ps-tw" id="jfTab"></div><div class="jf-mais" id="jfMais"></div></article>
      </section>`;
    const re = () => { MOSTRA = 25; desenhar(); };
    $('#jfDe', el).onchange = e => { F.de = e.target.value || padrao().de; re(); };
    $('#jfAte', el).onchange = e => { F.ate = e.target.value || padrao().ate; re(); };
    $('#jfFrente', el).onchange = e => { F.frente = e.target.value; re(); };
    $('#jfAlarme', el).onchange = e => { F.alarme = e.target.value; re(); };
    $('#jfPor', el).onchange = e => { F.por = e.target.value; re(); };
    $('#jfQ', el).oninput = e => { F.q = e.target.value; MOSTRA = 25; tabela(filtrar()); };
    $$('#jfTurno button', el).forEach(b => b.onclick = () => { $$('#jfTurno button', el).forEach(x => x.classList.toggle('is-on', x === b)); mover($('#jfTurno', el)); F.turno = b.dataset.v; re(); });
    $('#jfLimpar', el).onclick = () => { F = padrao(); J.montar(el, rows); if (window.Layout && Layout.pagina && Layout.pagina() === 'justificativas') Layout.secoes(); };
    mover($('#jfTurno', el), true);
    desenhar();
  };

  function desenhar() {
    const A = filtrar(), n = A.length, mo = A.filter(r => r.alarme === 'Motor ocioso').length, sa = n - mo;
    const dias = Math.max(1, Math.round((new Date(F.ate) - new Date(F.de)) / 864e5) + 1);
    const rP = A.map(r => r.mP), rA = A.map(r => r.mA), at10 = n ? A.filter(r => r.mP <= 10).length / n * 100 : 0;
    const filt = [F.turno && `turno ${F.turno}`, F.frente && `frente ${F.frente}`, F.alarme && F.alarme.toLowerCase(), F.por && `justificados por ${F.por}`].filter(Boolean);
    $('#jfSub', EL).innerHTML = `${dm(new Date(F.de + 'T12:00'))} a ${dm(new Date(F.ate + 'T12:00'))} · <b>${nf(n)}</b> alarmes justificados${filt.length ? ' · ' + esc(filt.join(' · ')) : ''}`;
    const card = (c, t, ic, v, un, s, bar = '') => `<article class="k jf-k ${c}"><div class="k__t">${t}<i class="fa-solid ${ic}"></i></div><div class="k__v"><b>${v}</b><small>${un}</small></div><div class="k__s">${s}</div>${bar}</article>`;
    $('#jfKpis', EL).innerHTML = [
      card('', 'Alarmes justificados', 'fa-bell', nf(n), '', `${nf(n / dias, 0)} por dia · ${nf(new Set(A.map(r => r.frota)).size)} frotas`, n ? `<div class="k__bar"><i style="width:${(sa / n * 100).toFixed(1)}%;background:var(--jf-sa)"></i><i style="width:${(mo / n * 100).toFixed(1)}%;background:var(--jf-mo)"></i></div>` : ''),
      card('mo', 'Motor ocioso', 'fa-gauge', nf(mo), n ? ` · ${nf(mo / n * 100)}%` : '', 'motor ligado parado além do limite'),
      card('sa', 'Sem apontamento', 'fa-clipboard-question', nf(sa), n ? ` · ${nf(sa / n * 100)}%` : '', 'equipamento sem operação apontada'),
      card('', 'Resposta ao pop-up', 'fa-stopwatch', tmin(med(rP)), '', `mediana · <b>${nf(at10)}%</b> em até 10 min`),
      card('', 'Do alarme à justificativa', 'fa-hourglass-half', tmin(med(rA)), '', `mediana · 9 em 10 em até ${tmin(pct(rA, .9))}`)
    ].join('');
    hora(A); leitura(A); usuarios(A); frotas(A); frentes(A); motivos(A); tabela(A);
    crescer(EL);
  }

  function hora(A) {
    const H = [...Array(24)].map(() => ({ sa: 0, mo: 0 })); A.forEach(r => H[r.ini.getHours()][r.alarme === 'Motor ocioso' ? 'mo' : 'sa']++);
    const W = 640, Hh = 236, pl = 32, pr = 6, pt = 16, pb = 52, top = Math.max(4, ...H.map(x => x.sa + x.mo)), passo = top > 60 ? 20 : top > 30 ? 10 : 5, mx = Math.ceil(top * 1.1 / passo) * passo;
    const bw = (W - pl - pr) / 24, Y = v => pt + (1 - v / mx) * (Hh - pt - pb), y0 = Y(0);
    let s = `<svg class="jf-hora" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Alarmes por hora do dia">`;
    for (let v = 0; v <= mx; v += passo) s += `<line class="gr" x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    H.forEach((x, h) => {
      const X = pl + h * bw + 2, w = bw - 4, y1 = Y(x.sa), y2 = Y(x.sa + x.mo);
      if (x.sa) s += `<rect class="c" style="--i:${h}" x="${X}" y="${y1}" width="${w}" height="${y0 - y1}" rx="2" fill="var(--jf-sa)"><title>${h}h · sem apontamento ${x.sa}</title></rect>`;
      if (x.mo) s += `<rect class="c" style="--i:${h}" x="${X}" y="${y2}" width="${w}" height="${y1 - y2}" rx="2" fill="var(--jf-mo)"><title>${h}h · motor ocioso ${x.mo}</title></rect>`;
      if (x.sa + x.mo) s += `<text class="ax" x="${X + w / 2}" y="${y2 - 4}" text-anchor="middle" style="font-weight:700;fill:var(--ink)">${x.sa + x.mo}</text>`;
      if (h % 2 === 0) s += `<text class="ax" x="${X + w / 2}" y="${y0 + 14}" text-anchor="middle">${h}h</text>`;
    });
    const fx = (a, b, t, c) => `<g class="faixa"><rect x="${pl + a * bw + 1}" y="${y0 + 22}" width="${(b - a) * bw - 2}" height="18" rx="5" fill="${c}"/><text x="${pl + (a + b) / 2 * bw}" y="${y0 + 35}" text-anchor="middle">${t}</text></g>`;
    s += fx(0, 7, 'Turno C', '#E7EDF2') + fx(7, 15, 'Turno A', '#E3EEE3') + fx(15, 23, 'Turno B', '#F6EBD3') + fx(23, 24, 'C', '#E7EDF2') + '</svg>';
    $('#jfHora', EL).innerHTML = s;
  }

  function leitura(A) {
    const it = [], n = A.length; if (!n) { $('#jfLeit', EL).innerHTML = '<li>Sem alarmes no filtro.</li>'; return; }
    const T = conta(A, 'turno').filter(x => x.n).sort((a, b) => b.q - a.q)[0], Fr = conta(A, 'frente')[0], Fo = conta(A, 'frota')[0], M = conta(A, 'motivo').filter(x => !/^(motor ocioso|sem apontamento)$/i.test(x.n))[0];
    it.push(`<b>${nf(n)} alarmes</b> justificados, ${T ? `a maior parte no <b>turno ${T.n}</b> (${nf(T.q / n * 100)}%)` : ''}. A frente com mais alarmes foi <b>${esc(Fr.n)}</b> (${nf(Fr.q)}, ${nf(Fr.q / n * 100)}%).`);
    it.push(`A frota <b>${esc(Fo.n)}</b> (${esc(Fo.rs[0].equip.toLowerCase())}) foi a que mais repetiu: <b>${nf(Fo.q)} alarmes</b>, ${Fo.mo ? `${nf(Fo.mo)} de motor ocioso` : ''}${Fo.mo && Fo.sa ? ' e ' : ''}${Fo.sa ? `${nf(Fo.sa)} sem apontamento` : ''}.`);
    const U = conta(A, 'por').filter(x => x.q >= 5).map(x => ({ ...x, m: med(x.rs.map(r => r.mP)) })).sort((a, b) => a.m - b.m);
    if (U.length > 1) it.push(`Resposta mais rápida ao pop-up: <b>${esc(U[0].n)}</b> (${tmin(U[0].m)} de mediana em ${nf(U[0].q)} alarmes).`);
    const acum = A.filter(r => r.mP > MAX_RESP);
    if (acum.length) { const dd = conta(acum, r => dm(r.jus))[0]; it.push(`<b>${nf(acum.length)} alarmes</b> (${nf(acum.length / n * 100)}%) foram justificados mais de 2 horas depois do pop-up, a maioria em ${esc(dd.n)} — são alarmes que ficaram acumulados e puxam a média para cima; por isso o painel usa a mediana.`); }
    if (M) it.push(`Fora os motivos padrão, o mais usado foi <b>${esc(M.n.toLowerCase())}</b> (${nf(M.q)} vezes).`);
    $('#jfLeit', EL).innerHTML = it.map(t => `<li>${t}</li>`).join('');
  }

  function usuarios(A) {
    const U = conta(A, 'por').map(x => ({ ...x, m: med(x.rs.map(r => r.mP)), a10: x.rs.filter(r => r.mP <= 10).length / x.q * 100 }));
    const mx = Math.max(1, ...U.map(x => x.q));
    $('#jfUs', EL).innerHTML = `<div class="jf-uh"><span>Usuário</span><span class="n">Alarmes</span><span class="n">Mediana</span><span class="n">Até 10 min</span><span>Volume</span></div>` + (U.map(x => `<div class="jf-u"><span class="nm"><span class="jf-av">${esc(ini(x.n))}</span><b>${esc(x.n)}</b><small>${nf(x.mo)} motor ocioso · ${nf(x.sa)} sem apontamento</small></span>
      <span class="n">${nf(x.q)}</span><span class="n"><span class="jf-tm ${cls(x.m)}">${tmin(x.m)}</span></span><span class="n">${nf(x.a10)}%</span><span class="jf-trk"><i class="${cls(x.m)}" style="--w:${(x.q / mx * 100).toFixed(1)}%"></i></span></div>`).join('') || '<p class="hint">Sem alarmes no filtro.</p>');
  }

  function frotas(A) {
    const T = conta(A, 'frota').slice(0, 10), mx = Math.max(1, ...T.map(x => x.q));
    $('#jfFrota', EL).innerHTML = T.map((x, i) => barra(i, x.n, `${x.rs[0].equip} · ${x.rs[0].frente}`, [[x.sa, 'sa'], [x.mo, 'mo']], mx, nf(x.q), 'alarmes')).join('') || '<p class="hint">Sem alarmes no filtro.</p>';
    const all = conta(A, 'operador'), gen = all.filter(x => GEN.test(x.n)).reduce((s, x) => s + x.q, 0), O = all.filter(x => !GEN.test(x.n)).slice(0, 10), mo = Math.max(1, ...O.map(x => x.q));
    $('#jfOper', EL).innerHTML = O.map((x, i) => barra(i, x.n, [...new Set(x.rs.map(r => r.frota))].slice(0, 3).join(' · '), [[x.sa, 'sa'], [x.mo, 'mo']], mo, nf(x.q), 'alarmes')).join('') || '<p class="hint">Sem alarmes no filtro.</p>';
    $('#jfGen', EL).innerHTML = gen ? `<i class="fa-solid fa-circle-info"></i> ${nf(gen)} alarmes (${nf(gen / A.length * 100)}%) estavam com <b>operador genérico</b> logado e ficaram fora do ranking.` : '';
  }

  function frentes(A) {
    const T = conta(A, 'frente'), mx = Math.max(1, ...T.map(x => x.q));
    $('#jfFrente2', EL).innerHTML = T.map((x, i) => { const m = med(x.rs.map(r => r.mA)); return barra(i, x.n, `${nf(new Set(x.rs.map(r => r.frota)).size)} frotas`, [[x.sa, 'sa'], [x.mo, 'mo']], mx, nf(x.q), `típico ${tmin(m)}`); }).join('') || '<p class="hint">Sem alarmes no filtro.</p>';
  }

  function motivos(A) {
    const n = A.length || 1, M = conta(A, 'motivo').slice(0, 10), mx = Math.max(1, ...M.map(x => x.q));
    $('#jfMot', EL).innerHTML = M.map((x, i) => barra(i, x.n, `${nf(x.mo)} motor ocioso · ${nf(x.sa)} sem apontamento`, [[x.q, 'gr']], mx, nf(x.q), `${nf(x.q / n * 100)}%`)).join('') || '<p class="hint">Sem alarmes no filtro.</p>';
    const C = ['#1F4D2B', '#B98A2E', '#5E6C62', '#97C459'], T = conta(A, 'tipo');
    $('#jfTipo', EL).innerHTML = T.length ? `<div class="jf-stk">${T.map((x, i) => `<i style="width:${(x.q / n * 100).toFixed(1)}%;background:${C[i % 4]}" title="${esc(x.n)} · ${nf(x.q)}">${x.q / n > .12 ? nf(x.q / n * 100) + '%' : ''}</i>`).join('')}</div><div class="ps-leg" style="margin-top:0">${T.map((x, i) => `<span><i style="background:${C[i % 4]}"></i>${esc(x.n)} · <b>${nf(x.q)}</b></span>`).join('')}</div>` : '';
    const O = conta(A, 'oper').slice(0, 6), mo = Math.max(1, ...O.map(x => x.q));
    $('#jfOpe', EL).innerHTML = O.map((x, i) => barra(i, x.n, '', [[x.sa, 'sa'], [x.mo, 'mo']], mo, nf(x.q), `${nf(x.q / n * 100)}%`)).join('');
  }

  function tabela(A) {
    const q = F.q.trim().toLowerCase(), B = (q ? A.filter(r => [r.frota, r.operador, r.motivo, r.coment, r.equip, r.por, r.acion, r.oper].join(' ').toLowerCase().includes(q)) : A).sort((a, b) => b.jus - a.jus);
    $('#jfRegSub', EL).textContent = `${nf(B.length)} registros · mais recentes primeiro`;
    $('#jfTab', EL).innerHTML = `<table class="ps-tab jf-tab"><thead><tr><th>Início do alarme</th><th>Turno</th><th>Frota</th><th>Frente</th><th>Alarme</th><th>Motivo</th><th>Operador</th><th>Justificado por</th><th class="n">Resposta</th><th class="n">Alarme → just.</th></tr></thead><tbody>${B.slice(0, MOSTRA).map(r => `<tr>
      <td>${dm(r.ini)} ${hm(r.ini)}<small>justificado ${dm(r.jus)} ${hm(r.jus)}</small></td><td>${esc(r.turno)}</td><td><b>${esc(r.frota)}</b><small>${esc(r.equip)}</small></td><td>${esc(r.frente)}</td>
      <td><span class="jf-pl ${r.alarme === 'Motor ocioso' ? 'mo' : 'sa'}">${r.alarme}</span><small>${esc(r.oper)}</small></td>
      <td>${esc(r.motivo)}<small>${esc([r.tipo, r.coment].filter(x => x && x !== '—').join(' · '))}</small></td><td>${esc(r.operador)}${r.acion && r.acion.toLowerCase() !== r.operador.toLowerCase() && !GEN.test(r.acion) ? `<small>acionado: ${esc(r.acion)}</small>` : ''}</td><td>${esc(r.por)}</td>
      <td class="n"><span class="jf-tm ${cls(r.mP)}">${tmin(r.mP)}</span></td><td class="n">${tmin(r.mA)}</td></tr>`).join('') || '<tr><td colspan="10" class="hint">Nenhum registro.</td></tr>'}</tbody></table>`;
    $('#jfMais', EL).innerHTML = B.length > MOSTRA ? `<button class="bt" type="button"><i class="fa-solid fa-chevron-down"></i>Mostrar mais ${nf(Math.min(50, B.length - MOSTRA))}</button>` : '';
    const bt = $('#jfMais button', EL); if (bt) bt.onclick = () => { MOSTRA += 50; tabela(filtrar()); };
  }


  /* ---------------------------------------------------------------- leitura dos arquivos
     justificativas_*.csv (gravados pelo pop-up do SGPA) ou a planilha Base_Justificativas.xlsx.
     Colunas pelo nome: id_alarme, frota, equipamento, frente, alarme, operacao, operador, inicio_alarme,
     turno_alarme, popup_em, justificado_em, seg_alarme_ate_justificar, seg_popup_ate_justificar,
     observacao, tipo_erro, nome_acionado, comentario, justificado_por. */
  J.VERSAO = 1;
  J.ehArquivo = nome => /justificativ/i.test(nome) && /\.(csv|xlsx?)$/i.test(nome) && !nome.startsWith('~$');
  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_');
  const p2 = n => String(n).padStart(2, '0');
  const isoL = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  const data = v => {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : isoL(v);
    if (typeof v === 'number' && v > 30000) { const d = new Date(Math.round((v - 25569) * 864e5)); return isoL(new Date(d.getTime() + d.getTimezoneOffset() * 6e4)); }
    const t = String(v).trim();
    let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return `${m[3]}-${p2(m[2])}-${p2(m[1])}T${p2(m[4])}:${m[5]}:${p2(m[6] || 0)}`;
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t)) { if (/(z|[+-]\d{2}:?\d{2})$/i.test(t)) { const d = new Date(t); return isNaN(d) ? null : isoL(d); } return t.replace(' ', 'T').slice(0, 19).padEnd(19, ':00').slice(0, 19); }
    return null;
  };
  const numero = v => { if (typeof v === 'number') return v; const t = String(v ?? '').trim(); if (!t) return null; const n = parseFloat(/,\d+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(n) ? n : null; };
  const turnoDe = iso => { const h = Number(String(iso).slice(11, 13)); return h >= 7 && h < 15 ? 'A' : h >= 15 && h < 23 ? 'B' : 'C'; };
  const csv = txt => {
    txt = txt.replace(/^\uFEFF/, '');
    const l1 = txt.slice(0, txt.indexOf('\n') + 1 || txt.length), sep = [';', '\t', ','].sort((a, b) => l1.split(b).length - l1.split(a).length)[0];
    const out = []; let row = [], cel = '', q = false;
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"') { if (txt[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += c; continue; }
      if (c === '"') q = true; else if (c === sep) { row.push(cel); cel = ''; } else if (c === '\n') { row.push(cel.replace(/\r$/, '')); out.push(row); row = []; cel = ''; } else cel += c;
    }
    if (cel || row.length) { row.push(cel.replace(/\r$/, '')); out.push(row); }
    return out;
  };
  const deTabela = T => {
    const hi = T.findIndex(r => r && r.some(c => norm(c) === 'id_alarme')); if (hi < 0) return [];
    const h = T[hi].map(norm), ix = k => h.indexOf(k), g = (r, k) => { const i = ix(k); return i >= 0 ? r[i] : null; };
    const out = [];
    T.slice(hi + 1).forEach(r => {
      if (!r) return;
      const id = String(g(r, 'id_alarme') ?? '').trim(), ini = data(g(r, 'inicio_alarme')), jus = data(g(r, 'justificado_em'));
      if (!id || !ini || !jus) return;
      const pop = data(g(r, 'popup_em'));
      const seg = (k, de) => { const v = numero(g(r, k)); return v != null ? Math.round(v) : Math.max(0, Math.round((new Date(jus) - new Date(de || ini)) / 1000)); };
      const tx = k => String(g(r, k) ?? '').trim();
      out.push([id, ini, pop, jus, (tx('turno_alarme').match(/\b([ABC])\s*$/i) || [])[1]?.toUpperCase() || turnoDe(ini), tx('frota'), tx('equipamento'), tx('frente'), tx('alarme'), tx('operacao'), tx('operador'), tx('observacao'), tx('tipo_erro'), tx('nome_acionado'), tx('comentario'), tx('justificado_por'), seg('seg_alarme_ate_justificar', ini), seg('seg_popup_ate_justificar', pop || ini)]);
    });
    return out;
  };
  /** arqs: [{ nome, f: File }] → linhas no formato compacto do painel (uma por alarme) */
  J.ler = async (arqs, carregaXlsx) => {
    const L = [];
    for (const a of arqs) {
      if (/\.csv$/i.test(a.nome)) {
        const buf = await a.f.arrayBuffer(); let t = new TextDecoder('utf-8').decode(buf);
        if (t.includes('\uFFFD')) t = new TextDecoder('windows-1252').decode(buf);
        L.push(...deTabela(csv(t)));
      } else {
        const X = await carregaXlsx(), wb = X.read(await a.f.arrayBuffer(), { type: 'array', cellDates: true });
        wb.SheetNames.forEach(n => L.push(...deTabela(X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }))));
      }
    }
    return L;
  };
  /** junta o que já está publicado com o lido agora (o mesmo alarme fica com a justificativa mais recente) */
  J.juntar = (base, novas) => {
    const m = new Map(((base && base.linhas) || []).map(r => [r[0], r]));
    novas.forEach(r => { const a = m.get(r[0]); if (!a || r[3] >= a[3]) m.set(r[0], r); });
    const linhas = [...m.values()].sort((a, b) => a[1].localeCompare(b[1]));
    return { versao: J.VERSAO, atualizado: new Date().toISOString(), linhas };
  };

  /* ---------------------------------------------------------------- ciclo da página */
  let D = null, CARREGOU = false;
  const conteudo = () => document.getElementById('jfConteudo');
  const render = () => { const el = conteudo(); if (!el) return; if (!D || !D.linhas || !D.linhas.length) { el.innerHTML = `<div class="ph"><div><small><span class="dot"></span><span>Monitoramento CTT · SGPA</span></small><h1>Justificativas de alarmes</h1></div></div><article class="card ps-card"><p class="hint" style="margin:0">Ainda não há justificativas publicadas. Vincule a pasta dos arquivos <b>justificativas_*.csv</b> em <b>Pastas vinculadas</b> e clique em <b>Sincronizar</b>.</p></article>`; return; } J.montar(el, D.linhas); };
  const carregar = async () => {
    if (CARREGOU) return; CARREGOU = true;
    try { D = window.Hist && Hist.lerDividido ? await Hist.lerDividido('justificativas') : null; } catch (e) { D = null; }
    render(); if (window.Layout && Layout.pagina && Layout.pagina() === 'justificativas') { Layout.secoes(); Layout.animar(conteudo()); }
  };
  J.iniciar = () => {
    const antes = window.Layout && Layout.aoEntrar;
    if (window.Layout) Layout.aoEntrar = pg => { if (antes) antes(pg); if (pg.dataset.p === 'justificativas') { if (!CARREGOU) carregar(); else mover(document.getElementById('jfTurno'), true); } };
    if (window.Layout && Layout.pagina && Layout.pagina() === 'justificativas') carregar();
  };
  J.dados = () => D;
  J.definir = x => { if (x) { D = x; CARREGOU = true; render(); if (window.Layout && Layout.pagina && Layout.pagina() === 'justificativas') Layout.secoes(); } };
  window.addEventListener('resize', () => mover(document.getElementById('jfTurno'), true));

  window.Justificativas = J;
})();
