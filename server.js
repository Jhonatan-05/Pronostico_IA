require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_BASE = "https://api.football-data.org/v4";
const API_KEY = process.env.FOOTBALL_DATA_API_KEY || "";

// Supported competitions (football-data.org codes)
const LEAGUES = {
  PL: { code: "PL", name: "Premier League", country: "Inglaterra" },
  PD: { code: "PD", name: "LaLiga", country: "España" },
  SA: { code: "SA", name: "Serie A", country: "Italia" },
  BL1: { code: "BL1", name: "Bundesliga", country: "Alemania" },
  FL1: { code: "FL1", name: "Ligue 1", country: "Francia" },
  CL: { code: "CL", name: "UEFA Champions League", country: "Europa" },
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
    const err = new Error("Falta FOOTBALL_DATA_API_KEY en el archivo .env");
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

// --- Prediction model (Poisson based on season goals) ---
function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function poisson(k, lambda) {
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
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
      };
    }
    return teams[id];
  }

  // Sort by date ascending so form is chronological
  const sorted = [...matches].sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));

  for (const m of sorted) {
    if (m.status !== "FINISHED") continue;
    const hg = m.score?.fullTime?.home;
    const ag = m.score?.fullTime?.away;
    if (hg == null || ag == null) continue;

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
  }

  const avgHomeGoals = matchCount ? totalHomeGoals / matchCount : 1.35;
  const avgAwayGoals = matchCount ? totalAwayGoals / matchCount : 1.15;

  // league averages per team-match perspective
  const leagueAvgFor = matchCount ? (totalHomeGoals + totalAwayGoals) / (2 * matchCount) : 1.25;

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

function clamp(x, min, max) {
  return Math.max(min, Math.min(max, x));
}

function predictMatch(homeId, awayId, stats) {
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

  // Keep within sane bounds
  homeExp = clamp(homeExp, 0.2, 4.0);
  awayExp = clamp(awayExp, 0.15, 3.5);

  // Poisson matrix up to 6 goals each
  const maxGoals = 6;
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  const scoreMatrix = [];

  for (let i = 0; i <= maxGoals; i++) {
    for (let j = 0; j <= maxGoals; j++) {
      const p = poisson(i, homeExp) * poisson(j, awayExp);
      scoreMatrix.push({ home: i, away: j, prob: p });
      if (i > j) homeWin += p;
      else if (i === j) draw += p;
      else awayWin += p;
    }
  }

  // Normalize (tail probability beyond 6 goals)
  const total = homeWin + draw + awayWin;
  homeWin /= total; draw /= total; awayWin /= total;

  // Most likely scores
  scoreMatrix.sort((a, b) => b.prob - a.prob);
  const topScores = scoreMatrix.slice(0, 3).map((s) => ({
    score: `${s.home}-${s.away}`,
    probability: +(s.prob * 100).toFixed(1),
  }));

  return {
    available: true,
    homeGoalsExpected: +homeExp.toFixed(2),
    awayGoalsExpected: +awayExp.toFixed(2),
    probabilities: {
      homeWin: +(homeWin * 100).toFixed(1),
      draw: +(draw * 100).toFixed(1),
      awayWin: +(awayWin * 100).toFixed(1),
    },
    topScores,
    form: {
      home: home.form.slice(-5).map((p) => (p === 3 ? "W" : p === 1 ? "D" : "L")),
      away: away.form.slice(-5).map((p) => (p === 3 ? "W" : p === 1 ? "D" : "L")),
    },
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

    // Take next matches (soonest first). Limit to 20 to keep UI tidy.
    const upcoming = (scheduledData.matches || [])
      .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
      .slice(0, 20);

    const matches = upcoming.map((m) => {
      const pred = predictMatch(m.homeTeam.id, m.awayTeam.id, stats);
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
      };
    });

    res.json({
      league: LEAGUES[league],
      count: matches.length,
      statsBasis: { finishedMatchesAnalyzed: stats.matchCount },
      matches,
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
  res.json({ ok: true, hasApiKey: Boolean(API_KEY) });
});

app.listen(PORT, () => {
  console.log(`Pronostico IA corriendo en http://localhost:${PORT}`);
  if (!API_KEY) console.log("AVISO: configura FOOTBALL_DATA_API_KEY en .env para obtener datos reales.");
});
