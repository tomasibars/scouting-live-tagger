const STORAGE_KEY = "scouting_live_tagger_v1";

const PLAY_TYPES = [
  "PnR Manejador",
  "PnR Continuador",
  "Transición",
  "Aislado (1vs1)",
  "Poste Bajo",
  "Catch & Shoot",
  "Corte / Puerta Atrás",
  "Rebote Ofensivo",
];

const DEFAULT_SYSTEMS = [
  "Horns",
  "Spain PnR",
  "Stagger",
  "Flex",
  "SLOB",
  "BLOB",
];

const OUTCOMES = [
  { id: "2P", label: "2P ✓", pts: 2, fga: 1, fgm: 1, t3m: 0, tov: 0, cls: "out-make" },
  { id: "3P", label: "3P ✓", pts: 3, fga: 1, fgm: 1, t3m: 1, tov: 0, cls: "out-make" },
  { id: "ERR2", label: "Erró 2P", pts: 0, fga: 1, fgm: 0, t3m: 0, tov: 0, cls: "out-miss" },
  { id: "ERR3", label: "Erró 3P", pts: 0, fga: 1, fgm: 0, t3m: 0, tov: 0, cls: "out-miss" },
  { id: "TOV", label: "Pérdida", pts: 0, fga: 0, fgm: 0, t3m: 0, tov: 1, cls: "out-tov" },
  { id: "FT", label: "Falta / TL", pts: null, fga: 0, fgm: 0, t3m: 0, tov: 0, cls: "out-ft" },
];

const DEFAULT_STATE = {
  torneo: "Rosarina",
  teams: {
    home: { name: "EL TALA", players: [] },
    away: { name: "TEMPERLEY", players: [] },
  },
  events: [],
  customSystems: [],
};

let state = loadState();
let ui = {
  mode: "live", // "live" | "scouting"
  quarter: "1C",
  defense: "Hombre",
  activeTeam: "home",
  selectedPlayer: null,
  selectedPlayType: null,
  selectedPoint: null, // { x, y, zone, side, is3P }
  selectedSistema: null,
  reportTeam: "home",
  reportDefense: "Todas",
  mapPlay: "Todas",
  mapPlayer: "Todos",
  quickSummaryQuarter: "1C",
  // Sincronización de video
  popoutWindow: null,
  videoTime: null,
  videoDuration: null,
  preRollMode: "15", // "10" | "15" | "20" | "manual"
  videoFileName: "",
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.customSystems)) parsed.customSystems = [];
      if (!parsed.torneo) parsed.torneo = "Rosarina";
      return parsed;
    }
  } catch (e) {
    console.error("Error leyendo localStorage:", e);
  }
  return structuredClone(DEFAULT_STATE);
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2200);
}

/* === UTILIDADES DE TIMESTAMPS DE VIDEO (MM:SS / HH:MM:SS <-> SEGUNDOS) === */
function parseTimeToSeconds(raw) {
  const txt = (raw || "").trim();
  if (!txt) return null;

  if (/^\d+$/.test(txt)) {
    return parseInt(txt, 10);
  }

  const parts = txt.split(":");
  if (parts.length !== 2 && parts.length !== 3) return NaN;
  if (parts.some((p) => !/^\d+$/.test(p))) return NaN;

  const nums = parts.map((p) => parseInt(p, 10));
  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return NaN;
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return NaN;
  return h * 3600 + m * 60 + s;
}

function formatSecondsToTime(totalSec) {
  if (totalSec == null || Number.isNaN(totalSec) || totalSec < 0) return "";
  const sec = Math.floor(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  }
  return `${String(m).padStart(2, "0")}:${ss}`;
}

function clearClipInputs() {
  const ini = document.getElementById("input-clip-inicio");
  const fin = document.getElementById("input-clip-fin");
  if (ini) ini.value = "";
  if (fin) fin.value = "";
}

function getValidatedClipTimestamps() {
  if (ui.mode !== "scouting") {
    return { valid: true, clip_inicio: null, clip_fin: null };
  }

  const isVideoLinked = ui.popoutWindow && !ui.popoutWindow.closed && ui.videoTime != null;
  if (isVideoLinked && ui.preRollMode !== "manual") {
    const dur = parseInt(ui.preRollMode, 10);
    const clip_fin = Math.floor(ui.videoTime);
    const clip_inicio = Math.max(0, clip_fin - dur);
    return { valid: true, clip_inicio, clip_fin };
  }

  const rawInicio = (document.getElementById("input-clip-inicio")?.value || "").trim();
  const rawFin = (document.getElementById("input-clip-fin")?.value || "").trim();

  if (!rawInicio && !rawFin) {
    return { valid: true, clip_inicio: null, clip_fin: null };
  }

  if (!rawInicio || !rawFin) {
    showToast("Completá inicio y fin del clip, o dejá ambos vacíos");
    return { valid: false };
  }

  const clip_inicio = parseTimeToSeconds(rawInicio);
  const clip_fin = parseTimeToSeconds(rawFin);

  if (Number.isNaN(clip_inicio) || Number.isNaN(clip_fin)) {
    showToast("Formato de tiempo inválido. Usá MM:SS o HH:MM:SS (ej: 14:25)");
    return { valid: false };
  }

  if (clip_fin <= clip_inicio) {
    showToast("El fin del clip debe ser mayor al inicio");
    return { valid: false };
  }

  return { valid: true, clip_inicio, clip_fin };
}

/* === COMUNICACIÓN CON VENTANA POP-OUT DE VIDEO === */
window.onVideoTimeUpdate = function (currentTime, duration) {
  ui.videoTime = currentTime;
  ui.videoDuration = duration;
  updateVideoSyncUI();
};

window.onVideoDisconnected = function () {
  ui.popoutWindow = null;
  ui.videoTime = null;
  ui.videoDuration = null;
  ui.videoFileName = "";
  updateVideoSyncUI();
  showToast("Video desvinculado");
};

function updateVideoSyncUI() {
  const badge = document.getElementById("video-sync-status");
  const manualRow = document.getElementById("clip-manual-quick-row");
  const linked = ui.popoutWindow && !ui.popoutWindow.closed && ui.videoTime != null;

  if (linked) {
    badge.className = "video-status-badge active";
    badge.innerHTML = `<span class="status-dot"></span> Sincronizado · 🎬 ${formatSecondsToTime(ui.videoTime)} <span class="v-fname">(${ui.videoFileName})</span>`;
    if (ui.preRollMode !== "manual") {
      manualRow.classList.add("hidden");
      const dur = parseInt(ui.preRollMode, 10);
      const fin = Math.floor(ui.videoTime);
      const ini = Math.max(0, fin - dur);
      document.getElementById("input-clip-inicio").value = formatSecondsToTime(ini);
      document.getElementById("input-clip-fin").value = formatSecondsToTime(fin);
    } else {
      manualRow.classList.remove("hidden");
    }
  } else {
    badge.className = "video-status-badge inactive";
    badge.innerHTML = `<span class="status-dot"></span> Sin video vinculado (Manual)`;
    manualRow.classList.remove("hidden");
  }
}

function abrirPopoutVideo(file) {
  if (ui.popoutWindow && !ui.popoutWindow.closed) {
    ui.popoutWindow.close();
  }

  ui.videoFileName = file.name;
  const videoUrl = URL.createObjectURL(file);

  const w = 960;
  const h = 580;
  const left = window.screen.width > 1200 ? window.screen.width - w : 100;
  const top = 100;

  const pop = window.open("", "FilmRoomPopout", `width=${w},height=${h},left=${left},top=${top},menubar=no,status=no`);
  if (!pop) {
    showToast("⚠️ Pop-up bloqueado. Permití ventanas emergentes para vincular el video.");
    return;
  }

  ui.popoutWindow = pop;

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Film Room - Video Sincronizado: ${file.name}</title>
      <style>
        body { margin: 0; background: #060913; color: #f8fafc; font-family: 'Inter', system-ui, sans-serif; display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
        .header { background: #0d1322; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid rgba(148, 163, 184, 0.15); }
        .title { font-size: 13px; font-weight: 700; color: #cbd5e1; display: flex; align-items: center; gap: 8px; }
        .status-badge { font-size: 11px; font-weight: 600; background: rgba(16, 185, 129, 0.15); color: #34d399; padding: 3px 10px; border-radius: 999px; border: 1px solid rgba(16, 185, 129, 0.35); display: flex; align-items: center; gap: 6px; }
        .dot { width: 7px; height: 7px; background: #10b981; border-radius: 50%; animation: pulse 1.6s infinite; }
        @keyframes pulse { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } }
        video { flex: 1; width: 100%; height: auto; background: #000; outline: none; }
        .bar { background: #0b1222; padding: 12px 16px; display: flex; align-items: center; gap: 14px; border-top: 1px solid rgba(148, 163, 184, 0.15); }
        button { background: #2563eb; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 600; font-size: 12px; cursor: pointer; display: flex; align-items: center; gap: 6px; }
        button:hover { background: #1d4ed8; }
        .time { font-family: monospace; font-size: 15px; color: #94a3b8; font-weight: 700; letter-spacing: 0.05em; }
        .time strong { color: #f8fafc; }
      </style>
    </head>
    <body>
      <div class="header">
        <div class="title">🎬 ${file.name}</div>
        <div class="status-badge"><span class="dot"></span> Sincronizado con Live Tagger</div>
      </div>
      <video id="v" controls autoplay src="${videoUrl}"></video>
      <div class="bar">
        <button id="btn-play">Pause</button>
        <div class="time"><strong id="curr">00:00</strong> / <span id="tot">00:00</span></div>
      </div>
      <script>
        const v = document.getElementById('v');
        const btn = document.getElementById('btn-play');
        const curr = document.getElementById('curr');
        const tot = document.getElementById('tot');

        function fmt(sec) {
          if (isNaN(sec)) return "00:00";
          const h = Math.floor(sec / 3600);
          const m = Math.floor((sec % 3600) / 60);
          const s = Math.floor(sec % 60);
          const ss = String(s).padStart(2, '0');
          return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + ss : String(m).padStart(2, '0') + ':' + ss;
        }

        btn.onclick = () => {
          if (v.paused) v.play(); else v.pause();
        };

        v.onplay = () => btn.textContent = "Pausa";
        v.onpause = () => btn.textContent = "Reproducir";

        v.ontimeupdate = () => {
          curr.textContent = fmt(v.currentTime);
          tot.textContent = fmt(v.duration);
          if (window.opener && !window.opener.closed) {
            window.opener.onVideoTimeUpdate(v.currentTime, v.duration);
          }
        };

        window.onbeforeunload = () => {
          if (window.opener && !window.opener.closed) {
            window.opener.onVideoDisconnected();
          }
        };
      </script>
    </body>
    </html>
  `;

  pop.document.open();
  pop.document.write(html);
  pop.document.close();

  showToast(`📺 Video pop-out abierto: ${file.name}`);
  updateVideoSyncUI();
}

/* === CLASIFICACIÓN ESPACIAL EN MEDIA CANCHA (0-100) === */
function classifyCourtPoint(x, y) {
  const side = x < 36 ? "Izquierda" : x > 64 ? "Derecha" : "Centro";
  const dx = (x - 50) * 5;
  const dy = (y - 11.06) * 4.7;
  const dist = Math.hypot(dx, dy);
  const is3P = (y <= 21.3 && (x <= 6 || x >= 94)) || (y > 21.3 && dist >= 225);

  let zone = "Media Dist. Eje";
  if (x >= 33.6 && x <= 66.4 && y <= 41) {
    zone = "Pintura";
  } else if (y <= 22 && x < 12) {
    zone = "Esquina Izq.";
  } else if (y <= 22 && x > 88) {
    zone = "Esquina Der.";
  } else if (is3P) {
    if (x < 36) zone = "Ala Izq. (3P)";
    else if (x > 64) zone = "Ala Der. (3P)";
    else zone = "Eje (3P)";
  } else {
    if (x < 36) zone = "Media Dist. Izq.";
    else if (x > 64) zone = "Media Dist. Der.";
    else zone = "Media Dist. Eje";
  }
  return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), zone, side, is3P };
}

/* === RENDER GENERAL === */
function renderAll() {
  renderHeader();
  renderMode();
  renderPlayers();
  renderPlayTypes();
  renderOutcomes();
  renderCourtMarker();
  renderSistemas();
  renderSteps();
  renderFeed();
  renderReport();
  renderSetupInputs();
  renderChecklist();
}

function renderMode() {
  const isScouting = ui.mode === "scouting";
  document.getElementById("court-panel").classList.toggle("hidden", !isScouting);
  document.getElementById("tagger-grid").classList.toggle("scouting-layout", isScouting);
  document.getElementById("step-court-chip").classList.toggle("hidden", !isScouting);
  document.getElementById("step-court-arrow").classList.toggle("hidden", !isScouting);
  updateVideoSyncUI();
}

function renderCourtMarker() {
  const marker = document.getElementById("tagger-court-marker");
  const badge = document.getElementById("court-zone-badge");
  if (!ui.selectedPoint) {
    marker.classList.add("hidden");
    badge.textContent = "Tocá la cancha";
    return;
  }
  const cx = (ui.selectedPoint.x / 100) * 500;
  const cy = (ui.selectedPoint.y / 100) * 470;
  marker.querySelectorAll("circle").forEach(c => {
    c.setAttribute("cx", cx);
    c.setAttribute("cy", cy);
  });
  marker.classList.remove("hidden");
  badge.textContent = `${ui.selectedPoint.zone} · ${ui.selectedPoint.side}`;
}

function renderSistemas() {
  const container = document.getElementById("sistemas-grid");
  if (!container) return;
  container.innerHTML = "";
  const allSystems = [...DEFAULT_SYSTEMS, ...(state.customSystems || [])];

  allSystems.forEach(sys => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sys-btn ${ui.selectedSistema === sys ? "selected" : ""}`;
    btn.textContent = sys;
    btn.addEventListener("click", () => {
      ui.selectedSistema = ui.selectedSistema === sys ? null : sys;
      document.getElementById("input-sistema").value = "";
      renderSistemas();
    });
    container.appendChild(btn);
  });
}

function renderHeader() {
  const homePts = state.events.filter(e => e.team === "home").reduce((s, e) => s + e.pts, 0);
  const awayPts = state.events.filter(e => e.team === "away").reduce((s, e) => s + e.pts, 0);

  document.getElementById("score-home-name").textContent = state.teams.home.name;
  document.getElementById("score-away-name").textContent = state.teams.away.name;
  document.getElementById("score-home-pts").textContent = homePts;
  document.getElementById("score-away-pts").textContent = awayPts;

  document.getElementById("switch-home").textContent = state.teams.home.name;
  document.getElementById("switch-away").textContent = state.teams.away.name;
  document.getElementById("rep-btn-home").textContent = state.teams.home.name;
  document.getElementById("rep-btn-away").textContent = state.teams.away.name;
}

function renderPlayers() {
  const container = document.getElementById("players-grid");
  container.innerHTML = "";
  const activePlayers = state.teams[ui.activeTeam].players.filter(p => p.active !== false);
  const pinned = activePlayers.filter(p => p.pinned);
  const regular = activePlayers.filter(p => !p.pinned);
  const list = [...pinned, ...regular, { num: "EQ", name: "Equipo" }];

  list.forEach(p => {
    const btn = document.createElement("button");
    const isSel = ui.selectedPlayer && ui.selectedPlayer.num === p.num && ui.selectedPlayer.name === p.name;
    btn.className = `player-btn ${ui.activeTeam === "away" ? "away-mode" : ""} ${isSel ? "selected" : ""}`;
    const starMark = p.pinned ? `<span class="p-star">★</span>` : "";
    btn.innerHTML = `<span class="p-num">#${p.num}${starMark}</span><span class="p-name">${p.name}</span>`;
    btn.addEventListener("click", () => {
      ui.selectedPlayer = p;
      renderPlayers();
      renderSteps();
    });
    container.appendChild(btn);
  });
}

function renderPlayTypes() {
  const container = document.getElementById("playtypes-grid");
  container.innerHTML = "";
  PLAY_TYPES.forEach(pt => {
    const btn = document.createElement("button");
    btn.className = `pt-btn ${ui.selectedPlayType === pt ? "selected" : ""}`;
    btn.textContent = pt;
    btn.addEventListener("click", () => {
      ui.selectedPlayType = pt;
      renderPlayTypes();
      renderSteps();
    });
    container.appendChild(btn);
  });
}

function renderOutcomes() {
  const container = document.getElementById("outcomes-grid");
  container.innerHTML = "";

  let list = OUTCOMES;
  if (ui.mode === "scouting") {
    const pt = ui.selectedPoint;
    const tag = pt ? (pt.is3P ? " (3P)" : " (2P)") : "";
    list = [
      { id: "AUTO_MAKE", label: `Convertido${tag} ✓`, cls: "out-make" },
      { id: "AUTO_MISS", label: `Errado${tag}`, cls: "out-miss" },
      OUTCOMES[4], // Pérdida
      OUTCOMES[5], // Falta / TL
    ];
  }

  list.forEach(out => {
    const btn = document.createElement("button");
    btn.className = `out-btn ${out.cls}`;
    btn.textContent = out.label;
    btn.addEventListener("click", () => handleOutcomeClick(out));
    container.appendChild(btn);
  });
}

function renderSteps() {
  const s1 = document.getElementById("step-1-chip");
  const sCourt = document.getElementById("step-court-chip");
  const s2 = document.getElementById("step-2-chip");

  document.getElementById("step-1-text").textContent = ui.selectedPlayer
    ? `#${ui.selectedPlayer.num} ${ui.selectedPlayer.name}`
    : "Elegí jugador";
  document.getElementById("step-court-text").textContent = ui.selectedPoint
    ? ui.selectedPoint.zone
    : "Zona (opcional)";
  document.getElementById("step-2-text").textContent = ui.selectedPlayType || "Tipo de jugada";

  s1.classList.toggle("done", Boolean(ui.selectedPlayer));
  sCourt.classList.toggle("done", Boolean(ui.selectedPoint));
  s2.classList.toggle("done", Boolean(ui.selectedPlayType));
}

function handleOutcomeClick(out) {
  if (!ui.selectedPlayer || !ui.selectedPlayType) {
    showToast("Primero tocá Jugador y Tipo de Jugada");
    return;
  }
  if (out.id === "FT") {
    document.getElementById("ft-picker").classList.remove("hidden");
    return;
  }
  if (out.id === "AUTO_MAKE" || out.id === "AUTO_MISS") {
    if (!ui.selectedPoint) {
      showToast("Tocá la cancha para detectar si es 2P o 3P");
      return;
    }
    const is3 = ui.selectedPoint.is3P;
    const resolvedId = out.id === "AUTO_MAKE" ? (is3 ? "3P" : "2P") : (is3 ? "ERR3" : "ERR2");
    const resolved = OUTCOMES.find(o => o.id === resolvedId);
    registerEvent(resolved.id, resolved.label, resolved.pts, resolved.fga, resolved.fgm, resolved.t3m, resolved.tov);
    return;
  }
  registerEvent(out.id, out.label, out.pts, out.fga, out.fgm, out.t3m, out.tov);
}

function registerEvent(outId, outLabel, pts, fga, fgm, t3m, tov) {
  const clipCheck = getValidatedClipTimestamps();
  if (!clipCheck.valid) return;

  const pt = ui.mode === "scouting" ? ui.selectedPoint : null;
  const sistema = ui.mode === "scouting" && ui.selectedSistema ? ui.selectedSistema : null;

  const ev = {
    id: Date.now() + Math.random().toString(16).slice(2, 6),
    ts: new Date().toISOString(),
    quarter: ui.quarter,
    defense: ui.defense,
    team: ui.activeTeam,
    teamName: state.teams[ui.activeTeam].name,
    playerNum: ui.selectedPlayer.num,
    playerName: ui.selectedPlayer.name,
    playType: ui.selectedPlayType,
    outcome: outId,
    outcomeLabel: outLabel,
    pts,
    fga,
    fgm,
    t3m,
    tov,
    pos_x: pt ? pt.x : null,
    pos_y: pt ? pt.y : null,
    zone: pt ? pt.zone : null,
    side: pt ? pt.side : null,
    sistema,
    clip_inicio: clipCheck.clip_inicio,
    clip_fin: clipCheck.clip_fin,
  };
  state.events.push(ev);
  saveState();

  ui.selectedPlayer = null;
  ui.selectedPlayType = null;
  ui.selectedPoint = null;
  ui.selectedSistema = null;
  document.getElementById("input-sistema").value = "";
  clearClipInputs();
  document.getElementById("ft-picker").classList.add("hidden");

  renderAll();
  const zoneTag = ev.zone ? ` · ${ev.zone}` : "";
  const sysTag = ev.sistema ? ` · [${ev.sistema}]` : "";
  const clipTag =
    ev.clip_inicio != null && ev.clip_fin != null
      ? ` · 🎬 ${formatSecondsToTime(ev.clip_inicio)}-${formatSecondsToTime(ev.clip_fin)}`
      : "";
  showToast(`✓ ${ev.playerName} · ${ev.playType}${sysTag}${zoneTag}${clipTag} · ${ev.outcomeLabel}`);
}

function renderFeed() {
  document.getElementById("total-events-count").textContent = state.events.length;
  const feed = document.getElementById("recent-feed");
  if (state.events.length === 0) {
    feed.innerHTML = `<span class="empty-msg">Todavía no hay jugadas cargadas. Tocá Jugador → Jugada → Resultado.</span>`;
    return;
  }
  const latest = state.events.slice(-8).reverse();
  feed.innerHTML = latest
    .map(e => {
      const z = e.zone ? ` · <em>${e.zone}</em>` : "";
      const sys = e.sistema ? ` <span class="feed-sys-badge">${e.sistema}</span>` : "";
      const clip =
        e.clip_inicio != null && e.clip_fin != null
          ? ` <span class="feed-clip-badge">🎬 ${formatSecondsToTime(e.clip_inicio)}–${formatSecondsToTime(e.clip_fin)}</span>`
          : "";
      return `<div class="feed-chip ${e.team}">
        <strong>${e.quarter}</strong> · ${e.defense} · #${e.playerNum} ${e.playerName} → ${e.playType}${sys}${z}${clip} (<strong>${e.outcomeLabel}</strong>)
      </div>`;
    })
    .join("");
}

/* === RESUMEN RÁPIDO POR CUARTO (MINUTO MUERTO / CIERRE DE CUARTO) === */
function calcQuickStats(events) {
  const poss = events.length;
  const pts = events.reduce((s, e) => s + e.pts, 0);
  const fga = events.reduce((s, e) => s + e.fga, 0);
  const fgm = events.reduce((s, e) => s + e.fgm, 0);
  const t3m = events.reduce((s, e) => s + e.t3m, 0);
  const tov = events.reduce((s, e) => s + e.tov, 0);
  const ppp = poss ? (pts / poss).toFixed(2) : "0.00";
  const efg = fga ? (((fgm + 0.5 * t3m) / fga) * 100).toFixed(0) : "0";
  return { poss, pts, tov, ppp, efg };
}

function groupByPlay(events) {
  const map = {};
  events.forEach(e => {
    if (!map[e.playType]) map[e.playType] = { poss: 0, pts: 0 };
    map[e.playType].poss += 1;
    map[e.playType].pts += e.pts;
  });
  return Object.entries(map).map(([name, d]) => ({
    name,
    poss: d.poss,
    pts: d.pts,
    ppp: d.pts / d.poss,
  }));
}

function groupByPlayer(events) {
  const map = {};
  events.forEach(e => {
    const key = `#${e.playerNum} ${e.playerName}`;
    if (!map[key]) map[key] = { poss: 0, pts: 0 };
    map[key].poss += 1;
    map[key].pts += e.pts;
  });
  return Object.entries(map)
    .map(([name, d]) => ({ name, ...d }))
    .sort((a, b) => b.pts - a.pts || b.poss - a.poss);
}

function getQuickSummaryData() {
  const tramo = ui.quickSummaryQuarter;
  const base = tramo === "Partido"
    ? state.events
    : state.events.filter(e => e.quarter === tramo);

  const homeEv = base.filter(e => e.team === "home");
  const awayEv = base.filter(e => e.team === "away");

  const homeStats = calcQuickStats(homeEv);
  const awayStats = calcQuickStats(awayEv);

  const awayPlays = groupByPlay(awayEv)
    .filter(p => p.pts > 0)
    .sort((a, b) => b.pts - a.pts || b.ppp - a.ppp)
    .slice(0, 2);

  const awayScorers = groupByPlayer(awayEv)
    .filter(p => p.pts > 0)
    .slice(0, 2);

  const homePlays = groupByPlay(homeEv);
  const bestHomePlay = homePlays
    .filter(p => p.pts > 0)
    .sort((a, b) => b.pts - a.pts || b.ppp - a.ppp)[0] || null;

  const stuckHomePlay = homePlays
    .filter(p => p.poss >= 2 && p.ppp <= 0.5)
    .sort((a, b) => b.poss - a.poss || a.ppp - b.ppp)[0] || null;

  const homeVsHombre = homeEv.filter(e => e.defense === "Hombre");
  const homeVsZona = homeEv.filter(e => e.defense === "Zona");
  const hasBothDef = homeVsHombre.length > 0 && homeVsZona.length > 0;

  return {
    tramo,
    totalPoss: base.length,
    homeName: state.teams.home.name,
    awayName: state.teams.away.name,
    homeStats,
    awayStats,
    awayPlays,
    awayScorers,
    bestHomePlay,
    stuckHomePlay,
    hasBothDef,
    hombreStats: hasBothDef ? calcQuickStats(homeVsHombre) : null,
    zonaStats: hasBothDef ? calcQuickStats(homeVsZona) : null,
  };
}

function renderQuickSummary() {
  const body = document.getElementById("qs-body");
  if (!body) return;

  const d = getQuickSummaryData();
  if (d.totalPoss === 0) {
    body.innerHTML = `<div class="qs-empty">Todavía no hay posesiones registradas en <strong>${d.tramo}</strong>.</div>`;
    return;
  }

  const awayPlaysHtml = d.awayPlays.length
    ? d.awayPlays
        .map(p => `<div class="qs-line bad">• <strong>${p.name}:</strong> ${p.pts} pts en ${p.poss} pos (${p.ppp.toFixed(2)} PPP)</div>`)
        .join("")
    : `<div class="qs-line muted">Sin puntos recibidos en este tramo.</div>`;

  const awayScorersHtml = d.awayScorers.length
    ? `<div class="qs-line">🔥 <strong>Anotadores rivales:</strong> ${d.awayScorers.map(p => `${p.name} (${p.pts} pts)`).join(" · ")}</div>`
    : "";

  const bestHomeHtml = d.bestHomePlay
    ? `<div class="qs-line good">✓ <strong>Funciona:</strong> ${d.bestHomePlay.name} — ${d.bestHomePlay.pts} pts en ${d.bestHomePlay.poss} pos (${d.bestHomePlay.ppp.toFixed(2)} PPP)</div>`
    : `<div class="qs-line muted">Todavía sin ataques convertidos en este tramo.</div>`;

  const stuckHomeHtml = d.stuckHomePlay
    ? `<div class="qs-line warn">⚠ <strong>Atascado:</strong> ${d.stuckHomePlay.name} — ${d.stuckHomePlay.pts} pts en ${d.stuckHomePlay.poss} pos (${d.stuckHomePlay.ppp.toFixed(2)} PPP)</div>`
    : "";

  const defSplitHtml = d.hasBothDef
    ? `<div class="qs-line">🛡 <strong>vs Hombre:</strong> ${d.hombreStats.ppp} PPP (${d.hombreStats.poss} pos) &nbsp;|&nbsp; <strong>vs Zona:</strong> ${d.zonaStats.ppp} PPP (${d.zonaStats.poss} pos)</div>`
    : "";

  body.innerHTML = `
    <div class="qs-compare">
      <div class="qs-team-card home">
        <div class="qs-team-title">${d.homeName}</div>
        <div class="qs-team-pts">${d.homeStats.pts} pts <span class="qs-ppp">(${d.homeStats.ppp} PPP)</span></div>
        <div class="qs-team-meta">eFG ${d.homeStats.efg}% · ${d.homeStats.tov} pérd. · ${d.homeStats.poss} pos</div>
      </div>
      <div class="qs-team-card away">
        <div class="qs-team-title">${d.awayName}</div>
        <div class="qs-team-pts">${d.awayStats.pts} pts <span class="qs-ppp">(${d.awayStats.ppp} PPP)</span></div>
        <div class="qs-team-meta">eFG ${d.awayStats.efg}% · ${d.awayStats.tov} pérd. · ${d.awayStats.poss} pos</div>
      </div>
    </div>

    <div class="qs-section">
      <h3>Qué nos está lastimando (Defensa)</h3>
      ${awayPlaysHtml}
      ${awayScorersHtml}
    </div>

    <div class="qs-section">
      <h3>Cómo estamos atacando (Ataque)</h3>
      ${bestHomeHtml}
      ${stuckHomeHtml}
      ${defSplitHtml}
    </div>
  `;
}

function openQuickSummary() {
  ui.quickSummaryQuarter = ui.quarter;
  document.querySelectorAll("#qs-quarter-group .pill-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.qsq === ui.quickSummaryQuarter);
  });
  renderQuickSummary();
  document.getElementById("quick-summary-modal").classList.remove("hidden");
}

function closeQuickSummary() {
  document.getElementById("quick-summary-modal").classList.add("hidden");
}

function copyQuickSummaryWhatsApp() {
  const d = getQuickSummaryData();
  if (d.totalPoss === 0) {
    showToast(`Sin jugadas cargadas en ${d.tramo}`);
    return;
  }

  const lines = [
    `*RESUMEN ${d.tramo.toUpperCase()} — ${d.homeName} vs ${d.awayName}*`,
    `• ${d.homeName}: ${d.homeStats.pts} pts (${d.homeStats.ppp} PPP | eFG ${d.homeStats.efg}% | ${d.homeStats.tov} pérd.)`,
    `• ${d.awayName}: ${d.awayStats.pts} pts (${d.awayStats.ppp} PPP | eFG ${d.awayStats.efg}% | ${d.awayStats.tov} pérd.)`,
  ];

  if (d.awayPlays.length) {
    const dmg = d.awayPlays.map(p => `${p.name} (${p.pts} pts/${p.poss} pos)`).join(", ");
    lines.push(`🔴 Nos lastiman: ${dmg}`);
  }
  if (d.awayScorers.length) {
    const sc = d.awayScorers.map(p => `${p.name} ${p.pts} pts`).join(" · ");
    lines.push(`🔥 Rivales: ${sc}`);
  }
  if (d.bestHomePlay) {
    lines.push(`🟢 Nos funciona: ${d.bestHomePlay.name} (${d.bestHomePlay.pts} pts/${d.bestHomePlay.poss} pos)`);
  }
  if (d.stuckHomePlay) {
    lines.push(`🟡 Atascado: ${d.stuckHomePlay.name} (${d.stuckHomePlay.pts} pts/${d.stuckHomePlay.poss} pos)`);
  }
  if (d.hasBothDef) {
    lines.push(`🛡 vs Hombre: ${d.hombreStats.ppp} PPP (${d.hombreStats.poss}) | vs Zona: ${d.zonaStats.ppp} PPP (${d.zonaStats.poss})`);
  }

  navigator.clipboard.writeText(lines.join("\n")).then(() => {
    showToast(`✓ Resumen de ${d.tramo} copiado para WhatsApp`);
  });
}

/* === REPORTE ENTRETIEMPO + MAPA ESPACIAL === */
function renderReport() {
  const filtered = state.events.filter(
    e => e.team === ui.reportTeam && (ui.reportDefense === "Todas" || e.defense === ui.reportDefense)
  );

  const poss = filtered.length;
  const pts = filtered.reduce((s, e) => s + e.pts, 0);
  const fga = filtered.reduce((s, e) => s + e.fga, 0);
  const fgm = filtered.reduce((s, e) => s + e.fgm, 0);
  const t3m = filtered.reduce((s, e) => s + e.t3m, 0);
  const tov = filtered.reduce((s, e) => s + e.tov, 0);

  const ppp = poss ? (pts / poss).toFixed(2) : "0.00";
  const efg = fga ? (((fgm + 0.5 * t3m) / fga) * 100).toFixed(1) : "0.0";
  const tovPct = poss ? ((tov / poss) * 100).toFixed(1) : "0.0";

  document.getElementById("report-kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Posesiones</div><div class="kpi-val">${poss}</div></div>
    <div class="kpi-card"><div class="kpi-label">Puntos / PPP</div><div class="kpi-val">${pts} <span style="font-size:0.9rem;color:#94a3b8;">(${ppp})</span></div></div>
    <div class="kpi-card"><div class="kpi-label">eFG%</div><div class="kpi-val">${efg}%</div></div>
    <div class="kpi-card"><div class="kpi-label">% Pérdidas</div><div class="kpi-val">${tovPct}%</div></div>
  `;

  const byPlay = {};
  filtered.forEach(e => {
    if (!byPlay[e.playType]) byPlay[e.playType] = { poss: 0, pts: 0, tov: 0 };
    byPlay[e.playType].poss += 1;
    byPlay[e.playType].pts += e.pts;
    byPlay[e.playType].tov += e.tov;
  });

  const playRows = Object.entries(byPlay)
    .map(([name, d]) => ({ name, ...d, ppp: d.pts / d.poss }))
    .sort((a, b) => b.poss - a.poss);

  const alerts = [];
  playRows.forEach(r => {
    if (r.poss >= 3 && r.ppp >= 1.1) {
      alerts.push({ cls: "good", txt: `<strong>${r.name}</strong> está produciendo <strong>${r.ppp.toFixed(2)} PPP</strong> (${r.pts} pts en ${r.poss} pos).` });
    } else if (r.poss >= 3 && r.ppp <= 0.65) {
      alerts.push({ cls: "bad", txt: `<strong>${r.name}</strong> está atascado: apenas <strong>${r.ppp.toFixed(2)} PPP</strong> (${r.pts} pts en ${r.poss} pos).` });
    }
  });
  if (poss >= 5 && Number(tovPct) >= 20) {
    alerts.push({ cls: "bad", txt: `Pérdidas altas: <strong>${tovPct}%</strong> de las posesiones terminaron en pérdida (${tov}/${poss}).` });
  }

  document.getElementById("report-alerts").innerHTML = alerts.length
    ? alerts.map(a => `<div class="alert-card ${a.cls}">${a.txt}</div>`).join("")
    : `<span class="empty-msg">Cargá al menos 3 posesiones de un mismo tipo de jugada para activar alertas automáticas.</span>`;

  const ptEl = document.getElementById("report-playtypes");
  ptEl.innerHTML = playRows.length
    ? playRows
        .map(r => {
          const w = Math.min((r.ppp / 1.6) * 100, 100);
          const color = r.ppp >= 1.05 ? "#10b981" : r.ppp >= 0.8 ? "#eab308" : "#f43f5e";
          return `<div class="bar-row">
            <div class="bar-name">${r.name}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${w}%;background:${color};"></div></div>
            <div class="bar-meta"><strong>${r.ppp.toFixed(2)}</strong> (${r.pts} pts · ${r.poss} pos)</div>
          </div>`;
        })
        .join("")
    : `<span class="empty-msg">Sin datos en este filtro.</span>`;

  const byPlayer = {};
  filtered.forEach(e => {
    const key = `#${e.playerNum} ${e.playerName}`;
    if (!byPlayer[key]) byPlayer[key] = { poss: 0, pts: 0 };
    byPlayer[key].poss += 1;
    byPlayer[key].pts += e.pts;
  });

  const playerRows = Object.entries(byPlayer)
    .map(([name, d]) => ({ name, ...d, ppp: d.pts / d.poss }))
    .sort((a, b) => b.pts - a.pts || b.poss - a.poss);

  const maxPts = Math.max(...playerRows.map(r => r.pts), 1);
  const plEl = document.getElementById("report-players");
  plEl.innerHTML = playerRows.length
    ? playerRows
        .map(r => {
          const w = (r.pts / maxPts) * 100;
          const color = ui.reportTeam === "home" ? "#3b82f6" : "#e85d75";
          return `<div class="bar-row">
            <div class="bar-name">${r.name}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${w}%;background:${color};"></div></div>
            <div class="bar-meta"><strong>${r.pts} pts</strong> (${r.ppp.toFixed(2)} PPP)</div>
          </div>`;
        })
        .join("")
    : `<span class="empty-msg">Sin datos en este filtro.</span>`;

  const bySistema = {};
  filtered.forEach(e => {
    if (!e.sistema) return;
    if (!bySistema[e.sistema]) bySistema[e.sistema] = { poss: 0, pts: 0 };
    bySistema[e.sistema].poss += 1;
    bySistema[e.sistema].pts += e.pts;
  });

  const sysRows = Object.entries(bySistema)
    .map(([name, d]) => ({ name, ...d, ppp: d.pts / d.poss }))
    .sort((a, b) => b.poss - a.poss);

  const sysPanel = document.getElementById("report-sistemas-panel");
  const sysEl = document.getElementById("report-sistemas");
  sysPanel.classList.toggle("hidden", sysRows.length === 0);
  if (sysRows.length) {
    sysEl.innerHTML = sysRows
      .map(r => {
        const w = Math.min((r.ppp / 1.6) * 100, 100);
        const color = r.ppp >= 1.05 ? "#10b981" : r.ppp >= 0.8 ? "#eab308" : "#f43f5e";
        return `<div class="bar-row">
          <div class="bar-name">${r.name}</div>
          <div class="bar-track"><div class="bar-fill" style="width:${w}%;background:${color};"></div></div>
          <div class="bar-meta"><strong>${r.ppp.toFixed(2)}</strong> (${r.pts} pts · ${r.poss} pos)</div>
        </div>`;
      })
      .join("");
  }

  renderSpatialReport(filtered);
}

function renderSpatialReport(filtered) {
  const playSel = document.getElementById("map-filter-play");
  const playerSel = document.getElementById("map-filter-player");

  const playOpts = ["Todas", ...new Set(filtered.map(e => e.playType))];
  const playerOpts = ["Todos", ...new Set(filtered.map(e => `#${e.playerNum} ${e.playerName}`))];

  if (!playOpts.includes(ui.mapPlay)) ui.mapPlay = "Todas";
  if (!playerOpts.includes(ui.mapPlayer)) ui.mapPlayer = "Todos";

  playSel.innerHTML = playOpts.map(p => `<option value="${p}">${p === "Todas" ? "Todas las jugadas" : p}</option>`).join("");
  playerSel.innerHTML = playerOpts.map(p => `<option value="${p}">${p === "Todos" ? "Todos los jugadores" : p}</option>`).join("");
  playSel.value = ui.mapPlay;
  playerSel.value = ui.mapPlayer;

  const spatialEvents = filtered.filter(e => {
    if (e.pos_x == null || e.pos_y == null) return false;
    if (ui.mapPlay !== "Todas" && e.playType !== ui.mapPlay) return false;
    if (ui.mapPlayer !== "Todos" && `#${e.playerNum} ${e.playerName}` !== ui.mapPlayer) return false;
    return true;
  });

  const svgGroup = document.getElementById("report-court-points");
  svgGroup.innerHTML = spatialEvents
    .map(e => {
      const cx = (e.pos_x / 100) * 500;
      const cy = (e.pos_y / 100) * 470;
      const sysLabel = e.sistema ? ` [${e.sistema}]` : "";
      const title = `${e.quarter} · #${e.playerNum} ${e.playerName} · ${e.playType}${sysLabel} (${e.outcomeLabel})`;
      if (e.fgm > 0) {
        return `<circle cx="${cx}" cy="${cy}" r="7.5" fill="#10b981" fill-opacity="0.88" stroke="#060913" stroke-width="1.5"><title>${title}</title></circle>`;
      }
      if (e.fga > 0 && e.fgm === 0) {
        return `<g stroke="#f43f5e" stroke-width="2.6" stroke-linecap="round"><line x1="${cx - 6}" y1="${cy - 6}" x2="${cx + 6}" y2="${cy + 6}"/><line x1="${cx + 6}" y1="${cy - 6}" x2="${cx - 6}" y2="${cy + 6}"/><title>${title}</title></g>`;
      }
      return `<polygon points="${cx},${cy - 7} ${cx + 7},${cy} ${cx},${cy + 7} ${cx - 7},${cy}" fill="#f59e0b" fill-opacity="0.85" stroke="#060913" stroke-width="1.2"><title>${title}</title></polygon>`;
    })
    .join("");

  const sides = ["Izquierda", "Centro", "Derecha"];
  const totalSpatial = spatialEvents.length;
  document.getElementById("report-sides").innerHTML = sides
    .map(s => {
      const evs = spatialEvents.filter(e => e.side === s);
      const count = evs.length;
      const pct = totalSpatial ? Math.round((count / totalSpatial) * 100) : 0;
      const sPts = evs.reduce((sum, e) => sum + e.pts, 0);
      const sPpp = count ? (sPts / count).toFixed(2) : "0.00";
      return `<div class="side-card">
        <span class="side-title">${s}</span>
        <span class="side-pct">${pct}%</span>
        <span class="side-meta">${sPpp} PPP · ${sPts} pts (${count} pos)</span>
      </div>`;
    })
    .join("");

  const byZone = {};
  spatialEvents.forEach(e => {
    const z = e.zone || "Sin zona";
    if (!byZone[z]) byZone[z] = { poss: 0, pts: 0 };
    byZone[z].poss += 1;
    byZone[z].pts += e.pts;
  });

  const zoneRows = Object.entries(byZone)
    .map(([name, d]) => ({ name, ...d, ppp: d.pts / d.poss }))
    .sort((a, b) => b.poss - a.poss);

  document.getElementById("report-zones").innerHTML = zoneRows.length
    ? zoneRows
        .map(r => {
          const w = Math.min((r.ppp / 1.6) * 100, 100);
          const color = r.ppp >= 1.05 ? "#10b981" : r.ppp >= 0.8 ? "#eab308" : "#f43f5e";
          return `<div class="bar-row">
            <div class="bar-name">${r.name}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${w}%;background:${color};"></div></div>
            <div class="bar-meta"><strong>${r.ppp.toFixed(2)}</strong> (${r.pts} pts · ${r.poss} pos)</div>
          </div>`;
        })
        .join("")
    : `<span class="empty-msg">Activá el Modo Scouting (Video) o cargá la Demo para ver el mapa espacial.</span>`;
}

/* === PLANTELES Y EXPORTACIÓN === */
function renderSetupInputs() {
  document.getElementById("sb-select-torneo").value = state.torneo || "Rosarina";
  document.getElementById("input-home-name").value = state.teams.home.name;
  document.getElementById("input-away-name").value = state.teams.away.name;
  document.getElementById("input-home-roster").value = state.teams.home.players.map(p => `${p.num}, ${p.name}`).join("\n");
  document.getElementById("input-away-roster").value = state.teams.away.players.map(p => `${p.num}, ${p.name}`).join("\n");
}

function renderChecklist() {
  ["home", "away"].forEach(side => {
    const team = state.teams[side];
    const activeCount = team.players.filter(p => p.active !== false).length;
    document.getElementById(`chk-title-${side}`).textContent =
      `${team.name} (${activeCount}/${team.players.length} activos)`;

    const container = document.getElementById(`chk-list-${side}`);
    container.innerHTML = "";

    team.players.forEach(p => {
      const isActive = p.active !== false;
      const row = document.createElement("div");
      row.className = `chk-item ${isActive ? "" : "inactive"}`;

      const label = document.createElement("label");
      label.className = "chk-label";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = isActive;
      cb.addEventListener("change", () => {
        p.active = cb.checked;
        if (
          !p.active &&
          ui.selectedPlayer &&
          ui.selectedPlayer.num === p.num &&
          ui.selectedPlayer.name === p.name
        ) {
          ui.selectedPlayer = null;
        }
        saveState();
        renderPlayers();
        renderChecklist();
        renderSteps();
      });

      const span = document.createElement("span");
      span.textContent = `#${p.num} ${p.name}`;

      label.appendChild(cb);
      label.appendChild(span);

      const starBtn = document.createElement("button");
      starBtn.type = "button";
      starBtn.className = `star-btn ${p.pinned ? "pinned" : ""}`;
      starBtn.title = p.pinned ? "Quitar de titulares / arriba" : "Fijar arriba en Etiquetar";
      starBtn.textContent = p.pinned ? "★" : "☆";
      starBtn.addEventListener("click", () => {
        p.pinned = !p.pinned;
        saveState();
        renderPlayers();
        renderChecklist();
      });

      row.appendChild(label);
      row.appendChild(starBtn);
      container.appendChild(row);
    });
  });
}

function parseRosterText(txt) {
  return txt
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => {
      const [num, ...rest] = l.split(",");
      return { num: (num || "").trim(), name: rest.join(",").trim() || "Jugador" };
    });
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

function addCustomSistemaFromInput() {
  const input = document.getElementById("input-sistema");
  const val = input.value.trim();
  if (!val) return;

  const allExisting = [...DEFAULT_SYSTEMS, ...(state.customSystems || [])];
  const match = allExisting.find(s => s.toLowerCase() === val.toLowerCase());
  if (match) {
    ui.selectedSistema = match;
  } else {
    state.customSystems = [...(state.customSystems || []), val];
    saveState();
    ui.selectedSistema = val;
  }
  input.value = "";
  renderSistemas();
  showToast(`✓ Sistema "${ui.selectedSistema}" listo`);
}

/* === PANEL DE PARTIDOS · FILM ROOM === */
let cloudMatches = [];
let selectedMatchTorneo = "Todos";
let selectedMatchTeam = "Todos";

function renderMatchesList() {
  const container = document.getElementById("sb-matches-list");
  const torneoSel = document.getElementById("sb-filter-torneo");
  const teamSel = document.getElementById("sb-filter-team");
  const clearBtn = document.getElementById("btn-sb-clear-film-room");
  if (!container) return;

  if (torneoSel) torneoSel.value = selectedMatchTorneo;

  const matchesByTorneo = cloudMatches.filter(m => {
    if (selectedMatchTorneo === "Todos") return true;
    const t = m.torneo || "Rosarina";
    return t.toLowerCase() === selectedMatchTorneo.toLowerCase();
  });

  // Poblar selector de equipos según el torneo filtrado
  const teamSet = new Set();
  matchesByTorneo.forEach(m => {
    if (m.local) teamSet.add(m.local);
    if (m.visitante) teamSet.add(m.visitante);
  });
  const teams = ["Todos", ...Array.from(teamSet).sort((a, b) => a.localeCompare(b))];
  if (!teams.includes(selectedMatchTeam)) selectedMatchTeam = "Todos";

  if (teamSel) {
    teamSel.innerHTML = teams
      .map(t => `<option value="${t}">${t === "Todos" ? "Todos los equipos" : t}</option>`)
      .join("");
    teamSel.value = selectedMatchTeam;
  }

  // Actualizar contador del botón Apagar todos
  const activeCount = cloudMatches.filter(m => Boolean(m.activo_film_room)).length;
  if (clearBtn) {
    clearBtn.textContent = activeCount ? `Apagar todos (${activeCount})` : "Apagar todos";
    clearBtn.disabled = activeCount === 0;
  }

  if (!cloudMatches.length) {
    container.innerHTML = `<span class="empty-msg">Todavía no hay partidos guardados en Supabase para esta temporada.</span>`;
    return;
  }

  const visibleMatches = matchesByTorneo.filter(m =>
    selectedMatchTeam === "Todos" ||
    m.local === selectedMatchTeam ||
    m.visitante === selectedMatchTeam
  );

  if (!visibleMatches.length) {
    container.innerHTML = `<span class="empty-msg">No hay partidos guardados para este filtro (${selectedMatchTorneo} · ${selectedMatchTeam}).</span>`;
    return;
  }

  container.innerHTML = "";
  visibleMatches.forEach(m => {
    const isActive = Boolean(m.activo_film_room);
    const torneo = m.torneo || "Rosarina";
    const isFederal = torneo.toLowerCase().includes("federal");

    const row = document.createElement("div");
    row.className = `match-row ${isActive ? "is-active" : ""}`;

    const info = document.createElement("div");
    info.className = "match-info";
    info.innerHTML = `
      <span class="match-id">#${m.id}</span>
      <span class="match-torneo-badge ${isFederal ? "federal" : ""}">${torneo}</span>
      <span class="match-title">${m.local} vs ${m.visitante}</span>
    `;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn-film-toggle ${isActive ? "active" : ""}`;
    btn.textContent = isActive ? "● Activo en Film Room" : "Activar en Film Room";
    btn.addEventListener("click", async () => {
      const nextState = !isActive;
      btn.disabled = true;
      btn.textContent = "Actualizando...";
      try {
        await sbSetFilmRoomActivo(m.id, nextState);
        await loadCloudMatches(true);
        showToast(
          nextState
            ? `✓ Sumado al Film Room: ${m.local} vs ${m.visitante}`
            : `Quitado del Film Room: #${m.id}`
        );
      } catch (err) {
        console.error(err);
        showToast("Error al cambiar estado de Film Room en Supabase");
        renderMatchesList();
      }
    });

    row.appendChild(info);
    row.appendChild(btn);
    container.appendChild(row);
  });
}

async function loadCloudMatches(silent = false) {
  const container = document.getElementById("sb-matches-list");
  if (!silent && container) {
    container.innerHTML = `<span class="empty-msg">Cargando partidos desde Supabase...</span>`;
  }
  try {
    cloudMatches = await sbFetchPartidos();
    renderMatchesList();
  } catch (err) {
    console.error(err);
    if (container) {
      container.innerHTML = `<span class="empty-msg">No se pudieron cargar los partidos (verificá tu conexión).</span>`;
    }
  }
}

/* === EVENT LISTENERS === */
document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "report") renderReport();
    if (btn.dataset.tab === "setup") loadCloudMatches(true);
  });
});

document.querySelectorAll("#mode-group .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#mode-group .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.mode = btn.dataset.mode;
    ui.selectedPoint = null;
    ui.selectedSistema = null;
    document.getElementById("input-sistema").value = "";
    clearClipInputs();
    renderMode();
    renderOutcomes();
    renderCourtMarker();
    renderSistemas();
    renderSteps();
    showToast(ui.mode === "scouting" ? "🎯 Modo Scouting: cancha, sistemas y clips activados" : "⚡ Modo En Vivo: flujo rápido de 3 toques");
  });
});

document.getElementById("tagger-court-svg").addEventListener("click", evt => {
  const svg = evt.currentTarget;
  const rect = svg.getBoundingClientRect();
  const x = Math.max(0, Math.min(100, ((evt.clientX - rect.left) / rect.width) * 100));
  const y = Math.max(0, Math.min(100, ((evt.clientY - rect.top) / rect.height) * 100));
  ui.selectedPoint = classifyCourtPoint(x, y);
  renderCourtMarker();
  renderOutcomes();
  renderSteps();
});

document.getElementById("btn-clear-court").addEventListener("click", () => {
  ui.selectedPoint = null;
  renderCourtMarker();
  renderOutcomes();
  renderSteps();
});

document.getElementById("input-sistema").addEventListener("input", e => {
  const val = e.target.value.trim();
  ui.selectedSistema = val || null;
  document.querySelectorAll("#sistemas-grid .sys-btn").forEach(b => {
    b.classList.toggle("selected", b.textContent === ui.selectedSistema);
  });
});

document.getElementById("input-sistema").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    addCustomSistemaFromInput();
  }
});

document.getElementById("btn-add-sistema").addEventListener("click", addCustomSistemaFromInput);

document.getElementById("btn-clear-sistema").addEventListener("click", () => {
  ui.selectedSistema = null;
  document.getElementById("input-sistema").value = "";
  renderSistemas();
});

/* --- VINCULACIÓN DE VIDEO --- */
const fileInput = document.getElementById("input-video-file");

if (fileInput) {
  fileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      abrirPopoutVideo(file);
      fileInput.value = "";
    }
  });
}
document.getElementById("btn-clear-clip").addEventListener("click", () => {
  clearClipInputs();
  if (ui.popoutWindow && !ui.popoutWindow.closed) {
    ui.popoutWindow.close();
  }
  onVideoDisconnected();
});

document.querySelectorAll("#preroll-group .preroll-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#preroll-group .preroll-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.preRollMode = btn.dataset.preroll;
    updateVideoSyncUI();
    showToast(`Pre-roll automático: ${ui.preRollMode === 'manual' ? 'Manual' : '-' + ui.preRollMode + 's'}`);
  });
});

document.querySelectorAll(".clip-dur-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const dur = parseInt(btn.dataset.dur, 10);
    const rawInicio = document.getElementById("input-clip-inicio").value;
    const inicioSec = parseTimeToSeconds(rawInicio);
    if (inicioSec == null || Number.isNaN(inicioSec)) {
      showToast("Cargá primero el inicio del clip (ej: 14:25)");
      document.getElementById("input-clip-inicio").focus();
      return;
    }
    document.getElementById("input-clip-fin").value = formatSecondsToTime(inicioSec + dur);
  });
});

document.querySelectorAll("#quarter-group .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#quarter-group .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.quarter = btn.dataset.q;
  });
});

document.querySelectorAll("#defense-group .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#defense-group .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.defense = btn.dataset.def;
  });
});

document.querySelectorAll(".team-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".team-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.activeTeam = btn.dataset.team;
    ui.selectedPlayer = null;
    renderPlayers();
    renderSteps();
  });
});

document.querySelectorAll("#ft-picker .ft-btn[data-ft]").forEach(btn => {
  btn.addEventListener("click", () => {
    const pts = Number(btn.dataset.ft);
    registerEvent(`FT_${pts}`, `TL (${pts} pts)`, pts, 0, 0, 0, 0);
  });
});

document.getElementById("ft-cancel").addEventListener("click", () => {
  document.getElementById("ft-picker").classList.add("hidden");
});

document.getElementById("btn-clear-sel").addEventListener("click", () => {
  ui.selectedPlayer = null;
  ui.selectedPlayType = null;
  ui.selectedPoint = null;
  ui.selectedSistema = null;
  document.getElementById("input-sistema").value = "";
  clearClipInputs();
  document.getElementById("ft-picker").classList.add("hidden");
  renderPlayers();
  renderPlayTypes();
  renderCourtMarker();
  renderSistemas();
  renderOutcomes();
  renderSteps();
});

document.getElementById("btn-undo").addEventListener("click", () => {
  if (!state.events.length) return showToast("No hay jugadas para deshacer");
  state.events.pop();
  saveState();
  renderAll();
  showToast("↩ Última jugada eliminada");
});

/* --- LISTENERS RESUMEN RÁPIDO --- */
document.getElementById("btn-quick-summary").addEventListener("click", openQuickSummary);
document.getElementById("btn-qs-close").addEventListener("click", closeQuickSummary);
document.getElementById("btn-qs-close-2").addEventListener("click", closeQuickSummary);
document.getElementById("btn-qs-copy-wa").addEventListener("click", copyQuickSummaryWhatsApp);
document.getElementById("quick-summary-modal").addEventListener("click", e => {
  if (e.target.id === "quick-summary-modal") closeQuickSummary();
});
document.querySelectorAll("#qs-quarter-group .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#qs-quarter-group .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.quickSummaryQuarter = btn.dataset.qsq;
    renderQuickSummary();
  });
});

document.querySelectorAll("#report-team-filter .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#report-team-filter .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.reportTeam = btn.dataset.rteam;
    ui.mapPlay = "Todas";
    ui.mapPlayer = "Todos";
    renderReport();
  });
});

document.querySelectorAll("#report-def-filter .pill-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#report-def-filter .pill-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    ui.reportDefense = btn.dataset.rdef;
    renderReport();
  });
});

document.getElementById("map-filter-play").addEventListener("change", e => {
  ui.mapPlay = e.target.value;
  renderReport();
});

document.getElementById("map-filter-player").addEventListener("change", e => {
  ui.mapPlayer = e.target.value;
  renderReport();
});

document.getElementById("btn-copy-wa").addEventListener("click", () => {
  const teamName = state.teams[ui.reportTeam].name;
  const filtered = state.events.filter(
    e => e.team === ui.reportTeam && (ui.reportDefense === "Todas" || e.defense === ui.reportDefense)
  );
  const pts = filtered.reduce((s, e) => s + e.pts, 0);
  const poss = filtered.length;
  const ppp = poss ? (pts / poss).toFixed(2) : "0.00";
  const byPlay = {};
  filtered.forEach(e => {
    if (!byPlay[e.playType]) byPlay[e.playType] = { poss: 0, pts: 0 };
    byPlay[e.playType].poss += 1;
    byPlay[e.playType].pts += e.pts;
  });
  const lines = Object.entries(byPlay)
    .sort((a, b) => b[1].poss - a[1].poss)
    .map(([k, v]) => `• ${k}: ${(v.pts / v.poss).toFixed(2)} PPP (${v.pts} pts / ${v.poss} pos)`)
    .join("\n");

  const txt = `*REPORTE ENTRETIEMPO - ${teamName}*\nDefensa: ${ui.reportDefense} | ${pts} pts en ${poss} pos (${ppp} PPP)\n\n${lines}`;
  navigator.clipboard.writeText(txt).then(() => showToast("✓ Resumen copiado para WhatsApp"));
});

document.getElementById("btn-save-rosters").addEventListener("click", () => {
  state.teams.home.name = document.getElementById("input-home-name").value.trim() || "MI EQUIPO";
  state.teams.away.name = document.getElementById("input-away-name").value.trim() || "RIVAL";
  state.teams.home.players = parseRosterText(document.getElementById("input-home-roster").value);
  state.teams.away.players = parseRosterText(document.getElementById("input-away-roster").value);
  saveState();
  renderAll();
  showToast("✓ Planteles actualizados");
});

document.getElementById("btn-export-json").addEventListener("click", () => {
  const fname = `live_${state.teams.home.name}_vs_${state.teams.away.name}.json`.replace(/\s+/g, "_");
  downloadFile(JSON.stringify(state, null, 2), fname, "application/json");
});

document.getElementById("btn-export-csv").addEventListener("click", () => {
  const headers = [
    "quarter",
    "defense",
    "teamName",
    "playerNum",
    "playerName",
    "playType",
    "sistema",
    "outcome",
    "pts",
    "fga",
    "fgm",
    "t3m",
    "tov",
    "pos_x",
    "pos_y",
    "zone",
    "side",
    "clip_inicio",
    "clip_fin",
  ];
  const rows = state.events.map(e => headers.map(h => JSON.stringify(e[h] ?? "")).join(","));
  const csv = [headers.join(","), ...rows].join("\n");
  const fname = `live_${state.teams.home.name}_vs_${state.teams.away.name}.csv`.replace(/\s+/g, "_");
  downloadFile(csv, fname, "text/csv;charset=utf-8;");
});

document.getElementById("btn-demo-data").addEventListener("click", () => {
  if (state.events.length && !confirm("Esto reemplaza las jugadas actuales por el partido de prueba completo. ¿Continuar?")) return;
  state.events = [];

  const samples = [
    ["home", 0, "PnR Manejador", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 68, 28, "Horns"],
    ["home", 0, "PnR Manejador", "3P", 3, 1, 1, 1, 0, "Hombre", "1C", 74, 58, "Horns"],
    ["home", 0, "PnR Manejador", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 62, 22, "Spain PnR"],
    ["home", 0, "PnR Manejador", "FT_2", 2, 0, 0, 0, 0, "Hombre", "2C", 58, 16, "Spain PnR"],
    ["home", 0, "PnR Manejador", "ERR2", 0, 1, 0, 0, 0, "Hombre", "2C", 28, 34, "Horns"],
    ["home", 0, "PnR Manejador", "TOV", 0, 0, 0, 0, 1, "Zona", "2C", 30, 48, null],
    ["home", 2, "Catch & Shoot", "3P", 3, 1, 1, 1, 0, "Hombre", "1C", 8, 14, "Stagger"],
    ["home", 2, "Catch & Shoot", "3P", 3, 1, 1, 1, 0, "Zona", "1C", 92, 15, "SLOB"],
    ["home", 2, "Catch & Shoot", "ERR3", 0, 1, 0, 0, 0, "Zona", "2C", 50, 62, "Stagger"],
    ["home", 2, "Catch & Shoot", "3P", 3, 1, 1, 1, 0, "Zona", "2C", 16, 46, "Stagger"],
    ["home", 1, "Transición", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 54, 14, null],
    ["home", 1, "Transición", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 46, 15, null],
    ["home", 1, "Transición", "FT_2", 2, 0, 0, 0, 0, "Hombre", "2C", 52, 18, null],
    ["home", 3, "Transición", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 48, 12, null],
    ["home", 4, "Poste Bajo", "ERR2", 0, 1, 0, 0, 0, "Hombre", "1C", 38, 22, "Flex"],
    ["home", 4, "Poste Bajo", "ERR2", 0, 1, 0, 0, 0, "Hombre", "1C", 60, 20, "Flex"],
    ["home", 4, "Poste Bajo", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 42, 18, "Flex"],
    ["home", 4, "Poste Bajo", "TOV", 0, 0, 0, 0, 1, "Zona", "2C", 39, 25, null],
    ["home", 3, "Rebote Ofensivo", "2P", 2, 1, 1, 0, 0, "Zona", "1C", 50, 14, null],
    ["home", 3, "PnR Continuador", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 52, 17, "Spain PnR"],
    ["home", 1, "Aislado (1vs1)", "ERR2", 0, 1, 0, 0, 0, "Hombre", "2C", 72, 32, null],
    ["home", 2, "Corte / Puerta Atrás", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 44, 16, "BLOB"],

    ["away", 0, "PnR Manejador", "3P", 3, 1, 1, 1, 0, "Hombre", "1C", 24, 54, "Horns"],
    ["away", 0, "PnR Manejador", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 32, 26, "Horns"],
    ["away", 0, "PnR Manejador", "FT_2", 2, 0, 0, 0, 0, "Hombre", "1C", 40, 18, "Horns"],
    ["away", 0, "PnR Manejador", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 28, 30, "Spain PnR"],
    ["away", 0, "PnR Manejador", "ERR3", 0, 1, 0, 0, 0, "Zona", "2C", 78, 52, null],
    ["away", 1, "Catch & Shoot", "3P", 3, 1, 1, 1, 0, "Hombre", "1C", 91, 16, "Stagger"],
    ["away", 1, "Catch & Shoot", "ERR3", 0, 1, 0, 0, 0, "Zona", "1C", 12, 18, "Stagger"],
    ["away", 1, "Catch & Shoot", "3P", 3, 1, 1, 1, 0, "Zona", "2C", 84, 44, "SLOB"],
    ["away", 2, "Aislado (1vs1)", "ERR2", 0, 1, 0, 0, 0, "Hombre", "1C", 68, 36, null],
    ["away", 2, "Aislado (1vs1)", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 62, 24, null],
    ["away", 2, "Aislado (1vs1)", "TOV", 0, 0, 0, 0, 1, "Zona", "2C", 55, 38, null],
    ["away", 2, "Aislado (1vs1)", "ERR2", 0, 1, 0, 0, 0, "Zona", "2C", 34, 34, null],
    ["away", 3, "Transición", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 49, 13, null],
    ["away", 3, "Transición", "2P", 2, 1, 1, 0, 0, "Hombre", "2C", 53, 15, null],
    ["away", 4, "Poste Bajo", "2P", 2, 1, 1, 0, 0, "Hombre", "1C", 58, 20, "Flex"],
    ["away", 4, "Poste Bajo", "ERR2", 0, 1, 0, 0, 0, "Hombre", "2C", 42, 22, "Flex"],
    ["away", 4, "Rebote Ofensivo", "FT_1", 1, 0, 0, 0, 0, "Hombre", "2C", 50, 16, null],
    ["away", 1, "PnR Continuador", "ERR2", 0, 1, 0, 0, 0, "Hombre", "2C", 48, 22, "Spain PnR"],
    ["away", 0, "PnR Manejador", "TOV", 0, 0, 0, 0, 1, "Zona", "2C", 68, 46, null],
    ["away", 3, "Corte / Puerta Atrás", "ERR2", 0, 1, 0, 0, 0, "Hombre", "2C", 56, 16, "BLOB"],
  ];

  samples.forEach(([team, pIdx, pt, out, pts, fga, fgm, t3m, tov, def, q, x, y, sistema]) => {
    const p = state.teams[team].players[pIdx] || { num: "EQ", name: "Equipo" };
    const geo = classifyCourtPoint(x, y);
    state.events.push({
      id: Date.now() + Math.random().toString(16).slice(2, 6),
      ts: new Date().toISOString(),
      quarter: q,
      defense: def,
      team,
      teamName: state.teams[team].name,
      playerNum: p.num,
      playerName: p.name,
      playType: pt,
      outcome: out,
      outcomeLabel: out,
      pts,
      fga,
      fgm,
      t3m,
      tov,
      pos_x: geo.x,
      pos_y: geo.y,
      zone: geo.zone,
      side: geo.side,
      sistema: sistema ?? null,
      clip_inicio: null,
      clip_fin: null,
    });
  });
  saveState();
  renderAll();
  showToast("✓ Demo completa cargada (42 posesiones + sistemas + mapa)");
});

document.getElementById("btn-reset-match").addEventListener("click", () => {
  if (!confirm("¿Seguro que querés borrar todas las jugadas del partido actual?")) return;
  state.events = [];
  saveState();
  renderAll();
  showToast("Partido reiniciado");
});

/* === CONEXIÓN SUPABASE === */
let cloudRosters = {};
let lastSyncedCount = null;

document.getElementById("sb-select-torneo").addEventListener("change", e => {
  state.torneo = e.target.value;
  saveState();
  document.getElementById("sb-club-selectors").classList.add("hidden");
  showToast(`Torneo activo: ${state.torneo}. Tocá "Traer Clubes de Supabase" para cargar.`);
});

document.getElementById("btn-sb-load").addEventListener("click", async () => {
  try {
    const torneo = state.torneo || "Rosarina";
    showToast(`Conectando con Supabase (${torneo})...`);
    cloudRosters = await sbFetchPlanteles(torneo);
    const clubes = Object.keys(cloudRosters);

    if (!clubes.length) {
      document.getElementById("sb-club-selectors").classList.add("hidden");
      showToast(`No hay clubes cargados todavía en ${torneo}`);
      return;
    }

    const selHome = document.getElementById("sb-select-home");
    const selAway = document.getElementById("sb-select-away");
    const opts = clubes.map(c => `<option value="${c}">${c} (${cloudRosters[c].length})</option>`).join("");
    selHome.innerHTML = opts;
    selAway.innerHTML = opts;
    if (clubes.length > 1) selAway.selectedIndex = 1;

    document.getElementById("sb-club-selectors").classList.remove("hidden");
    showToast(`✓ ${clubes.length} clubes de ${torneo} cargados desde la nube`);
  } catch (err) {
    console.error(err);
    showToast("Error al conectar con Supabase");
  }
});

document.getElementById("btn-sb-apply").addEventListener("click", () => {
  const homeClub = document.getElementById("sb-select-home").value;
  const awayClub = document.getElementById("sb-select-away").value;
  if (!homeClub || !awayClub) return;

  state.teams.home = { name: homeClub, players: [...cloudRosters[homeClub]] };
  state.teams.away = { name: awayClub, players: [...cloudRosters[awayClub]] };
  saveState();
  renderAll();
  showToast(`✓ Cargados ${homeClub} vs ${awayClub} (${state.torneo})`);
});

document.getElementById("btn-add-player").addEventListener("click", async () => {
  const side = document.getElementById("add-p-team").value;
  const num = document.getElementById("add-p-num").value.trim();
  const name = document.getElementById("add-p-name").value.trim();
  if (!name) return showToast("Escribí el apellido del jugador");

  const clubName = state.teams[side].name;
  const torneo = state.torneo || "Rosarina";
  state.teams[side].players.push({ num, name });
  saveState();
  renderAll();

  document.getElementById("add-p-num").value = "";
  document.getElementById("add-p-name").value = "";

  try {
    await sbAgregarJugador(clubName, num, name, torneo);
    showToast(`✓ #${num} ${name} guardado en ${clubName} (${torneo})`);
  } catch (err) {
    console.error(err);
    showToast("✓ Sumado local (sin conexión a la nube)");
  }
});

document.getElementById("btn-sb-sync").addEventListener("click", async () => {
  if (!state.events.length) return showToast("Cargá al menos 1 jugada antes de guardar");
  if (lastSyncedCount === state.events.length) {
    if (!confirm("Ya guardaste este partido con la misma cantidad de jugadas. ¿Querés guardarlo otra vez?")) return;
  }

  const btn = document.getElementById("btn-sb-sync");
  const textoOriginal = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Guardando...";

  try {
    const torneo = state.torneo || "Rosarina";
    showToast(`Guardando partido (${torneo}) en Supabase...`);
    const matchId = await sbGuardarPartido(state.teams.home.name, state.teams.away.name, state.events, torneo);
    lastSyncedCount = state.events.length;
    showToast(`✓ Partido #${matchId} (${torneo}) guardado (${state.events.length} jugadas)`);
    loadCloudMatches(true);
  } catch (err) {
    console.error(err);
    showToast("Error al guardar partido en Supabase");
  } finally {
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
});

document.getElementById("sb-filter-torneo").addEventListener("change", e => {
  selectedMatchTorneo = e.target.value;
  selectedMatchTeam = "Todos";
  renderMatchesList();
});

document.getElementById("sb-filter-team").addEventListener("change", e => {
  selectedMatchTeam = e.target.value;
  renderMatchesList();
});

document.getElementById("btn-sb-clear-film-room").addEventListener("click", async () => {
  const btn = document.getElementById("btn-sb-clear-film-room");
  btn.disabled = true;
  btn.textContent = "Apagando...";
  try {
    await sbApagarTodosFilmRoom();
    await loadCloudMatches(true);
    showToast("✓ Todos los partidos apagados del Film Room");
  } catch (err) {
    console.error(err);
    showToast("Error al apagar partidos en Supabase");
    renderMatchesList();
  }
});

document.getElementById("btn-sb-refresh-matches").addEventListener("click", () => {
  loadCloudMatches(false);
});

async function autoLoadRostersIfNeeded() {
  const isGeneric =
    state.teams.home.players.length === 0 ||
    state.teams.home.players.some(p => p.name === "Pérez" && p.num === "4");

  if (!isGeneric) return;

  try {
    const torneo = state.torneo || "Rosarina";
    cloudRosters = await sbFetchPlanteles(torneo);
    const clubes = Object.keys(cloudRosters);
    if (!clubes.length) return;

    const homeKey = clubes.find(c => c.toUpperCase().includes("TALA")) || clubes[0];
    const awayKey = clubes.find(c => c.toUpperCase().includes("TEMPERLEY")) || clubes.find(c => c !== homeKey) || clubes[0];

    state.teams.home = { name: homeKey, players: [...cloudRosters[homeKey]] };
    state.teams.away = { name: awayKey, players: [...cloudRosters[awayKey]] };
    saveState();
    renderAll();

    const selHome = document.getElementById("sb-select-home");
    const selAway = document.getElementById("sb-select-away");
    const opts = clubes.map(c => `<option value="${c}">${c} (${cloudRosters[c].length})</option>`).join("");
    selHome.innerHTML = opts;
    selAway.innerHTML = opts;
    selHome.value = homeKey;
    selAway.value = awayKey;
    document.getElementById("sb-club-selectors").classList.remove("hidden");
  } catch (err) {
    console.warn("Auto-carga de planteles omitida (sin conexión):", err);
  }
}

renderAll();
autoLoadRostersIfNeeded();