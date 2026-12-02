/* =========================================================================
   Pluviométrico · Situação das frentes de colheita (paradas e chuva do dia)
   Fonte: Pluviométrico 2026.xlsm, aba PLUVIOMÉTRICO 2026 (formulário do dia):
     J Data de parada · K Hr de parada · P Motivo · Q Previsão de retorno (hora de hoje)
     J/K preenchidas = PARADA; vazias = RODANDO. Chuva do dia = Turno A + B + C do formulário.
   Turnos: A 00h–08h (enviado às 08h) · B 08h–16h (enviado às 16h) · C 16h–24h (fecha o dia à meia-noite).
   Cada sincronização grava uma foto em historico/situacao/AAAA-MM.json; o seletor mostra
   a foto de cada turno: a sincronização mais recente feita até 2 h depois do fim do turno.
   ========================================================================= */
(function () {
  'use strict';
  const S = {};
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const hm = ms => { const m = Math.max(0, Math.round(ms / 6e4)); return `${Math.floor(m / 60)}h${pad(m % 60)}`; };
  const dmy = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  const dmya = d => `${dmy(d)}/${d.getFullYear()}`;
  const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const mm = v => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const SEM = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const TC = ['#93C5FD', '#3B82F6', '#1E3A8A'];
  const TURNO = { A: { fim: 8, txt: 'Turno A', faixa: '00h–08h' }, B: { fim: 16, txt: 'Turno B', faixa: '08h–16h' }, C: { fim: 24, txt: 'Turno C', faixa: '16h–24h' } };
  const toast = (m, ms) => (window.Painel && Painel.toast ? Painel.toast(m, ms) : null);

  let SIT = null, HIST = null, TIMER = null, SEL = null;
  let FIXO = false; // true só quando o usuário escolhe um turno antigo; senão o relatório acompanha sempre a última sincronização

  /* ---------- turnos: cada foto vai para o turno que ela fecha ---------- */
  // janela de cada turno deslocada 2 h para frente (A 02h–10h, B 10h–18h, C 18h–02h do dia seguinte),
  // porque a planilha do fechamento costuma ser salva logo depois do fim do turno
  const turnoDa = em => {
    const d = new Date(new Date(em) - 2 * 36e5), h = d.getHours();
    const t = h < 8 ? 'A' : h < 16 ? 'B' : 'C';
    const dia = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return { t, dia, fim: new Date(+dia + TURNO[t].fim * 36e5) };
  };
  const bruto = () => (window.Pluvio && Pluvio.bruto ? Pluvio.bruto() : null);
  // chuva de um dia por turno, somada por local (aba Acumulado; o formulário PLUVIOMÉTRICO 2026 entra onde o Acumulado ainda não tem o turno)
  const chuvaDia = dia => {
    const B = bruto(), M = new Map(); if (!B || !Array.isArray(B.reg) || !Array.isArray(B.locais)) return M;
    B.reg.forEach(([d, li, t, v]) => {
      if (d !== dia) return; const L = B.locais[li]; if (!L) return;
      const m = String(L.frente || '').match(/^(Colheita|Fertirrigação) · Frente 0*(\d+)$/); if (!m) return;
      const k = `${m[1] === 'Fertirrigação' ? 'f' : ''}${+m[2]}|${String(L.cod).trim()}`, a = M.get(k) || [null, null, null], i = 'ABC'.indexOf(t);
      if (i >= 0) { a[i] = (a[i] || 0) + (Number(v) || 0); M.set(k, a); }
    });
    return M;
  };
  const fotos = () => {
    const L = (HIST && Array.isArray(HIST.snaps) ? HIST.snaps.slice() : []);
    const B = bruto(), emS = SIT && (SIT.em || (B && B.meta && B.meta.lidoEm));
    if (SIT && emS && !L.some(x => x.em === emS)) L.push({ em: emS, data: SIT.data, rows: SIT.rows });
    return L.filter(x => x && x.em && Array.isArray(x.rows) && x.rows.length);
  };
  const momentos = () => {
    const G = new Map();
    fotos().forEach(f => {
      const k = turnoDa(f.em), id = `${ymd(k.dia)}|${k.t}`;
      // vale a sincronização MAIS RECENTE do turno (até 2 h depois do fim): correções feitas depois entram no relatório
      const g = G.get(id);
      if (!g || new Date(f.em) > new Date(g.foto.em)) G.set(id, { id, ...k, foto: f });
    });
    return [...G.values()].sort((a, b) => b.fim - a.fim);
  };
  const rotulo = m => `${dmya(m.dia)} · ${TURNO[m.t].txt}`;

  /* ---------- cálculo da situação (de uma foto, num instante) ---------- */
  const calc = (foto, n, dia, lim = 2) => {
    if (!foto || !Array.isArray(foto.rows) || !foto.rows.length) return null;
    const hoje = foto.data || ymd(n);
    const cont = {}; foto.rows.forEach(r => { const k = (r.fert ? 'f' : '') + r.n; cont[k] = (cont[k] || 0) + 1; });
    const form = !dia || foto.data === dia, CH = form ? new Map() : chuvaDia(dia);
    let rows; const todas = foto.rows.map((r, i) => {
      const ac = CH.get(`${r.fert ? 'f' : ''}${r.n}|${String(r.cod).trim()}`) || [], t0 = r.t || [0, 0, 0];
      // chuva: formulário PLUVIOMÉTRICO 2026 quando ele é do dia do relatório; senão, aba Acumulado (somada por turno).
      // Só os turnos até o turno escolhido (A; A e B; A, B e C)
      const t = [0, 1, 2].map(k => (k > lim ? 0 : form ? (Number(t0[k]) || 0) : ac[k] != null ? ac[k] : (Number(t0[k]) || 0)));
      const x = { ...r, i, f: `Frente ${r.n}`, t, stop: !!r.p };
      x.mm = x.t.reduce((s, v) => s + (Number(v) || 0), 0);
      x.fz = String(r.faz || '').replace(/^Faz\.\s*/, '');
      x.curto = `F${r.n}${cont[(r.fert ? 'f' : '') + r.n] > 1 ? ' · ' + x.fz.slice(0, 4) + '.' : ''}`;
      if (x.stop) {
        x.pd = new Date(r.p); x.dur = n - x.pd;
        if (r.ret) { x.rd = new Date(`${hoje}T${r.ret}`); x.left = x.rd - n; }
      }
      return x;
    }).sort((a, b) => a.n - b.n || a.i - b.i);
    // fertirrigação vai só para a parcial de chuva; o relatório da situação é das frentes de colheita
    const fert = todas.filter(r => r.fert); rows = todas.filter(r => !r.fert);
    const nums = [...new Set(rows.map(r => r.n))];
    const stopN = nums.filter(x => rows.filter(r => r.n === x).every(r => r.stop)), runN = nums.filter(x => !stopN.includes(x));
    const perF = nums.map(x => { const a = rows.filter(r => r.n === x); return { n: x, mm: a.reduce((s, r) => s + r.mm, 0) / a.length }; });
    const wet = perF.filter(x => x.mm > 0), avg = wet.length ? wet.reduce((s, x) => s + x.mm, 0) / wet.length : 0;
    const mx = perF.reduce((a, x) => (x.mm > a.mm ? x : a), perF[0]);
    const st = rows.filter(r => r.stop), comRet = st.filter(r => r.rd);
    const cedo = l => l.length ? l.reduce((a, r) => (r.rd < a.rd ? r : a), l[0]) : null;
    const prox = cedo(comRet.filter(r => r.left >= 0)) || cedo(comRet);
    return { n, hoje, rows, fert, nums, stopN, runN, wet, avg, mx, st, prox, em: foto.em ? new Date(foto.em) : null };
  };
  // o turno selecionado (padrão: o mais recente); tempos contados até o fechamento do turno, ou até agora se ele ainda está em andamento
  const atual = () => {
    const M = momentos(); const m = (!FIXO && M[0]) || M.find(x => x.id === SEL) || M[0]; if (!m) return null; SEL = m.id;
    const agora = new Date(), em = new Date(m.foto.em), n = em > m.fim ? em : new Date(Math.min(+m.fim, +agora));
    // chuva: todos os turnos já lançados na planilha. As colunas A/B/C do formulário são os turnos REAIS da operação
    // (A 07h–15h, B 15h–23h, C 23h–07h), não os de moagem, então não dá para cortar a chuva pelo turno escolhido.
    const d = calc(m.foto, n, ymd(m.dia)); if (d) d.mom = m; return d;
  };

  /* ---------- folha (a mesma que vira imagem para o grupo) ---------- */
  const folha = d => {
    const max = Math.max(1, ...d.rows.map(r => r.mm)), H = 130, y = v => v / max * H;
    const salvo = d.em;
    const ret = r => (r.rd ? `<b>${dmy(r.rd)} · ${hhmm(r.rd)}</b>${r.left >= 0 ? `<small>em ${hm(r.left)}</small>` : `<small class="late">atrasado ${hm(-r.left)}</small>`}` : `<b>${esc(r.retTxt || 'sem previsão')}</b>`);
    return `<div class="st-folha" id="stFolha">
      <div class="st-hd">
        <div class="st-brand"><img src="logo-icon.png" alt="" width="44" height="46"><div><b>Bioenergética Aroeira</b><small>COA · Centro de Operações Agrícolas</small></div></div>
        <div class="st-ttl"><h2>Situação das frentes de colheita</h2><p>Relatório pluviométrico · paradas e chuva do dia</p></div>
        <div class="st-when"><small>${d.mom ? `Fechamento ${TURNO[d.mom.t].txt} (${TURNO[d.mom.t].faixa})` : 'Situação em'}</small><b>${d.mom && +d.n === +d.mom.fim && d.mom.t === 'C' ? `${dmya(d.mom.dia)} · 24:00` : `${dmya(d.n)} · ${hhmm(d.n)}`}</b><span class="st-live${d.mom ? ' st-fixo' : ''}"><i></i>${salvo ? `planilha salva ${dmy(salvo)} · ${hhmm(salvo)}` : 'atualizando ao vivo'}</span></div>
      </div>
      <div class="st-kpis">
        <div class="st-kpi g"><small>Rodando</small><div><b>${d.runN.length}</b><span>de ${d.nums.length} frentes</span></div><p>${d.runN.length ? d.runN.map(x => 'Frente ' + x).join(' · ') : 'nenhuma frente rodando'}</p></div>
        <div class="st-kpi s"><small>Chuva média do dia</small><div><b>${mm(d.avg)}</b><span>mm</span></div><p>${d.wet.length ? `média de ${d.wet.length} ${d.wet.length === 1 ? 'frente' : 'frentes'} com chuva · máx. ${mm(d.mx.mm)} mm (Frente ${d.mx.n})` : 'sem chuva registrada no dia'}</p></div>
        <div class="st-kpi"><small>Próximo retorno previsto</small><div><b>${d.prox ? hhmm(d.prox.rd) : '—'}</b><span>${d.prox ? `hoje, ${dmy(d.prox.rd)}` : ''}</span></div><p>${d.prox ? `${esc(d.prox.f)} · ${esc(d.prox.faz)}${d.prox.left < 0 ? ` <small class="st-late">atrasado ${hm(-d.prox.left)}</small>` : ` · em ${hm(d.prox.left)}`}` : d.st.length ? 'sem horário de retorno informado' : 'todas as frentes rodando'}</p></div>
      </div>
      <div class="st-pv"><div class="st-h"><h3>Chuva do dia por frente e turno (mm)</h3><div class="st-lg"><span><i style="background:${TC[0]}"></i>Turno A</span><span><i style="background:${TC[1]}"></i>Turno B</span><span><i style="background:${TC[2]}"></i>Turno C</span></div></div>
        <div class="st-plot" style="height:${H + 26}px">${d.rows.map(r => `<div class="st-c" title="${esc(`${r.f} · ${r.faz}\nA ${mm(r.t[0])} · B ${mm(r.t[1])} · C ${mm(r.t[2])} mm`)}"><b>${mm(r.mm)}</b><div class="st-stk">${r.t.map((v, k) => (v ? `<i style="height:${y(v).toFixed(1)}px;background:${TC[k]}"></i>` : '')).join('')}</div></div>`).join('')}
          ${d.wet.length ? '' : '<div class="st-semchuva">Sem chuva registrada hoje até agora</div>'}
          ${d.avg > 0 ? `<div class="st-avg" style="bottom:${y(d.avg).toFixed(1)}px"><span>média ${mm(d.avg)} mm</span></div>` : ''}</div>
        <div class="st-xl">${d.rows.map(r => `<div><b>${esc(r.curto)}</b><span><i class="st-dot${r.stop ? '' : ' ok'}"></i>${r.stop ? 'parada' : 'rodando'}</span></div>`).join('')}</div></div>
      <div class="st-tbl"><table><thead><tr><th>Frente</th><th>Situação</th><th>Motivo</th><th>Chuva A · B · C</th><th>Total</th><th>Parada desde</th><th>Tempo parado</th><th>Retorno previsto</th></tr></thead><tbody>
        ${d.rows.map(r => `<tr><td class="st-fr"><b>${esc(r.f)}</b><small>${esc(r.cod)} · ${esc(r.faz)}</small></td>
          <td>${r.stop ? '<span class="st-farol">PARADA</span>' : '<span class="st-farol ok">RODANDO</span>'}</td>
          <td${r.stop ? '' : ' class="st-mute"'}>${r.stop ? esc(r.mot) : '—'}</td>
          <td class="st-mute">${r.t.map(mm).join(' · ')}</td><td class="st-mm">${mm(r.mm)} mm</td>
          <td${r.stop ? '' : ' class="st-mute"'}>${r.stop ? `${dmy(r.pd)} · ${hhmm(r.pd)}` : '—'}</td>
          <td class="${r.stop ? 'st-dur' : 'st-mute'}">${r.stop ? hm(r.dur) : '—'}</td>
          <td class="st-ret">${r.stop ? ret(r) : '<span class="st-op">Em operação</span>'}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="st-foot"><span>Fonte: Pluviométrico 2026 — aba PLUVIOMÉTRICO 2026 (paradas e chuva por turno A, B e C)</span><span>Previsões de retorno referentes a ${d.hoje.split('-').reverse().slice(0, 2).join('/')}</span></div>
    </div>`;
  };

  // o semáforo é a imagem de fundo do selo (situacao.css): assim ele sai também na imagem copiada

  /* ---------- imagem (html2canvas, carregado só quando usado) ---------- */
  let h2c = null;
  const carregaH2C = () => h2c || (h2c = new Promise((ok, nok) => {
    if (window.html2canvas) return ok(window.html2canvas);
    const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
    s.onload = () => ok(window.html2canvas); s.onerror = () => { h2c = null; nok(new Error('não consegui carregar o gerador de imagem')); }; document.head.appendChild(s);
  }));
  const gerarPng = async () => {
    const H = await carregaH2C(), el = $('#stFolha');
    const box = $('#stFolhaBox'), pal = box.parentElement, z = box.style.zoom, fl = pal.classList.contains('st-fluido');
    box.style.zoom = ''; pal.classList.remove('st-fluido'); el.classList.add('st-captura');
    try { const cv = await H(el, { scale: 2, backgroundColor: '#FFFFFF', useCORS: true, logging: false }); return await new Promise(ok => cv.toBlob(ok, 'image/png')); }
    finally { el.classList.remove('st-captura'); box.style.zoom = z; pal.classList.toggle('st-fluido', fl); }
  };
  const nomeArq = d => `situacao-frentes-${d.mom ? `${ymd(d.mom.dia)}-turno-${d.mom.t}` : `${ymd(d.n)}-${hhmm(d.n).replace(':', 'h')}`}.png`;
  const baixar = (blob, nome) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); };
  const copiarImagem = async () => {
    const d = atual(); if (!d) return;
    const p = gerarPng();
    try {
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('sem suporte');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
      toast('<i class="fa-solid fa-circle-check"></i> Imagem copiada · cole no grupo do WhatsApp (Ctrl+V)', 4500);
    } catch (e) {
      try { baixar(await p, nomeArq(d)); toast('<i class="fa-solid fa-download"></i> O navegador não deixou copiar a imagem · baixei o PNG para você anexar', 5000); }
      catch (e2) { toast('Não foi possível gerar a imagem: ' + esc(e2.message || e2), 5000); }
    }
  };
  const baixarPng = async () => { const d = atual(); if (!d) return; try { baixar(await gerarPng(), nomeArq(d)); } catch (e) { toast('Não foi possível gerar a imagem: ' + esc(e.message || e), 5000); } };


  /* ---------- parcial de chuva (resumo rápido para o grupo) ---------- */
  // turnos reais da operação (diferentes do turno de moagem): A 07h–15h, B 15h–23h, C 23h–07h.
  // A parcial é sempre a chuva acumulada do dia: das 00h até o momento do clique.
  const PT = { A: { prox: 'B' }, B: { prox: 'C' }, C: { prox: 'A' } };
  const turnoAgora = n => { const h = n.getHours(); return h >= 7 && h < 15 ? 'A' : h >= 15 && h < 23 ? 'B' : 'C'; };
  const hTxt = t => { const [h, m] = String(t || '').split(':'); return h == null ? '' : `${pad(+h)}h${+m ? pad(+m) + 'm' : ''}`; };  // 05h30m / 09h
  const hAval = t => { const [h, m] = String(t || '').split(':'); return +m ? `${pad(+h)}:${pad(+m)}h` : `${pad(+h)}h`; };      // 08:30h / 09h
  const fCod = n => `F${pad(n)}`;
  const linhasParcial = (rows, rodando = 'Em colheita') => {
    const cont = {}; rows.forEach(r => { cont[r.n] = (cont[r.n] || 0) + 1; });
    return rows.map(r => {
      const nome = `${fCod(r.n)}${cont[r.n] > 1 ? ' ' + r.fz : ''}`;
      if (!r.stop) return { nome, tipo: 'ok', txt: rodando, mm: r.mm };
      const chuva = /chuva/i.test(r.mot || '');
      const trajeto = !r.ret && /trajeto/i.test(r.retTxt || '');
      const rt = String(r.retTxt || '').trim(), rtN = rt ? rt.charAt(0).toUpperCase() + rt.slice(1).toLowerCase() : '';
      const aval = r.ret ? `Avaliação: ${hAval(r.ret)}` : trajeto ? 'Avaliação de trajeto' : (rt ? (/^aguard|^avalia/i.test(rt) ? rtN : `Avaliação: ${rt}`) : 'Sem previsão');
      return { nome, tipo: chuva ? 'chuva' : 'parada', mot: r.mot || 'Parada', reg: r.mm > 0 ? `${mm(r.mm)} mm` : 'Sem registro', aval, trajeto, n: r.n, mm: r.mm };
    });
  };
  const notaPadrao = (L, t) => {
    const tr = [...new Set(L.filter(x => x.trajeto).map(x => `F${x.n}`))];
    if (!tr.length) return '';
    const lista = tr.length > 1 ? `${tr.slice(0, -1).join(', ')} e ${tr[tr.length - 1]}` : tr[0];
    return `${tr.length > 1 ? 'Trajetos' : 'Trajeto da'} ${lista} ${tr.length > 1 ? 'serão avaliados' : 'será avaliado'} no turno ${PT[t].prox}.`;
  };
  // estilo do cartão vai junto com ele: a imagem sai certa mesmo se o situacao.css estiver em cache
  const SP_CSS = `.sp-tmp { position: fixed; left: -10000px; top: 0; } .sp-card { width: 400px; max-width: 100%; background: #fff; border-radius: 14px; overflow: hidden; color: #0F2A1A; font-size: 12.5px; line-height: 1.35; box-shadow: 0 10px 28px -18px rgba(20,83,45,.5); } .sp-tmp .sp-card { box-shadow: none; } .sp-hd { display: flex; align-items: center; gap: 10px; padding: 11px 14px; background: linear-gradient(100deg, #14532D, #15803D); color: #fff; } .sp-logo { flex: none; width: 32px; height: 32px; border-radius: 8px; background: #fff; display: grid; place-items: center; } .sp-tt { flex: 1; min-width: 0; } .sp-tt b { display: block; font-size: 14px; line-height: 1.2; } .sp-tt small, .sp-dt small { display: block; font-size: 11px; opacity: .88; } .sp-dt { text-align: right; flex: none; } .sp-dt b { display: block; font-size: 16px; } .sp-res { display: flex; gap: 8px; padding: 10px 14px 4px; } .sp-res span { flex: 1; padding: 6px 10px; border-radius: 9px; font-size: 12px; font-weight: 600; } .sp-res b { font-size: 17px; margin-right: 3px; } .sp-res .ok { background: #F0FDF4; color: #15803D; } .sp-res .ch { background: #EFF6FF; color: #1D4ED8; } .sp-lista { padding: 4px 14px 6px; } .sp-l { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8px; row-gap: 3px; padding: 6px 0; border-bottom: 1px dashed #E3EBE1; } .sp-l > .sp-ic { flex: none; } .sp-l > b { flex: none; width: 132px; } .sp-l > .sp-st { flex: 1 0 auto; white-space: nowrap; } .sp-l > .sp-av, .sp-l > .sp-mm { margin-left: auto; } .sp-sec { margin: 10px 0 2px; padding-bottom: 3px; border-bottom: 1px solid #E3EBE1; font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #475569; } .sp-lista > .sp-sec:first-child { margin-top: 4px; } .sp-l:last-child { border-bottom: 0; } .sp-l > b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .sp-ic { width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center; } .sp-ic::after { content: ""; display: block; } .sp-l.ok .sp-ic { background: #DCFCE7; } .sp-l.ok .sp-ic::after { width: 10px; height: 10px; border-radius: 50%; background: #16A34A; } .sp-l.chuva .sp-ic, .sp-l.parada .sp-ic { background: #FEE2E2; } .sp-l.chuva .sp-ic::after, .sp-l.parada .sp-ic::after { width: 10px; height: 10px; border-radius: 50%; background: #DC2626; } .sp-st { color: #475569; } .sp-l.ok .sp-st { color: #15803D; font-weight: 700; } .sp-l.chuva .sp-st { color: #B91C1C; font-weight: 700; } .sp-l.parada .sp-st { color: #B91C1C; font-weight: 700; } .sp-av { justify-self: end; padding: 2px 8px; border-radius: 999px; background: #FEF3C7; color: #92400E; font-size: 11.5px; font-weight: 700; white-space: nowrap; } .sp-nota { margin: 4px 14px 10px; padding: 8px 10px; border-radius: 9px; background: #F8FAF7; border: 1px solid #E3EBE1; font-size: 12px; color: #334155; } .sp-ft { padding: 7px 14px 9px; border-top: 1px solid #E3EBE1; font-size: 10.5px; color: #64748B; } .sp-mm { justify-self: end; padding: 2px 8px; border-radius: 999px; background: #EFF6FF; color: #1D4ED8; font-size: 11.5px; font-weight: 700; white-space: nowrap; } .sp-res span { flex: 1 1 0; } .sp-res span.mm { background: #EFF6FF; color: #1D4ED8; } .sp-res span small { display: block; font-size: 10.5px; font-weight: 600; opacity: .8; margin-top: 1px; }`;
  // média da chuva: só as fazendas onde choveu (mm > 0)
  const mediaChuva = L => { const c = L.filter(x => x.mm > 0); return c.length ? c.reduce((s, x) => s + x.mm, 0) / c.length : 0; };
  const nPar = L => L.filter(x => x.tipo !== 'ok').length;
  const cartaoParcial = (L, o, dia) => `<div class="sp-card" id="spCard"><style>${SP_CSS}</style>
      <div class="sp-hd"><span class="sp-logo"><img src="logo-icon.png" alt="" width="22" height="23"></span>
        <div class="sp-tt"><b>Parcial de chuva · frentes</b><small>Turno ${o.t} · ${hTxt(o.de)} às ${hTxt(o.ate)}</small></div>
        <div class="sp-dt"><b>${dmy(dia)}</b><small>${SEM[dia.getDay()].replace('-feira', '')}</small></div></div>
      <div class="sp-res"><span class="ok"><b>${L.filter(x => x.tipo === 'ok').length}</b> em operação</span><span class="ch"><b>${nPar(L)}</b> ${nPar(L) === 1 ? 'parada' : 'paradas'}</span><span class="mm"><b>${mm(mediaChuva(L))}</b> mm<small>${mediaChuva(L) > 0 ? 'média' : 'sem chuva'}</small></span></div>
      <div class="sp-lista">${L.map(x => `${x.sec ? `<div class="sp-sec">${esc(x.sec)}</div>` : ''}<div class="sp-l ${x.tipo}${x.tipo !== 'ok' && !(x.mm > 0) ? ' semreg' : ''}"><span class="sp-ic"></span><b>${esc(x.nome)}</b>
        ${x.tipo === 'ok' ? `<span class="sp-st">${esc(x.txt)}</span>${x.mm > 0 ? `<span class="sp-mm">Registrou ${mm(x.mm)} mm</span>` : '<span></span>'}` : `<span class="sp-st">${x.tipo === 'chuva' ? esc(x.reg) : esc(x.mot)}</span><span class="sp-av">${esc(x.aval)}</span>`}</div>`).join('')}</div>
      ${o.nota ? `<p class="sp-nota">${esc(o.nota)}</p>` : ''}
      <div class="sp-ft">Gerenciamento Operacional · COA Bioenergética Aroeira</div>
    </div>`;
  const pngDe = async html => {
    const H = await carregaH2C(), tmp = document.createElement('div');
    tmp.className = 'sp-tmp'; tmp.innerHTML = html; document.body.appendChild(tmp);
    try { const cv = await H(tmp.firstElementChild, { scale: 2.5, backgroundColor: '#FFFFFF', useCORS: true, logging: false }); return await new Promise(ok => cv.toBlob(ok, 'image/png')); }
    finally { tmp.remove(); }
  };
  const copiarPng = async (p, nome) => {
    try {
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('sem suporte');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': p })]);
      toast('<i class="fa-solid fa-circle-check"></i> Imagem copiada · cole no grupo do WhatsApp (Ctrl+V)', 4500);
    } catch (e) {
      try { baixar(await p, nome); toast('<i class="fa-solid fa-download"></i> O navegador não deixou copiar a imagem · baixei o PNG para você anexar', 5000); }
      catch (e2) { toast('Não foi possível gerar a imagem: ' + esc(e2.message || e2), 5000); }
    }
  };
  const enviarParcial = () => {
    const M = momentos(); if (!M.length) return;
    const n = new Date(), d = calc(M[0].foto, n, ymd(n)); if (!d) return; // chuva de hoje (00h até agora)
    const LC = linhasParcial(d.rows), LF = linhasParcial(d.fert || [], 'Em operação');
    if (LF.length) { if (LC[0]) LC[0].sec = 'Colheita'; LF[0].sec = 'Fertirrigação'; }
    const L = [...LC, ...LF], t = turnoAgora(n);
    const o = { t, de: '00:00', ate: hhmm(n), nota: notaPadrao(L, t) };
    const dia = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    Painel.modal('Enviar parcial de chuva', `
      <style>.sp-form{display:grid;gap:6px;margin-bottom:6px}.sp-form label{display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted)}.sp-form input{height:34px;padding:0 8px;border:1px solid var(--line);border-radius:8px;font:inherit;font-size:13px;color:var(--ink);background:#fff}.sp-prev{display:flex;justify-content:center;padding:12px;margin-top:8px;border-radius:12px;background:#EEF2EC}.sp-tmp{position:fixed;left:-10000px;top:0}</style>
      <div class="sp-form">
        <label class="sp-full">Observação (opcional)<input id="spNota" value="${esc(o.nota)}" placeholder="ex.: Trajetos F3 e F37 serão avaliados no turno A."></label>
      </div>
      <p class="hint">Turno ${t} (automático pelo horário) · chuva acumulada de hoje, das 00h até agora · dados da última planilha sincronizada${d.em ? ` (salva às ${hhmm(d.em)})` : ''}.</p>
      <div class="sp-prev" id="spPrev">${cartaoParcial(L, o, dia)}</div>`,
    [
      { html: '<i class="fa-solid fa-download"></i> Baixar imagem', onClick: async () => { try { baixar(await pngDe(cartaoParcial(L, o, dia)), `parcial-chuva-${ymd(n)}-${o.ate.replace(':', 'h')}.png`); } catch (e) { toast('Não foi possível gerar a imagem: ' + esc(e.message || e), 5000); } } },
      { html: '<i class="fa-regular fa-copy"></i> Copiar imagem', primary: true, onClick: () => copiarPng(pngDe(cartaoParcial(L, o, dia)), `parcial-chuva-${ymd(n)}-${o.ate.replace(':', 'h')}.png`) },
    ]);
    $('#spNota').addEventListener('input', () => { o.nota = $('#spNota').value.trim(); $('#spPrev').innerHTML = cartaoParcial(L, o, dia); });
  };

  /* ---------- seletor de data · turno ---------- */
  const opcoes = () => momentos().map(m => ({ id: m.id, txt: rotulo(m) }));
  const montarSel = () => {
    const sel = $('#stSel'); if (!sel) return;
    const O = opcoes(); if (!O.length) return; if (!FIXO || !O.some(o => o.id === SEL)) SEL = O[0].id;
    sel.innerHTML = O.map(o => `<option value="${o.id}"${o.id === SEL ? ' selected' : ''}>${esc(o.txt)}</option>`).join('');
    const i = O.findIndex(o => o.id === SEL);
    $('#stAnt').disabled = i >= O.length - 1; $('#stProx').disabled = i <= 0;
  };
  const passo = k => { const O = opcoes(); if (!O.length) return; const i = O.findIndex(o => o.id === SEL), j = Math.max(0, Math.min(O.length - 1, i + k)); SEL = O[j].id; FIXO = j > 0; montarSel(); desenhar(); };

  /* ---------- montagem ---------- */
  // a folha tem 1120 px (tamanho da imagem) e é mostrada reduzida; em tela estreita vira layout fluido
  const ajustar = () => {
    const box = $('#stFolhaBox'), pal = box && box.parentElement; if (!pal) return;
    const w = pal.clientWidth, z = Math.min(0.76, w / 1120);
    pal.classList.toggle('st-fluido', z < 0.6);
    box.style.zoom = z < 0.6 ? '' : z.toFixed(3);
  };
  const desenhar = () => { const box = $('#stFolhaBox'), d = atual(); if (box && d) { box.innerHTML = folha(d); ajustar(); } };
  const montar = () => {
    const el = $('#sitConteudo'); if (!el) return;
    if (!atual()) { el.innerHTML = ''; return; }
    if (!el.querySelector('#stFolhaBox')) {
      el.innerHTML = `<section class="section st-sec" id="stSituacao" data-nome="Situação das frentes">
        <h2 class="tp-tit"><i class="fa-solid fa-traffic-light"></i>Situação das frentes de colheita</h2>
        <div class="st-bar">
          <div class="st-nav"><button type="button" id="stAnt" aria-label="Turno anterior"><i class="fa-solid fa-chevron-left"></i></button><label class="st-selw"><select id="stSel" aria-label="Data e turno"></select><i class="fa-solid fa-chevron-down"></i></label><button type="button" id="stProx" aria-label="Próximo turno"><i class="fa-solid fa-chevron-right"></i></button></div>
          <div class="st-acoes"><button type="button" class="st-bt st-parc" id="stParc"><i class="fa-solid fa-cloud-showers-heavy"></i>Enviar parcial</button><button type="button" class="st-bt" id="stImg"><i class="fa-regular fa-copy"></i>Copiar imagem</button><button type="button" class="st-bt pri" id="stPng"><i class="fa-solid fa-download"></i>Baixar imagem</button></div>
        </div>
        <div class="st-palco"><div id="stFolhaBox"></div></div>
      </section>`;
      window.addEventListener('resize', ajustar);
      $('#stParc').addEventListener('click', enviarParcial);
      $('#stImg').addEventListener('click', copiarImagem);
      $('#stPng').addEventListener('click', baixarPng);
      $('#stSel').addEventListener('change', e => { SEL = e.target.value; FIXO = e.target.selectedIndex > 0; montarSel(); desenhar(); });
      $('#stAnt').addEventListener('click', () => passo(1));
      $('#stProx').addEventListener('click', () => passo(-1));
      if (window.Layout && Layout.pagina && Layout.pagina() === 'pluvio') Layout.secoes();
    }
    montarSel(); desenhar();
  };
  const visivel = () => document.visibilityState === 'visible' && window.Layout && Layout.pagina && Layout.pagina() === 'pluvio';

  S.iniciar = async sit => {
    SIT = sit || null; montar();
    if (!TIMER) TIMER = setInterval(() => { if (!FIXO && visivel()) desenhar(); }, 30000);
    try { if (window.Hist && Hist.lerDividido) HIST = await Hist.lerDividido('situacao'); } catch (e) { HIST = null; }
    montar();
  };
  S.definir = sit => { SIT = sit || null; montar(); };
  S.definirHist = h => { HIST = h; montar(); };
  S.momentos = momentos;
  window.Situacao = S;
})();
