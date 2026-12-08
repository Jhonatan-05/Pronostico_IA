(() => {
  const leagueSelect = document.getElementById('leagueSelect');
  const refreshBtn = document.getElementById('refreshBtn');
  const matchesList = document.getElementById('matchesList');
  const matchesSubtitle = document.getElementById('matchesSubtitle');
  const matchCountBadge = document.getElementById('matchCountBadge');
  const errorBox = document.getElementById('errorBox');
  const statsBasis = document.getElementById('statsBasis');
  const statusPill = document.getElementById('statusPill');
  const statusText = document.getElementById('statusText');

  const LEAGUE_NAMES = {
    PL: 'Premier League',
    PD: 'LaLiga',
    SA: 'Serie A',
    BL1: 'Bundesliga',
    FL1: 'Ligue 1',
    CL: 'UEFA Champions League'
  };

  function setStatus(state, text) {
    statusPill.classList.remove('ok', 'err');
    if (state) statusPill.classList.add(state);
    statusText.textContent = text;
  }

  function showError(message) {
    errorBox.style.display = 'block';
    errorBox.innerHTML = message;
  }
  function clearError() {
    errorBox.style.display = 'none';
    errorBox.innerHTML = '';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return { date: 'Fecha por definir', time: '' };
    const date = d.toLocaleDateString('es-ES', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    const time = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    return { date: date.charAt(0).toUpperCase() + date.slice(1), time };
  }

  function crestHtml(team) {
    const name = team.shortName || team.name || '?';
    const initials = name.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase().slice(0, 3);
    if (team.crest) {
      return `<img class="team-crest" src="${escapeHtml(team.crest)}" alt="Escudo ${escapeHtml(name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';">
              <span class="team-crest-fallback" style="display:none;">${escapeHtml(initials)}</span>`;
    }
    return `<span class="team-crest-fallback">${escapeHtml(initials)}</span>`;
  }

  function formDots(results) {
    if (!results || !results.length) return '<span class="form-dots"><span style="font-size:12px;color:#7A808A">Sin datos</span></span>';
    return '<span class="form-dots">' + results.map(r => {
      const cls = r === 'W' ? 'w' : r === 'D' ? 'd' : 'l';
      const label = r === 'W' ? 'V' : r === 'D' ? 'E' : 'D';
      const title = r === 'W' ? 'Victoria' : r === 'D' ? 'Empate' : 'Derrota';
      return `<span class="form-dot ${cls}" title="${title}">${label}</span>`;
    }).join('') + '</span>';
  }

  function probCol(label, value, isPick) {
    const safeVal = Number.isFinite(value) ? value : 0;
    return `
      <div class="prob-col ${isPick ? 'is-pick' : ''}">
        <div class="prob-head">
          <span class="prob-name">${label}</span>
          <span class="prob-value">${safeVal.toFixed(1)}%</span>
        </div>
        <div class="prob-track" aria-hidden="true">
          <div class="prob-fill" style="width:${Math.max(0, Math.min(100, safeVal))}%"></div>
        </div>
      </div>`;
  }

  function renderMatch(m) {
    const { date, time } = formatDate(m.utcDate);
    const homeName = m.homeTeam.shortName || m.homeTeam.name;
    const awayName = m.awayTeam.shortName || m.awayTeam.name;
    const p = m.prediction;

    let centerHtml = '';
    let probsHtml = '';
    let footHtml = '';

    if (p && p.available && p.probabilities) {
      const probs = p.probabilities;
      const maxProb = Math.max(probs.homeWin, probs.draw, probs.awayWin);
      centerHtml = `
        <div class="score-expected">
          <span>${p.homeGoalsExpected.toFixed(2)}</span>
          <span class="vs-sep">xG</span>
          <span>${p.awayGoalsExpected.toFixed(2)}</span>
        </div>
        <div class="score-label">Goles esperados</div>
      `;
      probsHtml = `
        <div class="probs">
          ${probCol('Local', probs.homeWin, probs.homeWin === maxProb)}
          ${probCol('Empate', probs.draw, probs.draw === maxProb && probs.draw !== probs.homeWin && probs.draw !== probs.awayWin)}
          ${probCol('Visitante', probs.awayWin, probs.awayWin === maxProb && probs.awayWin !== probs.homeWin)}
        </div>
      `;
      // handle tie for max cleanly
      const homePick = probs.homeWin === maxProb;
      const drawPick = probs.draw === maxProb;
      const awayPick = probs.awayWin === maxProb;
      probsHtml = `
        <div class="probs">
          ${probCol('Local', probs.homeWin, homePick && probs.homeWin >= probs.awayWin)}
          ${probCol('Empate', probs.draw, drawPick && !homePick && !awayPick)}
          ${probCol('Visitante', probs.awayWin, awayPick && probs.awayWin > probs.homeWin)}
        </div>
      `;

      const topScores = (p.topScores || []).map(s => `${s.score} (${s.probability}%)`).join(' · ');
      const homeForm = p.form?.home || [];
      const awayForm = p.form?.away || [];
      footHtml = `
        <div class="match-foot">
          <div class="form-block home">
            <span class="form-label">Forma local</span>
            ${formDots(homeForm)}
          </div>
          <div class="top-scores"><span>Marcadores probables:</span> ${escapeHtml(topScores)}</div>
          <div class="form-block away">
            ${formDots(awayForm)}
            <span class="form-label">Forma visita</span>
          </div>
        </div>
      `;
    } else {
      centerHtml = `
        <div class="score-expected" style="font-size:20px;color:#7A808A;">vs</div>
        <div class="score-label">Pronóstico no disponible</div>
      `;
      probsHtml = `<div class="no-prediction">${escapeHtml(p?.reason || 'Datos insuficientes para calcular este pronóstico.')}</div>`;
    }

    return `
      <article class="match-card">
        <div class="match-top">
          <div class="match-date"><strong>${escapeHtml(date)}</strong>${time ? ` · ${escapeHtml(time)}` : ''}</div>
          <span class="matchday-tag">Jornada ${escapeHtml(m.matchday ?? '-')}</span>
        </div>
        <div class="match-main">
          <div class="team team-home">
            ${crestHtml(m.homeTeam)}
            <div style="min-width:0;">
              <div class="team-name" title="${escapeHtml(m.homeTeam.name)}">${escapeHtml(homeName)}</div>
              <span class="team-label">Local</span>
            </div>
          </div>
          <div class="match-center">
            ${centerHtml}
          </div>
          <div class="team team-away">
            <div style="min-width:0;">
              <div class="team-name" title="${escapeHtml(m.awayTeam.name)}">${escapeHtml(awayName)}</div>
              <span class="team-label">Visitante</span>
            </div>
            ${crestHtml(m.awayTeam)}
          </div>
        </div>
        ${probsHtml}
        ${footHtml}
      </article>
    `;
  }

  function renderMatches(data) {
    const matches = data.matches || [];
    matchCountBadge.textContent = `${matches.length} partido${matches.length === 1 ? '' : 's'}`;
    statsBasis.textContent = `${data.statsBasis?.finishedMatchesAnalyzed ?? 0} partidos analizados (temporada actual)`;

    if (matches.length === 0) {
      matchesList.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">No hay partidos programados</p>
          <p>No se encontraron próximos partidos para esta liga en este momento. Prueba otra liga o actualiza más tarde.</p>
        </div>`;
      matchesSubtitle.textContent = `Sin próximos partidos en ${LEAGUE_NAMES[data.league?.code] || 'esta competición'}.`;
      return;
    }

    const leagueName = data.league?.name || LEAGUE_NAMES[leagueSelect.value] || 'esta competición';
    matchesSubtitle.textContent = `Próximos partidos programados en ${leagueName}.`;
    matchesList.innerHTML = matches.map(renderMatch).join('');
  }

  async function loadMatches() {
    const league = leagueSelect.value;
    clearError();
    refreshBtn.disabled = true;
    refreshBtn.classList.add('loading');
    matchesSubtitle.textContent = 'Cargando partidos y calculando probabilidades...';
    matchesList.innerHTML = `
      <div class="loading-state">
        <div class="spinner"></div>
        <p>Consultando datos y calculando pronósticos...</p>
      </div>`;

    try {
      // health check (non-blocking for UI, but useful for status)
      const [healthRes, matchesRes] = await Promise.all([
        fetch('/api/health').catch(() => null),
        fetch(`/api/matches?league=${encodeURIComponent(league)}`)
      ]);

      if (healthRes && healthRes.ok) {
        const health = await healthRes.json().catch(() => ({}));
        if (health.hasApiKey) {
          setStatus('ok', 'API conectada');
        } else {
          setStatus('err', 'Falta API key');
        }
      } else {
        setStatus('err', 'Sin conexión al servidor');
      }

      const payload = await matchesRes.json().catch(() => ({}));
      if (!matchesRes.ok) {
        const msg = payload && payload.error ? payload.error : `Error al cargar datos (${matchesRes.status})`;
        const hint = /token|api key|falta/i.test(msg)
          ? `<br><br><strong>Cómo solucionarlo:</strong> crea un archivo <code>.env</code> en la carpeta del proyecto con tu clave gratuita: <code>FOOTBALL_DATA_API_KEY=tu_clave</code>. Regístrate gratis en <a href="https://www.football-data.org/client/register" target="_blank" rel="noopener" style="color:#7A3A32;">football-data.org</a> y reinicia el servidor.`
          : '';
        showError(`<strong>No se pudieron cargar los pronósticos.</strong><br>${escapeHtml(msg)}${hint}`);
        matchesList.innerHTML = `
          <div class="empty-state">
            <p class="empty-title">Sin datos para mostrar</p>
            <p>Revisa la configuración y vuelve a intentarlo.</p>
          </div>`;
        matchCountBadge.textContent = '0 partidos';
        statsBasis.textContent = '—';
        matchesSubtitle.textContent = 'No se pudo completar la carga.';
        return;
      }

      renderMatches(payload);
      setStatus('ok', 'Datos actualizados');
    } catch (err) {
      console.error(err);
      setStatus('err', 'Error de conexión');
      showError(`<strong>Error de conexión.</strong><br>No se pudo contactar con el servidor local. Asegúrate de que el servidor esté corriendo (<code>npm start</code>) y recarga la página.`);
      matchesList.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Servidor no disponible</p>
          <p>Inicia el servidor y pulsa "Actualizar".</p>
        </div>`;
      matchesSubtitle.textContent = 'No se pudo completar la carga.';
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove('loading');
    }
  }

  refreshBtn.addEventListener('click', loadMatches);
  leagueSelect.addEventListener('change', loadMatches);

  // Initial load
  loadMatches();
})();
