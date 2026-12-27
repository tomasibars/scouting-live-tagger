const SUPABASE_URL = "https://lanukryzdeoxhvcwrjso.supabase.co";
const SUPABASE_KEY = "sb_publishable_t3oOajI6-rq3fZZRts-izg_B1C3cVsj";
const TEMPORADA_ACTUAL = 2026;

const SB_HEADERS = {
  apikey: SUPABASE_KEY,
  "Content-Type": "application/json",
};

// 1. Trae todos los planteles de la temporada y torneo seleccionados agrupados por club
async function sbFetchPlanteles(torneo = "Rosarina") {
  const encodedTorneo = encodeURIComponent(torneo);
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/planteles?temporada=eq.${TEMPORADA_ACTUAL}&torneo=eq.${encodedTorneo}&select=equipo,numero,nombre&order=equipo.asc,nombre.asc`,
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

// 2. Agrega un jugador nuevo (refuerzo o juvenil) en la temporada y torneo actuales
async function sbAgregarJugador(equipo, numero, nombre, torneo = "Rosarina") {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/planteles?on_conflict=temporada,torneo,equipo,nombre`,
    {
      method: "POST",
      headers: { ...SB_HEADERS, Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify([{ temporada: TEMPORADA_ACTUAL, torneo, equipo, numero, nombre }]),
    }
  );
  if (!res.ok) throw new Error(`Error al guardar jugador (${res.status})`);
}

// 3. Guarda el partido completo y todas sus jugadas (con o sin coordenadas espaciales, sistema y timestamps de clip)
async function sbGuardarPartido(local, visitante, events, torneo = "Rosarina") {
  const resMatch = await fetch(`${SUPABASE_URL}/rest/v1/partidos`, {
    method: "POST",
    headers: { ...SB_HEADERS, Prefer: "return=representation" },
    body: JSON.stringify([
      { temporada: TEMPORADA_ACTUAL, torneo, local, visitante, estado: "finalizado" },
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
    clip_inicio: e.clip_inicio ?? null,
    clip_fin: e.clip_fin ?? null,
  }));

  const resEv = await fetch(`${SUPABASE_URL}/rest/v1/eventos_tacticos`, {
    method: "POST",
    headers: SB_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!resEv.ok) throw new Error(`Error al guardar jugadas (${resEv.status})`);

  return match.id;
}

// 4. Lista todos los partidos guardados de la temporada actual (opcionalmente filtrados por torneo)
async function sbFetchPartidos(torneo = null) {
  const filtroTorneo = torneo ? `&torneo=eq.${encodeURIComponent(torneo)}` : "";
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/partidos?temporada=eq.${TEMPORADA_ACTUAL}${filtroTorneo}&order=id.desc`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error(`Error al leer partidos (${res.status})`);
  return res.json();
}

// 5. Prende o apaga un partido en el Film Room (modo acumulativo: permite varios activos a la vez)
async function sbSetFilmRoomActivo(matchId, activar) {
  const resUpdate = await fetch(
    `${SUPABASE_URL}/rest/v1/partidos?id=eq.${matchId}`,
    {
      method: "PATCH",
      headers: SB_HEADERS,
      body: JSON.stringify({ activo_film_room: activar }),
    }
  );
  if (!resUpdate.ok) throw new Error(`Error al actualizar partido #${matchId} (${resUpdate.status})`);
}

// 6. Apaga todos los partidos activos del Film Room de la temporada actual
async function sbApagarTodosFilmRoom() {
  const resReset = await fetch(
    `${SUPABASE_URL}/rest/v1/partidos?temporada=eq.${TEMPORADA_ACTUAL}&activo_film_room=eq.true`,
    {
      method: "PATCH",
      headers: SB_HEADERS,
      body: JSON.stringify({ activo_film_room: false }),
    }
  );
  if (!resReset.ok) throw new Error(`Error al apagar partidos del Film Room (${resReset.status})`);
}

// 7. Trae todo el historial táctico de un equipo en la temporada (opcionalmente filtrados por torneo)
async function sbFetchEventosEquipo(equipoNombre, torneo = null) {
  const encoded = encodeURIComponent(equipoNombre);
  const filtroTorneo = torneo ? `&partidos.torneo=eq.${encodeURIComponent(torneo)}` : "";
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/eventos_tacticos?equipo_nombre=eq.${encoded}&select=*,partidos!inner(temporada,torneo,local,visitante)&partidos.temporada=eq.${TEMPORADA_ACTUAL}${filtroTorneo}`,
    { headers: SB_HEADERS }
  );
  if (!res.ok) throw new Error(`Error al leer historial de ${equipoNombre} (${res.status})`);
  return res.json();
}