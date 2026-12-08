require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const API_BASE = "https://api.football-data.org/v4";
const API_KEY = process.env.FOOTBALL_DATA_API_KEY || "";

// Optional second source (API-Football / API-Sports direct)
const APIFOOTBALL_BASE = process.env.APIFOOTBALL_BASE || "https://v3.football.api-sports.io";
const APIFOOTBALL_KEY = process.env.APIFOOTBALL_KEY || process.env.API_FOOTBALL_KEY || "";

// Supported competitions (football-data.org codes)
const LEAGUES = {
  PL: { code: "PL", name: "Premier League", country: "Inglaterra" },
  PD: { code: "PD", name: "LaLiga", country: "España" },
  SA: { code: "SA", name: "Serie A", country: "Italia" },
  BL1: { code: "BL1", name: "Bundesliga", country: "Alemania" },
  FL1: { code: "FL1", name: "Ligue 1", country: "Francia" },
  CL: { code: "CL", name: "UEFA Champions League", country: "Europa" },
  EL: { code: "EL", name: "UEFA Europa League", country: "Europa" },
  PPL: { code: "PPL", name: "Primeira Liga", country: "Portugal" },
  DED: { code: "DED", name: "Eredivisie", country: "Países Bajos" },
};

// Mapping for API-Football (league IDs / names can vary by season; we resolve by name+season when possible)
const APIFOOTBALL_LEAGUES = {
  PL: { id: 39, name: "Premier League", country: "England", type: "League" },
  PD: { id: 140, name: "La Liga", country: "Spain", type: "League" },
  SA: { id: 135, name: "Serie A", country: "Italy", type: "League" },
  BL1: { id: 78, name: "Bundesliga", country: "Germany", type: "League" },
  FL1: { id: 61, name: "Ligue 1", country: "France", type: "League" },
  PPL: { id: 94, name: "Primeira Liga", country: "Portugal", type: "League" },
  DED: { id: 88, name: "Eredivisie", country: "Netherlands", type: "League" },
  CL: { id: 2, name: "UEFA Champions League", country: "World", type: "Cup" },
  EL: { id: 3, name: "UEFA Europa League", country: "World", type: "Cup" },
};

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Simple in-memory cache to respect free-tier rate limits (10 req/min)
const cache = new Map();
function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}
function setCache(key, value, ttlMs) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function apiFetch(endpoint) {
  if (!API_KEY) {
    const err = new Error("Falta FOOTBALL_DATA_API_KEY. Configúrala en .env (local) o en las variables de entorno del hosting (ej. Vercel).");
    err.status = 400;
    throw err;
  }
  const url = `${API_BASE}${endpoint}`;
  const cached = getCache(url);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: { "X-Auth-Token": API_KEY },
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const err = new Error(data.message || `Error API football-data.org (${res.status})`);
    err.status = res.status;
    err.details = data;
    throw err;
  }

  // Cache: standings/scheduled 5 min, finished 30 min
  const ttl = /status=FINISHED/.test(endpoint) ? 30 * 60 * 1000 : 5 * 60 * 1000;
  setCache(url, data, ttl);
  return data;
}

function hasApiFootball() {
  return Boolean(APIFOOTBALL_KEY);
}

async function apiFootballFetch(pathname, params = {}, ttlMs = 10 * 60 * 1000) {
  if (!APIFOOTBALL_KEY) {
    const err = new Error("Falta APIFOOTBALL_KEY en el archivo .env");
    err.status = 400;
    throw err;
  }
  const url = new URL(pathname, APIFOOTBALL_BASE);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const cacheKey = url.toString();
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: {
      "x-apisports-key": APIFOOTBALL_KEY,
      "Accept": "application/json",
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { message: text }; }
  if (!res.ok) {
    const err = new Error(data?.message || data?.errors?.token || `Error API-Football (${res.status})`);
    err.status = res.status;
    err.details = data;
    throw err;
  }
  // API-Football sometimes returns errors in body with 200
  if (data && data.errors && typeof data.errors === "object" && Object.keys(data.errors).length > 0) {
    data.__apiFootballErrors = data.errors;
  }
  setCache(cacheKey, data, ttlMs);
  return data;
}

function normName(s) {
  return String(s || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function teamNameSimilarity(a, b) {
  const na = normName(a);
  const nb = normName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.92;
  const ta = new Set(na.split(" ").filter(Boolean));
  const tb = new Set(nb.split(" ").filter(Boolean));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = new Set([...ta, ...tb]).size || 1;
  return inter / union;
}

function extractSeasonYear(fdMatches) {
  for (const m of fdMatches || []) {
    const d = m?.season?.startDate || m?.utcDate;
    if (!d) continue;
    const y = new Date(d).getUTCFullYear();
    if (Number.isFinite(y) && y > 2000) return y;
  }
  return new Date().getUTCFullYear();
}

async function resolveApiFootballLeagueSeason(leagueCode, seasonYear) {
  const meta = APIFOOTBALL_LEAGUES[leagueCode];
  if (!meta) return null;
  // Try direct league+season first
  try {
    const direct = await apiFootballFetch("/leagues", { id: meta.id, season: seasonYear }, 6 * 60 * 60 * 1000);
    if (Array.isArray(direct?.response) && direct.response.length) {
      return { leagueId: meta.id, season: seasonYear, name: direct.response[0]?.league?.name || meta.name };
    }
  } catch (_) { /* fallback below */ }
  // Fallback: search by name and pick matching season
  try {
    const byName = await apiFootballFetch("/leagues", { search: meta.name }, 6 * 60 * 60 * 1000);
    const candidates = Array.isArray(byName?.response) ? byName.response : [];
    for (const c of candidates) {
      const name = c?.league?.name || "";
      const country = c?.country?.name || "";
      const sim = teamNameSimilarity(name, meta.name);
      const countryOk = !meta.country || !country || normName(country) === normName(meta.country) || meta.country === "World";
      if (sim >= 0.6 && countryOk) {
        const seasons = Array.isArray(c?.seasons) ? c.seasons : [];
        const hit = seasons.find((s) => Number(s?.year) === Number(seasonYear));
        if (hit) return { leagueId: c.league.id, season: seasonYear, name: c.league.name };
      }
    }
  } catch (_) { /* ignore */ }
  // Last resort: return configured id/season (may still work for some endpoints)
  return { leagueId: meta.id, season: seasonYear, name: meta.name, guessed: true };
}

async function getApiFootballFixturesMap(leagueCode, seasonYear) {
  const resolved = await resolveApiFootballLeagueSeason(leagueCode, seasonYear);
  if (!resolved?.leagueId) return { map: new Map(), resolved: null };
  const data = await apiFootballFetch("/fixtures", { league: resolved.leagueId, season: resolved.season }, 10 * 60 * 1000);
  const fixtures = Array.isArray(data?.response) ? data.response : [];
  const map = new Map();
  for (const fx of fixtures) {
    const home = fx?.teams?.home?.name || "";
    const away = fx?.teams?.away?.name || "";
    const key = `${normName(home)}|${normName(away)}`;
    if (key !== "|") map.set(key, fx);
  }
  return { map, resolved, fixturesCount: fixtures.length };
}

function findApiFootballFixture(fixturesMap, homeName, awayName) {
  const key = `${normName(homeName)}|${normName(awayName)}`;
  if (fixturesMap.has(key)) return { fixture: fixturesMap.get(key), score: 1 };
  // fuzzy fallback
  let best = null;
  let bestScore = 0;
  for (const fx of fixturesMap.values()) {
    const hs = teamNameSimilarity(homeName, fx?.teams?.home?.name);
    const as = teamNameSimilarity(awayName, fx?.teams?.away?.name);
    const score = (hs + as) / 2;
    if (score > bestScore) { bestScore = score; best = fx; }
  }
  if (best && bestScore >= 0.78) return { fixture: best, score: bestScore };
  return { fixture: null, score: bestScore };
}

function availabilityFromInjuries(injuriesResponse, homeTeamId, awayTeamId) {
  const list = Array.isArray(injuriesResponse?.response) ? injuriesResponse.response : [];
  let homeCount = 0, awayCount = 0;
  const homeNames = [];
  const awayNames = [];
  for (const it of list) {
    const tid = it?.team?.id;
    const player = it?.player?.name;
    const type = (it?.player?.type || it?.player?.reason || "").toString().toLowerCase();
    // Count injuries/doubts (lineup impact is approximate)
    const weight = type.includes("missing") ? 1 : 1;
    if (tid === homeTeamId) { homeCount += weight; if (player && homeNames.length < 3) homeNames.push(player); }
    else if (tid === awayTeamId) { awayCount += weight; if (player && awayNames.length < 3) awayNames.push(player); }
  }
  // Simple heuristic: each absence reduces expected goals slightly, capped.
  const homeAvailability = clamp(1 - homeCount * 0.015, 0.82, 1);
  const awayAvailability = clamp(1 - awayCount * 0.015, 0.82, 1);
  return {
    homeAvailability,
    awayAvailability,
    homeInjuries: homeCount,
    awayInjuries: awayCount,
    homeSample: homeNames,
    awaySample: awayNames,
  };
}

function summarizeLineups(lineupsResponse, homeTeamId, awayTeamId) {
  const list = Array.isArray(lineupsResponse?.response) ? lineupsResponse.response : [];
  if (!list.length) return { available: false };
  const byTeam = {};
  for (const l of list) {
    const tid = l?.team?.id;
    if (!tid) continue;
    const starters = Array.isArray(l?.startXI) ? l.startXI.length : null;
    const formation = l?.formation || null;
    byTeam[tid] = { formation, starters, coach: l?.coach?.name || null };
  }
  return {
    available: Boolean(byTeam[homeTeamId] || byTeam[awayTeamId]),
    home: byTeam[homeTeamId] || null,
    away: byTeam[awayTeamId] || null,
  };
}

function parseOdds(oddsResponse) {
  const books = Array.isArray(oddsResponse?.response) ? oddsResponse.response : [];
  if (!books.length) return { available: false };
  // Try to find 1X2 odds (Match Winner) from first bookmaker that has it
  for (const item of books) {
    const bookmakers = Array.isArray(item?.bookmakers) ? item.bookmakers : [];
    for (const bm of bookmakers) {
      const bets = Array.isArray(bm?.bets) ? bm.bets : [];
      const matchWinner = bets.find((b) => /match winner|1x2/i.test(String(b?.name || "")));
      if (!matchWinner) continue;
      const values = Array.isArray(matchWinner.values) ? matchWinner.values : [];
      const home = values.find((v) => String(v?.value).toLowerCase() === "home");
      const draw = values.find((v) => String(v?.value).toLowerCase() === "draw");
      const away = values.find((v) => String(v?.value).toLowerCase() === "away");
      const oh = Number(home?.odd);
      const od = Number(draw?.odd);
      const oa = Number(away?.odd);
      if ([oh, od, oa].every((n) => Number.isFinite(n) && n > 1)) {
        const invH = 1 / oh, invD = 1 / od, invA = 1 / oa;
        const sum = invH + invD + invA;
        return {
          available: true,
          bookmaker: bm?.name || null,
          odds: { home: oh, draw: od, away: oa },
          impliedProbabilities: {
            homeWin: round1((invH / sum) * 100),
            draw: round1((invD / sum) * 100),
            awayWin: round1((invA / sum) * 100),
          },
        };
      }
    }
  }
  return { available: false };
}

// --- Prediction model (Poisson + Elo blend) ---
function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function poisson(k, lambda) {
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}
function clamp(x, min, max) {
  return Math.max(min, Math.min(max, x));
}
function round2(x) { return +x.toFixed(2); }
function round1(x) { return +x.toFixed(1); }

function normalize1x2(homeWin, draw, awayWin) {
  const total = homeWin + draw + awayWin;
  if (!total || !Number.isFinite(total)) return { homeWin: 1 / 3, draw: 1 / 3, awayWin: 1 / 3 };
  return { homeWin: homeWin / total, draw: draw / total, awayWin: awayWin / total };
}

function loadManualAdjustments() {
  // Optional local file for injuries/lineups/rest overrides when no external source is configured.
  // Format:
  // { "teams": { "64": { "availability": 0.95, "note": "Baja 1 delantero" } }, "matches": { "123": { "homeAvailability":0.9 } } }
  try {
    const p = path.join(__dirname, "data", "adjustments.json");
    if (!fs.existsSync(p)) return { teams: {}, matches: {} };
    const raw = fs.readFileSync(p, "utf8");
    const parsed = JSON.parse(raw);
    return {
      teams: parsed.teams && typeof parsed.teams === "object" ? parsed.teams : {},
      matches: parsed.matches && typeof parsed.matches === "object" ? parsed.matches : {},
    };
  } catch {
    return { teams: {}, matches: {} };
  }
}

function buildTeamStats(matches) {
  // matches: finished matches with score.fullTime.home/away
  const teams = {};
  let totalHomeGoals = 0;
  let totalAwayGoals = 0;
  let matchCount = 0;

  function ensure(id, name, crest) {
    if (!teams[id]) {
      teams[id] = {
        id,
        name,
        crest,
        played: 0,
        homePlayed: 0,
        awayPlayed: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        homeGoalsFor: 0,
        homeGoalsAgainst: 0,
        awayGoalsFor: 0,
        awayGoalsAgainst: 0,
        form: [], // last results as points: 3/1/0 (most recent last)
        elo: 1500,
        lastMatchAt: null,
      };
    }
    // keep latest name/crest seen
    if (name) teams[id].name = name;
    if (crest) teams[id].crest = crest;
    return teams[id];
  }

  // Sort by date ascending so form/elo are chronological
  const sorted = [...matches]
    .filter((m) => m && m.status === "FINISHED")
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

  for (const m of sorted) {
    const hg = m.score?.fullTime?.home;
    const ag = m.score?.fullTime?.away;
    if (hg == null || ag == null) continue;
    if (!m.homeTeam?.id || !m.awayTeam?.id) continue;

    const home = ensure(m.homeTeam.id, m.homeTeam.name, m.homeTeam.crest);
    const away = ensure(m.awayTeam.id, m.awayTeam.name, m.awayTeam.crest);

    matchCount++;
    totalHomeGoals += hg;
    totalAwayGoals += ag;

    home.played++; home.homePlayed++;
    away.played++; away.awayPlayed++;

    home.goalsFor += hg; home.goalsAgainst += ag;
    home.homeGoalsFor += hg; home.homeGoalsAgainst += ag;

    away.goalsFor += ag; away.goalsAgainst += hg;
    away.awayGoalsFor += ag; away.awayGoalsAgainst += hg;

    const homePts = hg > ag ? 3 : hg === ag ? 1 : 0;
    const awayPts = ag > hg ? 3 : ag === hg ? 1 : 0;
    home.form.push(homePts);
    away.form.push(awayPts);

    const t = new Date(m.utcDate).getTime();
    if (Number.isFinite(t)) {
      home.lastMatchAt = t;
      away.lastMatchAt = t;
    }
  }

  const avgHomeGoals = matchCount ? totalHomeGoals / matchCount : 1.35;
  const avgAwayGoals = matchCount ? totalAwayGoals / matchCount : 1.15;
  const leagueAvgFor = matchCount ? (totalHomeGoals + totalAwayGoals) / (2 * matchCount) : 1.25;

  // Elo pass (separate loop so we use same match ordering cleanly)
  const ELO_BASE = 1500;
  const ELO_K = 20;
  const HOME_ADV = 65; // elo points
  for (const m of sorted) {
    const hg = m.score?.fullTime?.home;
    const ag = m.score?.fullTime?.away;
    if (hg == null || ag == null) continue;
    const home = teams[m.homeTeam.id];
    const away = teams[m.awayTeam.id];
    if (!home || !away) continue;

    const homeRating = (home.elo ?? ELO_BASE) + HOME_ADV;
    const awayRating = (away.elo ?? ELO_BASE);
    const expectedHome = 1 / (1 + Math.pow(10, (awayRating - homeRating) / 400));
    const expectedAway = 1 - expectedHome;

    let actualHome = 0.5;
    if (hg > ag) actualHome = 1;
    else if (hg < ag) actualHome = 0;
    const actualAway = 1 - actualHome;

    // goal-difference multiplier (damps big swings a bit)
    const gd = Math.abs(hg - ag);
    const margin = gd <= 1 ? 1 : gd === 2 ? 1.2 : 1 + (gd - 2) * 0.1;

    home.elo = (home.elo ?? ELO_BASE) + ELO_K * margin * (actualHome - expectedHome);
    away.elo = (away.elo ?? ELO_BASE) + ELO_K * margin * (actualAway - expectedAway);
  }

  for (const t of Object.values(teams)) {
    const played = t.played || 1;
    const homePlayed = t.homePlayed || 1;
    const awayPlayed = t.awayPlayed || 1;

    t.attackStrength = (t.goalsFor / played) / (leagueAvgFor || 1);
    t.defenseStrength = (t.goalsAgainst / played) / (leagueAvgFor || 1);
    t.homeAttackStrength = (t.homeGoalsFor / homePlayed) / (avgHomeGoals || 1);
    t.homeDefenseStrength = (t.homeGoalsAgainst / homePlayed) / (avgAwayGoals || 1);
    t.awayAttackStrength = (t.awayGoalsFor / awayPlayed) / (avgAwayGoals || 1);
    t.awayDefenseStrength = (t.awayGoalsAgainst / awayPlayed) / (avgHomeGoals || 1);

    const last5 = t.form.slice(-5);
    t.formPoints = last5.reduce((a, b) => a + b, 0);
    t.formRating = last5.length ? t.formPoints / (last5.length * 3) : 0.5; // 0..1
  }

  return { teams, avgHomeGoals, avgAwayGoals, leagueAvgFor, matchCount };
}

function predictMatch(homeId, awayId, stats, options = {}) {
  const home = stats.teams[homeId];
  const away = stats.teams[awayId];
  const { avgHomeGoals, avgAwayGoals } = stats;

  // Fallback when team has no history (e.g. newly promoted / missing)
  if (!home || !away || home.played < 3 || away.played < 3) {
    return {
      available: false,
      reason: "Datos insuficientes para este equipo en la temporada.",
      homeGoalsExpected: null,
      awayGoalsExpected: null,
      probabilities: null,
    };
  }

  // Expected goals using attack/defense strengths with home/away split
  let homeExp = avgHomeGoals * home.homeAttackStrength * away.awayDefenseStrength;
  let awayExp = avgAwayGoals * away.awayAttackStrength * home.homeDefenseStrength;

  // Small form adjustment (max +/- 10%)
  const formDiff = (home.formRating - away.formRating); // -1..1
  homeExp *= 1 + clamp(formDiff * 0.10, -0.10, 0.10);
  awayExp *= 1 - clamp(formDiff * 0.10, -0.10, 0.10);

  // Rest / congestion adjustment (uses last finished match date; football-data schedule is our only live source)
  const matchDateMs = options.matchDate ? new Date(options.matchDate).getTime() : null;
  let restFactorHome = 1;
  let restFactorAway = 1;
  let homeRestDays = null;
  let awayRestDays = null;
  if (Number.isFinite(matchDateMs)) {
    if (Number.isFinite(home.lastMatchAt)) {
      homeRestDays = Math.max(0, (matchDateMs - home.lastMatchAt) / (24 * 3600 * 1000));
      if (homeRestDays < 3) restFactorHome = 0.96;
      else if (homeRestDays >= 7) restFactorHome = 1.01;
    }
    if (Number.isFinite(away.lastMatchAt)) {
      awayRestDays = Math.max(0, (matchDateMs - away.lastMatchAt) / (24 * 3600 * 1000));
      if (awayRestDays < 3) restFactorAway = 0.96;
      else if (awayRestDays >= 7) restFactorAway = 1.01;
    }
  }
  homeExp *= restFactorHome;
  awayExp *= restFactorAway;

  // Manual availability adjustments (for injuries/lineups when provided via data/adjustments.json)
  // Values are multipliers around 1.0 (e.g. 0.92 = notable absences). Clamped for safety.
  const adj = options.adjustments || {};
  const teamAdj = adj.teams || {};
  const matchAdj = (adj.matches || {})[String(options.matchId || "")] || {};
  const homeAvail = clamp(Number(matchAdj.homeAvailability ?? teamAdj[String(homeId)]?.availability ?? 1), 0.75, 1.05);
  const awayAvail = clamp(Number(matchAdj.awayAvailability ?? teamAdj[String(awayId)]?.availability ?? 1), 0.75, 1.05);
  homeExp *= homeAvail;
  awayExp *= awayAvail;

  // Keep within sane bounds
  homeExp = clamp(homeExp, 0.2, 4.0);
  awayExp = clamp(awayExp, 0.15, 3.5);

  // Poisson matrix up to 8 goals each
  const maxGoals = 8;
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over25 = 0;
  let bttsYes = 0;
  const scoreMatrix = [];

  for (let i = 0; i <= maxGoals; i++) {
    const pHome = poisson(i, homeExp);
    for (let j = 0; j <= maxGoals; j++) {
      const p = pHome * poisson(j, awayExp);
      scoreMatrix.push({ home: i, away: j, prob: p });
      if (i > j) homeWin += p;
      else if (i === j) draw += p;
      else awayWin += p;
      if (i + j >= 3) over25 += p;
      if (i > 0 && j > 0) bttsYes += p;
    }
  }

  const pNorm = normalize1x2(homeWin, draw, awayWin);
  homeWin = pNorm.homeWin; draw = pNorm.draw; awayWin = pNorm.awayWin;

  // Elo-based 1X2 (for blend) - gives a second signal beyond pure goals model
  const homeAdv = 65;
  const eloDiff = ((home.elo ?? 1500) + homeAdv) - (away.elo ?? 1500);
  const eloHome = 1 / (1 + Math.pow(10, (-eloDiff) / 400));
  const eloAway = 1 - eloHome;
  // Draw prior depends on competitiveness
  const closeness = 1 - Math.min(1, Math.abs(eloDiff) / 500); // 0..1
  const drawPrior = clamp(0.20 + 0.10 * closeness, 0.18, 0.32);
  const eloHomeWin = eloHome * (1 - drawPrior);
  const eloAwayWin = eloAway * (1 - drawPrior);
  const eloDraw = drawPrior;
  const eNorm = normalize1x2(eloHomeWin, eloDraw, eloAwayWin);

  // Blend Poisson + Elo (Poisson carries goal info; Elo stabilizes team strength)
  const W_POISSON = 0.7;
  const W_ELO = 0.3;
  const blended = normalize1x2(
    homeWin * W_POISSON + eNorm.homeWin * W_ELO,
    draw * W_POISSON + eNorm.draw * W_ELO,
    awayWin * W_POISSON + eNorm.awayWin * W_ELO
  );

  // Most likely scores
  scoreMatrix.sort((a, b) => b.prob - a.prob);
  const topScores = scoreMatrix.slice(0, 3).map((s) => ({
    score: `${s.home}-${s.away}`,
    probability: round1(s.prob * 100),
  }));

  // Confidence heuristic (data volume + separation + goal signal)
  const maxProb = Math.max(blended.homeWin, blended.draw, blended.awayWin);
  const separation = maxProb - (blended.homeWin + blended.draw + blended.awayWin - maxProb) / 2; // rough
  const dataFactor = clamp((Math.min(home.played, away.played) - 3) / 15, 0, 1);
  const confidenceScore = clamp(0.35 + dataFactor * 0.35 + clamp((maxProb - 0.33) * 0.9, 0, 0.25) + clamp(separation * 0.2, 0, 0.1), 0.25, 0.95);
  const confidenceLabel = confidenceScore >= 0.7 ? "Alta" : confidenceScore >= 0.5 ? "Media" : "Baja";

  return {
    available: true,
    model: "Poisson+Elo (blend)",
    homeGoalsExpected: round2(homeExp),
    awayGoalsExpected: round2(awayExp),
    probabilities: {
      homeWin: round1(blended.homeWin * 100),
      draw: round1(blended.draw * 100),
      awayWin: round1(blended.awayWin * 100),
    },
    topScores,
    markets: {
      over25: round1(over25 * 100),
      under25: round1((1 - over25) * 100),
      bttsYes: round1(bttsYes * 100),
      bttsNo: round1((1 - bttsYes) * 100),
    },
    confidence: {
      score: round1(confidenceScore * 100),
      label: confidenceLabel,
    },
    elo: {
      home: Math.round(home.elo ?? 1500),
      away: Math.round(away.elo ?? 1500),
    },
    adjustments: {
      homeRestDays: homeRestDays == null ? null : round1(homeRestDays),
      awayRestDays: awayRestDays == null ? null : round1(awayRestDays),
      homeAvailability: round2(homeAvail),
      awayAvailability: round2(awayAvail),
    },
    form: {
      home: home.form.slice(-5).map((p) => (p === 3 ? "W" : p === 1 ? "D" : "L")),
      away: away.form.slice(-5).map((p) => (p === 3 ? "W" : p === 1 ? "D" : "L")),
    },
  };
}

function outcomeFromScore(hg, ag) {
  if (hg > ag) return "home";
  if (hg < ag) return "away";
  return "draw";
}

function brier1x2(probs, outcome) {
  // probs in 0..1
  const o = { home: outcome === "home" ? 1 : 0, draw: outcome === "draw" ? 1 : 0, away: outcome === "away" ? 1 : 0 };
  return Math.pow(probs.homeWin - o.home, 2) + Math.pow(probs.draw - o.draw, 2) + Math.pow(probs.awayWin - o.away, 2);
}

function logLoss1x2(probs, outcome) {
  const eps = 1e-6;
  const p = outcome === "home" ? probs.homeWin : outcome === "away" ? probs.awayWin : probs.draw;
  return -Math.log(Math.max(eps, Math.min(1 - eps, p)));
}

function runBacktest(finishedMatches, options = {}) {
  const minTrain = Math.max(20, Number(options.minTrain || 40));
  const limit = Math.max(10, Math.min(200, Number(options.limit || 120)));
  const sorted = [...finishedMatches]
    .filter((m) => m?.status === "FINISHED" && m?.score?.fullTime?.home != null && m?.score?.fullTime?.away != null)
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

  if (sorted.length < minTrain + 10) {
    return {
      available: false,
      reason: "No hay suficientes partidos finalizados para backtesting.",
      totalMatches: sorted.length,
    };
  }

  const testSlice = sorted.slice(minTrain).slice(-limit);
  const startIndex = sorted.length - testSlice.length;

  let evaluated = 0;
  let correct = 0;
  let brierSum = 0;
  let logLossSum = 0;
  let homeCorrect = 0, homeCount = 0;
  let drawCorrect = 0, drawCount = 0;
  let awayCorrect = 0, awayCount = 0;
  const bins = [
    { label: "0-40%", min: 0, max: 0.4, sumPred: 0, sumActual: 0, count: 0 },
    { label: "40-50%", min: 0.4, max: 0.5, sumPred: 0, sumActual: 0, count: 0 },
    { label: "50-60%", min: 0.5, max: 0.6, sumPred: 0, sumActual: 0, count: 0 },
    { label: "60%+", min: 0.6, max: 1.01, sumPred: 0, sumActual: 0, count: 0 },
  ];

  for (let i = startIndex; i < sorted.length; i++) {
    const m = sorted[i];
    const train = sorted.slice(0, i);
    const stats = buildTeamStats(train);
    const pred = predictMatch(m.homeTeam?.id, m.awayTeam?.id, stats, { matchDate: m.utcDate, matchId: m.id, adjustments: { teams: {}, matches: {} } });
    if (!pred.available || !pred.probabilities) continue;

    const probs = {
      homeWin: pred.probabilities.homeWin / 100,
      draw: pred.probabilities.draw / 100,
      awayWin: pred.probabilities.awayWin / 100,
    };
    const actual = outcomeFromScore(m.score.fullTime.home, m.score.fullTime.away);
    const pick = probs.homeWin >= probs.draw && probs.homeWin >= probs.awayWin ? "home"
      : probs.awayWin >= probs.homeWin && probs.awayWin >= probs.draw ? "away" : "draw";

    evaluated++;
    if (pick === actual) correct++;
    brierSum += brier1x2(probs, actual);
    logLossSum += logLoss1x2(probs, actual);

    if (actual === "home") { homeCount++; if (pick === "home") homeCorrect++; }
    if (actual === "draw") { drawCount++; if (pick === "draw") drawCorrect++; }
    if (actual === "away") { awayCount++; if (pick === "away") awayCorrect++; }

    const topProb = Math.max(probs.homeWin, probs.draw, probs.awayWin);
    const bin = bins.find((b) => topProb >= b.min && topProb < b.max) || bins[bins.length - 1];
    bin.count++;
    bin.sumPred += topProb;
    bin.sumActual += pick === actual ? 1 : 0;
  }

  const calibration = bins.filter((b) => b.count > 0).map((b) => ({
    bucket: b.label,
    count: b.count,
    avgPredicted: round1((b.sumPred / b.count) * 100),
    actualWinRate: round1((b.sumActual / b.count) * 100),
  }));

  return {
    available: true,
    model: "Poisson+Elo (blend)",
    totalFinishedMatches: sorted.length,
    evaluatedMatches: evaluated,
    trainWindow: minTrain,
    accuracy: evaluated ? round1((correct / evaluated) * 100) : null,
    brierScore: evaluated ? +((brierSum / evaluated).toFixed(4)) : null,
    logLoss: evaluated ? +((logLossSum / evaluated).toFixed(4)) : null,
    byOutcome: {
      home: { count: homeCount, accuracy: homeCount ? round1((homeCorrect / homeCount) * 100) : null },
      draw: { count: drawCount, accuracy: drawCount ? round1((drawCorrect / drawCount) * 100) : null },
      away: { count: awayCount, accuracy: awayCount ? round1((awayCorrect / awayCount) * 100) : null },
    },
    calibration,
    notes: [
      "Walk-forward: cada predicción usa solo partidos anteriores al partido evaluado (sin fuga de datos).",
      "Brier Score: menor es mejor (0 = perfecto). Log loss: menor es mejor.",
      "La calibración compara la probabilidad promedio predicha vs. el % real de acierto en ese rango.",
    ],
  };
}

// --- Routes ---
app.get("/api/leagues", (req, res) => {
  res.json({ leagues: Object.values(LEAGUES) });
});

// Upcoming/scheduled matches for a league, with predictions
app.get("/api/matches", async (req, res) => {
  try {
    const league = String(req.query.league || "PL").toUpperCase();
    if (!LEAGUES[league]) {
      return res.status(400).json({ error: "Liga no soportada. Usa: " + Object.keys(LEAGUES).join(", ") });
    }

    // Fetch scheduled matches and finished matches (for stats) in parallel
    const [scheduledData, finishedData] = await Promise.all([
      apiFetch(`/competitions/${league}/matches?status=SCHEDULED`),
      apiFetch(`/competitions/${league}/matches?status=FINISHED&limit=400`),
    ]);

    const finished = finishedData.matches || [];
    const stats = buildTeamStats(finished);
    const manualAdjustments = loadManualAdjustments();

    // Optional second source enrichment (API-Football): injuries, lineups, odds
    let apiFootballMeta = { enabled: hasApiFootball(), used: false, matchedFixtures: 0, oddsFound: 0, lineupsFound: 0, injuriesFound: 0 };
    let autoAdjustments = { teams: {}, matches: {} };
    let enrichmentByMatchId = new Map();

    if (hasApiFootball()) {
      try {
        const seasonYear = extractSeasonYear(finished.length ? finished : (scheduledData.matches || []));
        const { map: fxMap, resolved, fixturesCount } = await getApiFootballFixturesMap(league, seasonYear);
        apiFootballMeta.used = true;
        apiFootballMeta.resolved = resolved;
        apiFootballMeta.fixturesCount = fixturesCount || 0;

        const upcomingForEnrichment = (scheduledData.matches || [])
          .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
          .slice(0, 8); // limit to reduce API-Football calls on free plans

        for (const m of upcomingForEnrichment) {
          const found = findApiFootballFixture(fxMap, m.homeTeam?.name, m.awayTeam?.name);
          const fx = found.fixture;
          if (!fx?.fixture?.id) continue;
          apiFootballMeta.matchedFixtures++;

          const fixtureId = fx.fixture.id;
          const homeApiId = fx.teams?.home?.id;
          const awayApiId = fx.teams?.away?.id;

          const [injRes, lineupsRes, oddsRes] = await Promise.allSettled([
            apiFootballFetch("/injuries", { fixture: fixtureId }, 10 * 60 * 1000),
            apiFootballFetch("/fixtures/lineups", { fixture: fixtureId }, 10 * 60 * 1000),
            apiFootballFetch("/odds", { fixture: fixtureId }, 15 * 60 * 1000),
          ]);

          const inj = injRes.status === "fulfilled" ? injRes.value : null;
          const lin = lineupsRes.status === "fulfilled" ? lineupsRes.value : null;
          const odd = oddsRes.status === "fulfilled" ? oddsRes.value : null;

          const injSummary = inj ? availabilityFromInjuries(inj, homeApiId, awayApiId) : null;
          const lineupSummary = lin ? summarizeLineups(lin, homeApiId, awayApiId) : { available: false };
          const oddsSummary = odd ? parseOdds(odd) : { available: false };

          if (injSummary && (injSummary.homeInjuries || injSummary.awayInjuries)) apiFootballMeta.injuriesFound++;
          if (lineupSummary?.available) apiFootballMeta.lineupsFound++;
          if (oddsSummary?.available) apiFootballMeta.oddsFound++;

          // Apply automatic availability adjustment when injuries are known (even 0 means "known no injuries" -> 1.0)
          if (injSummary) {
            autoAdjustments.matches[String(m.id)] = {
              homeAvailability: injSummary.homeAvailability,
              awayAvailability: injSummary.awayAvailability,
              source: "api-football:injuries",
            };
          }

          enrichmentByMatchId.set(String(m.id), {
            source: "api-football",
            fixtureId,
            matchedTeamNames: {
              home: fx?.teams?.home?.name || null,
              away: fx?.teams?.away?.name || null,
            },
            injuries: injSummary ? {
              homeCount: injSummary.homeInjuries,
              awayCount: injSummary.awayInjuries,
              homeSample: injSummary.homeSample,
              awaySample: injSummary.awaySample,
            } : null,
            lineups: lineupSummary,
            odds: oddsSummary,
          });
        }
      } catch (e) {
        // Do not fail the whole endpoint if secondary API fails; keep base predictions.
        apiFootballMeta.error = e?.message || "No se pudo enriquecer con API-Football";
      }
    }

    // Merge adjustments (manual overrides auto)
    const mergedAdjustments = {
      teams: { ...(autoAdjustments.teams || {}), ...(manualAdjustments.teams || {}) },
      matches: { ...(autoAdjustments.matches || {}), ...(manualAdjustments.matches || {}) },
    };

    // Take next matches (soonest first). Limit to 20 to keep UI tidy.
    const upcoming = (scheduledData.matches || [])
      .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
      .slice(0, 20);

    const matches = upcoming.map((m) => {
      const pred = predictMatch(m.homeTeam.id, m.awayTeam.id, stats, {
        matchDate: m.utcDate,
        matchId: m.id,
        adjustments: mergedAdjustments,
      });
      const external = enrichmentByMatchId.get(String(m.id)) || null;
      if (pred?.available && external?.odds?.available && pred.probabilities) {
        const model = pred.probabilities;
        const imp = external.odds.impliedProbabilities;
        pred.comparison = {
          oddsImplied: imp,
          deltaVsOdds: {
            homeWin: round1(model.homeWin - imp.homeWin),
            draw: round1(model.draw - imp.draw),
            awayWin: round1(model.awayWin - imp.awayWin),
          },
        };
      }
      return {
        id: m.id,
        utcDate: m.utcDate,
        matchday: m.matchday,
        status: m.status,
        competition: {
          code: LEAGUES[league].code,
          name: LEAGUES[league].name,
        },
        homeTeam: { id: m.homeTeam.id, name: m.homeTeam.name, shortName: m.homeTeam.shortName, crest: m.homeTeam.crest },
        awayTeam: { id: m.awayTeam.id, name: m.awayTeam.name, shortName: m.awayTeam.shortName, crest: m.awayTeam.crest },
        prediction: pred,
        external,
      };
    });

    res.json({
      league: LEAGUES[league],
      count: matches.length,
      statsBasis: {
        finishedMatchesAnalyzed: stats.matchCount,
        model: "Poisson+Elo (blend)",
        adjustmentsLoaded: {
          teams: Object.keys(manualAdjustments.teams || {}).length,
          matches: Object.keys(manualAdjustments.matches || {}).length,
        },
        autoAdjustments: {
          matches: Object.keys(autoAdjustments.matches || {}).length,
        },
        apiFootball: apiFootballMeta,
      },
      matches,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Error interno", details: err.details });
  }
});

// Backtesting (walk-forward) for a league
app.get("/api/backtest", async (req, res) => {
  try {
    const league = String(req.query.league || "PL").toUpperCase();
    if (!LEAGUES[league]) {
      return res.status(400).json({ error: "Liga no soportada. Usa: " + Object.keys(LEAGUES).join(", ") });
    }
    const limit = Number(req.query.limit || 120);
    const minTrain = Number(req.query.minTrain || 40);
    const finishedData = await apiFetch(`/competitions/${league}/matches?status=FINISHED&limit=400`);
    const finished = finishedData.matches || [];
    const result = runBacktest(finished, { limit, minTrain });
    res.json({
      league: LEAGUES[league],
      ...result,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Error interno", details: err.details });
  }
});

// Standings for context
app.get("/api/standings", async (req, res) => {
  try {
    const league = String(req.query.league || "PL").toUpperCase();
    if (!LEAGUES[league]) {
      return res.status(400).json({ error: "Liga no soportada." });
    }
    const data = await apiFetch(`/competitions/${league}/standings`);
    const total = (data.standings || []).find((s) => s.type === "TOTAL");
    res.json({
      league: LEAGUES[league],
      season: data.season,
      table: (total?.table || []).map((r) => ({
        position: r.position,
        team: { id: r.team.id, name: r.team.name, shortName: r.team.shortName, crest: r.team.crest },
        playedGames: r.playedGames,
        won: r.won,
        draw: r.draw,
        lost: r.lost,
        goalsFor: r.goalsFor,
        goalsAgainst: r.goalsAgainst,
        goalDifference: r.goalDifference,
        points: r.points,
      })),
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Error interno", details: err.details });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    hasApiKey: Boolean(API_KEY),
    hasApiFootballKey: Boolean(APIFOOTBALL_KEY),
    sources: {
      footballData: Boolean(API_KEY),
      apiFootball: Boolean(APIFOOTBALL_KEY),
    },
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Pronostico IA corriendo en http://localhost:${PORT}`);
    if (!API_KEY) console.log("AVISO: configura FOOTBALL_DATA_API_KEY en .env o en las variables de entorno del hosting.");
  });
}

module.exports = app;
