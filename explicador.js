/* Explicações em português para lances de xadrez (porta do explicador.py). */
(function (root) {
  'use strict';
  const R = (typeof require !== 'undefined' && typeof Regras === 'undefined') ? require('./regras.js') : Regras;
  const { Chess, sqName, pvToSan } = R;

  const NOMES = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama', k: 'rei' };
  const ART = { p: 'o', n: 'o', b: 'o', r: 'a', q: 'a', k: 'o' };
  const VALORES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const CENTRO = [27, 28, 35, 36]; // d4 e4 d5 e5
  const MATE = 10000;

  const det = pt => ART[pt] + ' ' + NOMES[pt];                 // "o cavalo", "a torre"
  const pelo = pt => 'pel' + ART[pt] + ' ' + NOMES[pt];        // "pelo cavalo", "pela torre"
  const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
  const tipo = p => p.toLowerCase();
  const corDe = p => (p === p.toUpperCase() ? 'w' : 'b');
  const opp = c => (c === 'w' ? 'b' : 'w');

  // ---- notas do motor: {type:'cp'|'mate', value} do ponto de vista de quem joga (stm) ----
  function pov(score, stm, cor) { return { type: score.type, value: stm === cor ? score.value : -score.value }; }
  function cp(score, stm, cor) {
    const s = pov(score, stm, cor);
    if (s.type === 'mate') return s.value > 0 ? MATE - s.value : -MATE - s.value;
    return s.value;
  }
  function fmt(score, stm, cor) {
    const s = pov(score, stm, cor);
    if (s.type === 'mate') return s.value > 0 ? 'M' + s.value : '-M' + Math.abs(s.value);
    const v = s.value / 100;
    return (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2);
  }
  function mateDe(score, stm, cor) { const s = pov(score, stm, cor); return s.type === 'mate' ? s.value : null; }

  function vantagem(score, stm) {
    const w = pov(score, stm, 'w');
    if (w.type === 'mate') return (w.value > 0 ? 'as brancas' : 'as pretas') + ' têm mate forçado em ' + Math.abs(w.value);
    const a = Math.abs(w.value), lado = w.value > 0 ? 'das brancas' : 'das pretas';
    if (a < 25) return 'posição equilibrada';
    if (a < 100) return 'ligeira vantagem ' + lado;
    if (a < 250) return 'vantagem clara ' + lado;
    if (a < 600) return 'grande vantagem ' + lado;
    return 'vantagem decisiva ' + lado;
  }

  function classifica(perda) {
    if (perda <= 10) return ['Melhor jogada ou equivalente', 'otimo'];
    if (perda <= 35) return ['Boa jogada', 'bom'];
    if (perda <= 90) return ['Imprecisão', 'imprecisao'];
    if (perda <= 220) return ['Erro', 'erro'];
    return ['Gafe (erro grave)', 'gafe'];
  }

  function motivos(board, move) {
    const out = [];
    const piece = board.b[move.from];
    if (!piece) return out;
    const cor = corDe(piece), pt = tipo(piece), adv = opp(cor), destino = sqName(move.to);
    const roque = !!move.castle, captura = !!move.captured;
    const depois = board.clone();
    depois.make(move);

    if (roque) {
      out.push('Roque ' + ((move.to & 7) === 6 ? 'pequeno' : 'grande') + ': coloca o rei em segurança e traz a torre para o jogo.');
    } else if (move.ep) {
      out.push('Captura en passant: o peão captura o peão adversário que acabou de avançar duas casas.');
    } else if (captura) {
      const alvo = tipo(move.captured);
      out.push('Captura ' + det(alvo) + ' do adversário em ' + destino + '.');
      const vAlvo = VALORES[alvo], vPec = VALORES[pt];
      if (!depois.attacked(move.to, adv)) out.push('A peça fica segura depois da captura: material ganho sem troca.');
      else if (vAlvo > vPec) out.push('Mesmo havendo recaptura, a troca favorece em material.');
      else if (vAlvo === vPec) out.push('É uma troca de peças de valor igual: simplifica a posição.');
      else out.push('Pode ser recapturada e a troca perde material, a menos que haja compensação tática.');
    }

    if (move.promotion) out.push('Promove o peão a ' + NOMES[move.promotion] + ': ganha muito material de uma vez.');

    if (depois.isCheckmate()) out.push('Xeque-mate! A partida termina.');
    else if (depois.inCheck()) out.push('Dá xeque: obriga o adversário a responder à ameaça ao rei.');

    if (!roque && !captura && !move.promotion && !depois.isCheckmate() && board.full <= 12) {
      const filaInicial = cor === 'w' ? 0 : 7;
      if ((pt === 'n' || pt === 'b') && (move.from >> 3) === filaInicial) {
        out.push('Desenvolve ' + det(pt) + ': tira a peça da primeira fila para participar da partida.');
      }
      const atacaCentro = depois.attacksFrom(move.to).some(s => CENTRO.includes(s));
      if (pt === 'p' && CENTRO.includes(move.to)) {
        out.push('O peão ocupa o centro, o que dá espaço e abre caminho para bispos e dama.');
      } else if (pt === 'p' && atacaCentro) {
        out.push('O peão passa a atacar uma casa central, disputando o controle do centro.');
      } else if ((pt === 'n' || pt === 'b') && atacaCentro) {
        out.push(cap1(det(pt)) + ' passa a controlar o centro do tabuleiro.');
      }
      if (pt === 'q' && board.full <= 6) {
        out.push('Atenção: sair cedo com a dama costuma dar tempo ao adversário, que pode atacá-la desenvolvendo peões e peças.');
      }
      if (pt === 'k' && board.hasCastlingRights(cor)) {
        out.push('Mover o rei faz perder o direito de roque; em geral é melhor fazer o roque.');
      }
    }

    if (pt === 'r' && !roque && (move.to & 7) !== (move.from & 7)) {
      const col = move.to & 7;
      let proprios = 0, adversarios = 0;
      for (let r = 0; r < 8; r++) {
        const q = board.b[r * 8 + col];
        if (q && tipo(q) === 'p') { if (corDe(q) === cor) proprios++; else adversarios++; }
      }
      if (!proprios && !adversarios) out.push('A torre vai para uma coluna aberta, onde ganha muito alcance.');
      else if (!proprios) out.push('A torre vai para uma coluna semiaberta, pressionando os peões adversários.');
    }

    if (pt === 'p' && !move.promotion) {
      const rel = cor === 'w' ? (move.to >> 3) : 7 - (move.to >> 3);
      if (rel === 6) out.push('Peão na sétima fila: ameaça promover no próximo lance.');
      else if (rel === 5) out.push('Peão muito avançado: está perto da promoção e exige atenção do adversário.');
    }

    if (!roque) {
      const antes = board.attacksFrom(move.from), novas = [];
      for (const sq of depois.attacksFrom(move.to)) {
        const alvo = depois.b[sq];
        if (alvo && corDe(alvo) === adv && tipo(alvo) !== 'k' && !antes.includes(sq)) {
          if (!depois.attacked(sq, adv) || VALORES[tipo(alvo)] > VALORES[pt]) novas.push([VALORES[tipo(alvo)], sq, tipo(alvo)]);
        }
      }
      novas.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
      for (const [, sq, apt] of novas.slice(0, 2)) out.push('Ameaça ' + det(apt) + ' do adversário em ' + sqName(sq) + '.');
    }

    if (!roque && !captura && pt !== 'k' && !depois.isCheckmate()) {
      const atac = depois.attackersOf(move.to, adv);
      if (atac.length) {
        const menor = atac.map(s => tipo(depois.b[s])).sort((a, b) => VALORES[a] - VALORES[b])[0];
        const defendida = depois.attackersOf(move.to, cor).length > 0;
        if (!defendida) out.push('Cuidado: a peça em ' + destino + ' pode ser capturada ' + pelo(menor) + ' e está sem proteção.');
        else if (VALORES[menor] < VALORES[pt]) out.push('Cuidado: a peça em ' + destino + ' pode ser capturada ' + pelo(menor) + ', que vale menos.');
      }
    }

    if (!out.length) out.push('Reposiciona ' + det(pt) + ' em ' + destino + ', buscando uma casa mais ativa ou mais segura.');
    return out;
  }

  // boardAntes: Chess; move: lance legal de boardAntes; infos = linhas do motor (multipv 1..n) ou null
  function explicaLance(boardAntes, move, infosAntes, infosDepois, quem) {
    const cor = boardAntes.turn, uci = boardAntes.uci(move);
    const san = boardAntes.san(move), num = boardAntes.full;
    const linhas = [['titulo', quem + ': ' + (cor === 'w' ? num + '.' : num + '...') + ' ' + san]];
    for (const m of motivos(boardAntes, move)) linhas.push(['normal', '• ' + m]);

    const depois = boardAntes.clone();
    depois.make(move);
    const fimDeJogo = depois.status().over;
    const melhor = infosAntes && infosAntes[0] && infosAntes[0].pv ? infosAntes[0] : null;
    const cand = (infosAntes || []).find(i => i.pv && i.pv[0] === uci) || null;

    if (melhor) {
      const melhorCp = cp(melhor.score, cor, cor), melhorMove = melhor.pv[0];
      let usado = null;
      if (depois.isCheckmate()) usado = MATE;
      else if (cand) usado = cp(cand.score, cor, cor);
      else if (fimDeJogo) usado = 0;
      else if (infosDepois && infosDepois[0]) usado = cp(infosDepois[0].score, depois.turn, cor);
      if (usado !== null) {
        const perda = melhorMove === uci ? 0 : Math.max(0, melhorCp - usado);
        const [rotulo, tag] = classifica(perda);
        let txt = rotulo;
        if (perda > 10) txt += perda < MATE / 2 ? ' — perda estimada de ' + (perda / 100).toFixed(2) + ' peão' : ' — perdeu uma vantagem decisiva';
        linhas.push([tag, txt]);
        if (melhorMove !== uci) {
          const mm = boardAntes.moveFromUci(melhorMove);
          if (mm) linhas.push(['normal', 'A melhor jogada era ' + boardAntes.san(mm) + ' (avaliação ' + fmt(melhor.score, cor, cor) + ').']);
          const m = mateDe(melhor.score, cor, cor);
          if (m !== null && m > 0) linhas.push(['erro', 'Havia mate forçado em ' + m + '.']);
        }
      }
    }

    if (depois.isCheckmate()) linhas.push(['info', 'Fim de jogo por xeque-mate.']);
    else if (fimDeJogo) linhas.push(['info', 'Fim de jogo: empate.']);
    else {
      let sc = null, stm = null;
      if (infosDepois && infosDepois[0]) { sc = infosDepois[0].score; stm = depois.turn; }
      else if (cand) { sc = cand.score; stm = cor; }
      if (sc) {
        linhas.push(['info', 'Avaliação (do ponto de vista das brancas): ' + fmt(sc, stm, 'w') + ' — ' + vantagem(sc, stm) + '.']);
        const m = mateDe(sc, stm, cor);
        if (m !== null && m < 0) linhas.push(['erro', 'Atenção: o adversário tem mate forçado em ' + Math.abs(m) + '.']);
        else if (m !== null && m > 0) linhas.push(['info', 'Mate forçado em ' + m + ' a favor de quem jogou.']);
      }
      if (infosDepois && infosDepois[0] && infosDepois[0].pv && infosDepois[0].pv.length) {
        const t = pvToSan(depois.fen(), infosDepois[0].pv, 4);
        if (t) linhas.push(['info', 'Continuação provável: ' + t]);
      }
    }
    return linhas;
  }

  // ---- ameaças: peças sem proteção ou atacadas por peça de menor valor ----
  function calcAmeacas(board, humano) {
    const perigos = [], chances = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = board.b[sq];
      if (!p || tipo(p) === 'k') continue;
      const dono = corDe(p), atacantes = board.attackersOf(sq, opp(dono));
      if (!atacantes.length) continue;
      const defensores = board.attackersOf(sq, dono);
      const menor = atacantes.slice().sort((a, b) => VALORES[tipo(board.b[a])] - VALORES[tipo(board.b[b])] || a - b)[0];
      if (!defensores.length || VALORES[tipo(board.b[menor])] < VALORES[tipo(p)]) {
        (dono === humano ? perigos : chances).push({ atac: menor, alvo: sq, pt: tipo(p), defendida: defensores.length > 0 });
      }
    }
    return { perigos, chances };
  }

  function linhasAmeacas(board, humano, legenda = true) {
    const { perigos, chances } = calcAmeacas(board, humano);
    const linhas = [['titulo', 'Ameaças na posição atual']];
    if (board.inCheck() && board.turn === humano) linhas.push(['erro', 'Seu rei está em xeque!']);
    for (const a of perigos) {
      const apt = tipo(board.b[a.atac]);
      linhas.push(['erro', '• ' + cap1(det(a.pt)) + ' em ' + sqName(a.alvo) + ' está ameaçad' + ART[a.pt] + ' ' + pelo(apt) + ' em ' + sqName(a.atac) +
        (a.defendida ? '; a troca custaria material.' : ' e sem proteção.')]);
    }
    if (!perigos.length) linhas.push(['otimo', 'Nenhuma peça sua está em perigo imediato.']);
    for (const a of chances) {
      const apt = tipo(board.b[a.atac]);
      linhas.push(['normal', '• Você ameaça ' + det(a.pt) + ' do adversário em ' + sqName(a.alvo) + ' com ' + det(apt) + ' em ' + sqName(a.atac) +
        (a.defendida ? ', que vale mais que o atacante.' : ' (sem proteção).')]);
    }
    if (legenda) linhas.push(['info', 'Vermelho: suas peças em perigo. Roxo: peças do adversário que você ameaça. Não detecta ameaças de mate; use "Melhor jogada" para uma análise completa.']);
    return linhas;
  }

  const api = { VALORES, MATE, motivos, explicaLance, calcAmeacas, linhasAmeacas, fmt, vantagem, classifica };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Explicador = api;
})(typeof self !== 'undefined' ? self : globalThis);
