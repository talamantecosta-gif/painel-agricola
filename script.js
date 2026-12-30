/* =========================================================
   Gerenciamento Operacional · Operação Agrícola
   JavaScript puro (ES6) — Chart.js · DataTables · pdf.js
   ========================================================= */
'use strict';

/* ---------------------------------------------------------
   1. UTILITÁRIOS
   --------------------------------------------------------- */
const fmt = (n, d = 2) =>
  (n === null || n === undefined || Number.isNaN(n)) ? '—'
    : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtT = (n, d = 2) => `${fmt(n, d)} t`;
const fmtSigned = (n, d = 2) => (n > 0 ? '+' : '') + fmt(n, d);
const fmtPct = (n, d = 1) => `${fmt(n, d)}%`;
const sum = (arr, f = x => x) => arr.reduce((a, b) => a + (Number(f(b)) || 0), 0);
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleCase = s => String(s).toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, w => w.toLowerCase()).replace(/^Faz\b/i, 'Faz.');

/** Converte número no formato brasileiro ("3.517,22", "+5,56%", "2413,54") em Number. */
function parseNum(str) {
  if (str === null || str === undefined) return NaN;
  let s = String(str).trim().replace(/%$/, '').replace(/^\+/, '').replace(/\s/g, '');
  if (!/^-?[\d.,]+$/.test(s)) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : NaN;
}
const isNum = s => /^[+-]?[\d.,]+%?$/.test(String(s).trim()) && !Number.isNaN(parseNum(s));
const near = (a, b, tol = 0.03) => Math.abs(a - b) <= tol;
/** Nomes oficiais das frentes: "Cassia e Cassia" passou a ser a Frente 37. */
const FRENTE_ALIAS = { 'cassia e cassia': 'Frente 37' };
const aliasFrente = n => FRENTE_ALIAS[String(n || '').trim().toLowerCase()] || n;
/** TATR/ha = (TCH × ATR) ÷ 1000 */
const calcTatr = (tch, atr) => (Number.isFinite(tch) && Number.isFinite(atr) && tch > 0 && atr > 0) ? (tch * atr) / 1000 : null;

/** Classificação de atingimento: verde (≥100%), amarelo (até 10% abaixo), vermelho (>10% abaixo). */
const statusOf = pct => (pct >= 100 ? 'ok' : pct >= 90 ? 'warn' : 'bad');
const STATUS_COLOR = { ok: '#2E7D32', warn: '#F9A825', bad: '#C62828' };

/* ---------------------------------------------------------
   2. PARSER DO PDF (relatório "Gerenciamento Diário")
   Recebe os itens de texto extraídos pelo pdf.js com posição
   { s: texto, x, y, page } e reconstrói todas as tabelas.
   --------------------------------------------------------- */
function parseReportItems(rawItems, info = {}) {
  const items = rawItems
    .map(i => ({ s: String(i.s).replace(/\s+/g, ' ').trim(), x: i.x, y: i.y, page: i.page || 1 }))
    .filter(i => i.s);

  // Agrupa em linhas visuais (por página e coordenada Y)
  const groupRows = list => {
    const sorted = [...list].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of sorted) {
      const last = rows[rows.length - 1];
      if (last && last.page === it.page && Math.abs(last.y - it.y) <= 2.5) last.items.push(it);
      else rows.push({ page: it.page, y: it.y, items: [it] });
    }
    rows.forEach(r => r.items.sort((a, b) => a.x - b.x));
    return rows;
  };
  const rows = groupRows(items);

  const heading = re => items.find(i => re.test(i.s));
  const H = {
    happening: heading(/Sum[aá]rio de Produ[cç][aã]o Happening/i),
    aroeira: heading(/Sum[aá]rio de Produ[cç][aã]o Aroeira/i),
    colhedoras: heading(/Produ[cç][aã]o Colhedoras/i),
    transbordos: heading(/Produ[cç][aã]o Transbordos/i),
    prancha: heading(/^\|?\s*Prancha$/i),
    vinhaca: heading(/^\|?\s*Vinha[cç]a$/i),
    turnoA: heading(/Ofensores Turno A/i),
    turnoB: heading(/Ofensores Turno B/i),
    turnoC: heading(/Ofensores Turno C/i),
  };
  const FRENTE_RE = /^(Frente\s*\d+|Cassia e Cassia)$/i;
  const normFrente = s => aliasFrente(s.replace(/\s+/g, ' ').replace(/^frente/i, 'Frente'));

  // Seção logística à qual um item pertence (cabeçalho mais próximo acima, na coluna esquerda)
  const leftHeads = [H.happening, H.aroeira, H.colhedoras].filter(Boolean);
  const logSectionOf = it => {
    const above = leftHeads.filter(h => h.page === it.page && h.y > it.y).sort((a, b) => a.y - b.y)[0];
    if (!above) return null;
    return above === H.happening ? 'happening' : above === H.aroeira ? 'aroeira' : null;
  };

  const out = {
    fazendas: [], totalGeral: null, entregaCota: [], totalEntrega: null,
    logistica: {
      happening: { composicao: [], total: null, frota: { operacao: {}, manutencao: {} } },
      aroeira: { composicao: [], total: null, frota: { operacao: {}, manutencao: {} } },
    },
    prancha: { operacao: {}, manutencao: {} },
    vinhaca: [], ofensores: { A: [], B: [], C: [] },
    colhedoras: [], transbordos: [],
  };
  const seenEntrega = new Set(), seenVinhaca = new Set();

  for (const row of rows) {
    const t = row.items;
    for (let k = 0; k < t.length; k++) {
      const s = t[k].s;
      const nums = n => { const a = []; for (let j = k + 1; j < t.length && a.length < n; j++) { if (!isNum(t[j].s)) break; a.push(t[j].s); } return a; };

      // --- Sumário de produção (linha por fazenda) ---
      if (FRENTE_RE.test(s) && t[k + 1] && /^\d{3,5}$/.test(t[k + 1].s) && t[k + 2] && !isNum(t[k + 2].s)) {
        const vals = [];
        for (let j = k + 3; j < t.length && vals.length < 16; j++) { if (!isNum(t[j].s)) break; vals.push(parseNum(t[j].s)); }
        if (vals.length >= 15) {
          const [velDim, velReal, aderencia, piloto, tch, tiroMedio, eficiencia, tc, anlTon, tcCarga, distMed, fibra, atr, impMin, impVeg, indisp = null] = vals;
          out.fazendas.push({ frente: normFrente(s), codFaz: t[k + 1].s, fazenda: t[k + 2].s, velDim, velReal, aderencia, piloto, tch, tiroMedio, eficiencia, tc, anlTon, tcCarga, distMed, fibra, atr, impMin, impVeg, indisp });
          k += 2 + vals.length; continue;
        }
      }
      // --- Total Geral do sumário (15 números) ---
      if (/^Total Geral$/i.test(s)) {
        const a = nums(16);
        if (a.length >= 15 && !out.totalGeral) {
          const v = a.map(parseNum);
          out.totalGeral = { velDim: v[0], velReal: v[1], aderencia: v[2], piloto: v[3], tch: v[4], tiroMedio: v[5], eficiencia: v[6], tc: v[7], anlTon: v[8], tcCarga: v[9], distMed: v[10], fibra: v[11], atr: v[12], impMin: v[13], impVeg: v[14], indisp: Number.isFinite(v[15]) ? v[15] : null };
          k += a.length; continue;
        }
      }
      // --- Entrega x Cota (produção − cota = diferença) e Vinhaça (realizado − dimensionado = dif) ---
      if (FRENTE_RE.test(s) || /^Total( Geral)?$/i.test(s)) {
        const a = nums(3).map(parseNum);
        if (a.length === 3) {
          const nextIsNum = t[k + 4] && isNum(t[k + 4].s);
          if (!nextIsNum && near(a[0] - a[1], a[2])) {
            if (/^Total/i.test(s)) { if (!out.totalEntrega) out.totalEntrega = { producao: a[0], cota: a[1], diferenca: a[2] }; }
            else if (!seenEntrega.has(normFrente(s))) { seenEntrega.add(normFrente(s)); out.entregaCota.push({ frente: normFrente(s), producao: a[0], cota: a[1], diferenca: a[2] }); }
            k += 3; continue;
          }
          if (!nextIsNum && near(a[1] - a[0], a[2]) && a[0] < 1000) {
            const key = /^Total/i.test(s) ? 'Total' : normFrente(s);
            if (!seenVinhaca.has(key)) { seenVinhaca.add(key); if (key !== 'Total') out.vinhaca.push({ frente: key, dimensionado: a[0], realizado: a[1], diferenca: a[2] }); }
            k += 3; continue;
          }
        }
      }
      // --- Composição de transporte (Rodotrem/TriTrem/Total: TC, cargas, TC/V, dist) ---
      if (/^(Rodotrem|Tritrem|Total Geral)$/i.test(s)) {
        const a = nums(4);
        if (a.length === 4 && /^\d+$/.test(a[1])) {
          const sec = logSectionOf(t[k]);
          if (sec) {
            const v = a.map(parseNum);
            const reg = { tc: v[0], cargas: v[1], tcv: v[2], dist: v[3] };
            if (/^Total/i.test(s)) out.logistica[sec].total = reg;
            else out.logistica[sec].composicao.push({ tipo: /^rodo/i.test(s) ? 'Rodotrem' : 'Tritrem', ...reg });
            k += 4; continue;
          }
        }
      }
      // --- Frota operação x manutenção (Cavalos 22 Cavalos 1) ---
      if (/^(Cavalos|Rodotrem|Tritrem)$/i.test(s) && t[k + 1] && /^\d+$/.test(t[k + 1].s) && t[k + 2] && t[k + 2].s.toLowerCase() === s.toLowerCase() && t[k + 3] && /^\d+$/.test(t[k + 3].s)) {
        const sec = logSectionOf(t[k]);
        if (sec) {
          const key = s.toLowerCase();
          out.logistica[sec].frota.operacao[key] = +t[k + 1].s;
          out.logistica[sec].frota.manutencao[key] = +t[k + 3].s;
          k += 3; continue;
        }
      }
      // --- Prancha (Caminhão 3 Caminhão 1 / Pranchas 3 Pranchas 1) ---
      if (/^(Caminh[aã]o|Caminh[oõ]es|Pranchas?)$/i.test(s) && t[k + 1] && /^\d+$/.test(t[k + 1].s) && t[k + 2] && /^(Caminh|Prancha)/i.test(t[k + 2].s) && t[k + 3] && /^\d+$/.test(t[k + 3].s)) {
        const key = /^caminh/i.test(s) ? 'caminhoes' : 'pranchas';
        out.prancha.operacao[key] = +t[k + 1].s;
        out.prancha.manutencao[key] = +t[k + 3].s;
        k += 3; continue;
      }
    }
  }

  // --- Colhedoras e transbordos (leitura por coluna) ---
  const readMachines = (head, xMax) => {
    if (!head) return [];
    const col = items.filter(i => i.page === head.page && i.y < head.y && i.x >= head.x - 6 && i.x < xMax);
    const list = []; let frente = null;
    for (const r of groupRows(col)) {
      const tk = r.items.map(i => i.s);
      if (/^Total Geral$/i.test(tk[0])) break;
      if (FRENTE_RE.test(tk[0])) { frente = normFrente(tk[0]); continue; }
      if (frente && tk.length >= 3 && /^\d{4,6}$/.test(tk[0]) && isNum(tk[1]) && /^\d+$/.test(tk[2])) {
        list.push({ frente, maquina: tk[0], tc: parseNum(tk[1]), cargas: +tk[2] });
      }
    }
    return list;
  };
  const xTrans = H.transbordos ? H.transbordos.x - 6 : Infinity;
  const xPran = H.prancha ? H.prancha.x - 6 : (H.turnoA ? H.turnoA.x - 6 : Infinity);
  out.colhedoras = readMachines(H.colhedoras, xTrans);
  out.transbordos = readMachines(H.transbordos, xPran);

  // --- Ofensores por turno (leitura por coluna, abaixo de cada título) ---
  const turnos = [['A', H.turnoA, H.turnoB], ['B', H.turnoB, H.turnoC], ['C', H.turnoC, null]];
  for (const [tk, head, next] of turnos) {
    if (!head) continue;
    const yMin = next ? next.y : head.y - 60;
    const col = items.filter(i => i.page === head.page && i.y < head.y - 1 && i.y > yMin + 1 && i.x >= head.x - 4 && i.x < head.x + 330);
    for (const r of groupRows(col)) {
      const txt = r.items.map(i => i.s).join(' ').trim();
      if (!txt || /^[0\s-]+$/.test(txt) || /Ofensores/i.test(txt)) continue;
      out.ofensores[tk].push(txt);
    }
  }

  // --- Data do relatório ---
  let data = null;
  const fromName = (info.fileName || '').match(/(\d{2})[-_.](\d{2})[-_.](\d{4})/);
  if (fromName) data = `${fromName[3]}-${fromName[2]}-${fromName[1]}`;
  else if (info.creationDate) {
    const m = String(info.creationDate).match(/(\d{4})(\d{2})(\d{2})/);
    if (m) data = `${m[1]}-${m[2]}-${m[3]}`;
  }

  return {
    meta: {
      dataRelatorio: data,
      titulo: 'Gerenciamento Diário',
      arquivo: info.fileName || null,
      origem: info.title || null,
      autor: info.author || null,
      importadoEm: new Date().toISOString(),
    },
    ...out,
  };
}

/** Valida o resultado do parser e lista seções encontradas / ausentes. */
function validateParsed(d) {
  const checks = [
    ['Sumário de produção por fazenda', d.fazendas.length > 0, `${d.fazendas.length} linhas`],
    ['Entrega x Cota por frente', d.entregaCota.length > 0, `${d.entregaCota.length} frentes`],
    ['Total geral', !!d.totalGeral, ''],
    ['Logística Happening', d.logistica.happening.composicao.length > 0, ''],
    ['Logística Aroeira', d.logistica.aroeira.composicao.length > 0, ''],
    ['Frota (operação x manutenção)', Object.keys(d.logistica.happening.frota.operacao).length > 0, ''],
    ['Prancha', Object.keys(d.prancha.operacao).length > 0, ''],
    ['Vinhaça', d.vinhaca.length > 0, `${d.vinhaca.length} frentes`],
    ['Colhedoras', d.colhedoras.length > 0, `${d.colhedoras.length} máquinas`],
    ['Transbordos', d.transbordos.length > 0, `${d.transbordos.length} máquinas`],
    ['Ofensores', (d.ofensores.A.length + d.ofensores.B.length + d.ofensores.C.length) >= 0, `${d.ofensores.A.length + d.ofensores.B.length + d.ofensores.C.length} registros`],
  ];
  return { ok: d.fazendas.length > 0 && d.entregaCota.length > 0, checks };
}

/* ---------------------------------------------------------
   3. MODELO (derivações e cálculos gerenciais)
   --------------------------------------------------------- */
const OFENSOR_ALIASES = [
  [/aguardando mec[aâ]nico/i, 'Aguardando mecânico'],
  [/mudan[cç]a de [aá]rea/i, 'Mudança de área'],
  [/aguardando insumos?/i, 'Aguardando insumos'],
  [/abastecimento do implemento/i, 'Abastecimento do implemento'],
  [/falta (de )?operador/i, 'Falta de operador'],
  [/embuchamento/i, 'Embuchamento'],
];
const normOfensor = s => {
  const t = s.trim();
  for (const [re, name] of OFENSOR_ALIASES) if (re.test(t)) return name;
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function buildModel(raw) {
  // aplica o nome oficial das frentes também em dados antigos (ex.: Cassia e Cassia → Frente 37)
  ['fazendas', 'entregaCota', 'vinhaca', 'colhedoras', 'transbordos'].forEach(k => (raw[k] || []).forEach(o => { if (o && o.frente) o.frente = aliasFrente(o.frente); }));
  const faz = raw.fazendas || [];
  const cotaMap = new Map((raw.entregaCota || []).map(e => [e.frente, e]));
  const order = [];
  faz.forEach(f => { if (!order.includes(f.frente)) order.push(f.frente); });
  (raw.entregaCota || []).forEach(e => { if (!order.includes(e.frente)) order.push(e.frente); });

  const wavg = (list, key, weight = 'tc', skipZero = false) => {
    const l = list.filter(x => Number.isFinite(x[key]) && (!skipZero || x[key] !== 0));
    const w = sum(l, x => x[weight]);
    return w ? sum(l, x => x[key] * x[weight]) / w : (l.length ? sum(l, x => x[key]) / l.length : null);
  };

  const frentes = order.map(nome => {
    const fz = faz.filter(f => f.frente === nome);
    const e = cotaMap.get(nome) || {};
    const producao = Number.isFinite(e.producao) ? e.producao : sum(fz, f => f.tc);
    const cota = Number.isFinite(e.cota) ? e.cota : null;
    const diferenca = Number.isFinite(e.diferenca) ? e.diferenca : (cota != null ? producao - cota : null);
    const pct = cota ? (producao / cota) * 100 : null;
    const velDim = wavg(fz, 'velDim'), velReal = wavg(fz, 'velReal');
    const ader = fz.length && fz.every(f => f.aderencia === fz[0].aderencia) ? fz[0].aderencia
      : (velDim ? (velReal / velDim - 1) * 100 : null);
    return {
      frente: nome, fazendas: fz, producao, cota, diferenca, pct, status: pct != null ? statusOf(pct) : 'warn',
      velDim, velReal, aderencia: ader,
      eficiencia: wavg(fz, 'eficiencia'), tch: wavg(fz, 'tch'), atr: wavg(fz, 'atr', 'tc', true),
      fibra: wavg(fz, 'fibra', 'tc', true), impMin: wavg(fz, 'impMin', 'tc', true), impVeg: wavg(fz, 'impVeg', 'tc', true),
      piloto: wavg(fz, 'piloto'),
      tatr: calcTatr(wavg(fz, 'tch'), wavg(fz, 'atr', 'tc', true)),
      indisp: fz.some(z => Number.isFinite(z.indisp)) ? wavg(fz.filter(z => Number.isFinite(z.indisp)), 'indisp') : null,
    };
  });

  // Linhas por fazenda com meta rateada (frentes com mais de uma fazenda)
  const linhas = faz.map(f => {
    const fr = frentes.find(x => x.frente === f.frente);
    const share = fr && fr.producao ? f.tc / sum(fr.fazendas, x => x.tc) : 1;
    const rateio = fr && fr.fazendas.length > 1;
    const meta = fr && fr.cota != null ? fr.cota * (rateio ? share : 1) : null;
    const dif = meta != null ? f.tc - meta : null;
    const pct = meta ? (f.tc / meta) * 100 : null;
    return { ...f, meta, dif, pct, rateio, tatr: calcTatr(f.tch, f.atr), status: pct != null ? statusOf(pct) : 'warn' };
  });

  // Ofensores
  const ofe = raw.ofensores || { A: [], B: [], C: [] };
  const turnos = ['A', 'B', 'C'].map(tk => {
    const regs = (ofe[tk] || []).map(line => line.split('/').map(normOfensor).filter(Boolean));
    return { turno: tk, registros: regs };
  });
  const pesos = new Map();
  turnos.forEach(t => t.registros.flat().forEach(o => {
    if (!pesos.has(o)) pesos.set(o, { nome: o, A: 0, B: 0, C: 0, total: 0 });
    const p = pesos.get(o); p[t.turno]++; p.total++;
  }));
  const ofensores = [...pesos.values()].sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome));

  return { raw, frentes, linhas, turnos, ofensores, metas: { ...METAS_DEFAULT, ...(raw.metas || {}), eficiencia: METAS_DEFAULT.eficiencia } }; // meta de eficiência sempre a do painel
}

/** Totais consolidados para um conjunto (filtrado) de frentes. */
function totals(frentes, M = null) {
  let producao = sum(frentes, f => f.producao);
  let cota = sum(frentes, f => f.cota);
  let diferenca = producao - cota;
  const fz = frentes.flatMap(f => f.fazendas);
  const tcFz = sum(fz, f => f.tc);
  let eficiencia = tcFz ? sum(fz, f => f.eficiencia * f.tc) / tcFz : null;
  // Sem filtro: usa os totais oficiais do relatório (linha "Total Geral")
  if (M && frentes.length === M.frentes.length) {
    const te = M.raw.totalEntrega, tg = M.raw.totalGeral;
    if (te) { producao = te.producao; cota = te.cota; diferenca = te.diferenca; }
    if (tg && Number.isFinite(tg.eficiencia)) eficiencia = tg.eficiencia;
  }
  return { producao, cota, diferenca, pct: cota ? producao / cota * 100 : null, eficiencia, n: frentes.length };
}

/* ---------------------------------------------------------
   4. INTELIGÊNCIA EXECUTIVA
   Resumo do dia, prioridades e sinais (semáforo) por frente.
   --------------------------------------------------------- */
/** Ordem das frentes: numéricas em ordem crescente (01, 02, 03…), depois as demais. */
const frenteOrderKey = nome => {
  const m = String(nome).match(/^Frente\s*(\d+)/i);
  return m ? [0, +m[1], ''] : [1, 0, String(nome)];
};
const sortFrentes = list => [...list].sort((a, b) => {
  const ka = frenteOrderKey(a.frente || a), kb = frenteOrderKey(b.frente || b);
  return ka[0] - kb[0] || ka[1] - kb[1] || ka[2].localeCompare(kb[2]);
});
const shortFrente = n => String(n).replace(/^Frente\s*/i, 'F');

/** Metas usadas no semáforo (podem ser ajustadas em dados.json → "metas"). */
const METAS_DEFAULT = { eficiencia: 72, vinhaca: 100, disponibilidade: 90, indisponibilidade: 15, colhedoras2Linhas: ['20021', '20022', '20024', '20025'], ton2Linhas: 70, ton1Linha: 30, metaColhedora1Linha: 760, metaColhedora2Linhas: 1240 };
/** Indisponibilidade (quanto menor, melhor): verde ≤ meta · amarelo até 10% acima · vermelho > 10% acima. */
const statusIndisp = (v, meta = METAS_DEFAULT.indisponibilidade) => (!Number.isFinite(v) ? 'info' : v <= meta ? 'ok' : v <= meta * 1.1 ? 'warn' : 'bad');
/** Semáforo contra meta: verde ≥ meta · amarelo até 10% abaixo · vermelho > 10% abaixo. */
const statusVsMeta = (v, meta) => (Number.isFinite(v) && meta ? statusOf(v / meta * 100) : 'warn');

/** Disponibilidade de frota (logística + prancha). */
function frotaStats(raw) {
  const L = raw.logistica || {}, P = raw.prancha || { operacao: {}, manutencao: {} };
  const op = sum(['happening', 'aroeira'].map(k => sum(Object.values(L[k]?.frota?.operacao || {})))) + sum(Object.values(P.operacao || {}));
  const man = sum(['happening', 'aroeira'].map(k => sum(Object.values(L[k]?.frota?.manutencao || {})))) + sum(Object.values(P.manutencao || {}));
  const manFrota = sum(['happening', 'aroeira'].map(k => sum(Object.values(L[k]?.frota?.manutencao || {}))));
  return { op, man, manFrota, manPrancha: man - manFrota, disp: op + man ? op / (op + man) * 100 : null };
}

/** Indisponibilidade consolidada: total do relatório (sem filtro) ou média ponderada pela produção. */
function indispTotal(M, frentes) {
  const tg = M.raw.totalGeral || {};
  if (frentes.length === M.frentes.length && Number.isFinite(tg.indisp)) return tg.indisp;
  const fz = frentes.flatMap(f => f.fazendas).filter(z => Number.isFinite(z.indisp));
  const w = sum(fz, z => z.tc);
  return w ? sum(fz, z => z.indisp * z.tc) / w : null;
}

function buildExecutive(M, frentes) {
  const out = { resumo: [], prio: [], tiles: [] };
  if (!M || !frentes.length) return out;
  const metas = M.metas ? { ...M.metas, eficiencia: METAS_DEFAULT.eficiencia } : METAS_DEFAULT;
  const tg = M.raw.totalGeral || {};
  const T = totals(frentes, M);
  const withCota = frentes.filter(f => f.cota);
  const byPct = [...withCota].sort((a, b) => b.pct - a.pct || b.diferenca - a.diferenca);
  const byDif = [...withCota].sort((a, b) => b.diferenca - a.diferenca);
  const best = byPct[0], worst = byPct[byPct.length - 1];
  const ganho = byDif[0] && byDif[0].diferenca > 0 ? byDif[0] : null;
  const perda = byDif[byDif.length - 1] && byDif[byDif.length - 1].diferenca < 0 ? byDif[byDif.length - 1] : null;
  const deficit = -sum(withCota.filter(f => f.diferenca < 0), f => f.diferenca);
  const pick = (key, dir) => [...frentes].filter(f => Number.isFinite(f[key])).sort((a, b) => dir * (a[key] - b[key]))[0];
  const bestEf = pick('eficiencia', -1), lowAder = pick('aderencia', 1), topTatr = pick('tatr', -1);

  // Sinais por frente (sem vinhaça)
  const sinais = f => {
    const s = [];
    if (f.cota) {
      s.push({ st: f.status, core: true, txt: f.diferenca >= 0 ? `+${fmt(f.diferenca, 0)} t acima da cota` : `${fmt(-f.diferenca, 0)} t abaixo da cota` });
    }
    if (perda && perda.frente === f.frente && frentes.length > 1) s.push({ st: 'bad', key: true, txt: `Principal ofensora (${fmt(-f.diferenca / deficit * 100, 0)}%)` });
    if (Number.isFinite(f.eficiencia)) {
      const st = statusVsMeta(f.eficiencia, metas.eficiencia);
      if (bestEf && bestEf.frente === f.frente && frentes.length > 1) s.push({ st: 'ok', key: true, txt: `Melhor Eficiência Operacional ${fmtPct(f.eficiencia)}` });
      else if (st === 'bad') s.push({ st, txt: `Eficiência Operacional crítica ${fmtPct(f.eficiencia)}` });
      else if (st === 'warn') s.push({ st, txt: `Eficiência Operacional ${fmtPct(f.eficiencia)} < meta` });
      else if (f.eficiencia >= metas.eficiencia + 5) s.push({ st: 'ok', txt: `Boa Eficiência Operacional ${fmtPct(f.eficiencia)}` });
    }
    if (Number.isFinite(f.aderencia)) {
      if (f.aderencia >= 0) s.push({ st: 'ok', txt: `Boa Aderência de Velocidade ${fmtSigned(f.aderencia, 1)}%` });
      else if (f.aderencia < -10) s.push({ st: 'bad', txt: `Aderência de Velocidade ${fmtSigned(f.aderencia, 1)}%` });
      else if (f.aderencia < -5) s.push({ st: 'warn', txt: `Aderência de Velocidade ${fmtSigned(f.aderencia, 1)}%` });
    }
    const iv = tg.impVeg && f.impVeg > tg.impVeg * 1.3, im = tg.impMin && f.impMin > tg.impMin * 1.3;
    if (iv && im) s.push({ st: 'warn', txt: `Impureza alta ${fmt(f.impVeg, 1)}% veg` });
    else if (iv) s.push({ st: 'warn', txt: `Impureza veg. alta ${fmt(f.impVeg, 1)}%` });
    else if (im) s.push({ st: 'warn', txt: `Impureza min. alta ${fmt(f.impMin, 2)}%` });
    if (Number.isFinite(f.indisp)) {
      const si = statusIndisp(f.indisp, metas.indisponibilidade);
      if (si === 'bad') s.push({ st: 'bad', txt: `Indisp. manutenção ${fmt(f.indisp, 0)}%` });
      else if (si === 'warn') s.push({ st: 'warn', txt: `Indisp. manutenção ${fmt(f.indisp, 0)}%` });
      else if (f.indisp <= metas.indisponibilidade * 0.7) s.push({ st: 'ok', txt: `Indisp. baixa ${fmt(f.indisp, 0)}%` });
    }
    if (f.piloto === 0) s.push({ st: 'warn', txt: 'Piloto automático 0%' });
    return s;
  };
  const rank = { bad: 0, warn: 1, ok: 2 };
  out.tiles = sortFrentes(frentes).map(f => {
    const all = sinais(f);
    const core = all.filter(x => x.core), rest = all.filter(x => !x.core).sort((a, b) => (b.key ? 1 : 0) - (a.key ? 1 : 0) || rank[a.st] - rank[b.st]);
    const show = [...core, ...rest].slice(0, 3);
    return { frente: f.frente, st: f.status, pct: f.pct, cota: f.cota, producao: f.producao, show, all };
  });

  // Prioridades (1 linha)
  if (best) out.prio.push({ k: 'Melhor Frente', st: 'ok', icon: 'fa-trophy', v: best.frente, s: fmtPct(best.pct) });
  if (worst && withCota.length > 1) out.prio.push({ k: 'Pior Frente', st: worst.status, icon: 'fa-arrow-trend-down', v: worst.frente, s: fmtPct(worst.pct) });
  if (ganho) out.prio.push({ k: 'Maior Ganho', st: 'ok', icon: 'fa-arrow-up', v: ganho.frente, s: `+${fmt(ganho.diferenca, 0)} t` });
  if (perda) out.prio.push({ k: 'Maior Perda', st: 'bad', icon: 'fa-arrow-down', v: perda.frente, s: `${fmt(perda.diferenca, 0)} t` });
  if (perda && deficit) out.prio.push({ k: 'Principal Ofensora', st: 'bad', icon: 'fa-crosshairs', v: perda.frente, s: `${fmt(-perda.diferenca / deficit * 100, 0)}% do déficit` });
  if (topTatr) out.prio.push({ k: 'Principal Destaque', st: 'ok', icon: 'fa-star', v: topTatr.frente, s: `TATR/ha ${fmt(topTatr.tatr, 2)}` });

  // Resumo executivo do dia
  const R = out.resumo;
  if (best) R.push({ st: 'ok', icon: 'fa-trophy', k: 'Melhor Frente', v: `${best.frente}`, s: `${fmtSigned(best.diferenca, 0)} t · ${fmtPct(best.pct)}` });
  if (perda) R.push({ st: 'bad', icon: 'fa-arrow-trend-down', k: 'Maior Desvio', v: perda.frente, s: `${fmt(perda.diferenca, 0)} t · ${fmtPct(perda.pct)}` });
  if (T.cota) R.push({ st: statusOf(T.pct), icon: 'fa-bullseye', k: T.diferenca < 0 ? 'Faltou para a Meta' : 'Acima da Meta', v: `${fmt(Math.abs(T.diferenca), 0)} t`, s: `${fmtPct(T.pct)} da cota atingida` });
  if (Number.isFinite(T.eficiencia)) R.push({ st: statusVsMeta(T.eficiencia, metas.eficiencia), icon: 'fa-gauge-high', k: 'Eficiência Geral', v: fmtPct(T.eficiencia), s: bestEf ? `melhor: ${shortFrente(bestEf.frente)} ${fmtPct(bestEf.eficiencia)} · meta ${metas.eficiencia}%` : `meta ${metas.eficiencia}%` });
  if (lowAder && lowAder.aderencia < 0) R.push({ st: lowAder.aderencia >= -10 ? 'warn' : 'bad', icon: 'fa-gauge-simple', k: 'Menor Aderência', v: lowAder.frente, s: `${fmtSigned(lowAder.aderencia, 2)}% velocidade` });
  if (M.ofensores.length) {
    const top = M.ofensores.filter(o => o.total === M.ofensores[0].total).map(o => o.nome);
    R.push({ st: 'warn', icon: 'fa-triangle-exclamation', k: 'Principal Problema', v: top[0], s: `${M.ofensores[0].total} citações${top.length > 1 ? ` · empate: ${top.slice(1).join(', ')}` : ''}` });
  }
  const L = M.raw.logistica || {};
  const th = L.happening?.total?.tc || 0, ta = L.aroeira?.total?.tc || 0;
  const F = frotaStats(M.raw);
  if (th + ta) R.push({ st: statusVsMeta(F.disp, metas.disponibilidade), icon: 'fa-truck', k: 'Transporte', v: `${fmtPct(ta / (th + ta) * 100)} Aroeira`, s: `${fmt(th + ta, 0)} TC · frota ${fmtPct(F.disp)} disponível` });
  const vin = M.raw.vinhaca || [];
  if (vin.length) {
    const d = sum(vin, v => v.dimensionado), r = sum(vin, v => v.realizado);
    R.push({ st: statusVsMeta(r / d * 100, metas.vinhaca), icon: 'fa-droplet', k: 'Vinhaça', v: `${fmtPct(r / d * 100)} do planejado`, s: `${fmt(r, 1)} de ${fmt(d, 0)} ha` });
  }
  if (F.op + F.man) R.push({ st: statusVsMeta(F.disp, metas.disponibilidade), icon: 'fa-wrench', k: 'Equipamentos', v: `${F.man} parados`, s: `${F.manFrota} frota + ${F.manPrancha} prancha · ${F.op} operando` });
  const indTot = indispTotal(M, frentes);
  if (Number.isFinite(indTot)) {
    const acima = frentes.filter(f => statusIndisp(f.indisp, metas.indisponibilidade) !== 'ok' && Number.isFinite(f.indisp)).sort((a, b) => b.indisp - a.indisp);
    R.push({ st: statusIndisp(indTot, metas.indisponibilidade), icon: 'fa-screwdriver-wrench', k: 'Indisponibilidade Manutenção', v: `${fmt(indTot, 1)}% (meta ≤ ${metas.indisponibilidade}%)`,
      s: acima.length ? `${acima.length} acima: ${acima.slice(0, 3).map(f => `${shortFrente(f.frente)} ${fmt(f.indisp, 0)}%`).join(', ')}` : 'todas as frentes dentro da meta' });
  }
  // Ação imediata
  const criticas = withCota.filter(f => f.status === 'bad').sort((a, b) => a.diferenca - b.diferenca);
  const efCrit = frentes.filter(f => statusVsMeta(f.eficiencia, metas.eficiencia) === 'bad').sort((a, b) => a.eficiencia - b.eficiencia);
  const indCrit = frentes.filter(f => statusIndisp(f.indisp, metas.indisponibilidade) === 'bad').sort((a, b) => b.indisp - a.indisp);
  if (criticas.length || efCrit.length) {
    R.push({ st: 'bad', icon: 'fa-bell', k: 'Ação Imediata', urgent: true,
      v: criticas.length ? `${criticas.length} frente(s) >10% abaixo` : `${efCrit.length} frente(s) c/ eficiência crítica`,
      s: [criticas.length ? criticas.slice(0, 4).map(f => shortFrente(f.frente)).join(', ') + (criticas.length > 4 ? ` +${criticas.length - 4}` : '') : '', efCrit.length ? `efic. crítica: ${efCrit.map(f => `${shortFrente(f.frente)} ${fmt(f.eficiencia, 0)}%`).join(', ')}` : '', indCrit.length ? `indisp.: ${indCrit.map(f => `${shortFrente(f.frente)} ${fmt(f.indisp, 0)}%`).join(', ')}` : ''].filter(Boolean).join(' · ') });
  } else {
    R.push({ st: 'ok', icon: 'fa-bell', k: 'Ação Imediata', v: 'Nenhuma frente crítica', s: 'todas até 10% da meta' });
  }
  return out;
}

/* ---------------------------------------------------------
   5. APLICAÇÃO (somente no navegador)
   --------------------------------------------------------- */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const STORE_KEY = 'ctt-dashboard-dados';
  const $ = sel => document.querySelector(sel);
  const $$ = sel => [...document.querySelectorAll(sel)];
  const state = { M: null, frente: '', fazenda: '', q: '', rankSort: 'pct', log: 'happening', maq: 'colhedoras', status: '', fullCols: false, mapFrente: '' };
  const charts = {};
  const tables = {};

  const PALETTE = ['#1B5E20', '#2E7D32', '#43A047', '#81C784', '#00897B', '#558B2F', '#9E9D24', '#5D4037', '#546E7A', '#26A69A'];

  /* ---------- Chart.js defaults ---------- */
  if (window.Chart) {
    Chart.defaults.font.family = '"Archivo", system-ui, sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.color = '#455A64';
    Chart.defaults.borderColor = '#E3E9E4';
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    Chart.defaults.plugins.legend.labels.boxHeight = 8;
    Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(38,50,56,.95)';
    Chart.defaults.plugins.tooltip.padding = 12;
    Chart.defaults.plugins.tooltip.cornerRadius = 10;
    Chart.defaults.plugins.tooltip.titleFont = { weight: '700', size: 13 };
    Chart.defaults.maintainAspectRatio = false;
    if (window.ChartZoom) { try { Chart.register(window.ChartZoom); } catch (e) { /* já registrado */ } }
    // Fundo branco para exportação PNG
    Chart.register({ id: 'whiteBg', beforeDraw(c) { const { ctx } = c; ctx.save(); ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.restore(); } });
    // Rótulos de valor simples (sem plugin externo)
    Chart.register({
      id: 'valueLabels',
      afterDatasetsDraw(c, _a, opts) {
        if (!opts || !opts.enabled) return;
        const { ctx } = c; ctx.save();
        ctx.font = '600 10.5px Archivo, sans-serif'; ctx.fillStyle = opts.color || '#263238'; ctx.textAlign = 'center';
        c.data.datasets.forEach((ds, di) => {
          if (opts.datasets && !opts.datasets.includes(di)) return;
          const meta = c.getDatasetMeta(di); if (meta.hidden) return;
          meta.data.forEach((el, i) => {
            const v = ds.data[i]; if (v == null) return;
            const txt = opts.format ? opts.format(v) : fmt(v, 0);
            if (c.options.indexAxis === 'y') { ctx.textAlign = v >= 0 ? 'left' : 'right'; ctx.fillText(txt, el.x + (v >= 0 ? 6 : -6), el.y + 4); }
            else ctx.fillText(txt, el.x, v >= 0 ? el.y - 6 : el.y + 14);
          });
        });
        ctx.restore();
      },
    });
  }
  const makeChart = (id, cfg) => {
    if (!window.Chart) return null;
    if (charts[id]) charts[id].destroy();
    const el = document.getElementById(id); if (!el) return null;
    charts[id] = new Chart(el, cfg);
    return charts[id];
  };

  /* ---------- Toast / Modal ---------- */
  const toast = (msg, ms = 3200) => {
    const t = $('#toast'); t.innerHTML = msg; t.classList.add('is-on');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('is-on'), ms);
  };
  const modal = (title, body, buttons = []) => {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = body;
    const foot = $('#modalFoot'); foot.innerHTML = '';
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.className = `btn ${b.primary ? 'btn--primary' : ''}`;
      el.innerHTML = b.html; el.onclick = b.onClick; foot.appendChild(el);
    });
    $('#modal').hidden = false;
  };
  const closeModal = () => { $('#modal').hidden = true; };
  $('#modalClose').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  /* ---------- Armazenamento local ---------- */
  // cópia local do último relatório importado — sempre criptografada com a chave do painel
  const store = {
    async get() {
      try {
        const s = localStorage.getItem(STORE_KEY); if (!s) return null;
        const o = JSON.parse(s);
        if (!Acesso.isProtected(o)) { localStorage.removeItem(STORE_KEY); return null; } // cópia antiga sem proteção
        return await Acesso.decryptJson(o);
      } catch (e) { return null; }
    },
    async set(d) { try { localStorage.setItem(STORE_KEY, JSON.stringify(await Acesso.encryptJson(d))); } catch (e) { /* sem storage */ } },
    clear() { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* sem storage */ } },
  };
  /** Baixa um JSON já protegido (criptografado) para publicar no GitHub. */
  const downloadProtected = async (name, obj) => {
    try { download(name, JSON.stringify(await Acesso.encryptJson(obj), null, 1), 'application/json'); }
    catch (e) { toast(`<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(e.message)}`, 5000); }
  };

  /* ---------- Filtros ---------- */
  const filteredFrentes = () => {
    const M = state.M; if (!M) return [];
    let fr = M.frentes;
    if (state.frente) fr = fr.filter(f => f.frente === state.frente);
    if (state.fazenda) fr = fr.filter(f => f.fazendas.some(z => z.fazenda === state.fazenda));
    return fr;
  };
  const fillFilters = () => {
    const M = state.M;
    const sf = $('#filterFrente'), sz = $('#filterFazenda');
    sf.innerHTML = '<option value="">Todas as frentes</option>' + M.frentes.map(f => `<option>${escapeHtml(f.frente)}</option>`).join('');
    sf.value = state.frente;
    const fz = M.linhas.filter(l => !state.frente || l.frente === state.frente);
    const uniq = [...new Set(fz.map(l => l.fazenda))];
    sz.innerHTML = '<option value="">Todas as fazendas</option>' + uniq.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(titleCase(n))}</option>`).join('');
    if (!uniq.includes(state.fazenda)) state.fazenda = '';
    sz.value = state.fazenda;
  };

  /* ---------- Render: cabeçalho e KPIs ---------- */
  const fmtDate = iso => {
    if (!iso) return 'Data não identificada';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const s = dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const renderHeader = () => {
    const M = state.M;
    const meta = M.raw.meta || {};
    const dt = meta.dataRelatorio ? meta.dataRelatorio.split('-').reverse().join('/') : 'sem data';
    const chip = $('#reportChip');
    chip.querySelector('span').textContent = dt;
    $$('.pgData').forEach(el => { el.textContent = meta.dataRelatorio ? `Relatório de ${dt}` : 'Relatório do dia'; });
    chip.title = `${meta.arquivo || 'dados.json'} · ${fmtDate(meta.dataRelatorio)}`;
    const fa = $('#filterAlert');
    if (state.frente || state.fazenda) {
      fa.hidden = false;
      fa.innerHTML = `<i class="fa-solid fa-filter"></i> Filtro ativo: <b>${escapeHtml(state.fazenda ? titleCase(state.fazenda) : state.frente)}</b> — os indicadores refletem o filtro. <button class="btn btn--sm btn--ghost" id="filterAlertClear"><i class="fa-solid fa-xmark"></i><span>Limpar</span></button>`;
    } else { fa.hidden = true; fa.innerHTML = ''; }
    $('#footerSource').textContent = `Fonte: ${meta.arquivo || 'dados.json'}${meta.origem ? ' (' + meta.origem + ')' : ''} · atualizado em ${new Date(meta.importadoEm || Date.now()).toLocaleString('pt-BR')}`;
  };

  const ST_ICON = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', bad: 'fa-circle-xmark', info: 'fa-circle-info' };
  const kpiCard = ({ label, value, unit = '', icon, sub = '', cls = '', iconCls = '', bar = null, barCls = '', st = '' }) => `
    <div class="kpi">
      <div class="kpi__top"><span class="kpi__label">${st ? `<i class="sem sem--${st}"></i>` : ''}${label}</span><span class="kpi__icon ${iconCls}"><i class="fa-solid ${icon}"></i></span></div>
      <div class="kpi__value ${cls}" title="${escapeHtml(String(value).replace(/<[^>]+>/g, ''))}">${value}${unit ? `<small>${unit}</small>` : ''}</div>
      ${sub ? `<div class="kpi__sub">${sub}</div>` : ''}
      ${bar != null ? `<div class="bar"><i class="${barCls}" style="width:${Math.max(0, Math.min(100, bar))}%"></i></div>` : ''}
    </div>`;

  /* Visão geral do CT: abertura, indicadores com semáforo e velocímetro da cota */
  let gCota = null;
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const renderKpis = () => {
    const M = state.M, fr = filteredFrentes(), T = totals(fr, M);
    const metas = M.metas, filtro = !!(state.frente || state.fazenda);
    const pct = T.cota ? T.producao / T.cota * 100 : 0;
    const comCota = fr.filter(f => f.cota), naCota = comCota.filter(f => f.pct >= 100).length;
    const ind = indispTotal(M, fr);
    const ader = (() => { const l = fr.filter(f => Number.isFinite(f.aderencia) && f.producao); const w = sum(l, f => f.producao); return w ? sum(l, f => f.aderencia * f.producao) / w : null; })();
    const st = statusOf(pct || 0), stEf = statusVsMeta(T.eficiencia, metas.eficiencia), stInd = statusIndisp(ind, metas.indisponibilidade);
    const pior = [...comCota].sort((a, b) => a.pct - b.pct)[0];
    const iso = M.raw.meta?.dataRelatorio;
    const dt = iso ? new Date(iso + 'T12:00:00') : null;
    $('#olaData').textContent = dt ? `${DIAS[dt.getDay()].replace(/^./, c => c.toUpperCase())}, ${iso.split('-').reverse().slice(0, 2).join('/')}` : 'Relatório do dia';
    const h = new Date().getHours();
    $('#olaTit').textContent = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    const quem = filtro ? `A <b>${escapeHtml(state.fazenda ? titleCase(state.fazenda) : state.frente)}</b>` : 'A usina';
    $('#olaTxt').innerHTML = `${quem} produziu <b>${fmt(T.producao, 0)} t</b> para ${fmt(T.cota, 0)} t de cota (${fmt(pct, 1)}%).` +
      (!filtro && comCota.length ? ` <b>${comCota.length - naCota} ${comCota.length - naCota === 1 ? 'frente ficou' : 'frentes ficaram'}</b> abaixo da cota${pior && pior.pct < 100 ? `, com a <b>${escapeHtml(pior.frente)}</b> no pior resultado (${fmt(pior.pct, 0)}%)` : ''}.` : '') +
      (Number.isFinite(T.eficiencia) ? ` Eficiência operacional de ${fmt(T.eficiencia, 1)}%, ${T.eficiencia >= metas.eficiencia ? 'dentro' : 'abaixo'} da meta de ${fmt(metas.eficiencia, 0)}%.` : '');
    const k = ({ t, ic, v, un = '', sub = '', st: s = '', bar = null }) => `<div class="k${s ? ' is-' + s : ''}"><div class="k__t"><span>${t}</span><i class="fa-solid ${ic}"></i></div><div class="k__v">${v}${un ? `<small>${un}</small>` : ''}</div><div class="k__s">${sub}</div>${bar != null ? `<div class="k__bar"><i style="width:${Math.max(0, Math.min(100, bar))}%"></i></div>` : ''}</div>`;
    $('#ctKpis').innerHTML = [
      k({ t: 'Total produzido', ic: 'fa-wheat-awn', v: fmt(T.producao, 0), un: 't', sub: `<b>${fmt(pct, 1)}%</b> da cota de ${fmt(T.cota, 0)} t`, st, bar: pct }),
      k({ t: T.diferenca < 0 ? 'Diferença (faltou)' : 'Diferença da cota', ic: 'fa-scale-unbalanced', v: fmtSigned(T.diferenca, 0), un: 't', sub: `<span class="d ${T.diferenca >= 0 ? 'up' : 'dn'}">${fmtSigned(pct - 100, 1)}%</span> sobre a cota`, st }),
      k({ t: 'Eficiência operacional', ic: 'fa-gauge-high', v: fmt(T.eficiencia, 1), un: '%', sub: `meta ${fmt(metas.eficiencia, 0)}%`, st: stEf }),
      k({ t: 'Frentes na cota', ic: 'fa-flag-checkered', v: String(naCota), un: `de ${comCota.length}`, sub: `${comCota.length - naCota} abaixo da cota`, st: !comCota.length ? '' : naCota / comCota.length >= .8 ? 'ok' : naCota / comCota.length >= .5 ? 'warn' : 'bad' }),
      k({ t: 'Indisponibilidade', ic: 'fa-screwdriver-wrench', v: Number.isFinite(ind) ? fmt(ind, 1) : '—', un: Number.isFinite(ind) ? '%' : '', sub: `meta ≤ ${fmt(metas.indisponibilidade, 0)}% · ${fr.filter(f => statusIndisp(f.indisp, metas.indisponibilidade) === 'bad').length} frente(s) acima`, st: Number.isFinite(ind) ? stInd : '' }),
      k({ t: 'Aderência de velocidade', ic: 'fa-gauge', v: Number.isFinite(ader) ? fmtSigned(ader, 1) : '—', un: Number.isFinite(ader) ? '%' : '', sub: 'realizada sobre a dimensionada', st: !Number.isFinite(ader) ? '' : ader >= -5 ? 'ok' : ader >= -10 ? 'warn' : 'bad' }),
    ].join('');
    // velocímetro: entrega x meta do Logtrac (analise.json) quando a análise tem; senão produção x cota do PDF
    const EC = (typeof ANALISE !== 'undefined' && ANALISE && ANALISE.entregaCota && Array.isArray(ANALISE.entregaCota.frentes) && ANALISE.entregaCota.frentes.length) ? ANALISE.entregaCota : null;
    let gEnt = T.producao, gMeta = T.cota;
    if (EC) {
      const nomes = new Set(fr.map(f => f.frente));
      const l = EC.frentes.filter(f => !filtro || nomes.has(f.frente));
      gEnt = sum(l, f => f.entrega); gMeta = sum(l, f => f.meta);
    }
    const gp = gMeta ? gEnt / gMeta * 100 : 0;
    $('#gCotaHint').textContent = EC ? 'Entrega sobre a meta do período · Logtrac' : 'Produção sobre a cota · relatório';
    $('#gEntL').textContent = EC ? 'Entregue' : 'Produção'; $('#gMetaL').textContent = EC ? 'Meta' : 'Cota';
    if (!gCota && window.Layout) gCota = Layout.gauge($('#gCota'), [[90, '#C62828'], [100, '#E0A100'], [120, '#2E7D32']], 120);
    if (gCota) gCota.set(gp);
    $('#gCotaV').textContent = `${fmt(gp, 1)}%`;
    $('#gCotaL').textContent = gp >= 100 ? 'Cota batida' : gp >= 90 ? 'Perto da cota' : 'Abaixo da cota';
    $('#gEnt').textContent = `${fmt(gEnt, 0)} t`; $('#gMeta').textContent = `${fmt(gMeta, 0)} t`;
    $('#gFal').textContent = gEnt >= gMeta ? '—' : `${fmt(gMeta - gEnt, 0)} t`;
    // selo do trilho: frentes abaixo da cota no dia (sem filtro)
    if (window.Layout && !filtro) Layout.selo('seloCT', M.frentes.filter(f => f.cota && f.pct < 100).length);
  };

  /* Resumo executivo do dia (um único card horizontal) */
  const renderResumo = () => {
    const E = buildExecutive(state.M, filteredFrentes());
    $('#resumoGrid').innerHTML = E.resumo.map(r => `
      <div class="ri ri--${r.st} ${r.urgent ? 'ri--urgent' : ''}">
        <span class="ri__ic"><i class="fa-solid ${r.icon}"></i></span>
        <div class="ri__tx">
          <span class="ri__k"><i class="sem sem--${r.st}"></i>${escapeHtml(r.k)}</span>
          <b class="ri__v" title="${escapeHtml(r.v)}">${escapeHtml(r.v)}</b>
          <span class="ri__s" title="${escapeHtml(r.s)}">${escapeHtml(r.s)}</span>
        </div>
      </div>`).join('') || '<div class="empty">Sem dados.</div>';
  };

  /* Inteligência operacional: prioridades + sinais por frente */
  const renderInteligencia = () => {
    if (!$('#prio')) return;
    const E = buildExecutive(state.M, filteredFrentes());
    $('#prio').innerHTML = E.prio.map((p, i) => `
      <div class="prio__it prio__it--${p.st}">
        <span class="prio__n">${i + 1}</span>
        <div><span class="prio__k">${escapeHtml(p.k)}</span><b>${escapeHtml(p.v)}</b><small>${escapeHtml(p.s)}</small></div>
      </div>`).join('');
    $('#ftiles').innerHTML = E.tiles.map(t => `
      <div class="ft ft--${t.st}" title="${escapeHtml(t.all.map(x => x.txt).join(' · '))}">
        <div class="ft__head"><strong>${escapeHtml(t.frente)}</strong>${t.all.length > t.show.length ? `<span class="ft__more">+${t.all.length - t.show.length}</span>` : ''}${t.pct != null ? `<span class="pill ${t.st}">${fmtPct(t.pct)}</span>` : ''}</div>
        <ul class="ft__sig">${t.show.map(x => `<li class="s-${x.st}"><i class="fa-solid ${ST_ICON[x.st]}"></i><span>${escapeHtml(x.txt)}</span></li>`).join('')}</ul>
      </div>`).join('') || '<div class="empty">Sem frentes para o filtro.</div>';
  };

  /* ---------- Render: ranking (Cota / Produção) ---------- */
  const renderRanking = () => {
    const fr = filteredFrentes().filter(f => f.cota);
    const key = state.rankSort;
    const sorted = [...fr].sort((a, b) => key === 'prod' ? b.producao - a.producao : key === 'dif' ? b.diferenca - a.diferenca : b.pct - a.pct);
    const maxPct = Math.max(130, ...sorted.map(f => f.pct));
    $('#ranking').innerHTML = sorted.map((f, i) => {
      const w = f.pct / maxPct * 100, metaX = 100 / maxPct * 100;
      return `
      <div class="rank-row" title="${escapeHtml(f.frente)} — Cota ${fmtT(f.cota)} · Produção ${fmtT(f.producao)} · Dif. ${fmtSigned(f.diferenca)} t">
        <span class="rank-pos">${i + 1}</span>
        <span class="rank-name">${escapeHtml(f.frente)}<small>${fmt(f.cota, 0)} / ${fmt(f.producao, 0)} t</small></span>
        <div class="rank-track">
          <div class="rank-fill ${f.status}" style="width:${w}%"></div>
          <div class="rank-meta" style="left:${metaX}%"></div>
          <span class="rank-label ${w < 22 ? 'out' : ''}" style="${w < 22 ? `left:calc(${w}% + 6px)` : ''}">${fmtPct(f.pct)}</span>
        </div>
        <span class="rank-val t-${f.status}"><strong>${fmtSigned(f.diferenca, 0)}</strong><small>t</small></span>
      </div>`;
    }).join('') || '<div class="empty"><i class="fa-regular fa-folder-open"></i>Sem frentes para o filtro.</div>';
  };

  /* Diferença por Frente: Entrega x Meta Período do Logtrac (analise.json → entregaCota);
     sem essa informação, usa Produção x Cota do relatório PDF. */
  const renderDif = () => {
    if (!state.M || !$('#chDif')) return;
    const nomes = new Set(filteredFrentes().map(f => f.frente));
    const EC = (typeof ANALISE !== 'undefined' && ANALISE && ANALISE.entregaCota && Array.isArray(ANALISE.entregaCota.frentes) && ANALISE.entregaCota.frentes.length) ? ANALISE.entregaCota : null;
    let rows, hint;
    if (EC) {
      const filtroAtivo = !!(state.frente || state.fazenda || state.q || state.status);
      rows = EC.frentes.filter(f => !filtroAtivo || nomes.has(f.frente)).map(f => ({ frente: f.frente, real: f.entrega, meta: f.meta, dif: f.diferenca != null ? f.diferenca : f.entrega - f.meta }));
      const d = EC.data || (ANALISE && ANALISE.data) || '';
      hint = `Entrega − Meta período (t)${d ? ' · ' + d.split('-').reverse().slice(0, 2).join('/') : ''}`;
    } else {
      rows = filteredFrentes().filter(f => f.cota).map(f => ({ frente: f.frente, real: f.producao, meta: f.cota, dif: f.diferenca }));
      hint = 'Produção − Cota (t)';
    }
    const h = $('#difHint'); if (h) h.textContent = hint;
    const dTot = sum(rows, r => r.dif || 0), pt = $('#difTot');
    if (pt) { pt.textContent = `${fmtSigned(dTot, 0)} t no total`; pt.className = 'ph-pill ' + (dTot >= 0 ? 'ok' : 'bad'); }
    const lr = EC ? 'Entrega' : 'Produção', lm = EC ? 'Meta período' : 'Cota';
    makeChart('chDif', {
      type: 'bar',
      data: { labels: rows.map(r => r.frente), datasets: [{ label: 'Diferença (t)', data: rows.map(r => r.dif), backgroundColor: rows.map(r => r.dif >= 0 ? '#2E7D32' : '#C62828'), borderRadius: 6, maxBarThickness: 46 }] },
      options: {
        layout: { padding: { top: 18 } },
        scales: { y: { ticks: { callback: v => fmt(v, 0) }, grid: { color: c => c.tick.value === 0 ? '#90A4AE' : '#E3E9E4' } }, x: { grid: { display: false } } },
        plugins: {
          legend: { display: false },
          valueLabels: { enabled: true, format: v => fmtSigned(v, 0) },
          tooltip: { callbacks: { label: c => { const r = rows[c.dataIndex]; return [` Diferença: ${fmtSigned(r.dif, 0)} t`, ` ${lr}: ${fmt(r.real, 0)} t`, ` ${lm}: ${fmt(r.meta, 0)} t`, r.meta ? ` Atingimento: ${fmtPct(r.real / r.meta * 100)}` : '']; } } },
        },
      },
    });
  };

  const renderFrenteCharts = () => {
    const fr = filteredFrentes().filter(f => f.cota);
    const labels = fr.map(f => f.frente);
    makeChart('chProdMeta', {
      data: {
        labels,
        datasets: [
          { type: 'bar', label: 'Produção (t)', data: fr.map(f => f.producao), backgroundColor: fr.map(f => STATUS_COLOR[f.status] + 'E6'), borderRadius: 6, maxBarThickness: 46, order: 2 },
          { type: 'line', label: 'Meta / Cota (t)', data: fr.map(f => f.cota), borderColor: '#263238', backgroundColor: '#263238', borderWidth: 2, pointRadius: 4, pointHoverRadius: 6, tension: .25, order: 1 },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: { y: { beginAtZero: true, ticks: { callback: v => fmt(v, 0) }, title: { display: true, text: 'toneladas' } }, x: { grid: { display: false } } },
        plugins: {
          legend: { position: 'bottom' },
          tooltip: {
            callbacks: {
              label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y)} t`,
              afterBody: items => {
                const f = fr[items[0].dataIndex];
                return ['', `Diferença: ${fmtSigned(f.diferenca)} t`, `Atingimento: ${fmtPct(f.pct)}`, `Eficiência Operacional: ${fmtPct(f.eficiencia)}`, `TCH: ${fmt(f.tch, 0)} · ATR: ${fmt(f.atr, 2)}`, `Fazendas: ${f.fazendas.map(z => titleCase(z.fazenda)).join(', ')}`];
              },
            },
          },
          zoom: { zoom: { wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: true }, mode: 'x' }, pan: { enabled: true, mode: 'x' } },
        },
      },
    });

    renderDif();

    const all = filteredFrentes();
    makeChart('chVel', {
      data: {
        labels: all.map(f => f.frente),
        datasets: [
          { type: 'bar', label: 'Velocidade Dimensionada (km/h)', data: all.map(f => f.velDim), backgroundColor: '#81C784', borderRadius: 5, maxBarThickness: 26, yAxisID: 'y' },
          { type: 'bar', label: 'Velocidade Realizada (km/h)', data: all.map(f => f.velReal), backgroundColor: '#1B5E20', borderRadius: 5, maxBarThickness: 26, yAxisID: 'y' },
          { type: 'line', label: 'Aderência de Velocidade (%)', data: all.map(f => f.aderencia), borderColor: '#F9A825', backgroundColor: all.map(f => f.aderencia >= 0 ? '#2E7D32' : f.aderencia >= -10 ? '#F9A825' : '#C62828'), pointRadius: 5, pointHoverRadius: 7, borderWidth: 2, borderDash: [5, 4], yAxisID: 'y2' },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'km/h' } },
          y2: { position: 'right', grid: { drawOnChartArea: false }, ticks: { callback: v => v + '%' }, title: { display: true, text: 'Aderência de Velocidade' } },
          x: { grid: { display: false } },
        },
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y2' ? ` Aderência de Velocidade: ${fmtSigned(c.parsed.y, 2)}%` : ` ${c.dataset.label}: ${fmt(c.parsed.y, 1)}` } },
        },
      },
    });
  };

  /* ---------- Render: CTT — Centro de Controle Tático ---------- */
  const filteredLinhas = () => {
    const fset = new Set(filteredFrentes().map(f => f.frente));
    return state.M.linhas.filter(l => fset.has(l.frente) && (!state.fazenda || l.fazenda === state.fazenda));
  };

  // Escala de cor TATR/ha por faixa agronômica:
  // < 10 atenção (vermelho) · 10–12 médio (amarelo) · 12–15 bom a muito bom (verde) · > 15 excelência (verde escuro)
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const TATR_FAIXAS = [
    { max: 10, cor: '#C62828' },
    { max: 12, cor: '#F9A825' },
    { max: 15, cor: '#7CB342' },
    { max: Infinity, cor: '#1B5E20' },
  ];
  const tatrRange = () => {
    const v = state.M.linhas.map(l => l.tatr).filter(Number.isFinite);
    return v.length ? [Math.min(...v), Math.max(...v)] : [0, 1];
  };
  const tatrColor = (t, alpha = 1) => {
    const f = TATR_FAIXAS.find(x => t < x.max) || TATR_FAIXAS[TATR_FAIXAS.length - 1];
    const [r, g, b] = hex(f.cor);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  const renderAgroKpis = () => {
    const L = filteredLinhas();
    const tc = sum(L, l => l.tc);
    const q = L.filter(l => l.atr > 0);
    const tq = sum(q, l => l.tc);
    const w = (arr, k, tot) => tot ? sum(arr, l => l[k] * l.tc) / tot : null;
    const tch = w(L, 'tch', tc), atr = w(q, 'atr', tq);
    const chips = [
      ['Fazendas', L.length, ''],
      ['Produção', fmt(tc, 0), 't'],
      ['TCH', fmt(tch, 0), 't/ha'],
      ['ATR', fmt(atr, 2), 'kg/t'],
      ['TATR/ha', fmt(w(q, 'tatr', tq), 2), ''],
      ['Fibra', fmt(w(q, 'fibra', tq), 2), '%'],
      ['Imp. Veg.', fmt(w(q, 'impVeg', tq), 2), '%'],
      ['Imp. Min.', fmt(w(q, 'impMin', tq), 2), '%'],
    ];
    const tr = [...L].filter(l => Number.isFinite(l.tatr)).sort((a, b) => b.tatr - a.tatr);
    const mx = tr[0]?.tatr || 1;
    $('#tatrRank').innerHTML = tr.map((l, i) => `
      <li><span class="pos">${i + 1}</span>
        <div><span class="nm">${escapeHtml(titleCase(l.fazenda))} <small>${escapeHtml(l.frente)}</small></span><div class="bar"><i style="width:${l.tatr / mx * 100}%"></i></div></div>
        <span class="vl"><span class="tatr-dot" style="background:${tatrColor(l.tatr)}"></span>${fmt(l.tatr, 2)}<small>TCH ${fmt(l.tch, 0)} · ATR ${fmt(l.atr, 1)}</small></span></li>`).join('')
      || '<div class="empty">Sem fazendas com análise.</div>';
    $('#agroKpis').innerHTML = chips.map(([k, v, u]) => `<div><span>${k}</span><b>${v}${u ? `<small> ${u}</small>` : ''}</b></div>`).join('');
  };

  const renderFazChips = () => {
    const box = $('#fazChips'); if (!box) return;
    const frentes = sortFrentes([...new Set(state.M.linhas.filter(l => Number.isFinite(l.tatr)).map(l => l.frente))]);
    if (state.mapFrente && !frentes.includes(state.mapFrente)) state.mapFrente = '';
    box.innerHTML = ['', ...frentes].map(f => `<button type="button" class="chip-btn ${state.mapFrente === f ? 'is-on' : ''}" data-mapfrente="${escapeHtml(f)}">${f ? escapeHtml(f) : 'Todas'}</button>`).join('');
  };
  const renderFazChart = () => {
    renderFazChips();
    const L = filteredLinhas().filter(l => Number.isFinite(l.tatr) && (!state.mapFrente || l.frente === state.mapFrente));
    const maxTc = Math.max(...state.M.linhas.map(l => l.tc), 1);
    $('#tatrMin').textContent = '10';
    $('#tatrMid').textContent = '12';
    $('#tatrMax').textContent = '15';
    makeChart('chFaz', {
      type: 'bubble',
      data: { datasets: L.map(l => ({
        label: `${titleCase(l.fazenda)} (${l.frente})`,
        data: [{ x: l.tch, y: l.atr, r: 6 + Math.sqrt(l.tc / maxTc) * 20, l }],
        backgroundColor: tatrColor(l.tatr, 0.72),
        borderColor: tatrColor(l.tatr, 1), borderWidth: 1.5,
      })) },
      options: {
        scales: { x: { title: { display: true, text: 'TCH (t/ha)' }, grace: '10%' }, y: { title: { display: true, text: 'ATR (kg/t)' }, grace: '10%' } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: {
            title: it => it[0].dataset.label,
            label: c => { const l = c.raw.l; return [` Produção: ${fmt(l.tc, 0)} t`, ` TCH: ${fmt(l.tch, 0)}`, ` ATR: ${fmt(l.atr, 2)}`, ` Fibra: ${fmt(l.fibra, 2)}%`, ` TATR/ha: ${fmt(l.tatr, 2)}`]; },
          } },
        },
      },
    });
  };

  const DT_LANG = {
    search: '', searchPlaceholder: 'Buscar…', lengthMenu: '_MENU_',
    info: '_START_–_END_ de _TOTAL_', infoEmpty: 'Nenhum registro', infoFiltered: '(de _MAX_)',
    zeroRecords: 'Nenhum registro encontrado', emptyTable: 'Sem dados',
    paginate: { first: '«', last: '»', next: '›', previous: '‹' },
  };
  const numCol = (data, title, d = 2, suffix = '') => ({ data, title, className: 'num', render: (v, type) => type === 'display' ? (v === null || v === undefined ? '—' : fmt(v, d) + suffix) : v });
  const semAnalise = row => !(row.anlTon > 0 || row.atr > 0);
  const qualCol = (data, title, d = 2) => ({ data, title, className: 'num', render: (v, type, row) => type === 'display' ? ((semAnalise(row) && !v) || v == null ? '<span class="muted" title="Sem análise">s/ an.</span>' : fmt(v, d)) : v });
  const pctPill = (data, title) => ({ data, title, className: 'num', render: (v, type, row) => type === 'display' ? (v == null ? '—' : `<span class="pill ${row.status}">${fmt(v, 1)}%</span>`) : v });
  const efPill = (data, title) => ({ data, title, className: 'num', render: (v, type) => type === 'display' ? `<span class="pill ${statusVsMeta(v, state.M.metas.eficiencia)}">${fmt(v, 1)}%</span>` : v });
  const COLS = {
    tblGer: [
      { data: 'frente', title: 'Frente' },
      { data: 'fazenda', title: 'Fazenda', render: (v, t, r) => t === 'display' ? `<span class="fz"><i class="sem sem--${r.status}"></i>${escapeHtml(titleCase(v))} <span class="tag">${escapeHtml(r.codFaz)}</span></span>` : v },
      numCol('tc', 'Prod. (t)', 0),
      { data: 'meta', title: 'Meta (t)', className: 'num', render: (v, t, r) => t === 'display' ? (v == null ? '—' : fmt(v, 0) + (r.rateio ? '<span class="tag">*</span>' : '')) : v },
      { data: 'dif', title: 'Dif. (t)', className: 'num', render: (v, t) => t === 'display' ? (v == null ? '—' : `<span class="${v >= 0 ? 't-ok' : 't-bad'}"><b>${fmtSigned(v, 0)}</b></span>`) : v },
      pctPill('pct', 'Ating.'),
      { ...numCol('velDim', 'Velocidade Dimensionada', 1), className: 'num col-wrap' },
      { ...numCol('velReal', 'Velocidade Realizada', 1), className: 'num col-wrap' },
      { data: 'aderencia', title: 'Aderência de Velocidade', className: 'num col-wrap', render: (v, t) => t === 'display' ? `<span class="${v >= 0 ? 't-ok' : v >= -10 ? 't-warn' : 't-bad'}">${fmtSigned(v, 2)}%</span>` : v },
      numCol('tch', 'TCH', 0),
      { ...efPill('eficiencia', 'Eficiência Operacional'), className: 'num col-wrap' },
      { data: 'indisp', title: 'Indisp.', className: 'num', render: (v, t) => t === 'display' ? (Number.isFinite(v) ? `<span class="pill ${statusIndisp(v, state.M.metas.indisponibilidade)}">${fmt(v, 0)}%</span>` : '—') : (v ?? '') },
      qualCol('atr', 'ATR'),
      { data: 'tatr', title: 'TATR/ha', className: 'num', render: (v, t) => t === 'display' ? (v == null ? '<span class="muted">—</span>' : `<span class="tatr-dot" style="background:${tatrColor(v)}"></span>${fmt(v, 2)}`) : v },
      qualCol('fibra', 'Fibra'),
      qualCol('impMin', 'Imp. Min.'),
      qualCol('impVeg', 'Imp. Veg.'),
    ],
  };
  const COMPACT_COLS = [1, 2, 5, 10, 12]; // Fazenda · Produção · Ating. · Eficiência · TATR/ha
  const setTableCols = full => {
    const dt = tables.tblGer; if (!dt) return;
    dt.columns().every(function (i) { this.visible(full || COMPACT_COLS.includes(i), false); });
    dt.columns.adjust().draw(false);
    const b = $('#btnCols'); if (b) { b.classList.toggle('is-on', !!full); b.title = full ? 'Mostrar colunas resumidas' : 'Mostrar todas as colunas'; }
  };
  const renderTables = () => {
    const data = state.M.linhas;
    const id = 'tblGer';
    if (!window.DataTable) { const el = document.getElementById(id); if (el) el.outerHTML = '<div class="empty"><i class="fa-solid fa-plug-circle-xmark"></i>DataTables não carregou (verifique a conexão).</div>'; return; }
    if (tables[id]) { tables[id].clear(); tables[id].rows.add(data); applyTableFilters(); return; }
    if (!renderTables._ext) {
      DataTable.ext.search.push((settings, _d, _i, row) => settings.nTable.id !== 'tblGer' || !state.status || (row && row.status === state.status));
      renderTables._ext = true;
    }
    tables[id] = new DataTable('#' + id, {
      data, columns: COLS[id], language: DT_LANG, pageLength: 10, lengthMenu: [5, 10, 25, 50],
      order: [[2, 'desc']], autoWidth: false,
      layout: { topStart: 'pageLength', topEnd: null, bottomStart: 'info', bottomEnd: 'paging' },
    });
    applyTableFilters();
  };
  const applyTableFilters = () => {
    Object.values(tables).forEach(dt => {
      dt.column(0).search(state.frente ? '^' + escapeRegex(state.frente) + '$' : '', true, false);
      dt.column(1).search(state.fazenda ? '^' + escapeRegex(state.fazenda) + '$' : '', true, false);
      dt.search(state.q).draw();
    });
  };

  /* ---------- Render: máquinas ---------- */
  const renderMaquinas = () => {
    const R = state.M.raw;
    const all = R[state.maq] || [];
    const fset = new Set(filteredFrentes().map(f => f.frente));
    const list = all.filter(m => fset.has(m.frente));
    const frentes = sortFrentes([...new Set(all.map(m => m.frente))]);
    const color = fr => PALETTE[frentes.indexOf(fr) % PALETTE.length];
    const nome = state.maq === 'colhedoras' ? 'Colhedora' : 'Transbordo';
    // Colhedoras: meta diária por máquina (1 linha = 760 t · 2 linhas = 1.240 t) → verde atingiu / vermelho não atingiu
    const MT = state.M.metas, isColh = state.maq === 'colhedoras';
    const dois = new Set((MT.colhedoras2Linhas || []).map(String));
    const metaMaq = m => (dois.has(String(m.maquina)) ? MT.metaColhedora2Linhas : MT.metaColhedora1Linha);
    const C_OK = '#2E7D32', C_BAD = '#C62828';
    const barColor = m => (isColh ? (m.tc >= metaMaq(m) ? C_OK : C_BAD) : color(m.frente));
    $('#maqTitle').textContent = `Produção por ${nome}`;
    $('#maqHint').textContent = isColh ? 'Verde = atingiu a meta diária · vermelho = abaixo · traço = meta da colhedora' : 'Cor por frente · tooltip com cargas e t/carga';
    const tc = sum(list, m => m.tc), cg = sum(list, m => m.cargas);
    const sorted = [...list].sort((a, b) => b.tc - a.tc);
    const best = sorted[0], worst = sorted[sorted.length - 1];
    $('#maqKpis').innerHTML = [
      kpiCard({ label: `Produção ${state.maq}`, value: fmt(tc, 1), unit: 't', icon: 'fa-wheat-awn', sub: `<b>${fmt(cg, 0)}</b> cargas` }),
      kpiCard({ label: 'Qtd. de máquinas', value: list.length, icon: 'fa-gears', sub: `${new Set(list.map(m => m.frente)).size} frente(s)` }),
      kpiCard({ label: 'Produção por máquina', value: fmt(list.length ? tc / list.length : 0, 1), unit: 't', icon: 'fa-calculator', sub: `${fmt(cg ? tc / cg : 0, 1)} t por carga` }),
      best ? kpiCard({ label: 'Destaque', value: best.maquina, icon: 'fa-star', cls: 'pos', sub: `<b>${fmt(best.tc, 1)} t</b> · ${best.frente}` }) : '',
      worst && sorted.length > 1 ? kpiCard({ label: 'Menor produção', value: worst.maquina, icon: 'fa-arrow-down-short-wide', iconCls: 'is-warn', sub: `<b>${fmt(worst.tc, 1)} t</b> · ${worst.cargas} cargas · ${worst.frente}` }) : '',
    ].join('');

    makeChart('chMaq', {
      type: 'bar',
      data: { labels: sorted.map(m => m.maquina), datasets: [{ label: 'Produção (t)', data: sorted.map(m => m.tc), backgroundColor: sorted.map(barColor), borderRadius: 4, maxBarThickness: 30 }] },
      options: {
        layout: { padding: { top: 22 } },
        scales: { y: { beginAtZero: true, suggestedMax: isColh && sorted.length ? Math.max(...sorted.map(metaMaq)) * 1.05 : undefined, ticks: { callback: v => fmt(v, 0) } }, x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 90, minRotation: sorted.length > 16 ? 60 : 0, font: { size: 10.5 } } } },
        plugins: {
          legend: { display: false },
          valueLabels: { enabled: sorted.length <= 16 && window.innerWidth > 700, format: v => fmt(v, 0) },
          tooltip: { callbacks: { title: it => `${nome} ${sorted[it[0].dataIndex].maquina}`, label: c => { const m = sorted[c.dataIndex]; const l = [` ${m.frente}`, ` ${fmt(m.tc, 2)} t · ${m.cargas} cargas`, ` ${fmt(m.tc / m.cargas, 1)} t/carga`];
            if (isColh) { const mm = metaMaq(m); l.push(` Meta ${fmt(mm, 0)} t/dia (${dois.has(String(m.maquina)) ? '2 linhas' : '1 linha'}) · ${fmt(m.tc / mm * 100, 1)}%`); }
            return l; } } },
        },
      },
      plugins: [{ id: 'legendFrentes', afterDraw(c) {
        const { ctx, chartArea: a } = c; ctx.save(); ctx.font = '600 10.5px Archivo, sans-serif';
        if (isColh) {
          // marca da meta sobre cada barra
          const meta = c.getDatasetMeta(0); ctx.strokeStyle = '#263238'; ctx.lineWidth = 2; ctx.setLineDash([]);
          meta.data.forEach((b, i) => { const y = c.scales.y.getPixelForValue(metaMaq(sorted[i])); if (y < a.top || y > a.bottom) return; const w = (b.width || 20) / 2 + 4; ctx.beginPath(); ctx.moveTo(b.x - w, y); ctx.lineTo(b.x + w, y); ctx.stroke(); });
          const items = [[C_OK, 'Atingiu a meta', 'box'], [C_BAD, 'Abaixo da meta', 'box'], ['#263238', `Meta: 1 linha ${fmt(MT.metaColhedora1Linha, 0)} t · 2 linhas ${fmt(MT.metaColhedora2Linhas, 0)} t`, 'line']].reverse();
          let x = a.right;
          items.forEach(([cl, t, k]) => { const w = ctx.measureText(t).width; x -= w + 22; ctx.fillStyle = cl; if (k === 'line') ctx.fillRect(x - 2, a.top - 13, 13, 2.5); else ctx.fillRect(x, a.top - 16, 9, 9); ctx.fillStyle = '#455A64'; ctx.fillText(t, x + 14, a.top - 8); });
        } else {
          let x = a.right; const used = frentes.filter(f => sorted.some(m => m.frente === f)).reverse();
          used.forEach(f => { const w = ctx.measureText(f).width; x -= w + 20; ctx.fillStyle = color(f); ctx.fillRect(x, a.top - 16, 9, 9); ctx.fillStyle = '#455A64'; ctx.fillText(f, x + 12, a.top - 8); });
        }
        ctx.restore();
      } }],
    });

    const max = best ? best.tc : 1;
    $('#maqRank').innerHTML = sorted.slice(0, 8).map((m, i) => `
      <li><span class="pos">${i + 1}</span>
        <div><span class="nm">${escapeHtml(m.maquina)} <small>${escapeHtml(m.frente)}</small></span><div class="bar"><i style="width:${m.tc / max * 100}%;background:${color(m.frente)}"></i></div></div>
        <span class="vl">${fmt(m.tc, 0)}<small>${m.cargas} cg</small></span></li>`).join('')
      || '<div class="empty"><i class="fa-regular fa-folder-open"></i>Sem máquinas para o filtro.</div>';

    const porFrente = frentes.filter(f => fset.has(f)).map(f => {
      const ms = list.filter(m => m.frente === f); const t = sum(ms, m => m.tc), c = sum(ms, m => m.cargas);
      return { f, n: ms.length, t, c };
    }).filter(r => r.n);
    $('#maqFrente').innerHTML = porFrente.length ? `<table class="simple-table">
      <thead><tr><th>Frente</th><th class="num">Máq.</th><th class="num">t</th><th class="num">t/máq</th><th class="num">t/carga</th></tr></thead>
      <tbody>${porFrente.map(r => `<tr><td><span class="sw" style="background:${color(r.f)}"></span>${escapeHtml(r.f)}</td><td class="num">${r.n}</td><td class="num">${fmt(r.t, 0)}</td><td class="num"><b>${fmt(r.t / r.n, 0)}</b></td><td class="num">${fmt(r.c ? r.t / r.c : 0, 1)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="num">${list.length}</td><td class="num">${fmt(tc, 0)}</td><td class="num">${fmt(list.length ? tc / list.length : 0, 0)}</td><td class="num">${fmt(cg ? tc / cg : 0, 1)}</td></tr></tfoot></table>`
      : '<div class="empty"><i class="fa-regular fa-folder-open"></i>Sem dados.</div>';
  };

  /* ---------- Render: logística ---------- */
  const logData = key => {
    const L = state.M.raw.logistica || {};
    if (key !== 'consolidado') return L[key] || { composicao: [], total: null, frota: { operacao: {}, manutencao: {} } };
    const tipos = ['Rodotrem', 'Tritrem'];
    const comp = tipos.map(tp => {
      const regs = ['happening', 'aroeira'].map(k => (L[k]?.composicao || []).find(c => c.tipo === tp)).filter(Boolean);
      const tc = sum(regs, r => r.tc), cargas = sum(regs, r => r.cargas);
      return { tipo: tp, tc, cargas, tcv: cargas ? tc / cargas : 0, dist: tc ? sum(regs, r => r.dist * r.tc) / tc : 0 };
    });
    const tc = sum(comp, c => c.tc), cargas = sum(comp, c => c.cargas);
    const frota = { operacao: {}, manutencao: {} };
    ['operacao', 'manutencao'].forEach(s => ['cavalos', 'rodotrem', 'tritrem'].forEach(k => { frota[s][k] = (L.happening?.frota?.[s]?.[k] || 0) + (L.aroeira?.frota?.[s]?.[k] || 0); }));
    return { composicao: comp, total: { tc, cargas, tcv: cargas ? tc / cargas : 0, dist: tc ? sum(comp, c => c.dist * c.tc) / tc : 0 }, frota };
  };
  const renderLogistica = () => {
    const d = logData(state.log);
    const L = state.M.raw.logistica || {};
    const totAll = (L.happening?.total?.tc || 0) + (L.aroeira?.total?.tc || 0);
    const rod = d.composicao.find(c => c.tipo === 'Rodotrem') || {}, tri = d.composicao.find(c => c.tipo === 'Tritrem') || {};
    const tot = d.total || { tc: sum(d.composicao, c => c.tc), cargas: sum(d.composicao, c => c.cargas) };
    const fo = d.frota?.operacao || {}, fm = d.frota?.manutencao || {};
    const opN = sum(Object.values(fo)), manN = sum(Object.values(fm));
    const dispLog = opN + manN ? opN / (opN + manN) * 100 : null;
    const shr = v => totAll ? ` <span class="kpi__share" title="Participação no Total Entregue Consolidado (${fmt(totAll, 0)} TC)">${fmtPct((v || 0) / totAll * 100, 2)}</span>` : '';
    $('#logKpis').innerHTML = [
      kpiCard({ label: 'Rodotrem' + shr(rod.tc), value: fmt(rod.tc), unit: 'TC', icon: 'fa-truck-moving', sub: `<b>${fmt(rod.cargas, 0)}</b> viagens · ${fmt(rod.tcv, 1)} TC/v` }),
      kpiCard({ label: 'Tritrem' + shr(tri.tc), value: fmt(tri.tc), unit: 'TC', icon: 'fa-trailer', sub: `<b>${fmt(tri.cargas, 0)}</b> viagens · ${fmt(tri.tcv, 1)} TC/v` }),
      kpiCard({ label: 'Total Entregue', value: fmt(tot.tc), unit: 'TC', icon: 'fa-route', sub: `<b>${fmt(tot.cargas, 0)}</b> viagens · ${fmt(tot.tcv, 1)} TC/v` }),
      kpiCard({ label: 'Distância Média', value: fmt(tot.dist, 1), unit: 'km', icon: 'fa-road', sub: `Rodo ${fmt(rod.dist, 1)} · Tri ${fmt(tri.dist, 1)} km` }),
      kpiCard({ st: statusVsMeta(dispLog, state.M.metas.disponibilidade), label: 'Frota Operando', value: fmt((fo.cavalos || 0), 0), unit: 'cavalos', icon: 'fa-truck-front', sub: `${fo.rodotrem || 0} rodo · ${fo.tritrem || 0} tri · <b class="t-bad">${manN}</b> manut. · disp. ${fmtPct(dispLog, 0)}` }),
      kpiCard({ label: 'Participação', value: fmtPct(totAll ? tot.tc / totAll * 100 : 0), icon: 'fa-chart-pie', sub: `de ${fmt(totAll, 0)} TC`, bar: totAll ? tot.tc / totAll * 100 : 0 }),
    ].join('');
    const nome = { happening: 'Happening', aroeira: 'Aroeira', consolidado: 'Consolidado' }[state.log];
    $('#logPieHint').textContent = `Rodotrem x Tritrem · ${nome}`;
    makeChart('chLogPie', {
      type: 'pie',
      data: { labels: d.composicao.map(c => c.tipo), datasets: [{ data: d.composicao.map(c => c.tc), backgroundColor: ['#1B5E20', '#81C784'], borderColor: '#fff', borderWidth: 3 }] },
      options: { plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: c => { const r = d.composicao[c.dataIndex]; return [` ${fmt(r.tc)} TC (${fmtPct(r.tc / sum(d.composicao, x => x.tc) * 100)})`, ` ${fmt(r.cargas, 0)} viagens · ${fmt(r.tcv, 1)} TC/viagem`]; } } } } },
    });
    const th = L.happening?.total?.tc || 0, ta = L.aroeira?.total?.tc || 0;
    makeChart('chLogDonut', {
      type: 'doughnut',
      data: { labels: ['Happening', 'Aroeira'], datasets: [{ data: [th, ta], backgroundColor: ['#2E7D32', '#A5D6A7'], borderColor: '#fff', borderWidth: 3 }] },
      options: { cutout: '64%', plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: c => ` ${fmt(c.parsed)} TC (${fmtPct(c.parsed / (th + ta) * 100)})` } } } },
      plugins: [{ id: 'center', afterDraw(c) { const { ctx, chartArea: a } = c; ctx.save(); ctx.textAlign = 'center'; ctx.fillStyle = '#263238'; ctx.font = '800 16px Archivo, sans-serif'; ctx.fillText(fmt(th + ta, 0), (a.left + a.right) / 2, (a.top + a.bottom) / 2 + 2); ctx.font = '600 10.5px Archivo, sans-serif'; ctx.fillStyle = '#78909C'; ctx.fillText('TC total', (a.left + a.right) / 2, (a.top + a.bottom) / 2 + 17); ctx.restore(); } }],
    });
    const ops = ['happening', 'aroeira'];
    const byType = (k, tp, key) => (L[k]?.composicao || []).find(c => c.tipo === tp)?.[key] ?? null;
    const barCfg = (key, unit, d0) => ({
      type: 'bar',
      data: { labels: ['Rodotrem', 'Tritrem'], datasets: ops.map((k, i) => ({ label: k === 'happening' ? 'Happening' : 'Aroeira', data: ['Rodotrem', 'Tritrem'].map(tp => byType(k, tp, key)), backgroundColor: i ? '#81C784' : '#1B5E20', borderRadius: 5, maxBarThickness: 34 })) },
      options: {
        layout: { padding: { top: 16 } },
        scales: { y: { beginAtZero: true, title: { display: true, text: unit } }, x: { grid: { display: false } } },
        plugins: { legend: { position: 'bottom' }, valueLabels: { enabled: true, format: v => fmt(v, d0) }, tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${fmt(c.parsed.y, 2)} ${unit}` } } },
      },
    });
    makeChart('chLogTcv', barCfg('tcv', 'TC / viagem', 1));
    makeChart('chLogDist', barCfg('dist', 'km', 1));

  };

  /* ---------- Render: vinhaça ---------- */
  const renderVinhaca = () => {
    const vin = sortFrentes(state.M.raw.vinhaca || []);
    if (window.Layout) Layout.selo('seloVin', vin.filter(v => v.dimensionado && v.realizado / v.dimensionado * 100 < 90).length);
    const d = sum(vin, v => v.dimensionado), r = sum(vin, v => v.realizado);
    const ad = d ? r / d * 100 : 0;
    const worst = [...vin].sort((a, b) => a.realizado / a.dimensionado - b.realizado / b.dimensionado)[0];
    $('#vinKpis').innerHTML = vin.length ? [
      kpiCard({ label: 'Dimensionado', value: fmt(d, 2), unit: 'ha', icon: 'fa-ruler-combined', sub: `${vin.length} frentes` }),
      kpiCard({ label: 'Realizado', value: fmt(r, 2), unit: 'ha', icon: 'fa-droplet', st: statusVsMeta(ad, state.M.metas.vinhaca), sub: `meta ${state.M.metas.vinhaca}% do dimensionado` }),
      kpiCard({ label: 'Diferença', value: fmtSigned(r - d, 2), unit: 'ha', icon: 'fa-scale-unbalanced', cls: r - d < 0 ? 'neg' : 'pos', iconCls: r - d < 0 ? 'is-bad' : '' }),
      kpiCard({ label: 'Aderência', value: fmt(ad, 1), unit: '%', icon: 'fa-bullseye', st: statusVsMeta(ad, state.M.metas.vinhaca), bar: ad, barCls: statusVsMeta(ad, state.M.metas.vinhaca) === 'ok' ? '' : statusVsMeta(ad, state.M.metas.vinhaca), iconCls: ad >= 90 ? '' : 'is-warn' }),
      worst ? kpiCard({ label: 'Menor aderência', value: worst.frente, icon: 'fa-arrow-trend-down', cls: 'neg', iconCls: 'is-bad', sub: `<b>${fmtPct(worst.realizado / worst.dimensionado * 100)}</b> · ${fmt(worst.diferenca, 2)} ha` }) : '',
    ].join('') : '<div class="skeleton-msg">Sem dados de vinhaça no relatório.</div>';

    makeChart('chVinhaca', {
      data: { labels: vin.map(v => v.frente), datasets: [
        { type: 'bar', label: 'Dimensionado (ha)', data: vin.map(v => v.dimensionado), backgroundColor: '#C8E6C9', borderRadius: 5, maxBarThickness: 34, yAxisID: 'y' },
        { type: 'bar', label: 'Realizado (ha)', data: vin.map(v => v.realizado), backgroundColor: '#2E7D32', borderRadius: 5, maxBarThickness: 34, yAxisID: 'y' },
        { type: 'line', label: 'Aderência (%)', data: vin.map(v => v.realizado / v.dimensionado * 100), borderColor: '#F9A825', backgroundColor: '#F9A825', pointRadius: 4, borderWidth: 2, borderDash: [5, 4], yAxisID: 'y2' },
      ] },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'hectares' } },
          y2: { position: 'right', min: 0, max: 110, grid: { drawOnChartArea: false }, ticks: { callback: v => v + '%' } },
          x: { grid: { display: false } },
        },
        plugins: { legend: { position: 'bottom' },
          tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y2' ? ` Aderência: ${fmtPct(c.parsed.y)}` : ` ${c.dataset.label}: ${fmt(c.parsed.y, 2)}`, afterBody: it => `Diferença: ${fmt(vin[it[0].dataIndex].diferenca, 2)} ha` } } },
      },
    });

    $('#vinRank').innerHTML = vin.map(v => {
      const p = v.realizado / v.dimensionado * 100, st = statusVsMeta(p, state.M.metas.vinhaca);
      return `<div class="rank-row rank-row--vin" title="${escapeHtml(v.frente)}: ${fmt(v.realizado, 2)} de ${fmt(v.dimensionado, 0)} ha">
        <span class="rank-name">${escapeHtml(v.frente)}<small>${fmt(v.dimensionado, 0)} / ${fmt(v.realizado, 2)} ha</small></span>
        <div class="rank-track"><div class="rank-fill ${st}" style="width:${Math.min(100, p)}%"></div><span class="rank-label">${fmtPct(p)}</span></div>
        <span class="rank-val t-${st}"><strong>${fmt(v.diferenca, 2)}</strong><small>ha</small></span></div>`;
    }).join('') || '<div class="empty"><i class="fa-regular fa-folder-open"></i>Sem dados.</div>';
  };

  /* ---------- Render: ofensores ---------- */
  const renderOfensores = () => {
    const M = state.M, of = M.ofensores, total = sum(of, o => o.total);
    makeChart('chOfe', {
      type: 'bar',
      data: { labels: of.map(o => o.nome), datasets: [
        { label: 'Turno A', data: of.map(o => o.A), backgroundColor: '#C62828', borderRadius: 4, maxBarThickness: 22 },
        { label: 'Turno B', data: of.map(o => o.B), backgroundColor: '#EF9A9A', borderRadius: 4, maxBarThickness: 22 },
        { label: 'Turno C', data: of.map(o => o.C), backgroundColor: '#FFCDD2', borderRadius: 4, maxBarThickness: 22 },
      ] },
      options: {
        indexAxis: 'y',
        scales: { x: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }, y: { stacked: true, grid: { display: false }, ticks: { font: { size: 10.5 } } } },
        plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { footer: it => `Total: ${of[it[0].dataIndex].total} (${fmtPct(of[it[0].dataIndex].total / total * 100)})` } } },
      },
    });
    const max = of[0]?.total || 1;
    $('#ofeRank').innerHTML = of.map((o, i) => `
      <li><span class="pos">${i + 1}</span>
        <div><span class="nm">${escapeHtml(o.nome)}</span><div class="bar"><i style="width:${o.total / max * 100}%"></i></div></div>
        <span class="vl">${o.total}<small>${fmtPct(o.total / total * 100, 0)}</small></span></li>`).join('')
      || '<div class="empty"><i class="fa-solid fa-circle-check"></i>Nenhum ofensor registrado.</div>';
    $('#turnos').innerHTML = M.turnos.map(t => `
      <div class="turno">
        <header><h4><i class="fa-solid fa-clock-rotate-left"></i>Turno ${t.turno}</h4>
          <span class="badge ${t.registros.length ? '' : 'badge--ok'}">${t.registros.length ? `${t.registros.length} registro(s)` : 'Sem registros'}</span></header>
        ${t.registros.length ? `<ul>${t.registros.map(r => `<li>${r.map(o => `<span class="chip">${escapeHtml(o)}</span>`).join('')}</li>`).join('')}</ul>`
          : '<div class="empty"><i class="fa-solid fa-circle-check"></i>Turno sem ofensores registrados.</div>'}
      </div>`).join('');
  };

  /* ---------- Render: equipamentos ---------- */
  const renderEquip = () => {
    const R = state.M.raw, L = R.logistica || {};
    const cards = [];
    let tOp = 0, tMan = 0;
    const add = (title, icon, grupo, op, man) => {
      if (op == null && man == null) return;
      tOp += op || 0; tMan += man || 0;
      const tot = (op || 0) + (man || 0), disp = tot ? (op || 0) / tot * 100 : 0;
      const c = disp >= 90 ? 'var(--ok)' : disp >= 80 ? 'var(--warn)' : 'var(--bad)';
      cards.push(`<div class="eq">
        <div class="ring" style="--p:${disp.toFixed(1)};--c:${c}" title="Disponibilidade ${fmtPct(disp)}"><span>${fmt(disp, 0)}%</span></div>
        <div><small>${grupo}</small><h4><i class="fa-solid ${icon}"></i>${title}</h4>
          <div class="eq__nums"><div><b>${op ?? 0}</b><span>operando</span></div><div><b class="man">${man ?? 0}</b><span>manut.</span></div></div>
        </div></div>`);
    };
    const P = R.prancha || { operacao: {}, manutencao: {} };
    add('Caminhões', 'fa-truck', 'Prancha', P.operacao.caminhoes, P.manutencao.caminhoes);
    add('Pranchas', 'fa-trailer', 'Prancha', P.operacao.pranchas, P.manutencao.pranchas);
    [['happening', 'Happening'], ['aroeira', 'Aroeira']].forEach(([k, nome]) => {
      const f = L[k]?.frota || { operacao: {}, manutencao: {} };
      add('Cavalos', 'fa-truck-front', nome, f.operacao.cavalos, f.manutencao.cavalos);
      add('Rodotrens', 'fa-truck-moving', nome, f.operacao.rodotrem, f.manutencao.rodotrem);
      add('Tritrens', 'fa-trailer', nome, f.operacao.tritrem, f.manutencao.tritrem);
    });
    $('#equipCards').innerHTML = cards.join('');
    $('#equipHint').textContent = `${tOp} operando · ${tMan} em manutenção · disponibilidade geral ${fmtPct(tOp + tMan ? tOp / (tOp + tMan) * 100 : 0)}`;

    const labels = ['Caminhões (prancha)', 'Pranchas', 'Cavalos', 'Rodotrens', 'Tritrens'];
    const val = (k, key) => (L.happening?.frota?.[k]?.[key] || 0) + (L.aroeira?.frota?.[k]?.[key] || 0);
    const op = [P.operacao.caminhoes || 0, P.operacao.pranchas || 0, val('operacao', 'cavalos'), val('operacao', 'rodotrem'), val('operacao', 'tritrem')];
    const man = [P.manutencao.caminhoes || 0, P.manutencao.pranchas || 0, val('manutencao', 'cavalos'), val('manutencao', 'rodotrem'), val('manutencao', 'tritrem')];
    makeChart('chEquip', {
      type: 'bar',
      data: { labels, datasets: [
        { label: 'Operando', data: op, backgroundColor: '#2E7D32', borderRadius: 4, maxBarThickness: 24 },
        { label: 'Manutenção', data: man, backgroundColor: '#C62828', borderRadius: 4, maxBarThickness: 24 },
      ] },
      options: {
        indexAxis: 'y',
        scales: { x: { stacked: true, beginAtZero: true, ticks: { precision: 0 } }, y: { stacked: true, grid: { display: false } } },
        plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { afterBody: it => { const i = it[0].dataIndex, t = op[i] + man[i]; return t ? `Disponibilidade: ${fmtPct(op[i] / t * 100)}` : ''; } } } },
      },
    });
  };

  /* ---------- Render: colhedoras x transbordos (analise.json) ---------- */
  let ANALISE = null;
  const numFrente = n => { const m = String(n || '').match(/(\d+)/); return m ? +m[1] : null; };
  const semEq = v => (v >= 85 ? 'ok' : v >= 76.5 ? 'warn' : 'bad');       // eficiência / disponibilidade (meta 85%)
  const semEspera = v => (v <= 0.5 ? 'ok' : v <= 1.5 ? 'warn' : 'bad');   // horas de espera por máquina
  /** Colhedoras da frente: lista do BI (analise.json) ou, na falta, do relatório PDF. */
  const colhedorasDaFrente = nome => {
    const n = numFrente(nome);
    const fa = ANALISE && Array.isArray(ANALISE.frentes) ? ANALISE.frentes.find(f => numFrente(f.frente) === n) : null;
    if (fa && fa.frota && Array.isArray(fa.frota.colhedoras) && fa.frota.colhedoras.length) return { lista: fa.frota.colhedoras.map(String), fonte: 'BI' };
    const lista = [...new Set((state.M.raw.colhedoras || []).filter(c => numFrente(c.frente) === n).map(c => String(c.maquina)))];
    return { lista, fonte: lista.length ? 'relatório' : null };
  };
  /** Produção não entregue por manutenção: (indisp − meta) × 24 h × capacidade (2 linhas = 70 t/h · demais = 30 t/h). */
  const calcPerdas = () => {
    const M = state.M, mt = M.metas, meta = mt.indisponibilidade;
    const dois = new Set((mt.colhedoras2Linhas || []).map(String));
    return sortFrentes(filteredFrentes()).filter(f => Number.isFinite(f.indisp) && f.indisp > meta).map(f => {
      const exc = f.indisp - meta, horasMaq = 24 * exc / 100;
      const { lista, fonte } = colhedorasDaFrente(f.frente);
      const n2 = lista.filter(c => dois.has(c)).length, n1 = lista.length - n2;
      const cap = n2 * mt.ton2Linhas + n1 * mt.ton1Linha;
      return { frente: f.frente, indisp: f.indisp, exc, horasMaq, lista, n2, n1, cap, horas: horasMaq * lista.length, ton: lista.length ? horasMaq * cap : null, fonte };
    });
  };
  const renderPerda = () => {
    const card = $('#perdaCard'); if (!card) return;
    const mt = state.M.metas, P = calcPerdas();
    const tot = sum(P.filter(p => p.ton != null), p => p.ton);
    $('#perdaHint').textContent = `Frentes acima de ${fmt(mt.indisponibilidade, 0)}% de Indisponibilidade Manutenção`;
    if (!P.length) {
      $('#perdaResumo').innerHTML = '<p class="cxt-vazio"><i class="fa-solid fa-circle-check"></i> Nenhuma frente acima da meta de Indisponibilidade Manutenção.</p>';
      $('#perdaTable').innerHTML = ''; return;
    }
    const maior = [...P].filter(p => p.ton != null).sort((a, b) => b.ton - a.ton)[0];
    $('#perdaResumo').innerHTML = `<div><span>Produção não entregue</span><b class="t-bad">${fmt(tot, 1)} t</b></div>
      <div><span>Frentes acima da meta</span><b>${P.length}</b></div>
      <div><span>Horas de colhedora paradas além da meta</span><b>${fmt(sum(P, p => p.horas), 1)} h</b></div>
      ${maior ? `<div><span>Maior impacto</span><b>${escapeHtml(maior.frente)} · ${fmt(maior.ton, 1)} t</b></div>` : ''}`;
    $('#perdaTable').innerHTML = `<thead><tr><th>Frente</th><th class="num">Indisp. Manutenção</th><th class="num">Acima da meta</th><th class="num">Horas paradas / colhedora</th><th>Colhedoras</th><th class="num">Capacidade</th><th class="num">Toneladas não entregues</th></tr></thead>
      <tbody>${P.map(p => `<tr><td><b>${escapeHtml(p.frente)}</b></td><td class="num">${fmt(p.indisp, 1)}%</td><td class="num t-bad">+${fmt(p.exc, 1)} p.p.</td><td class="num">${fmt(p.horasMaq, 2)} h</td>
        <td>${p.lista.length ? `${p.lista.length} (${p.n2 ? `${p.n2} de 2 linhas` : ''}${p.n2 && p.n1 ? ' + ' : ''}${p.n1 ? `${p.n1} de 1 linha` : ''})<span class="tag" title="${escapeHtml(p.lista.join(', '))}"> ${escapeHtml(p.lista.join(', '))}</span>` : '<span class="muted">sem frota no BI/relatório</span>'}</td>
        <td class="num">${p.cap ? fmt(p.cap, 0) + ' t/h' : '—'}</td><td class="num"><b class="t-bad">${p.ton != null ? fmt(p.ton, 1) + ' t' : '—'}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="6">Total</td><td class="num">${fmt(tot, 1)} t</td></tr></tfoot>`;
    const ex = P.find(p => p.ton != null);
  };

  const renderCxt = () => {
    const res = $('#cxtResumo'), grid = $('#cxtGrid');
    if (!res || !grid) return;
    const A = ANALISE;
    const vazio = !A || A.semDados || !Array.isArray(A.frentes) || !A.frentes.length;
    if (vazio) {
      $('#cxtMeta').textContent = 'Análise do dia anterior por frente · fonte Power BI COA';
      res.innerHTML = `<p class="cxt-vazio"><i class="fa-regular fa-circle-question"></i> ${escapeHtml((A && A.mensagem) || 'Não possui dados para análise.')}</p>`;
      grid.innerHTML = '';
      return;
    }
    const dt = A.data ? A.data.split('-').reverse().join('/') : '';
    $('#cxtMeta').textContent = `Análise de ${dt} · ${A.fonte || 'Power BI COA'}`;
    const perdas = calcPerdas();
    const totPerda = sum(perdas.filter(p => p.ton != null), p => p.ton);
    res.innerHTML = `<i class="fa-solid fa-clipboard-check"></i><div><p>${escapeHtml(A.resumo || '')}${totPerda ? ` <b>Manutenção acima da meta: ${fmt(totPerda, 1)} t não entregues.</b>` : ''}</p></div>`;
    const alvo = state.frente ? numFrente(state.frente) : null;
    const lista = sortFrentes(A.frentes.map(f => ({ ...f, frente: aliasFrente(f.frente) }))).filter(f => alvo == null || numFrente(f.frente) === alvo);
    const cel = (v, fn, suf) => (Number.isFinite(v) ? `<i class="sem sem--${fn(v)}"></i>${fmt(v, 1)}${suf}` : '—');
    const tlRow = t => {
      if (!t || t.picoHora == null) return `<tr><td>${escapeHtml(t ? t.indicador : '')}</td><td colspan="2" class="muted">sem registro</td></tr>`;
      const st = t.picoValor > t.meta ? (t.horasAcimaMeta >= 3 ? 'bad' : 'warn') : 'ok';
      return `<tr><td>${escapeHtml(t.indicador)} <small>· ${escapeHtml(t.equipamento)}</small></td>
        <td><i class="sem sem--${st}"></i>${escapeHtml(t.picoHora)} · ${fmt(t.picoValor, 1)}%</td>
        <td>${t.horasAcimaMeta ? `${t.horasAcimaMeta} h acima de ${fmt(t.meta, 0)}%${t.faixas && t.faixas.length ? ` <small>(${escapeHtml(t.faixas.join(', '))})</small>` : ''}` : `<span class="muted">dentro da meta (${fmt(t.meta, 0)}%)</span>`}</td></tr>`;
    };
    grid.innerHTML = lista.map(f => {
      const c = f.colhedora || {}, t = f.transbordo || {};
      const temPg45 = !!(f.colhedora || f.transbordo);
      const espT = (Number(t.aguardColhedora) || 0) + (Number(t.fila) || 0);
      const perda = perdas.find(p => numFrente(p.frente) === numFrente(f.frente));
      return `<article class="cx">
        <header><strong>${escapeHtml(f.frente)}</strong><span class="pill ${escapeHtml(f.status || 'warn')}">${escapeHtml(f.titulo || '')}</span></header>
        ${f.alerta ? `<div class="cx__alerta"><i class="fa-solid fa-triangle-exclamation"></i><span><b>Sinal de atenção:</b> ${escapeHtml(f.alerta)}</span></div>` : ''}
        ${temPg45 ? `<table class="cx__t">
          <thead><tr><th></th><th>Colhedora</th><th>Transbordo</th></tr></thead>
          <tbody>
            <tr><td>Eficiência do Motor</td><td>${cel(c.eficiencia, semEq, '%')}</td><td>${cel(t.eficiencia, semEq, '%')}</td></tr>
            <tr><td>Disponibilidade Manutenção</td><td>${cel(c.disponibilidade, semEq, '%')}</td><td>${cel(t.disponibilidade, semEq, '%')}</td></tr>
            <tr><td title="Colhedora: aguardando transbordo + aguardando manobra de transbordo · Transbordo: aguardando colhedora + fila">Aguardando</td><td>${cel(c.aguardTransbordo, semEspera, ' h')}</td><td>${cel(espT, semEspera, ' h')}</td></tr>
          </tbody>
        </table>` : ''}
        ${Array.isArray(f.timeline) && f.timeline.length ? `<div class="cx__tl"><span class="cx__tl-h"><i class="fa-regular fa-clock"></i> Timeline · picos do dia</span>
          <table class="cx__tlt"><tbody>${f.timeline.map(tlRow).join('')}</tbody></table></div>` : ''}
        <p class="cx__a">${escapeHtml(f.analise || '')}</p>
        ${perda && perda.ton != null ? `<p class="cx__perda"><i class="fa-solid fa-screwdriver-wrench"></i> Manutenção ${fmt(perda.indisp, 1)}% (+${fmt(perda.exc, 1)} p.p. da meta): <b>${fmt(perda.ton, 1)} t não entregues</b></p>` : ''}
        ${f.acao ? `<p class="cx__acao"><b>Ação:</b> ${escapeHtml(f.acao)}</p>` : ''}
      </article>`;
    }).join('') || '<div class="empty">A frente filtrada não consta no BI.</div>';
  };
  const loadAnalise = async () => {
    try {
      const r = await fetch('analise.json', { cache: 'no-store' });
      if (r.ok) { const x = await Acesso.readJson(await r.json()); ANALISE = x.data; }
      else ANALISE = null;
    } catch (e) { console.warn('[painel] analise.json:', e.message); ANALISE = null; }
    if (!state.M) return; // o relatório ainda está carregando; setData desenha tudo depois
    try { renderCxt(); renderPerda(); renderDif(); renderKpis(); } catch (e) { console.error('[painel] falha em renderCxt/renderPerda:', e); }
  };

  /* ---------- Render: indisponibilidade manutenção ---------- */
  const renderIndisp = () => {
    const M = state.M, meta = M.metas.indisponibilidade;
    const card = $('#indisponibilidade');
    const fr = sortFrentes(filteredFrentes().filter(f => Number.isFinite(f.indisp)));
    $$('.meta-indisp').forEach(e => { e.textContent = fmt(meta, 0); });
    if (!fr.length) { card.hidden = true; return; }
    card.hidden = false;
    const tot = indispTotal(M, filteredFrentes());
    const acima = fr.filter(f => statusIndisp(f.indisp, meta) !== 'ok');
    const pior = [...fr].sort((a, b) => b.indisp - a.indisp)[0], melhor = [...fr].sort((a, b) => a.indisp - b.indisp)[0];
    $('#indispHint').textContent = `% de equipamento parado para manutenção · meta ≤ ${fmt(meta, 0)}% · amarelo até ${fmt(meta * 1.1, 1)}%`;
    $('#indispKpis').innerHTML = [
      kpiCard({ label: 'Indisponibilidade Geral', value: fmt(tot, 1), unit: '%', icon: 'fa-screwdriver-wrench', st: statusIndisp(tot, meta), sub: `meta ≤ ${fmt(meta, 0)}%` }),
      kpiCard({ label: 'Frentes acima da meta', value: `${acima.length}<small> de ${fr.length}</small>`, icon: 'fa-triangle-exclamation', st: acima.length ? 'bad' : 'ok', sub: acima.map(f => shortFrente(f.frente)).join(', ') || 'nenhuma' }),
      kpiCard({ label: 'Maior indisponibilidade', value: escapeHtml(pior.frente), icon: 'fa-arrow-trend-up', st: statusIndisp(pior.indisp, meta), sub: `<b>${fmt(pior.indisp, 1)}%</b> · ${fmtSigned(pior.indisp - meta, 1)} p.p. da meta` }),
      kpiCard({ label: 'Menor indisponibilidade', value: escapeHtml(melhor.frente), icon: 'fa-arrow-trend-down', st: statusIndisp(melhor.indisp, meta), sub: `<b>${fmt(melhor.indisp, 1)}%</b>` }),
    ].join('');
    const fz = f => f.fazendas.filter(z => Number.isFinite(z.indisp));
    makeChart('chIndisp', {
      data: {
        labels: fr.map(f => f.frente),
        datasets: [
          { type: 'bar', label: 'Indisponibilidade (%)', data: fr.map(f => f.indisp), backgroundColor: fr.map(f => STATUS_COLOR[statusIndisp(f.indisp, meta)] + 'D9'), borderRadius: 5, maxBarThickness: 40, order: 2 },
          { type: 'line', label: `Meta (≤ ${fmt(meta, 0)}%)`, data: fr.map(() => meta), borderColor: '#263238', borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, order: 1 },
        ],
      },
      options: {
        layout: { padding: { top: 18 } },
        scales: { y: { beginAtZero: true, suggestedMax: Math.max(meta * 1.6, ...fr.map(f => f.indisp)) * 1.05, ticks: { callback: v => v + '%' } }, x: { grid: { display: false } } },
        plugins: {
          legend: { position: 'bottom' },
          valueLabels: { enabled: true, datasets: [0], format: v => fmt(v, 0) + '%' },
          tooltip: { callbacks: {
            label: c => c.datasetIndex ? ` Meta: ≤ ${fmt(meta, 0)}%` : ` Indisponibilidade: ${fmt(c.parsed.y, 1)}%`,
            afterBody: it => { const f = fr[it[0].dataIndex]; const z = fz(f); return z.length > 1 ? z.map(x => `${titleCase(x.fazenda)}: ${fmt(x.indisp, 0)}%`) : ''; },
          } },
        },
      },
    });
  };

  /* ---------- Render geral ---------- */
  const safe = (...fns) => fns.forEach(fn => { try { fn(); } catch (e) { console.error(`[painel] falha em ${fn.name}:`, e); } });
  const renderAll = () => {
    if (!state.M) return;
    safe(renderHeader, renderKpis, renderFrenteCharts, renderInteligencia,
      renderMaquinas, renderLogistica, renderVinhaca, renderOfensores, renderEquip, renderIndisp, renderPerda, renderCxt,
      renderAgroKpis, renderFazChart, renderTables);
    if (window.Layout) Layout.animar(document.querySelector('.page.is-on'));
  };
  const renderFiltered = () => {
    safe(renderHeader, renderKpis, renderFrenteCharts, renderInteligencia,
      renderMaquinas, renderIndisp, renderPerda, renderCxt, renderAgroKpis, renderFazChart, applyTableFilters);
    if (window.Layout) Layout.animar(document.querySelector('.page.is-on'));
  };

  let ATUAL = null; // relatório mais recente (o que a página abre)
  const setData = (raw, { persist = false } = {}) => {
    state.M = buildModel(raw);
    if (persist) { store.set(raw); ATUAL = { raw, analise: ANALISE }; const av = $('#histAviso'); if (av) av.hidden = true; }
    fillFilters(); renderAll();
  };

  /* ---------- Ponte com o histórico (historico.js) ---------- */
  const avisoHist = iso => {
    const el = $('#histAviso'); if (!el) return;
    el.hidden = !iso;
    if (iso) el.querySelector('b').textContent = iso.split('-').reverse().join('/');
  };
  window.Painel = {
    get raw() { return state.M ? state.M.raw : null; },
    get atual() { return ATUAL; },
    get analise() { return ANALISE; },
    get metas() { return state.M ? state.M.metas : METAS_DEFAULT; },
    get charts() { return charts; },
    // mostra um dia do histórico em todas as páginas
    mostrarDia(raw, analise) {
      ANALISE = analise || null;
      state.frente = ''; state.fazenda = ''; state.q = ''; state.status = '';
      const gs = $('#globalSearch'); if (gs) gs.value = '';
      const fs = $('#filterStatus'); if (fs) fs.value = '';
      setData(raw);
      try { renderCxt(); renderPerda(); renderDif(); renderKpis(); } catch (e) { console.error(e); }
      avisoHist(ATUAL && ATUAL.raw.meta?.dataRelatorio === raw.meta?.dataRelatorio ? null : raw.meta?.dataRelatorio);
    },
    voltarAtual() { if (ATUAL) this.mostrarDia(ATUAL.raw, ATUAL.analise); avisoHist(null); },
    // novo relatório mais recente publicado pela sincronização
    definirAtual(raw, analise) { ATUAL = { raw, analise: analise || null }; store.set(raw); this.mostrarDia(raw, analise); },
    // lê um PDF do relatório e devolve os dados (ou erro)
    async lerPdf(file) {
      const { items, info } = await extractPdfItems(file);
      const p = parseReportItems(items, info);
      const v = validateParsed(p);
      if (!v.ok) throw new Error('o PDF não segue o layout do Gerenciamento Diário');
      return p;
    },
    toast: (m, ms) => toast(m, ms),
    modal: (t, b, bt) => modal(t, b, bt),
    fecharModal: () => closeModal(),
  };

  /* ---------- Exportações ---------- */
  const download = (name, content, type) => {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  const stamp = () => (state.M?.raw?.meta?.dataRelatorio || new Date().toISOString().slice(0, 10));
  const exportCsv = id => {
    const dt = tables[id]; if (!dt) return toast('Tabela indisponível');
    const cols = COLS[id];
    const rows = dt.rows({ search: 'applied', order: 'applied' }).data().toArray();
    const cell = v => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
      const s = String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.map(c => c.title).join(';'), ...rows.map(r => cols.map(c => cell(r[c.data])).join(';'))];
    download(`${id === 'tblGer' ? 'tabela-gerencial' : 'fazendas'}_${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    toast(`<i class="fa-solid fa-check"></i> CSV exportado (${rows.length} linhas)`);
  };
  const exportPng = id => {
    const c = charts[id]; if (!c) return;
    const a = document.createElement('a'); a.href = c.toBase64Image('image/png', 1); a.download = `${id}_${stamp()}.png`; a.click();
  };

  /* ---------- Importação do PDF ---------- */
  const PDFJS_WORKER = 'vendor/pdf.worker.min.js';
  const extractPdfItems = async file => {
    if (!window.pdfjsLib) throw new Error('Biblioteca pdf.js não carregou. Verifique a conexão com a internet.');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    const items = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      tc.items.forEach(i => { if (i.str && i.str.trim()) items.push({ s: i.str, x: i.transform[4], y: i.transform[5], page: p }); });
    }
    let info = {};
    try { info = (await pdf.getMetadata()).info || {}; } catch (e) { /* sem metadados */ }
    return { items, info: { fileName: file.name, creationDate: info.CreationDate, title: info.Title, author: info.Author } };
  };

  const handleFile = async file => {
    if (!file) return;
    const isJson = /\.json$/i.test(file.name) || file.type === 'application/json';
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (!isJson && !isPdf) return toast('Envie o PDF do relatório, o dados.json ou o analise.json');
    modal('Importando relatório', `<div class="spinner"></div><p style="text-align:center">Lendo <b>${escapeHtml(file.name)}</b>…</p>`);
    try {
      let parsed;
      if (isJson) {
        parsed = (await Acesso.readJson(JSON.parse(await file.text()))).data;
        if (parsed && Array.isArray(parsed.frentes) && !parsed.fazendas && ('fonte' in parsed || 'semDados' in parsed)) {
          // analise.json gerado pela tarefa agendada → aplica e baixa a versão protegida
          ANALISE = parsed;
          try { renderCxt(); renderPerda(); renderDif(); } catch (e) { console.error(e); }
          await downloadProtected('analise.json', parsed);
          closeModal();
          toast('<i class="fa-solid fa-lock"></i> analise.json protegido baixado — publique no GitHub', 5000);
          return;
        }
      } else {
        const { items, info } = await extractPdfItems(file);
        parsed = parseReportItems(items, info);
        if (state.M?.raw?.metas) parsed.metas = state.M.raw.metas; // preserva metas configuradas
        // mantém seções que não foram encontradas no novo PDF? Não — mostra aviso.
      }
      const v = validateParsed(parsed);
      if (!v.ok) {
        modal('Não foi possível ler o relatório', `<p>O arquivo não parece seguir o layout do <b>Gerenciamento Diário</b>. Seções verificadas:</p>
          <ul class="check-list">${v.checks.map(([n, ok]) => `<li><i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-exclamation'}"></i>${n}</li>`).join('')}</ul>`,
          [{ html: 'Fechar', onClick: closeModal }]);
        return;
      }
      const PM = buildModel(parsed); const T = totals(PM.frentes, PM);
      modal('Relatório lido com sucesso', `
        <p><b>${escapeHtml(file.name)}</b> — ${escapeHtml(fmtDate(parsed.meta?.dataRelatorio))}</p>
        <div class="summary">
          <div><span>Produção</span><b>${fmt(T.producao)} t</b></div>
          <div><span>Cota</span><b>${fmt(T.cota)} t</b></div>
          <div><span>Diferença</span><b class="${T.diferenca < 0 ? 't-bad' : 't-ok'}">${fmtSigned(T.diferenca)} t</b></div>
        </div>
        <ul class="check-list">${v.checks.map(([n, ok, det]) => `<li><i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-exclamation'}"></i><span>${n}${det ? ` <span class="muted">· ${det}</span>` : ''}${ok ? '' : ' <span class="muted">(não encontrado)</span>'}</span></li>`).join('')}</ul>
        <p class="hint" style="margin-top:12px">Os números ficam salvos neste navegador. Para publicar para todos no GitHub Pages, baixe o <b>dados.json</b> e substitua o arquivo no repositório.</p>`,
        [
          { html: '<i class="fa-solid fa-file-code"></i> Aplicar e baixar dados.json', onClick: () => { setData(parsed, { persist: true }); downloadProtected('dados.json', parsed); closeModal(); toast('<i class="fa-solid fa-check"></i> Painel atualizado'); } },
          { html: '<i class="fa-solid fa-check"></i> Aplicar', primary: true, onClick: () => { setData(parsed, { persist: true }); closeModal(); toast('<i class="fa-solid fa-check"></i> Painel atualizado com o novo relatório'); } },
        ]);
    } catch (err) {
      console.error(err);
      modal('Erro na importação', `<p>${escapeHtml(err.message || String(err))}</p>`, [{ html: 'Fechar', onClick: closeModal }]);
    }
  };

  /* ---------- Carga inicial ---------- */
  const loadInitial = async () => {
    const cached = await store.get();
    let remote = null;
    try {
      const r = await fetch('dados.json', { cache: 'no-store' });
      if (r.ok) { const x = await Acesso.readJson(await r.json()); remote = x.data; }
    } catch (e) { console.warn('[painel] dados.json:', e.message); /* file://, offline ou chave diferente */ }
    // usa o relatório mais recente entre o publicado (dados.json) e o importado neste navegador
    let use = remote, fromCache = false;
    if (cached && (!remote || (cached.meta?.dataRelatorio || '') > (remote.meta?.dataRelatorio || '') ||
      ((cached.meta?.dataRelatorio || '') === (remote.meta?.dataRelatorio || '') && (cached.meta?.importadoEm || '') > (remote.meta?.importadoEm || '')))) {
      use = cached; fromCache = true;
    }
    if (!use) {
      $('#olaTit').textContent = 'Nenhum dado carregado';
      $('#olaTxt').innerHTML = 'Não foi possível ler o <b>dados.json</b>. Clique em <b>Importar PDF</b> (ícone verde no topo) para carregar o relatório.';
      $('#reportChip span').textContent = 'sem dados';
      return;
    }
    setData(use);
    ATUAL = { raw: use, analise: null };
    if (fromCache) toast('<i class="fa-solid fa-circle-info"></i> Exibindo o último relatório importado neste navegador', 4200);
  };

  /* ---------- Eventos ---------- */
  $('#btnImport')?.addEventListener('click', () => $('#fileInput').click());
  const handleFiles = async files => {
    if (window.Layout && !Layout.editor()) return toast('<i class="fa-solid fa-lock"></i> Só o responsável pelo painel importa relatórios', 3500);
    // analise.json primeiro (sem perguntas); o PDF/dados.json por último (abre a confirmação)
    const list = [...(files || [])].sort((a, b) => (/\.pdf$/i.test(a.name) ? 1 : 0) - (/\.pdf$/i.test(b.name) ? 1 : 0));
    for (const f of list) await handleFile(f);
  };
  $('#fileInput').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
  $('#btnSair').addEventListener('click', () => { Acesso.logout(); store.clear(); location.reload(); });
  $('#btnJson')?.addEventListener('click', () => {
    if (!state.M) return toast('Sem dados para exportar');
    downloadProtected('dados.json', state.M.raw);
  });
  $('#btnCsvAll').addEventListener('click', () => exportCsv('tblGer'));
  $('#btnPrint').addEventListener('click', () => { preparePrint(); setTimeout(() => { window.print(); setTimeout(restorePrint, 500); }, 150); });
  $('#btnFull').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  });
  document.addEventListener('fullscreenchange', () => {
    $('#btnFull').innerHTML = `<i class="fa-solid ${document.fullscreenElement === document.documentElement ? 'fa-compress' : 'fa-expand'}"></i>`;
    setTimeout(() => Object.values(charts).forEach(c => c.resize()), 120);
  });

  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'filterAlertClear') { $('#btnClear').click(); return; }
    if (b.dataset.mapfrente !== undefined) { state.mapFrente = b.dataset.mapfrente; renderFazChart(); return; }
    if (b.dataset.png) exportPng(b.dataset.png);
    if (b.dataset.csv) exportCsv(b.dataset.csv);
    if (b.dataset.reset) charts[b.dataset.reset]?.resetZoom?.();
    if (b.hasAttribute('data-full')) {
      const card = b.closest('[data-card]');
      if (document.fullscreenElement) document.exitFullscreen(); else card?.requestFullscreen?.();
    }
    if (b.dataset.log) { $$('#logSeg .seg__btn').forEach(x => x.classList.toggle('is-active', x === b)); state.log = b.dataset.log; renderLogistica(); }
    if (b.dataset.maq) { $$('#maqSeg .seg__btn').forEach(x => x.classList.toggle('is-active', x === b)); state.maq = b.dataset.maq; renderMaquinas(); }
  });

  $('#filterFrente').addEventListener('change', e => { state.frente = e.target.value; fillFilters(); renderFiltered(); });
  $('#filterFazenda').addEventListener('change', e => {
    state.fazenda = e.target.value;
    if (state.fazenda && !state.frente) { /* fazenda define a frente implicitamente */ }
    renderFiltered();
  });
  let qT;
  $('#globalSearch').addEventListener('input', e => { clearTimeout(qT); qT = setTimeout(() => { state.q = e.target.value.trim(); applyTableFilters(); }, 120); });
  $('#btnClear').addEventListener('click', () => { state.frente = ''; state.fazenda = ''; state.q = ''; state.status = ''; $('#globalSearch').value = ''; $('#filterStatus').value = ''; fillFilters(); renderFiltered(); });
  $('#filterStatus').addEventListener('change', e => { state.status = e.target.value; applyTableFilters(); });



  // Arrastar e soltar PDF
  let dragN = 0;
  window.addEventListener('dragenter', e => { if (window.Layout && !Layout.editor()) return; if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragN++; $('#dropzone').classList.add('is-on'); } });
  window.addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) $('#dropzone').classList.remove('is-on'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); dragN = 0; $('#dropzone').classList.remove('is-on'); handleFiles(e.dataTransfer.files); });

  // Impressão: mostra todas as linhas e ajusta gráficos
  // Os gráficos viram imagens estáticas antes de imprimir: evita páginas em branco
  // (o redimensionamento com animação apagava os canvas no momento da impressão).
  const pageLens = {};
  let printing = false;
  const preparePrint = () => {
    if (printing) return; printing = true;
    Object.entries(tables).forEach(([id, dt]) => { pageLens[id] = dt.page.len(); dt.page.len(-1).draw(false); });
    Object.values(charts).forEach(c => {
      try {
        c.stop();
        const img = new Image();
        img.className = 'print-img';
        img.alt = '';
        img.src = c.toBase64Image('image/png', 1);
        c.canvas.parentNode.appendChild(img);
      } catch (e) { /* gráfico indisponível */ }
    });
  };
  const restorePrint = () => {
    if (!printing) return; printing = false;
    $$('.print-img').forEach(i => i.remove());
    Object.entries(tables).forEach(([id, dt]) => dt.page.len(pageLens[id] || 10).draw(false));
  };
  window.addEventListener('beforeprint', preparePrint);
  window.addEventListener('afterprint', restorePrint);
  if (window.matchMedia) {
    const mq = window.matchMedia('print');
    const onMq = e => (e.matches ? preparePrint() : restorePrint());
    if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
  }

  // Botões que levam a uma seção da página
  $$('[data-ir]').forEach(b => b.addEventListener('click', () => { const el = document.getElementById(b.dataset.ir); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  // Ao entrar numa página: gráficos redesenham com animação e os números contam
  if (window.Layout) {
    Layout.aoEntrar = pg => Object.values(charts).forEach(c => { try { if (pg.contains(c.canvas)) { c.resize(); c.reset(); c.update(); } } catch (e) { /* gráfico indisponível */ } });
    Layout.iniciar();
  }

  $('#year').textContent = new Date().getFullYear();
  // só carrega os dados depois do login
  Acesso.gate().then(user => {
    if (window.Layout) Layout.definirUsuario(user);
    const b = $('#btnSair'); if (b) b.title = `Sair (${user})`;
    // allSettled: mesmo se o relatório falhar, o histórico e os botões do topo (Sincronizar, Pastas, GitHub) iniciam
    Promise.allSettled([loadInitial(), loadAnalise()]).then(rs => { rs.forEach(r => { if (r.status === 'rejected') console.error('[painel] carga inicial:', r.reason); }); if (ATUAL) ATUAL.analise = ANALISE; if (window.Hist) Hist.iniciar(); });
  });
}

/* Exporta funções puras para testes em Node (ignorado no navegador). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseReportItems, parseNum, buildModel, totals, buildExecutive, calcTatr, statusVsMeta, validateParsed };
}
