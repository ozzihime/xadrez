/* Controle do Stockfish (Web Worker) pelo protocolo UCI. */
(function (root) {
  'use strict';

  function parseInfo(line) {
    const t = line.split(' '), o = { multipv: 1 };
    for (let i = 1; i < t.length; i++) {
      if (t[i] === 'depth') o.depth = +t[++i];
      else if (t[i] === 'multipv') o.multipv = +t[++i];
      else if (t[i] === 'score') {
        o.score = { type: t[++i], value: +t[++i] };
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') o.bound = t[++i];
      } else if (t[i] === 'pv') { o.pv = t.slice(i + 1); break; }
    }
    return o;
  }

  // nota numérica (em centipeões) para ordenar/comparar; mate vale muito
  function scoreCp(s) {
    if (s.type === 'mate') return (s.value > 0 ? 1 : -1) * (100000 - Math.abs(s.value));
    return s.value;
  }

  class Motor {
    constructor(url) {
      this.url = url;
      this.options = {};
      this.listeners = [];
      this.log = []; // linhas 'info string' e avisos do motor (diagnóstico)
      this.job = null;
      this.last = Promise.resolve();
    }

    send(cmd) { this.w.postMessage(cmd); }

    waitFor(prefix, ms) {
      return new Promise((resolve, reject) => {
        const l = { prefix, resolve };
        this.listeners.push(l);
        setTimeout(() => {
          const i = this.listeners.indexOf(l);
          if (i >= 0) { this.listeners.splice(i, 1); reject(new Error('O motor não respondeu (' + prefix + ').')); }
        }, ms);
      });
    }

    start() {
      return new Promise((resolve, reject) => {
        try { this.w = new Worker(this.url); } catch (e) { reject(e); return; }
        this.w.onerror = e => reject(new Error('Não foi possível carregar o motor: ' + (e.message || this.url)));
        this.w.onmessage = e => this._line(typeof e.data === 'string' ? e.data : String(e.data));
        const uciok = this.waitFor('uciok', 30000);
        this.send('uci');
        uciok.then(() => this.sync()).then(resolve, reject);
      });
    }

    sync() {
      const p = this.waitFor('readyok', 30000);
      this.send('isready');
      return p;
    }

    _line(line) {
      line = line.trim();
      if (line.startsWith('info string') || /no such option/i.test(line)) {
        if (!this.log.includes(line)) this.log.push(line); // sem repetir a mesma mensagem
        if (this.log.length > 30) this.log.shift();
      }
      if (line.startsWith('option name')) {
        const m = line.match(/^option name (.+?) type (\w+)(.*)$/);
        if (m) {
          const o = { type: m[2] };
          const mn = m[3].match(/min (-?\d+)/), mx = m[3].match(/max (-?\d+)/);
          if (mn) o.min = +mn[1];
          if (mx) o.max = +mx[1];
          this.options[m[1]] = o;
        }
      }
      for (let i = this.listeners.length - 1; i >= 0; i--) {
        if (line.startsWith(this.listeners[i].prefix)) {
          const l = this.listeners.splice(i, 1)[0];
          l.resolve(line);
        }
      }
      const job = this.job;
      if (!job) return;
      if (line.startsWith('info') && line.includes(' pv ')) {
        const o = parseInfo(line);
        if (o.score && o.pv && o.depth && !o.bound) {
          (job.byDepth[o.depth] = job.byDepth[o.depth] || {})[o.multipv] = o;
        }
      } else if (line.startsWith('bestmove')) {
        job.finish(line.split(' ')[1]);
      }
    }

    get skillMax() { const o = this.options['Skill Level']; return o && o.max != null ? o.max : 20; }

    newGame() { this.send('ucinewgame'); return this.sync(); }

    // busca com tempo fixo; devolve {best, infos, cancelled}
    async search(fen, { movetime = 1000, multipv = 1, skill = null, elo = null } = {}) {
      const prev = this.last;
      let done;
      this.last = new Promise(r => { done = r; });
      await prev;
      const job = { byDepth: {}, cancelled: false };
      this.job = job;
      return new Promise(resolve => {
        job.finish = best => {
          this.job = null;
          done();
          resolve({ best, infos: this._pick(job, multipv), cancelled: job.cancelled });
        };
        if (skill != null && this.options['Skill Level']) {
          this.send('setoption name Skill Level value ' + Math.max(0, Math.min(skill, this.skillMax)));
        }
        // modo Elo (opcional): o próprio motor limita a força; senão, limite desligado
        const le = this.options['UCI_LimitStrength'], ue = this.options['UCI_Elo'];
        if (le) this.send('setoption name UCI_LimitStrength value ' + (elo != null && ue ? 'true' : 'false'));
        if (elo != null && ue) {
          this.send('setoption name UCI_Elo value ' + Math.max(ue.min, Math.min(ue.max, Math.round(elo))));
        }
        if (this.options['MultiPV']) this.send('setoption name MultiPV value ' + multipv);
        this.send('position fen ' + fen);
        this.send('go movetime ' + movetime);
      });
    }

    cancel() {
      if (this.job) { this.job.cancelled = true; this.send('stop'); }
    }

    // usa só a maior profundidade em que todas as linhas terminaram (evita linhas pela metade)
    _pick(job, n) {
      const depths = Object.keys(job.byDepth).map(Number).sort((a, b) => b - a);
      if (!depths.length) return [];
      let lines = job.byDepth[depths[0]];
      for (const d of depths) {
        if (Object.keys(job.byDepth[d]).length >= n) { lines = job.byDepth[d]; break; }
      }
      return Object.keys(lines).map(Number).sort((a, b) => a - b).map(k => lines[k]).slice(0, n);
    }
  }

  // ---- força de jogo controlada pelo app (não depende da opção "Skill Level" do motor) ----
  // nível 0..20 -> quantas linhas pedir, quanto tempo pensar e quão "solto" escolher entre elas
  function planoNivel(level, movetime) {
    if (level >= 20) return { lines: 1, movetime, T: 0 };
    const lines = Math.min(10, 3 + Math.round((19 - level) * 0.4));
    return { lines, movetime: Math.min(movetime, 100 + level * 60), T: (20 - level) * (20 - level) * 1.0 + 3 };
  }

  // escolhe uma das linhas do motor com probabilidade maior para as melhores; devolve {uci, idx, n, loss}
  function escolherLance(infos, plan, rnd) {
    const ls = infos.filter(x => x.pv && x.pv.length).sort((a, b) => scoreCp(b.score) - scoreCp(a.score));
    if (!ls.length) return null;
    if (!plan.T || ls.length === 1) return { uci: ls[0].pv[0], idx: 0, n: ls.length, loss: 0 };
    const best = scoreCp(ls[0].score);
    const w = ls.map(x => Math.exp(-Math.min(best - scoreCp(x.score), 1500) / plan.T));
    let r = (rnd || Math.random)() * w.reduce((a, b) => a + b, 0), i = 0;
    while (i < w.length - 1 && r >= w[i]) { r -= w[i]; i++; }
    return { uci: ls[i].pv[0], idx: i, n: ls.length, loss: best - scoreCp(ls[i].score) };
  }

  root.Motor = Motor;
  root.scoreCp = scoreCp;
  root.planoNivel = planoNivel;
  root.escolherLance = escolherLance;
  if (typeof module !== 'undefined' && module.exports) module.exports = { planoNivel, escolherLance, scoreCp };
})(typeof self !== 'undefined' ? self : globalThis);
