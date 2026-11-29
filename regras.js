/* Regras do xadrez (sem dependências): lances legais, SAN, FEN, fim de partida. */
(function (root) {
  'use strict';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FILES = 'abcdefgh';
  const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const DG = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const OR = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const sqName = s => FILES[s & 7] + ((s >> 3) + 1);
  const sqIdx = n => (n.charCodeAt(1) - 49) * 8 + (n.charCodeAt(0) - 97);
  const isW = p => p !== '' && p === p.toUpperCase();
  const side = p => (isW(p) ? 'w' : 'b');
  const same = (a, b) => a.from === b.from && a.to === b.to && (a.promotion || null) === (b.promotion || null);

  class Chess {
    constructor(fen) { this.load(fen || START); }

    load(fen) {
      const f = fen.trim().split(/\s+/);
      const rows = f[0].split('/');
      if (rows.length !== 8) throw new Error('FEN inválido');
      this.b = new Array(64).fill('');
      for (let r = 0; r < 8; r++) {
        let file = 0;
        for (const ch of rows[r]) {
          if (ch >= '1' && ch <= '8') file += +ch;
          else this.b[(7 - r) * 8 + file++] = ch;
        }
      }
      this.turn = f[1] || 'w';
      const c = f[2] || '-';
      this.cr = { K: c.includes('K'), Q: c.includes('Q'), k: c.includes('k'), q: c.includes('q') };
      this.ep = f[3] && f[3] !== '-' ? sqIdx(f[3]) : -1;
      this.half = +(f[4] || 0);
      this.full = +(f[5] || 1);
      this.stack = [];
      this._lm = null;
      this.keys = [this._key()];
    }

    // en passant só conta quando existe um peão que possa realmente capturar
    _epOk() {
      if (this.ep < 0) return false;
      const f = this.ep & 7, b = this.b;
      if (this.turn === 'w') return (f > 0 && b[this.ep - 9] === 'P') || (f < 7 && b[this.ep - 7] === 'P');
      return (f > 0 && b[this.ep + 7] === 'p') || (f < 7 && b[this.ep + 9] === 'p');
    }

    _key() {
      const c = (this.cr.K ? 'K' : '') + (this.cr.Q ? 'Q' : '') + (this.cr.k ? 'k' : '') + (this.cr.q ? 'q' : '');
      return this.b.map(x => x || '.').join('') + this.turn + c + (this._epOk() ? this.ep : '-');
    }

    fen() {
      let s = '';
      for (let r = 7; r >= 0; r--) {
        let e = 0;
        for (let f = 0; f < 8; f++) {
          const p = this.b[r * 8 + f];
          if (!p) e++;
          else { if (e) { s += e; e = 0; } s += p; }
        }
        if (e) s += e;
        if (r) s += '/';
      }
      const c = (this.cr.K ? 'K' : '') + (this.cr.Q ? 'Q' : '') + (this.cr.k ? 'k' : '') + (this.cr.q ? 'q' : '');
      return `${s} ${this.turn} ${c || '-'} ${this._epOk() ? sqName(this.ep) : '-'} ${this.half} ${this.full}`;
    }

    attacked(sq, by) {
      const f = sq & 7, r = sq >> 3, b = this.b;
      const pr = by === 'w' ? r - 1 : r + 1;
      if (pr >= 0 && pr < 8) {
        const pc = by === 'w' ? 'P' : 'p';
        if (f > 0 && b[pr * 8 + f - 1] === pc) return true;
        if (f < 7 && b[pr * 8 + f + 1] === pc) return true;
      }
      const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
      for (const [df, dr] of KN) {
        const nf = f + df, nr = r + dr;
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && b[nr * 8 + nf] === N) return true;
      }
      for (const [df, dr] of KG) {
        const nf = f + df, nr = r + dr;
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && b[nr * 8 + nf] === K) return true;
      }
      const B = by === 'w' ? 'B' : 'b', R = by === 'w' ? 'R' : 'r', Q = by === 'w' ? 'Q' : 'q';
      for (const [df, dr] of DG) {
        let nf = f + df, nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const p = b[nr * 8 + nf];
          if (p) { if (p === B || p === Q) return true; break; }
          nf += df; nr += dr;
        }
      }
      for (const [df, dr] of OR) {
        let nf = f + df, nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const p = b[nr * 8 + nf];
          if (p) { if (p === R || p === Q) return true; break; }
          nf += df; nr += dr;
        }
      }
      return false;
    }

    _pseudo() {
      const me = this.turn, opp = me === 'w' ? 'b' : 'w', b = this.b, out = [];
      for (let s = 0; s < 64; s++) {
        const p = b[s];
        if (!p || side(p) !== me) continue;
        const t = p.toLowerCase(), f = s & 7, r = s >> 3;
        if (t === 'p') {
          const dir = me === 'w' ? 1 : -1, nr = r + dir, promo = nr === 7 || nr === 0;
          const add = (to, cap, ep, dbl) => {
            if (promo) for (const pr of 'qrbn') out.push({ from: s, to, piece: p, captured: cap, promotion: pr, ep: false, dbl: false, castle: null });
            else out.push({ from: s, to, piece: p, captured: cap, promotion: null, ep, dbl, castle: null });
          };
          if (!b[nr * 8 + f]) {
            add(nr * 8 + f, '', false, false);
            if (r === (me === 'w' ? 1 : 6) && !b[(r + 2 * dir) * 8 + f]) add((r + 2 * dir) * 8 + f, '', false, true);
          }
          for (const df of [-1, 1]) {
            const nf = f + df;
            if (nf < 0 || nf > 7) continue;
            const to = nr * 8 + nf, q = b[to];
            if (q && side(q) !== me) add(to, q, false, false);
            else if (!q && to === this.ep) add(to, me === 'w' ? 'p' : 'P', true, false);
          }
        } else if (t === 'n' || t === 'k') {
          for (const [df, dr] of (t === 'n' ? KN : KG)) {
            const nf = f + df, nr = r + dr;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            const to = nr * 8 + nf, q = b[to];
            if (!q || side(q) !== me) out.push({ from: s, to, piece: p, captured: q, promotion: null, ep: false, dbl: false, castle: null });
          }
          if (t === 'k') {
            const home = me === 'w' ? 4 : 60, rook = me === 'w' ? 'R' : 'r';
            if (s === home && (this.cr[me === 'w' ? 'K' : 'k'] || this.cr[me === 'w' ? 'Q' : 'q']) && !this.attacked(home, opp)) {
              if (this.cr[me === 'w' ? 'K' : 'k'] && b[home + 3] === rook && !b[home + 1] && !b[home + 2] &&
                  !this.attacked(home + 1, opp) && !this.attacked(home + 2, opp))
                out.push({ from: s, to: home + 2, piece: p, captured: '', promotion: null, ep: false, dbl: false, castle: 'k' });
              if (this.cr[me === 'w' ? 'Q' : 'q'] && b[home - 4] === rook && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
                  !this.attacked(home - 1, opp) && !this.attacked(home - 2, opp))
                out.push({ from: s, to: home - 2, piece: p, captured: '', promotion: null, ep: false, dbl: false, castle: 'q' });
            }
          }
        } else {
          for (const [df, dr] of (t === 'b' ? DG : t === 'r' ? OR : DG.concat(OR))) {
            let nf = f + df, nr = r + dr;
            while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
              const to = nr * 8 + nf, q = b[to];
              if (!q) out.push({ from: s, to, piece: p, captured: '', promotion: null, ep: false, dbl: false, castle: null });
              else { if (side(q) !== me) out.push({ from: s, to, piece: p, captured: q, promotion: null, ep: false, dbl: false, castle: null }); break; }
              nf += df; nr += dr;
            }
          }
        }
      }
      return out;
    }

    _apply(m, withKey) {
      this.stack.push({ b: this.b.slice(), turn: this.turn, cr: { ...this.cr }, ep: this.ep, half: this.half, full: this.full, withKey: !!withKey });
      const b = this.b, me = this.turn, cr = this.cr, t = m.piece.toLowerCase();
      b[m.from] = '';
      if (m.ep) b[m.to + (me === 'w' ? -8 : 8)] = '';
      b[m.to] = m.promotion ? (me === 'w' ? m.promotion.toUpperCase() : m.promotion) : m.piece;
      if (m.castle === 'k') { b[m.from + 3] = ''; b[m.from + 1] = me === 'w' ? 'R' : 'r'; }
      else if (m.castle === 'q') { b[m.from - 4] = ''; b[m.from - 1] = me === 'w' ? 'R' : 'r'; }
      if (t === 'k') { if (me === 'w') { cr.K = false; cr.Q = false; } else { cr.k = false; cr.q = false; } }
      for (const sq of [m.from, m.to]) {
        if (sq === 0) cr.Q = false; else if (sq === 7) cr.K = false;
        else if (sq === 56) cr.q = false; else if (sq === 63) cr.k = false;
      }
      this.ep = m.dbl ? (m.from + m.to) / 2 : -1;
      this.half = (t === 'p' || m.captured) ? 0 : this.half + 1;
      if (me === 'b') this.full++;
      this.turn = me === 'w' ? 'b' : 'w';
      this._lm = null;
      if (withKey) this.keys.push(this._key());
    }

    make(m) { this._apply(m, true); }

    undo() {
      const s = this.stack.pop();
      if (!s) return false;
      this.b = s.b; this.turn = s.turn; this.cr = s.cr; this.ep = s.ep; this.half = s.half; this.full = s.full;
      if (s.withKey) this.keys.pop();
      this._lm = null;
      return true;
    }

    inCheck() {
      const k = this.b.indexOf(this.turn === 'w' ? 'K' : 'k');
      return k >= 0 && this.attacked(k, this.turn === 'w' ? 'b' : 'w');
    }

    legalMoves() {
      if (this._lm) return this._lm;
      const me = this.turn, opp = me === 'w' ? 'b' : 'w', out = [];
      for (const m of this._pseudo()) {
        this._apply(m, false);
        const k = this.b.indexOf(me === 'w' ? 'K' : 'k');
        const bad = k < 0 || this.attacked(k, opp);
        this.undo();
        if (!bad) out.push(m);
      }
      this._lm = out;
      return out;
    }

    movesFrom(sq) { return this.legalMoves().filter(m => m.from === sq); }

    moveFromUci(u) {
      const from = sqIdx(u.slice(0, 2)), to = sqIdx(u.slice(2, 4)), pr = u[4] || null;
      return this.legalMoves().find(m => m.from === from && m.to === to && (m.promotion || null) === pr) || null;
    }

    uci(m) { return sqName(m.from) + sqName(m.to) + (m.promotion || ''); }

    san(m) {
      let s;
      if (m.castle) s = m.castle === 'k' ? 'O-O' : 'O-O-O';
      else {
        const t = m.piece.toUpperCase();
        if (t === 'P') {
          s = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to);
          if (m.promotion) s += '=' + m.promotion.toUpperCase();
        } else {
          s = t;
          const others = this.legalMoves().filter(o => !same(o, m) && o.piece === m.piece && o.to === m.to);
          if (others.length) {
            const sf = others.some(o => (o.from & 7) === (m.from & 7));
            const sr = others.some(o => (o.from >> 3) === (m.from >> 3));
            if (!sf) s += FILES[m.from & 7];
            else if (!sr) s += String((m.from >> 3) + 1);
            else s += sqName(m.from);
          }
          if (m.captured) s += 'x';
          s += sqName(m.to);
        }
      }
      this._apply(m, false);
      const chk = this.inCheck(), has = this.legalMoves().length > 0;
      this.undo();
      return chk ? s + (has ? '+' : '#') : s;
    }

    insufficient() {
      const pcs = [];
      for (let s = 0; s < 64; s++) {
        const p = this.b[s];
        if (p && p.toLowerCase() !== 'k') pcs.push({ t: p.toLowerCase(), sq: s });
      }
      if (!pcs.length) return true;
      if (pcs.every(x => x.t === 'n' || x.t === 'b')) {
        if (pcs.length === 1) return true;
        if (pcs.every(x => x.t === 'b')) {
          const col = x => ((x.sq >> 3) + (x.sq & 7)) & 1;
          return pcs.every(x => col(x) === col(pcs[0]));
        }
      }
      return false;
    }

    // fim de jogo: {over, kind, winner}
    status() {
      if (!this.legalMoves().length) {
        return this.inCheck() ? { over: true, kind: 'mate', winner: this.turn === 'w' ? 'b' : 'w' }
          : { over: true, kind: 'stalemate', winner: null };
      }
      if (this.insufficient()) return { over: true, kind: 'material', winner: null };
      if (this.half >= 100) return { over: true, kind: 'cinquenta', winner: null };
      const k = this.keys[this.keys.length - 1];
      if (this.keys.filter(x => x === k).length >= 3) return { over: true, kind: 'repeticao', winner: null };
      return { over: false };
    }

    clone() {
      const g = Object.create(Chess.prototype);
      g.b = this.b.slice(); g.turn = this.turn; g.cr = { ...this.cr }; g.ep = this.ep;
      g.half = this.half; g.full = this.full; g.stack = []; g._lm = null; g.keys = this.keys.slice();
      return g;
    }

    isCheckmate() { return this.inCheck() && this.legalMoves().length === 0; }

    hasCastlingRights(color) { return color === 'w' ? (this.cr.K || this.cr.Q) : (this.cr.k || this.cr.q); }

    // casas das peças de 'by' que atacam 'sq' (sem considerar cravadas)
    attackersOf(sq, by) {
      const f = sq & 7, r = sq >> 3, b = this.b, out = [];
      const pr = by === 'w' ? r - 1 : r + 1, pc = by === 'w' ? 'P' : 'p';
      if (pr >= 0 && pr < 8) {
        if (f > 0 && b[pr * 8 + f - 1] === pc) out.push(pr * 8 + f - 1);
        if (f < 7 && b[pr * 8 + f + 1] === pc) out.push(pr * 8 + f + 1);
      }
      const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
      for (const [list, piece] of [[KN, N], [KG, K]]) {
        for (const [df, dr] of list) {
          const nf = f + df, nr = r + dr;
          if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8 && b[nr * 8 + nf] === piece) out.push(nr * 8 + nf);
        }
      }
      const B = by === 'w' ? 'B' : 'b', R = by === 'w' ? 'R' : 'r', Q = by === 'w' ? 'Q' : 'q';
      for (const [dirs, one] of [[DG, B], [OR, R]]) {
        for (const [df, dr] of dirs) {
          let nf = f + df, nr = r + dr;
          while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            const p = b[nr * 8 + nf];
            if (p) { if (p === one || p === Q) out.push(nr * 8 + nf); break; }
            nf += df; nr += dr;
          }
        }
      }
      return out;
    }

    // casas atacadas pela peça que está em 'sq' (inclui a primeira peça encontrada, de qualquer cor)
    attacksFrom(sq) {
      const p = this.b[sq];
      if (!p) return [];
      const t = p.toLowerCase(), f = sq & 7, r = sq >> 3, b = this.b, out = [];
      if (t === 'p') {
        const nr = r + (isW(p) ? 1 : -1);
        if (nr >= 0 && nr < 8) for (const df of [-1, 1]) if (f + df >= 0 && f + df < 8) out.push(nr * 8 + f + df);
      } else if (t === 'n' || t === 'k') {
        for (const [df, dr] of (t === 'n' ? KN : KG)) {
          const nf = f + df, nr = r + dr;
          if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) out.push(nr * 8 + nf);
        }
      } else {
        for (const [df, dr] of (t === 'b' ? DG : t === 'r' ? OR : DG.concat(OR))) {
          let nf = f + df, nr = r + dr;
          while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            out.push(nr * 8 + nf);
            if (b[nr * 8 + nf]) break;
            nf += df; nr += dr;
          }
        }
      }
      return out;
    }

    perft(d) {
      if (d === 0) return 1;
      const lm = this.legalMoves();
      if (d === 1) return lm.length;
      let n = 0;
      for (const m of lm) { this._apply(m, false); n += this.perft(d - 1); this.undo(); }
      return n;
    }
  }

  // primeira promoção de uma linha (lista de lances UCI): {index, san, color} ou null
  function firstPromotion(fen, pv) {
    const g = new Chess(fen);
    for (let i = 0; i < pv.length; i++) {
      const m = g.moveFromUci(pv[i]);
      if (!m) return null;
      if (m.promotion) return { index: i, san: g.san(m), color: g.turn };
      g.make(m);
    }
    return null;
  }

  // linha UCI -> texto em SAN numerado; vai até a promoção, se ela vier depois do limite
  function pvToSan(fen, pv, maxPlies) {
    const promo = firstPromotion(fen, pv);
    const limit = promo ? Math.max(maxPlies, promo.index + 1) : maxPlies;
    const g = new Chess(fen), out = [];
    for (let i = 0; i < pv.length && i < limit; i++) {
      const m = g.moveFromUci(pv[i]);
      if (!m) break;
      let txt = g.san(m);
      if (g.turn === 'w') txt = g.full + '. ' + txt;
      else if (i === 0) txt = g.full + '... ' + txt;
      out.push(txt);
      g.make(m);
    }
    return out.join(' ');
  }

  const api = { Chess, START, sqName, sqIdx, firstPromotion, pvToSan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Regras = api;
})(typeof self !== 'undefined' ? self : this);
