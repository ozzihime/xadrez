/* Xadrez Web v1.6: jogo contra o Stockfish, "Melhor jogada", explicações, ameaças e capturas. */
(function () {
  'use strict';
  const { Chess, pvToSan, firstPromotion } = Regras;
  const E = Explicador;
  const $ = id => document.getElementById(id);
  const V = '\uFE0E'; // força o desenho em texto (sem emoji) no celular
  const G = { k: '\u265A' + V, q: '\u265B' + V, r: '\u265C' + V, b: '\u265D' + V, n: '\u265E' + V, p: '\u265F' + V };
  const NOMES = { q: 'dama', r: 'torre', b: 'bispo', n: 'cavalo' };
  const DICA = 'Na sua vez, toque em "Melhor jogada" para ver a sugestão do Stockfish (seta laranja no tabuleiro).';
  const LINHA_RUIM = 150; // linhas que perdem mais que isso (centipeões) para a melhor são omitidas
  const opp = c => (c === 'w' ? 'b' : 'w');

  const S = { level: 8, movetime: 1000, hintSecs: 2, hintLines: 3, useElo: false, elo: 1500, autoExplain: true, explainEngine: true };
  try { Object.assign(S, JSON.parse(localStorage.getItem('xw_cfg') || '{}')); } catch (e) { /* sem armazenamento */ }
  const saveCfg = () => { try { localStorage.setItem('xw_cfg', JSON.stringify(S)); } catch (e) { /* ignora */ } };

  let game = new Chess(), human = 'w', motor = null, busy = false, gen = 0;
  let ultimaEscolha = '(ainda sem jogada do Stockfish)';
  let selected = -1, lastMove = null, hintArrow = null, pending = null, hist = [], redoStack = [], showThreats = false;
  const anCache = new Map();
  const cells = [];

  // ---------- layout responsivo ----------
  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    let b = w >= 900 ? Math.min(640, h - 300, w - 380) : Math.min(w - 16, 560);
    b = Math.max(256, Math.floor(b / 8) * 8);
    document.documentElement.style.setProperty('--board', b + 'px');
    document.documentElement.style.setProperty('--sq', (b / 8) + 'px');
  }

  // ---------- tabuleiro ----------
  const sqAt = i => (human === 'w' ? (7 - (i >> 3)) * 8 + (i & 7) : (i >> 3) * 8 + (7 - (i & 7)));
  const cellOf = sq => {
    const f = sq & 7, r = sq >> 3;
    return (human === 'w' ? 7 - r : r) * 8 + (human === 'w' ? f : 7 - f);
  };

  function buildBoard() {
    const el = $('board');
    for (let i = 0; i < 64; i++) {
      const d = document.createElement('div');
      d.className = 'sq';
      d.addEventListener('click', () => onCell(i));
      el.appendChild(d);
      cells.push(d);
    }
  }

  function render() {
    const targets = new Map();
    if (selected >= 0) game.movesFrom(selected).forEach(m => targets.set(m.to, m));
    const chk = game.inCheck() ? game.b.indexOf(game.turn === 'w' ? 'K' : 'k') : -1;
    const am = ameacasVisiveis() ? E.calcAmeacas(game, human) : null;
    const perigo = new Set(am ? am.perigos.map(a => a.alvo) : []), chance = new Set(am ? am.chances.map(a => a.alvo) : []);
    const atencao = new Set(am ? am.atencao.map(a => a.alvo) : []);
    for (let i = 0; i < 64; i++) {
      const sq = sqAt(i), p = game.b[sq], el = cells[i];
      let cls = 'sq ' + ((((sq >> 3) + (sq & 7)) & 1) ? 'l' : 'd');
      if (lastMove && (sq === lastMove.from || sq === lastMove.to)) cls += ' last';
      if (sq === selected) cls += ' sel';
      if (sq === chk) cls += ' chk';
      if (perigo.has(sq)) cls += ' perigo'; else if (atencao.has(sq)) cls += ' atencao'; else if (chance.has(sq)) cls += ' chance';
      if (targets.has(sq)) cls += ' alvo' + (p || targets.get(sq).ep ? ' cap' : '');
      el.className = cls;
      let h = '';
      if (p) h += '<span class="pc ' + (p === p.toUpperCase() ? 'w' : 'b') + '">' + G[p.toLowerCase()] + '</span>';
      if ((i & 7) === 0) h += '<span class="cr">' + ((sq >> 3) + 1) + '</span>';
      if ((i >> 3) === 7) h += '<span class="cf">' + 'abcdefgh'[sq & 7] + '</span>';
      el.innerHTML = h;
    }
    const setas = [];
    if (am) am.atencao.forEach(a => setas.push({ from: a.atac, to: a.alvo, cor: '#f9a825', larg: 0.07 }));
    if (am) am.perigos.forEach(a => setas.push({ from: a.atac, to: a.alvo, cor: '#e53935', larg: 0.1 }));
    if (hintArrow) setas.push({ from: hintArrow.from, to: hintArrow.to, cor: '#ff8a00', larg: 0.14 });
    drawArrows(setas);
    renderMoves();
    renderCaptured();
    renderAmeacas();
  }

  // ameaças só valem (e só aparecem) na sua vez: na vez do Stockfish já não dá para reagir
  function ameacasVisiveis() {
    return showThreats && !busy && !pending && game.turn === human && !game.status().over;
  }

  function renderAmeacas() {
    const el = $('ameacas');
    el.hidden = !showThreats;
    if (!showThreats) return;
    el.innerHTML = '';
    const linhas = ameacasVisiveis() ? E.linhasAmeacas(game, human, false) : [['info', 'Ameaças: atualizo na sua vez.']];
    for (const [tag, texto] of linhas) {
      const d = document.createElement('div');
      d.className = 't-' + tag;
      d.textContent = texto;
      el.appendChild(d);
    }
  }

  function arrowSvg(a) {
    const c = sq => { const i = cellOf(sq); return [(i & 7) + 0.5, (i >> 3) + 0.5]; };
    const [x1, y1] = c(a.from), [x2, y2] = c(a.to);
    const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const sx = x1 + ux * 0.2, sy = y1 + uy * 0.2;
    const ex = x2 - ux * 0.38, ey = y2 - uy * 0.38, px = -uy, py = ux;
    const head = `${x2 - ux * 0.05},${y2 - uy * 0.05} ${ex + px * 0.25},${ey + py * 0.25} ${ex - px * 0.25},${ey - py * 0.25}`;
    return `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#1a1a1a" stroke-width="${a.larg + 0.08}" stroke-linecap="round" opacity=".85"/>` +
      `<polygon points="${head}" fill="#1a1a1a" stroke="#1a1a1a" stroke-width="0.07" stroke-linejoin="round" opacity=".85"/>` +
      `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${a.cor}" stroke-width="${a.larg}" stroke-linecap="round"/>` +
      `<polygon points="${head}" fill="${a.cor}"/>`;
  }
  function drawArrows(lista) { $('arrows').innerHTML = lista.map(arrowSvg).join(''); }

  function renderMoves() {
    let h = '';
    hist.forEach((m, i) => {
      if (i % 2 === 0) h += '<span class="n">' + (i / 2 + 1) + '.</span> ';
      h += '<span>' + m.san + '</span> ';
    });
    const el = $('moves');
    el.innerHTML = h;
    el.scrollTop = el.scrollHeight;
  }

  // placar de capturas: peças que cada lado já capturou e a diferença de pontos
  function renderCaptured() {
    const got = { w: [], b: [] };
    hist.forEach((m, i) => { if (m.cap) got[i % 2 === 0 ? 'w' : 'b'].push(m.cap.toLowerCase()); });
    const pts = c => got[c].reduce((s, t) => s + E.VALORES[t], 0);
    for (const [el, cor] of [[$('capTop'), opp(human)], [$('capBot'), human]]) {
      const lista = got[cor].slice().sort((a, b) => E.VALORES[b] - E.VALORES[a]);
      const dif = pts(cor) - pts(opp(cor));
      el.innerHTML = '<span class="nome">' + (cor === 'w' ? 'Brancas' : 'Pretas') + (cor === human ? ' (você)' : ' (Stockfish)') + '</span>' +
        '<span class="pcs">' + lista.map(t => '<span class="pc ' + (cor === 'w' ? 'b' : 'w') + '">' + G[t] + '</span>').join('') + '</span>' +
        '<span class="pts">' + pts(cor) + ' pts' + (dif > 0 ? ' (+' + dif + ')' : '') + '</span>';
    }
  }

  // ---------- mensagens ----------
  function setStatus(t, erro) { const el = $('status'); el.textContent = t; el.className = 'status' + (erro ? ' erro' : ''); }
  const setHint = t => { $('hintText').textContent = t; };
  function addLog(linhas) {
    const el = $('expl');
    const vazio = el.querySelector('.vazio');
    if (vazio) vazio.remove();
    for (const [tag, texto] of linhas) {
      const d = document.createElement('div');
      d.className = 't-' + tag;
      d.textContent = texto;
      el.appendChild(d);
    }
    while (el.children.length > 250) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
  }
  function clearLog() { $('expl').innerHTML = '<div class="t-info vazio">As explicações dos lances aparecem aqui.</div>'; }
  function showError(e) {
    console.error(e);
    busy = false;
    setStatus('Erro: ' + (e && e.message ? e.message : e), true);
    setButtons();
  }
  function fmtScore(s) {
    if (s.type === 'mate') return s.value > 0 ? 'mate em ' + s.value : 'levará mate em ' + (-s.value);
    const v = s.value / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }
  function updateStatus() {
    const st = game.status();
    if (st.over) return endMsg(st);
    if (busy && game.turn !== human) setStatus('Stockfish pensando...');
    else if (busy) setStatus('Analisando...');
    else setStatus(game.turn === human ? 'Sua vez' + (game.inCheck() ? ' (xeque!)' : '') : 'Vez do Stockfish');
  }
  function endMsg(st) {
    const t = {
      mate: 'Xeque-mate! ' + (st.winner === human ? 'Você venceu.' : 'O Stockfish venceu.'),
      stalemate: 'Empate por afogamento.', material: 'Empate por material insuficiente.',
      cinquenta: 'Empate pela regra dos 50 lances.', repeticao: 'Empate por tripla repetição.',
    }[st.kind];
    setStatus(t);
    setButtons();
  }
  function setButtons() {
    const over = game.status().over;
    $('bHint').disabled = !motor || busy || over || game.turn !== human;
    $('bUndo').disabled = !motor || hist.length === 0;
    $('bRedo').disabled = !motor || busy || redoStack.length === 0;
    $('bExplain').disabled = !motor || busy || ultimoMeu() < 0;
    $('bNewW').disabled = $('bNewB').disabled = !motor;
  }

  // ---------- análise e explicações ----------
  async function analyse(fen, ms = 350, n = 3) {
    const hit = anCache.get(fen);
    if (hit && hit.ms >= ms && hit.n >= n) return hit.infos.slice(0, n);
    const res = await motor.search(fen, { movetime: ms, multipv: n, skill: motor.skillMax });
    if (res.cancelled) throw new Error('cancelado');
    const infos = res.infos.filter(x => x.pv && x.pv.length);
    if (anCache.size > 300) anCache.clear();
    anCache.set(fen, { ms, n, infos });
    return infos;
  }

  async function explainEntry(en, quem) {
    const antes = await analyse(en.before);
    const before = new Chess(en.before), mv = before.moveFromUci(en.uci);
    const after = new Chess(en.before);
    after.make(after.moveFromUci(en.uci));
    const depois = after.status().over ? null : await analyse(after.fen());
    return E.explicaLance(before, mv, antes, depois, quem);
  }

  // devolve false se a partida mudou durante a análise (resultado descartado)
  async function explainAndLog(en, quem, my) {
    try {
      const linhas = await explainEntry(en, quem);
      if (my !== gen) return false;
      addLog(linhas);
    } catch (e) {
      if (my !== gen) return false;
      if (e.message !== 'cancelado') addLog([['titulo', quem + ': não consegui explicar este lance'], ['erro', String(e.message || e)]]);
    }
    return true;
  }

  // índice do último lance feito por você (-1 se ainda não jogou)
  function ultimoMeu() {
    for (let i = hist.length - 1; i >= 0; i--) if ((i % 2 === 0 ? 'w' : 'b') === human) return i;
    return -1;
  }

  async function explainLast() {
    const i = ultimoMeu();
    if (!motor || busy || i < 0) return;
    const my = ++gen;
    busy = true; setStatus('Analisando o seu último lance...'); setButtons();
    if (!(await explainAndLog(hist[i], 'Você', my))) return;
    busy = false; updateStatus(); setButtons();
  }

  function toggleThreats() {
    showThreats = !showThreats;
    const b = $('bThreat');
    b.setAttribute('aria-pressed', String(showThreats));
    b.textContent = showThreats ? 'Ameaças ✔ (A)' : 'Ameaças (A)';
    render();
  }

  // ---------- jogadas ----------
  function onCell(i) {
    if (!motor || busy || pending || game.status().over || game.turn !== human) return;
    const sq = sqAt(i), p = game.b[sq];
    if (selected >= 0) {
      const cand = game.movesFrom(selected).filter(m => m.to === sq);
      if (cand.length) return cand.length > 1 ? askPromo(cand) : playHuman(cand[0]);
    }
    selected = (p && (p === p.toUpperCase()) === (human === 'w') && sq !== selected) ? sq : -1;
    render();
  }

  function askPromo(cands) {
    pending = cands;
    const box = $('promo');
    box.innerHTML = '';
    for (const t of 'qrbn') {
      const b = document.createElement('button');
      b.className = human;
      b.setAttribute('aria-label', NOMES[t]);
      b.innerHTML = '<span class="pc ' + human + '">' + G[t] + '</span>';
      b.onclick = e => {
        e.stopPropagation();
        const m = cands.find(x => x.promotion === t);
        pending = null; box.hidden = true;
        playHuman(m);
      };
      box.appendChild(b);
    }
    box.onclick = e => { if (e.target === box) { pending = null; box.hidden = true; selected = -1; render(); } };
    box.hidden = false;
  }

  function doMove(m) {
    const en = { from: m.from, to: m.to, san: game.san(m), before: game.fen(), uci: game.uci(m), cap: m.captured || '' };
    game.make(m);
    hist.push(en);
    lastMove = { from: m.from, to: m.to };
    return en;
  }

  async function playHuman(m) {
    redoStack = [];
    const en = doMove(m);
    selected = -1; hintArrow = null; setHint(DICA);
    render();
    if (S.autoExplain) {
      const my = ++gen;
      busy = true; setStatus('Analisando o seu lance...'); setButtons();
      if (!(await explainAndLog(en, 'Você', my))) return;
      busy = false;
    }
    afterMove();
  }

  function finishTurn() {
    const st = game.status();
    setButtons();
    if (st.over) return endMsg(st);
    updateStatus();
    render(); // atualiza os destaques e o texto das ameaças para a sua vez
  }

  function afterMove() {
    const st = game.status();
    setButtons();
    if (st.over) return endMsg(st);
    if (game.turn !== human) engineTurn(); else finishTurn();
  }

  async function engineTurn() {
    const my = ++gen;
    busy = true; updateStatus(); setButtons();
    let res;
    const modoElo = S.useElo && !!motor.options['UCI_Elo'];
    const plano = modoElo ? { lines: 1, movetime: S.movetime, T: 0 } : planoNivel(S.level, S.movetime);
    try {
      res = await motor.search(game.fen(), { movetime: plano.movetime, multipv: plano.lines, skill: motor.skillMax, elo: modoElo ? S.elo : null });
    } catch (e) { if (my === gen) showError(e); return; }
    if (my !== gen) return;
    busy = false;
    const esc = modoElo ? null : escolherLance(res.infos, plano);
    if (modoElo) ultimaEscolha = 'Modo Elo ' + S.elo + ': lance escolhido pelo próprio motor (' + res.best + ').';
    else if (esc) {
      ultimaEscolha = 'Nível ' + S.level + ': pediu ' + plano.lines + ' linhas (' + plano.movetime + ' ms), recebeu ' + esc.n +
        ', escolheu a ' + (esc.idx + 1) + 'ª' + (esc.loss ? ' (perde ' + (esc.loss / 100).toFixed(2) + ' peão(ões) em relação à melhor)' : ' (a melhor)');
    } else ultimaEscolha = 'Nível ' + S.level + ': o motor não devolveu linhas; usou o lance padrão dele.';
    const m = (esc ? game.moveFromUci(esc.uci) : null) || (res.best && game.moveFromUci(res.best));
    if (!m) return showError(new Error('o motor devolveu um lance inválido (' + res.best + ')'));
    const en = doMove(m);
    render();
    if (S.autoExplain && S.explainEngine) {
      busy = true; setStatus('Analisando o lance do Stockfish...'); setButtons();
      if (!(await explainAndLog(en, 'Stockfish', my))) return;
      busy = false;
    }
    finishTurn();
  }

  async function showHint() {
    if (!motor || busy || game.turn !== human || game.status().over) return;
    const my = ++gen;
    busy = true; updateStatus(); setButtons();
    const fen = game.fen();
    let res;
    try { res = await motor.search(fen, { movetime: S.hintSecs * 1000, multipv: S.hintLines, skill: motor.skillMax }); }
    catch (e) { if (my === gen) showError(e); return; }
    if (my !== gen) return;
    busy = false;
    const infos = res.infos.filter(x => x.pv && x.pv.length);
    if (!infos.length) { setHint('Não consegui analisar esta posição.'); updateStatus(); setButtons(); return; }
    infos.sort((a, b) => scoreCp(b.score) - scoreCp(a.score));
    const top = scoreCp(infos[0].score);
    const boas = infos.filter(x => top - scoreCp(x.score) <= LINHA_RUIM);
    const best = game.moveFromUci(boas[0].pv[0]);
    if (!best) { setHint('Não consegui interpretar o lance sugerido.'); updateStatus(); setButtons(); return; }
    hintArrow = { from: best.from, to: best.to };
    let t = 'Melhor jogada: ' + game.san(best) + '  (' + fmtScore(boas[0].score) + ' do seu ponto de vista)\n';
    boas.forEach((x, i) => { t += 'Linha ' + (i + 1) + ' (' + fmtScore(x.score) + '): ' + pvToSan(fen, x.pv, 8) + '\n'; });
    const promo = firstPromotion(fen, boas[0].pv);
    if (promo) {
      t += 'Na linha sugerida ' + (promo.color === human ? 'você promove' : 'o adversário promove') +
        ' um peão no ' + (promo.index + 1) + 'º lance da linha (' + promo.san + ').\n';
    }
    if (infos.length > boas.length) t += (infos.length - boas.length) + ' linha(s) pior(es) omitida(s): perdiam material demais.\n';
    setHint(t.trim());
    render();
    updateStatus(); setButtons();
  }

  // a opção do Stockfish só vale quando a explicação automática está ligada
  function subExplain() {
    $('explainEngine').disabled = !S.autoExplain;
    $('explainEngine').closest('label').classList.toggle('off', !S.autoExplain);
  }

  function showModo() {
    $('lvlRow').hidden = S.useElo;
    $('eloRow').hidden = !S.useElo;
  }

  function motorInfo() {
    if (!motor) return 'Motor não carregado.';
    const o = motor.options, op = n => (o[n] ? 'sim' + (o[n].min != null ? ' (' + o[n].min + ' a ' + o[n].max + ')' : '') : 'não');
    return 'Motor: ' + window.MOTOR_JS + '\n' +
      'Opções: Skill Level: ' + op('Skill Level') + ' | UCI_LimitStrength: ' + op('UCI_LimitStrength') +
      ' | UCI_Elo: ' + op('UCI_Elo') + ' | MultiPV: ' + op('MultiPV') + '\n' +
      (S.useElo && o['UCI_Elo'] ? 'Modo Elo ligado: o motor limita a própria força (Elo ' + S.elo + ').\n'
        : 'Força controlada pelo app (escolhe entre as melhores jogadas do motor); o motor roda sem limite próprio.\n') +
      'Última jogada do Stockfish: ' + ultimaEscolha +
      (motor.log.length ? '\nMensagens do motor:\n' + motor.log.join('\n') : '');
  }

  function undo() {
    if (!motor) return;
    if (busy) { gen++; motor.cancel(); busy = false; }
    const n = game.turn === human ? 2 : 1;
    if (n > hist.length) {
      if (game.turn !== human && !game.status().over) engineTurn(); else updateStatus();
      return;
    }
    for (let i = 0; i < n; i++) { game.undo(); redoStack.push(hist.pop()); }
    lastMove = hist.length ? { from: hist[hist.length - 1].from, to: hist[hist.length - 1].to } : null;
    selected = -1; hintArrow = null; pending = null; $('promo').hidden = true;
    setHint(DICA);
    addLog([['info', '— jogada desfeita —']]);
    render(); updateStatus(); setButtons();
  }

  function redo() {
    if (!motor || busy || !redoStack.length) return;
    gen++;
    let n = 0;
    while (redoStack.length && n < 2) {
      const en = redoStack.pop();
      const m = game.moveFromUci(en.uci);
      if (!m) { redoStack = []; break; }
      doMove(m); n++;
      if (game.turn === human) break;
    }
    selected = -1; hintArrow = null; pending = null;
    setHint(DICA);
    addLog([['info', '— jogada refeita —']]);
    render();
    afterMove();
  }

  async function newGame(color) {
    if (!motor) return;
    gen++;
    if (busy) motor.cancel();
    busy = true;
    human = color; game = new Chess(); hist = []; redoStack = []; selected = -1; lastMove = null; hintArrow = null; pending = null;
    $('promo').hidden = true;
    setHint(DICA);
    clearLog();
    render();
    const my = gen;
    try { await motor.newGame(); } catch (e) { return showError(e); }
    if (my !== gen) return;
    busy = false;
    afterMove();
  }

  // ---------- início ----------
  function wire() {
    $('level').value = S.level; $('lvlVal').textContent = S.level;
    $('movetime').value = String(S.movetime);
    $('hintSecs').value = String(S.hintSecs);
    $('hintLines').value = String(S.hintLines);
    $('level').oninput = e => { S.level = +e.target.value; $('lvlVal').textContent = S.level; saveCfg(); };
    $('movetime').onchange = e => { S.movetime = +e.target.value; saveCfg(); };
    $('hintSecs').onchange = e => { S.hintSecs = +e.target.value; saveCfg(); };
    $('hintLines').onchange = e => { S.hintLines = +e.target.value; saveCfg(); };
    $('useElo').checked = S.useElo; $('elo').value = S.elo; $('eloVal').textContent = S.elo;
    $('elo').oninput = e => { S.elo = +e.target.value; $('eloVal').textContent = S.elo; saveCfg(); };
    $('useElo').onchange = e => { S.useElo = e.target.checked; showModo(); saveCfg(); };
    $('autoExplain').checked = S.autoExplain;
    $('autoExplain').onchange = e => { S.autoExplain = e.target.checked; subExplain(); saveCfg(); };
    $('explainEngine').checked = S.explainEngine;
    $('explainEngine').onchange = e => { S.explainEngine = e.target.checked; saveCfg(); };
    subExplain();
    $('bHint').onclick = showHint;
    $('bUndo').onclick = undo;
    $('bRedo').onclick = redo;
    $('bThreat').onclick = toggleThreats;
    $('bExplain').onclick = explainLast;
    $('bNewW').onclick = () => newGame('w');
    $('bNewB').onclick = () => newGame('b');
    $('detMotor').addEventListener('toggle', () => { if ($('detMotor').open) $('motorInfo').textContent = motorInfo(); });
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target && e.target.tagName;
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return;
      if (e.key === 'a' || e.key === 'A') toggleThreats();
    });
    window.addEventListener('resize', layout);
  }

  async function init() {
    layout(); buildBoard(); wire(); render(); setButtons();
    if (location.protocol === 'file:') {
      return setStatus('Abra pelo testar.bat (servidor local) ou publique a página: o navegador não deixa rodar o motor a partir de um arquivo aberto direto.', true);
    }
    if (!window.MOTOR_JS) {
      return setStatus('Motor não encontrado. Rode baixar_bibliotecas.bat e depois testar.bat.', true);
    }
    try { motor = new Motor(window.MOTOR_JS); await motor.start(); }
    catch (e) { motor = null; return showError(e); }
    const ue = motor.options['UCI_Elo'];
    if (ue) {
      $('elo').min = ue.min; $('elo').max = ue.max;
      S.elo = Math.max(ue.min, Math.min(ue.max, S.elo));
      $('elo').value = S.elo; $('eloVal').textContent = S.elo;
    } else { S.useElo = false; $('useElo').checked = false; $('useElo').disabled = true; }
    showModo();
    newGame('w');
  }

  init();
})();
