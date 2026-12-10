/* Gerenciar acessos (antes inline em acessos.html — a CSP não permite script inline) */
(async () => {
  const A = window.Acesso, $ = s => document.querySelector(s), esc = A.esc;
  const toast = (h, ms = 3500) => { const t = $('#toast'); t.innerHTML = h; t.classList.add('is-on'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('is-on'), ms); };
  const download = (name, obj) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };
  const genPass = () => { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint32Array(12)); return [...r].map(x => c[x % c.length]).join('').replace(/(.{4})(?!$)/g, '$1-'); };
  let cfg = await A.loadConfig(), pendente = false;

  const shell = inner => {
    document.body.classList.remove('auth-locked');
    $('#app').innerHTML = `<header class="adm__head"><img src="logo-icon.png" alt="" data-fb><div><h1>Gerenciar acessos</h1><small>Usuários liberados do painel Gerenciamento Operacional</small></div><a class="btn" href="./"><i class="fa-solid fa-chart-column"></i><span>Abrir painel</span></a></header>${inner}`;
  };

  /* ---------- Primeiro acesso ---------- */
  if (!cfg) {
    shell(`<section class="box"><h2><i class="fa-solid fa-user-shield"></i>Criar o primeiro acesso</h2>
      <p>Ainda não existe <code>acesso.json</code> no site. Crie o seu usuário de administrador — com ele você libera os demais depois.</p>
      <form id="fNew" class="row" autocomplete="off">
        <label class="fld">Usuário<input name="u" required placeholder="ex.: talamante"></label>
        <label class="fld">Senha (mín. 8)<input name="p" type="password" required minlength="8" autocomplete="new-password"></label>
        <button class="btn btn--primary" type="submit"><i class="fa-solid fa-check"></i><span>Criar</span></button>
      </form><p class="msg bad" id="mNew" hidden></p></section>`);
    $('#fNew').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target;
      if (!A.checkPass(f.p.value)) { $('#mNew').textContent = 'A senha precisa ter pelo menos 8 caracteres.'; $('#mNew').hidden = false; return; }
      cfg = await A.createConfig(f.u.value, f.p.value); pendente = true; manager(true);
    });
    return;
  }

  /* ---------- Login do administrador ---------- */
  A.config = cfg;
  await A.gate();
  manager(false);

  /* ---------- Painel de gestão ---------- */
  function manager(novo) {
    shell(`
      <div class="pend" id="pend"><i class="fa-solid fa-triangle-exclamation"></i><span>Alterações ainda não publicadas. Baixe o <b>acesso.json</b> e substitua no GitHub.</span>
        <button class="btn btn--primary" id="bDown"><i class="fa-solid fa-download"></i><span>Baixar acesso.json</span></button></div>
      ${novo ? `<section class="box"><h2><i class="fa-solid fa-list-check"></i>Para ativar o login</h2><ol class="passos">
        <li>Clique em <b>Baixar acesso.json</b> (aviso amarelo acima).</li>
        <li>Em <b>Proteger arquivos</b> (abaixo), selecione o <code>dados.json</code> e o <code>analise.json</code> atuais e baixe as versões protegidas.</li>
        <li>No GitHub, envie <code>acesso.json</code>, <code>dados.json</code> e <code>analise.json</code> protegidos (junto com <code>acesso.js</code>, <code>acessos.html</code>, <code>index.html</code>, <code>script.js</code> e <code>style.css</code>).</li></ol></section>` : ''}
      <section class="box"><h2><i class="fa-solid fa-users"></i>Usuários liberados</h2>
        <p>Só quem está nesta lista consegue entrar no painel e ler os números.</p>
        <table class="us"><thead><tr><th>Usuário</th><th>Criado em</th><th></th></tr></thead><tbody id="tb"></tbody></table></section>
      <section class="box"><h2><i class="fa-solid fa-user-plus"></i>Liberar usuário</h2>
        <p>Para trocar a senha de alguém, cadastre o mesmo usuário com a nova senha.</p>
        <form id="fAdd" class="row" autocomplete="off">
          <label class="fld">Usuário<input name="u" required placeholder="ex.: joao.silva"></label>
          <label class="fld">Senha (mín. 8)<span class="pwrow"><input name="p" required minlength="8" autocomplete="new-password"><button type="button" class="btn btn--icon" id="bGen" title="Gerar senha forte"><i class="fa-solid fa-wand-magic-sparkles"></i></button></span><small id="fPw" class="pwf"></small></label>
          <button class="btn btn--primary" type="submit"><i class="fa-solid fa-plus"></i><span>Liberar</span></button>
        </form><p class="msg" id="mAdd" hidden></p></section>
      <section class="box"><h2><i class="fa-solid fa-lock"></i>Proteger arquivos</h2>
        <p>Selecione o <code>dados.json</code> e/ou o <code>analise.json</code> sem proteção — o painel baixa as versões criptografadas, com o mesmo nome, prontas para o GitHub. (No dia a dia, o botão <b>Importar PDF</b> do painel já faz isso.)</p>
        <label class="btn"><i class="fa-solid fa-file-shield"></i><span>Selecionar arquivos .json</span><input type="file" id="fProt" accept=".json,application/json" multiple hidden></label>
        <p class="msg" id="mProt" hidden></p></section>`);
    const pend = () => $('#pend').classList.toggle('is-on', pendente);
    const draw = async () => {
      const us = (await A.listUsers(cfg)).sort((a, b) => a.nome.localeCompare(b.nome));
      $('#tb').innerHTML = us.map(u => `<tr><td><b>${esc(u.nome)}</b>${u.nome === String(A.user || '').toLowerCase() ? ' <span class="muted">(você)</span>' : ''}</td><td>${u.criadoEm ? new Date(u.criadoEm).toLocaleDateString('pt-BR') : '—'}</td>
        <td><button class="btn btn--icon" data-rm="${esc(u.id)}" data-nome="${esc(u.nome)}" title="Remover acesso"><i class="fa-solid fa-user-minus"></i></button></td></tr>`).join('');
      pend();
    };
    draw();
    $('#bDown').addEventListener('click', () => { download('acesso.json', cfg); pendente = false; pend(); toast('<i class="fa-solid fa-check"></i> acesso.json baixado — substitua no GitHub'); });
    const PWF = { fraca: ['bad', 'Senha fraca — use 12+ caracteres misturando letras e números, ou o gerador'], media: ['', 'Senha razoável'], forte: ['ok', 'Senha forte'] };
  const pwf = () => { const v = $('#fAdd').p.value, el = $('#fPw'); if (!v) { el.textContent = ''; return; } const [c, t] = PWF[A.forcaSenha(v)]; el.className = 'pwf ' + c; el.textContent = t; };
  $('#fAdd').p.addEventListener('input', pwf);
  $('#bGen').addEventListener('click', () => { $('#fAdd').p.value = genPass(); pwf(); });
    $('#tb').addEventListener('click', async e => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      if (cfg.usuarios.length === 1) return toast('Mantenha pelo menos um usuário');
      if (!confirm(`Remover o acesso de "${b.dataset.nome}"?\n\nObs.: isto tira a pessoa do login, mas não troca a chave dos dados. Se ela pode ter guardado a chave (ex.: saiu da empresa), peça a troca de chave.`)) return;
      cfg = await A.removeUser(cfg, b.dataset.rm); A.config = cfg; pendente = true; draw();
    });
    $('#fAdd').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, m = $('#mAdd');
      try {
        cfg = await A.addUser(cfg, f.u.value, f.p.value); A.config = cfg; pendente = true; draw();
        const fr = A.forcaSenha(f.p.value);
    m.className = 'msg ok'; m.innerHTML = (fr === 'fraca' ? '<b style="color:#C62828">Atenção: senha fraca.</b> ' : '') + `Usuário <b>${esc(f.u.value.trim().toLowerCase())}</b> liberado. Anote a senha e envie para a pessoa: <code>${esc(f.p.value)}</code>`; m.hidden = false; f.reset();
      } catch (err) { m.className = 'msg bad'; m.textContent = err.message; m.hidden = false; }
    });
    $('#fProt').addEventListener('change', async e => {
      const m = $('#mProt'), ok = [];
      for (const file of e.target.files) {
        try { const r = await A.readJson(JSON.parse(await file.text())); download(file.name.replace(/\s*\(\d+\)(?=\.json$)/i, ''), await A.encryptJson(r.data)); ok.push(file.name); }
        catch (err) { m.className = 'msg bad'; m.textContent = `${file.name}: ${err.message}`; m.hidden = false; }
      }
      if (ok.length) { m.className = 'msg ok'; m.textContent = `Protegido(s): ${ok.join(', ')}. Envie para o GitHub.`; m.hidden = false; }
      e.target.value = '';
    });
  }
})();
