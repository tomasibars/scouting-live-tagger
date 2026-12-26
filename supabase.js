const SUPABASE_URL = "https://lanukryzdeoxhvcwrjso.supabase.co";
const SUPABASE_KEY = "sb_publishable_t3oOajI6-rq3fZZRts-izg_B1C3cVsj";
const TEMPORADA_ACTUAL = 2026;

const SB_HEADERS = {
  apikey: SUPABASE_KEY,
  "Content-Type": "application/json",
};

// 1. Trae todos los planteles de la temporada actual agrupados por club
async function sbFetchPlanteles() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/planteles?temporada=eq.${TEMPORADA_ACTUAL}&select=equipo,numero,nombre&order=equipo.asc,nombre.asc`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error(`Error al leer planteles (${res.status})`);
  const rows = await res.json();

  const byClub = {};
  rows.forEach((r) => {
    if (!byClub[r.equipo]) byClub[r.equipo] = [];
    byClub[r.equipo].push({ num: r.numero || "", name: r.nombre });
  });
  return byClub;
}

// 2. Agrega un jugador nuevo (refuerzo o juvenil) en la temporada actual
async function sbAgregarJugador(equipo, numero, nombre) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/planteles?on_conflict=temporada,equipo,nombre`,
    {
      method: "POST",
      headers: { ...SB_HEADERS, Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify([{ temporada: TEMPORADA_ACTUAL, equipo, numero, nombre }]),
    }
  );
  if (!res.ok) throw new Error(`Error al guardar jugador (${res.status})`);
}

// 3. Guarda el partido completo y todas sus jugadas (con o sin coordenadas espaciales y sistema)
async function sbGuardarPartido(local, visitante, events) {
  const resMatch = await fetch(`${SUPABASE_URL}/rest/v1/partidos`, {
    method: "POST",
    headers: { ...SB_HEADERS, Prefer: "return=representation" },
    body: JSON.stringify([
      { temporada: TEMPORADA_ACTUAL, local, visitante, estado: "finalizado" },
    ]),
  });
  if (!resMatch.ok) throw new Error(`Error al crear partido (${resMatch.status})`);
  const [match] = await resMatch.json();

  if (!events.length) return match.id;

  const payload = events.map((e) => ({
    partido_id: match.id,
    cuarto: e.quarter,
    defensa: e.defense,
    equipo_lado: e.team,
    equipo_nombre: e.teamName,
    jugador_num: e.playerNum,
    jugador_nombre: e.playerName,
    tipo_jugada: e.playType,
    resultado: e.outcome,
    pts: e.pts,
    fga: e.fga,
    fgm: e.fgm,
    t3m: e.t3m,
    tov: e.tov,
    pos_x: e.pos_x ?? null,
    pos_y: e.pos_y ?? null,
    zona: e.zone ?? null,
    lado: e.side ?? null,
    sistema: e.sistema ?? null,
  }));

  const resEv = await fetch(`${SUPABASE_URL}/rest/v1/eventos_tacticos`, {
    method: "POST",
    headers: SB_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!resEv.ok) throw new Error(`Error al guardar jugadas (${resEv.status})`);

  return match.id;
}

// 4. Lista todos los partidos guardados de la temporada actual
async function sbFetchPartidos() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/partidos?temporada=eq.${TEMPORADA_ACTUAL}&order=id.desc`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error(`Error al leer partidos (${res.status})`);
  return res.json();
}

// 5. Trae todo el historial táctico de un equipo en la temporada (para scouting acumulado)
async function sbFetchEventosEquipo(equipoNombre) {
  const encoded = encodeURIComponent(equipoNombre);
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/eventos_tacticos?equipo_nombre=eq.${encoded}&select=*,partidos!inner(temporada,local,visitante)&partidos.temporada=eq.${TEMPORADA_ACTUAL}`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error(`Error al leer historial de ${equipoNombre} (${res.status})`);
  return res.json();
}