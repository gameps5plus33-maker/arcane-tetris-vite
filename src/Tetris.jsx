import React, { useEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle } from "react";

// Single-file Arcane Tetris: playable grid, ghost, hard/soft drop, rotate, line clear,
// neon particles + trail + smoke, audio with simple reverb, theme switcher (Jinx/Piltover).
// No external CSS required (uses inline styles and Tailwind from index.html).

// --- Constants
const COLS = 10;
const ROWS = 20;
const INITIAL_SPEED = 800; // ms per drop at level 1
const SPEED_STEP = 70;     // faster per level
const MIN_SPEED = 90;

// Themes
const THEMES = {
  jinx: {
    name: "Jinx",
    bgGrad: "from-[#0b0f1a] via-[#111730] to-[#0b0f1a]",
    hud: "bg-[#0f1530]/70",
    cellGlow: "0 0 14px rgba(143,97,255,0.35), inset 0 0 8px rgba(255,255,255,0.08)",
    ghostGlowClass: "shadow-[0_0_8px_rgba(112,200,255,0.25)]",
    accentBtn: "bg-fuchsia-600/90 hover:bg-fuchsia-500",
    ring: "ring-fuchsia-500/30",
    particleHueBase: 200,
    particleHueRange: 160,
    lineHueBase: 260,
    lineHueRange: 40,
    smokeColor: "rgba(76, 29, 149, 0.18)", // violet
  },
  piltover: {
    name: "Piltover",
    bgGrad: "from-[#0e1220] via-[#0b1730] to-[#0e1220]",
    hud: "bg-[#0b1330]/70",
    cellGlow: "0 0 16px rgba(218,165,32,0.28), inset 0 0 8px rgba(255,255,255,0.06)",
    ghostGlowClass: "shadow-[0_0_8px_rgba(180,180,255,0.22)]",
    accentBtn: "bg-amber-500/90 hover:bg-amber-400",
    ring: "ring-amber-500/30",
    particleHueBase: 40,
    particleHueRange: 30,
    lineHueBase: 48,
    lineHueRange: 20,
    smokeColor: "rgba(217, 119, 6, 0.12)", // amber
  },
};

// Tetrominoes
const TETROMINOES = [
  { name: "I", color: "bg-cyan-400",   matrix: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]] },
  { name: "J", color: "bg-blue-500",   matrix: [[1,0,0],[1,1,1],[0,0,0]] },
  { name: "L", color: "bg-orange-400", matrix: [[0,0,1],[1,1,1],[0,0,0]] },
  { name: "O", color: "bg-yellow-300", matrix: [[1,1],[1,1]] },
  { name: "S", color: "bg-green-500",  matrix: [[0,1,1],[1,1,0],[0,0,0]] },
  { name: "T", color: "bg-purple-500", matrix: [[0,1,0],[1,1,1],[0,0,0]] },
  { name: "Z", color: "bg-rose-500",   matrix: [[1,1,0],[0,1,1],[0,0,0]] },
];

function createEmptyBoard() { return Array.from({ length: ROWS }, () => Array(COLS).fill(0)); }
function rotateMatrix(matrix) {
  const N = matrix.length; const result = Array.from({ length: N }, () => Array(N).fill(0));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) result[x][N - 1 - y] = matrix[y][x];
  return result;
}
function randomPiece() {
  const base = TETROMINOES[Math.floor(Math.random() * TETROMINOES.length)];
  const size = base.matrix.length; const matrix = base.matrix.map((r) => r.slice());
  return { name: base.name, color: base.color, matrix, x: Math.floor((COLS - size) / 2), y: -getTopOffset(matrix) };
}
function getTopOffset(matrix) { for (let y = 0; y < matrix.length; y++) { if (matrix[y].some((v) => v)) return y; } return 0; }
function hasCollision(board, piece, offX = 0, offY = 0, mat = piece.matrix) {
  for (let y = 0; y < mat.length; y++) for (let x = 0; x < mat[y].length; x++) {
    if (!mat[y][x]) continue;
    const newX = piece.x + x + offX; const newY = piece.y + y + offY;
    if (newX < 0 || newX >= COLS || newY >= ROWS) return true;
    if (newY >= 0 && board[newY][newX]) return true;
  }
  return false;
}
function mergePiece(board, piece) {
  const newBoard = board.map((row) => row.slice());
  for (let y = 0; y < piece.matrix.length; y++) for (let x = 0; x < piece.matrix[y].length; x++) {
    if (piece.matrix[y][x]) { const bx = piece.x + x; const by = piece.y + y; if (by >= 0 && by < ROWS && bx >= 0 && bx < COLS) newBoard[by][bx] = piece.color; }
  }
  return newBoard;
}
function clearLines(board) {
  const newBoard = []; let cleared = 0; const clearedRows = [];
  for (let y = 0; y < ROWS; y++) {
    if (board[y].every((cell) => cell)) { cleared++; clearedRows.push(y); }
    else { newBoard.push(board[y]); }
  }
  while (newBoard.length < ROWS) newBoard.unshift(Array(COLS).fill(0));
  return { board: newBoard, cleared, clearedRows };
}
function getDropSpeed(level) { const speed = INITIAL_SPEED - (level - 1) * SPEED_STEP; return Math.max(MIN_SPEED, speed); }
function useInterval(callback, delay, active = true) {
  const savedRef = useRef(callback);
  useEffect(() => { savedRef.current = callback; }, [callback]);
  useEffect(() => { if (!active || delay == null) return; const id = setInterval(() => savedRef.current(), delay); return () => clearInterval(id); }, [delay, active]);
}

// --- Audio FX (WebAudio + simple reverb)
class AudioFX {
  constructor(){ this.ctx=null; this.convolver=null; this.enabled=true; this.lastMove=0; }
  ensure(){
    if (this.ctx) return;
    const a = new (window.AudioContext || window.webkitAudioContext)();
    const conv = a.createConvolver();
    const len = a.sampleRate * 1.5; const ir = a.createBuffer(2, len, a.sampleRate);
    for (let ch=0; ch<2; ch++){ const d=ir.getChannelData(ch); for (let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,3); }
    conv.buffer = ir; this.ctx=a; this.convolver=conv; conv.connect(a.destination);
  }
  tone(freq=440, time=0.08, gain=0.06){
    if(!this.enabled) return; this.ensure(); const a=this.ctx; const o=a.createOscillator(); const g=a.createGain();
    o.type="square"; o.frequency.value=freq; o.connect(g); g.connect(this.convolver);
    const t=a.currentTime; g.gain.setValueAtTime(gain,t); g.gain.exponentialRampToValueAtTime(0.0001,t+time); o.start(t); o.stop(t+time);
  }
  thump(freq=120, time=0.12){
    if(!this.enabled) return; this.ensure(); const a=this.ctx; const o=a.createOscillator(); const g=a.createGain();
    o.type="sine"; o.frequency.setValueAtTime(freq,a.currentTime); o.connect(g); g.connect(this.convolver);
    const t=a.currentTime; g.gain.setValueAtTime(0.12,t); g.gain.exponentialRampToValueAtTime(0.0001,t+time); o.frequency.exponentialRampToValueAtTime(freq*0.5,t+time);
    o.start(t); o.stop(t+time);
  }
  noiseBurst(time=0.2, gain=0.08){
    if(!this.enabled) return; this.ensure(); const a=this.ctx; const buf=a.createBuffer(1,a.sampleRate*time,a.sampleRate);
    const data=buf.getChannelData(0); for(let i=0;i<data.length;i++) data[i]=Math.random()*2-1;
    const src=a.createBufferSource(); src.buffer=buf; const g=a.createGain(); g.gain.value=gain; src.connect(g); g.connect(this.convolver); src.start();
  }
  play(type){
    const now=performance.now();
    switch(type){
      case "move": if(now-this.lastMove>40){ this.tone(720,0.03,0.03); this.lastMove=now; } break;
      case "rotate": this.tone(980,0.06,0.05); break;
      case "drop": this.tone(200,0.05,0.06); break;
      case "land": this.thump(140,0.12); break;
      case "line": this.noiseBurst(0.15,0.09); break;
    }
  }
}

// --- FX LAYER (Canvas)
const EffectsLayer = forwardRef(function EffectsLayer({ cols, rows, theme }, ref) {
  const canvasRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const particlesRef = useRef([]);   // {x,y,vx,vy,life,maxLife,size,hue}
  const shockwavesRef = useRef([]);  // {x,y,r,vr,alpha}
  const smokeRef = useRef([]);       // ambient drifting blobs

  useEffect(() => {
    const el = canvasRef.current; if (!el || !el.parentElement) return;
    const obs = new ResizeObserver(() => {
      const rect = el.parentElement.getBoundingClientRect(); const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      el.width = Math.floor(rect.width * dpr); el.height = Math.floor(rect.height * dpr);
      el.style.width = rect.width + "px"; el.style.height = rect.height + "px";
      sizeRef.current = { w: el.width, h: el.height };
    });
    obs.observe(el.parentElement); return () => obs.disconnect();
  }, []);

  const cellPx = () => { const { w, h } = sizeRef.current; return { cw: w / cols, ch: h / rows }; };
  const toPx = (c, r) => { const { cw, ch } = cellPx(); return { x: c * cw + cw / 2, y: r * ch + ch / 2 }; };

  // init smoke on theme change
  useEffect(() => {
    const { w, h } = sizeRef.current; const count = 12; const arr = [];
    for (let i = 0; i < count; i++)
      arr.push({ x: Math.random()*w, y: Math.random()*h, r: 60+Math.random()*120, vx:(Math.random()-0.5)*0.2, vy:(Math.random()-0.5)*0.15, a:0.08+Math.random()*0.06 });
    smokeRef.current = arr;
  }, [theme]);

  useImperativeHandle(ref, () => ({
    impact(col, row) {
      const { x, y } = toPx(col, row);
      shockwavesRef.current.push({ x, y, r: 0, vr: 9, alpha: 0.7 });
      for (let i = 0; i < 50; i++) {
        const a = Math.random() * Math.PI * 2; const s = 2 + Math.random() * 4;
        particlesRef.current.push({ x, y, vx: Math.cos(a)*s, vy: Math.sin(a)*s, life: 0, maxLife: 30+Math.random()*20, size:1+Math.random()*2, hue: theme.particleHueBase + Math.random()*theme.particleHueRange });
      }
    },
    lineClear(rowsIdx) {
      const { cw } = cellPx();
      rowsIdx.forEach((r) => {
        const y = toPx(0, r).y;
        for (let x = 0; x < cols; x++) {
          const px = x * cw + cw / 2;
          for (let i = 0; i < 6; i++) {
            const vx=(Math.random()-0.5)*6, vy=(Math.random()-0.5)*4;
            particlesRef.current.push({ x: px, y, vx, vy, life: 0, maxLife: 25+Math.random()*25, size: 1+Math.random()*2, hue: theme.lineHueBase + Math.random()*theme.lineHueRange });
          }
        }
      });
    },
    trail(cells){ // cells: [{c,r}]
      cells.forEach(({ c, r }) => {
        const { x, y } = toPx(c, r);
        const s = 0.8 + Math.random() * 1.6;
        particlesRef.current.push({ x, y, vx:(Math.random()-0.5)*0.6, vy:(Math.random()-0.5)*0.6, life:0, maxLife:18+Math.random()*10, size:s, hue: theme.particleHueBase + Math.random()*theme.particleHueRange });
      });
    }
  }));

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d"); if (!ctx) return;
    const loop = () => {
      const { w, h } = sizeRef.current; ctx.clearRect(0, 0, w, h);

      // Ambient smoke
      ctx.globalCompositeOperation = "source-over";
      const smoke = smokeRef.current;
      for (let i = 0; i < smoke.length; i++) {
        const s = smoke[i]; s.x += s.vx; s.y += s.vy;
        if (s.x < -s.r) s.x = w + s.r; if (s.x > w + s.r) s.x = -s.r;
        if (s.y < -s.r) s.y = h + s.r; if (s.y > h + s.r) s.y = -s.r;
        const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
        grad.addColorStop(0, theme.smokeColor); grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
      }

      // Additive neon particles
      ctx.globalCompositeOperation = "lighter";
      const p = particlesRef.current;
      for (let i = p.length - 1; i >= 0; i--) {
        const it = p[i]; it.life++; it.x += it.vx; it.y += it.vy; it.vx *= 0.985; it.vy *= 0.985;
        const t = it.life / it.maxLife; const alpha = Math.max(0, 1 - t);
        if (it.life >= it.maxLife) { p.splice(i, 1); continue; }
        const grd = ctx.createRadialGradient(it.x, it.y, 0, it.x, it.y, 10 + it.size * 2);
        grd.addColorStop(0, `hsla(${it.hue}, 90%, 70%, ${0.8 * alpha})`);
        grd.addColorStop(1, `hsla(${it.hue}, 90%, 50%, 0)`);
        ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(it.x, it.y, 10 + it.size * 2, 0, Math.PI * 2); ctx.fill();
      }

      // Shockwaves
      const sw = shockwavesRef.current; ctx.strokeStyle = "rgba(146,120,255,0.6)";
      for (let i = sw.length - 1; i >= 0; i--) {
        const s = sw[i]; s.r += s.vr; s.alpha *= 0.92; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.stroke(); if (s.alpha < 0.05) sw.splice(i, 1);
      }

      requestAnimationFrame(loop);
    };
    const id = requestAnimationFrame(loop); return () => cancelAnimationFrame(id);
  }, [theme]);

  return (
    <>
      {/* Scanlines overlay */}
      <div className="pointer-events-none absolute inset-0 rounded-xl mix-blend-soft-light opacity-[0.07]" style={{ backgroundImage: "repeating-linear-gradient( to bottom, rgba(255,255,255,0.5) 0px, rgba(255,255,255,0.5) 1px, transparent 2px, transparent 4px)" }} />
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 rounded-xl" />
    </>
  );
});

// --- MAIN GAME
export default function Tetris() {
  const [board, setBoard] = useState(createEmptyBoard());
  const [current, setCurrent] = useState(randomPiece());
  const [next, setNext] = useState(randomPiece());
  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [level, setLevel] = useState(1);
  const [paused, setPaused] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [themeKey, setThemeKey] = useState("jinx");

  const theme = THEMES[themeKey];
  const containerRef = useRef(null);
  const fxRef = useRef(null);
  const audioRef = useRef(new AudioFX());

  const ghostY = useMemo(() => { let gy = 0; while (!hasCollision(board, current, 0, gy + 1)) gy++; return current.y + gy; }, [board, current]);

  // trail generator
  useEffect(() => {
    const cells = [];
    for (let y = 0; y < current.matrix.length; y++) for (let x = 0; x < current.matrix[y].length; x++) {
      if (!current.matrix[y][x]) continue; const cx = current.x + x; const cy = current.y + y; if (cy >= 0 && cy < ROWS && cx >= 0 && cx < COLS) cells.push({ c: cx, r: cy });
    }
    fxRef.current?.trail(cells);
  }, [current.x, current.y, current.matrix]);

  const triggerImpact = (piece) => {
    const h = piece.matrix.length; const w = piece.matrix[0].length; const bottomRow = piece.y + h - 1; const centerCol = piece.x + Math.floor(w / 2);
    fxRef.current?.impact(centerCol, bottomRow);
    audioRef.current.play("land");
  };

  const placePiece = () => {
    const merged = mergePiece(board, current);
    const { board: clearedBoard, cleared, clearedRows } = clearLines(merged);

    if (cleared > 0) {
      fxRef.current?.lineClear(clearedRows);
      audioRef.current.play("line");
      const lineScores = [0, 100, 300, 500, 800];
      setScore((s) => s + (lineScores[cleared] || 1200) * level);
      setLines((l) => { const total = l + cleared; const newLevel = 1 + Math.floor(total / 10); setLevel(newLevel); return total; });
    }

    const nextPiece = next; nextPiece.x = Math.floor((COLS - nextPiece.matrix.length) / 2); nextPiece.y = -getTopOffset(nextPiece.matrix);
    setBoard(clearedBoard); setCurrent(nextPiece); setNext(randomPiece());

    triggerImpact(current);

    if (hasCollision(clearedBoard, nextPiece)) setGameOver(true);
  };

  const hardDrop = () => {
    if (gameOver || paused) return;
    let dy = 0; while (!hasCollision(board, current, 0, dy + 1)) dy++;
    setCurrent((p) => ({ ...p, y: p.y + dy })); placePiece(); setScore((s) => s + 2 * dy); audioRef.current.play("drop");
  };

  const tryMove = (dx, dy) => {
    if (gameOver || paused) return false;
    if (!hasCollision(board, current, dx, dy)) { setCurrent((p) => ({ ...p, x: p.x + dx, y: p.y + dy })); if (dx !== 0) audioRef.current.play("move"); return true; }
    return false;
  };

  const tryRotate = () => {
    if (gameOver || paused) return;
    const rotated = rotateMatrix(current.matrix);
    const kicks = [0, -1, 1, -2, 2];
    for (const k of kicks) {
      if (!hasCollision(board, current, k, 0, rotated)) {
        setCurrent((p) => ({ ...p, matrix: rotated, x: p.x + k })); audioRef.current.play("rotate"); return;
      }
    }
  };

  // Gravity
  useInterval(() => { if (!tryMove(0, 1)) placePiece(); }, getDropSpeed(level), !paused && !gameOver);

  // Keyboard controls
  useEffect(() => {
    const onKey = (e) => {
      if (e.target && containerRef.current && !containerRef.current.contains(e.target)) return;
      switch (e.key) {
        case "ArrowLeft": e.preventDefault(); tryMove(-1, 0); break;
        case "ArrowRight": e.preventDefault(); tryMove(1, 0); break;
        case "ArrowDown": e.preventDefault(); if (!tryMove(0, 1)) placePiece(); break;
        case "ArrowUp": e.preventDefault(); tryRotate(); break;
        case " ": e.preventDefault(); hardDrop(); break;
        case "p": case "P": setPaused((v) => !v); break;
        case "r": case "R": restart(); break;
      }
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, current, paused, gameOver]);

  const restart = () => { setBoard(createEmptyBoard()); setCurrent(randomPiece()); setNext(randomPiece()); setScore(0); setLines(0); setLevel(1); setPaused(false); setGameOver(false); };

  const renderedBoard = useMemo(() => {
    const temp = board.map((row) => row.slice());
    // ghost
    for (let y = 0; y < current.matrix.length; y++) {
      for (let x = 0; x < current.matrix[y].length; x++) {
        if (!current.matrix[y][x]) continue; const gx = current.x + x; const gy = ghostY + y;
        if (gy >= 0 && gy < ROWS && gx >= 0 && gx < COLS) { if (!temp[gy][gx]) temp[gy][gx] = "ghost"; }
      }
    }
    // current piece
    for (let y = 0; y < current.matrix.length; y++) {
      for (let x = 0; x < current.matrix[y].length; x++) {
        if (!current.matrix[y][x]) continue; const bx = current.x + x; const by = current.y + y;
        if (by >= 0 && by < ROWS && bx >= 0 && bx < COLS) { temp[by][bx] = current.color; }
      }
    }
    return temp;
  }, [board, current, ghostY]);

  return (
    <div className={`w-full min-h-[100vh] text-slate-100 flex items-center justify-center p-4 bg-gradient-to-br ${theme.bgGrad}`}
         ref={containerRef} tabIndex={0}>
      <div className="grid md:grid-cols-[minmax(0,1fr)_320px] gap-4 w-full max-w-5xl">
        {/* Playfield */}
        <div className="flex flex-col items-center">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-3 flex items-center gap-3">
            Tetris <span className="text-indigo-400">// Arcane FX</span>
            <div className="ml-2 flex items-center gap-1 text-xs">
              <button onClick={() => setThemeKey("jinx")} className={`px-2 py-1 rounded-lg ${themeKey==='jinx'? 'bg-fuchsia-600 text-white' : 'bg-slate-800/60'}`}>Jinx</button>
              <button onClick={() => setThemeKey("piltover")} className={`px-2 py-1 rounded-lg ${themeKey==='piltover'? 'bg-amber-500 text-slate-900' : 'bg-slate-800/60'}`}>Piltover</button>
            </div>
          </h1>

          <div className={`relative rounded-2xl p-2 bg-slate-900/40 ring-1 ${theme.ring} shadow-[0_0_40px_rgba(99,102,241,0.18)]`}
               style={{ width: "min(90vw, 520px)" }}>
            {/* neon inner glow */}
            <div className="pointer-events-none absolute -inset-1 rounded-3xl blur-2xl opacity-40 bg-gradient-to-r from-indigo-500/30 via-fuchsia-500/20 to-cyan-400/30" />

            {/* GRID */}
            <div className="relative">
              <div className="grid gap-[2px] bg-slate-800/70 p-[2px] rounded-xl"
                   style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`, aspectRatio: `${COLS}/${ROWS}` }}>
                {renderedBoard.map((row, y) =>
                  row.map((cell, x) => (
                    <div key={`${y}-${x}`}
                      className={
                        "rounded-[6px] border border-slate-900/60 transition-transform duration-75 " +
                        (cell === 0
                          ? "bg-[#0a0f22]"
                          : cell === "ghost"
                          ? `bg-sky-300/10 ${THEMES[themeKey].ghostGlowClass}`
                          : `${cell}`)
                      }
                      style={{ boxShadow: cell && cell !== "ghost" ? theme.cellGlow : undefined }}
                    />
                  ))
                )}
              </div>

              {/* FX overlay (canvas + scanlines) */}
              <div className="absolute inset-0 rounded-xl pointer-events-none">
                <EffectsLayer ref={fxRef} cols={COLS} rows={ROWS} theme={theme} />
              </div>

              {/* overlays */}
              {(paused || gameOver) && (
                <div className="absolute inset-0 bg-slate-900/70 backdrop-blur-sm rounded-xl flex items-center justify-center">
                  <div className="text-center space-y-3">
                    <div className="text-3xl font-bold drop-shadow">{gameOver ? "Game Over" : "Paused"}</div>
                    <div className="text-sm text-slate-300">Press R to restart, P to resume</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Mobile controls */}
          <div className="mt-4 grid grid-cols-5 gap-2 w-full max-w-md">
            <button className="col-span-1 px-3 py-2 rounded-xl bg-slate-800/70 hover:bg-slate-700/80 ring-1 ring-indigo-500/20" onClick={() => tryMove(-1,0)}>←</button>
            <button className="col-span-1 px-3 py-2 rounded-xl bg-slate-800/70 hover:bg-slate-700/80 ring-1 ring-indigo-500/20" onClick={() => tryRotate()}>⟳</button>
            <button className="col-span-1 px-3 py-2 rounded-xl bg-slate-800/70 hover:bg-slate-700/80 ring-1 ring-indigo-500/20" onClick={() => tryMove(1,0)}>→</button>
            <button className="col-span-1 px-3 py-2 rounded-xl bg-slate-800/70 hover:bg-slate-700/80 ring-1 ring-indigo-500/20" onClick={() => { if (!tryMove(0,1)) placePiece(); }}>↓</button>
            <button className={`col-span-1 px-3 py-2 rounded-xl ${theme.accentBtn}`} onClick={hardDrop}>Drop</button>
          </div>
          <div className="sr-only">Use arrow keys to play. Space for hard drop.</div>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          <div className={`rounded-2xl ${theme.hud} p-4 shadow-xl ring-1 ${theme.ring}`}>
            <div className="text-lg font-semibold mb-3">Stats</div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-slate-900/60 rounded-xl p-3 ring-1 ring-indigo-500/10"><div className="text-xs text-slate-400">Score</div><div className="text-xl font-bold">{score}</div></div>
              <div className="bg-slate-900/60 rounded-xl p-3 ring-1 ring-indigo-500/10"><div className="text-xs text-slate-400">Lines</div><div className="text-xl font-bold">{lines}</div></div>
              <div className="bg-slate-900/60 rounded-xl p-3 ring-1 ring-indigo-500/10"><div className="text-xs text-slate-400">Level</div><div className="text-xl font-bold">{level}</div></div>
            </div>
          </div>

          <div className={`rounded-2xl ${theme.hud} p-4 shadow-xl ring-1 ${theme.ring}`}>
            <div className="text-lg font-semibold mb-3">Next</div>
            <div className="grid gap-[2px] bg-slate-800/70 p-[2px] rounded-xl" style={{ gridTemplateColumns: `repeat(4, minmax(0, 1fr))`, aspectRatio: `1/1` }}>
              {(() => {
                const preview = Array.from({ length: 4 }, () => Array(4).fill(0));
                for (let y = 0; y < next.matrix.length; y++) for (let x = 0; x < next.matrix[y].length; x++) if (next.matrix[y][x]) preview[y][x] = next.color;
                return preview.flatMap((row, y) => row.map((cell, x) => (
                  <div key={`n-${y}-${x}`} className={"rounded-[6px] border border-slate-900/60 " + (cell ? "" : "bg-[#0a0f22]")} style={{ boxShadow: cell ? theme.cellGlow : undefined }} />
                )));
              })()}
            </div>
          </div>

          <div className={`rounded-2xl ${theme.hud} p-4 shadow-xl space-y-2 ring-1 ${theme.ring}`}>
            <div className="text-lg font-semibold">Controls</div>
            <ul className="text-sm text-slate-300 space-y-1">
              <li><kbd className="px-1 bg-slate-900/60 rounded">←</kbd>/<kbd className="px-1 bg-slate-900/60 rounded">→</kbd> move</li>
              <li><kbd className="px-1 bg-slate-900/60 rounded">↑</kbd> rotate</li>
              <li><kbd className="px-1 bg-slate-900/60 rounded">↓</kbd> soft drop</li>
              <li><kbd className="px-1 bg-slate-900/60 rounded">Space</kbd> hard drop</li>
              <li><kbd className="px-1 bg-slate-900/60 rounded">P</kbd> pause, <kbd className="px-1 bg-slate-900/60 rounded">R</kbd> restart</li>
            </ul>
            <button onClick={restart} className={`mt-2 w-full rounded-xl ${theme.accentBtn} py-2 font-semibold ring-1 ring-indigo-300/30`}>Restart</button>
          </div>
        </div>
      </div>
    </div>
  );
}
