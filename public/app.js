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
  const backtestBtn = document.getElementById('backtestBtn');
  const backtestBox = document.getElementById('backtestBox');
  const backtestSubtitle = document.getElementById('backtestSubtitle');
  const themeToggle = document.getElementById('themeToggle');
  const themeToggleIcon = document.getElementById('themeToggleIcon');
  const themeToggleText = document.getElementById('themeToggleText');
  const THEME_KEY = 'pronosticoia-theme';

  const LEAGUE_NAMES = {
    PL: 'Premier League',
    PD: 'LaLiga',
    SA: 'Serie A',
    BL1: 'Bundesliga',
    FL1: 'Ligue 1',
    PPL: 'Primeira Liga',
    DED: 'Eredivisie',
    CL: 'UEFA Champions League',
    EL: 'UEFA Europa League'
  };

  function setStatus(state, text) {
    statusPill.classList.remove('ok', 'err');
    if (state) statusPill.classList.add(state);
    statusText.textContent = text;
  }

  function getPreferredTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_) {}
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function renderThemeToggle(theme) {
    const isDark = theme === 'dark';
    themeToggle.setAttribute('aria-pressed', String(isDark));
    themeToggle.setAttribute('title', isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
    themeToggleText.textContent = isDark ? 'Modo claro' : 'Modo oscuro';
    themeToggleIcon.innerHTML = isDark
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.6"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.55 1.55M17.55 17.55l1.55 1.55M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.55-1.55M17.55 6.45l1.55-1.55" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 1 0 9.8 9.8Z" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function applyTheme(theme, persist) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    renderThemeToggle(next);
    if (persist) {
      try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
    }
  }

  function initTheme() {
    applyTheme(getPreferredTheme(), false);
    themeToggle.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      applyTheme(current === 'dark' ? 'light' : 'dark', true);
    });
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
    let marketsHtml = '';
    let footHtml = '';

    if (p && p.available && p.probabilities) {
      const probs = p.probabilities;
      centerHtml = `
        <div class="score-expected">
          <span>${Number(p.homeGoalsExpected).toFixed(2)}</span>
          <span class="vs-sep">-</span>
          <span>${Number(p.awayGoalsExpected).toFixed(2)}</span>
        </div>
        <div class="score-label">Proyección de goles</div>
      `;

      const homePick = probs.homeWin >= probs.draw && probs.homeWin >= probs.awayWin;
      const awayPick = probs.awayWin > probs.homeWin && probs.awayWin >= probs.draw;
      const drawPick = !homePick && !awayPick;
      probsHtml = `
        <div class="probs">
          ${probCol('Local', probs.homeWin, homePick)}
          ${probCol('Empate', probs.draw, drawPick)}
          ${probCol('Visitante', probs.awayWin, awayPick)}
        </div>
      `;

      const markets = p.markets || {};
      const conf = p.confidence || {};
      const confidenceText = conf.label ? conf.label : '—';
      const external = m.external || null;
      const injuries = external?.injuries;
      const lineups = external?.lineups;

      const infoBits = [];
      if (injuries) {
        infoBits.push(`Bajas reportadas: Local ${Number(injuries.homeCount ?? 0)} · Visitante ${Number(injuries.awayCount ?? 0)}`);
      }
      if (lineups?.available) {
        const homeLineup = lineups.home?.formation ? `Local ${lineups.home.formation}` : (lineups.home ? 'Local disponible' : null);
        const awayLineup = lineups.away?.formation ? `Visitante ${lineups.away.formation}` : (lineups.away ? 'Visitante disponible' : null);
        const lineupText = [homeLineup, awayLineup].filter(Boolean).join(' · ');
        infoBits.push(`Alineaciones: ${lineupText || 'Disponibles'}`);
      } else if (lineups && lineups.available === false && injuries) {
        infoBits.push('Alineaciones: pendientes');
      }

      marketsHtml = `
        <div class="market-grid">
          <div class="market-chip"><span class="market-k">Over 2.5</span><span class="market-v">${Number(markets.over25 ?? 0).toFixed(1)}%</span></div>
          <div class="market-chip"><span class="market-k">Under 2.5</span><span class="market-v">${Number(markets.under25 ?? 0).toFixed(1)}%</span></div>
          <div class="market-chip"><span class="market-k">Ambos anotan (Sí)</span><span class="market-v">${Number(markets.bttsYes ?? 0).toFixed(1)}%</span></div>
          <div class="market-chip"><span class="market-k">Ambos anotan (No)</span><span class="market-v">${Number(markets.bttsNo ?? 0).toFixed(1)}%</span></div>
          <div class="market-chip market-chip-muted"><span class="market-k">Confianza</span><span class="market-v">${escapeHtml(confidenceText)}</span></div>
          <div class="market-chip market-chip-muted"><span class="market-k">Marcador top</span><span class="market-v">${escapeHtml((p.topScores && p.topScores[0] && p.topScores[0].score) || '—')}</span></div>
        </div>
        ${infoBits.length ? `
          <div class="external-box">
            <div class="external-title">Información del partido</div>
            <div class="external-line">${escapeHtml(infoBits.join(' · '))}</div>
          </div>` : ''}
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
        ${marketsHtml}
        ${footHtml}
      </article>
    `;
  }

  function renderMatches(data) {
    const matches = data.matches || [];
    matchCountBadge.textContent = `${matches.length} partido${matches.length === 1 ? '' : 's'}`;
    // Keep UI clean/professional: no technical model/source breakdown in frontend.
    const apiFootball = data.statsBasis?.apiFootball;
    if (apiFootball?.enabled && apiFootball?.used) {
      statsBasis.textContent = 'Datos actualizados para la competición seleccionada. La información de bajas y alineaciones aparece en los partidos cuando está disponible.';
    } else {
      statsBasis.textContent = 'Datos actualizados para la competición seleccionada.';
    }

    if (matches.length === 0) {
      matchesList.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">No hay partidos programados</p>
          <p>No se encontraron próximos partidos para esta competición en este momento. Prueba otra competición o actualiza más tarde.</p>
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
    matchesSubtitle.textContent = 'Cargando próximos partidos...';
    matchesList.innerHTML = `
      <div class="loading-state">
        <div class="spinner"></div>
        <p>Cargando pronósticos...</p>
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
          setStatus('ok', 'Conectado');
        } else {
          setStatus('err', 'Sin conexión');
        }
      } else {
        setStatus('err', 'Sin conexión');
      }

      const payload = await matchesRes.json().catch(() => ({}));
      if (!matchesRes.ok) {
        const msg = payload && payload.error ? payload.error : `Error al cargar datos (${matchesRes.status})`;
        const hint = /token|api key|falta/i.test(msg)
          ? `<br><br><strong>Cómo solucionarlo:</strong> crea un archivo <code>.env</code> en la carpeta del proyecto con tu clave gratuita: <code>FOOTBALL_DATA_API_KEY=tu_clave</code>. Regístrate gratis en <a href="https://www.football-data.org/client/register" target="_blank" rel="noopener" style="color:#7A3A32;">football-data.org</a> y reinicia el servidor.`
          : '';
        showError(`<strong>No se pudieron cargar los pronósticos.</strong><br>${escapeHtml(msg)}`);
        matchesList.innerHTML = `
          <div class="empty-state">
            <p class="empty-title">Sin datos para mostrar</p>
            <p>Intenta actualizar nuevamente en unos momentos.</p>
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
      showError(`<strong>Error de conexión.</strong><br>No se pudo cargar la información en este momento. Intenta nuevamente.`);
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

  async function loadBacktest() {
    const league = leagueSelect.value;
    backtestBtn.disabled = true;
    backtestBtn.textContent = 'Cargando...';
    backtestSubtitle.textContent = `Cargando rendimiento histórico de ${LEAGUE_NAMES[league] || league}...`;
    backtestBox.innerHTML = `<div class="loading-state loading-inline"><div class="spinner"></div><p>Cargando resumen histórico...</p></div>`;
    try {
      const res = await fetch(`/api/backtest?league=${encodeURIComponent(league)}&limit=120&minTrain=40`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        backtestBox.innerHTML = `<div class="error-inline"><strong>No se pudo cargar el rendimiento histórico.</strong><br>${escapeHtml(data.error || 'Error desconocido')}</div>`;
        backtestSubtitle.textContent = 'No se pudo completar la carga.';
        return;
      }
      if (!data.available) {
        backtestBox.innerHTML = `<p class="backtest-empty">${escapeHtml(data.reason || 'Sin datos suficientes para mostrar el rendimiento histórico.')}</p>`;
        backtestSubtitle.textContent = 'No hay datos suficientes para esta competición.';
        return;
      }
      const by = data.byOutcome || {};
      backtestBox.innerHTML = `
        <div class="backtest-grid backtest-grid-compact">
          <div class="metric"><span class="metric-k">Acierto general</span><span class="metric-v">${data.accuracy ?? '—'}%</span></div>
          <div class="metric"><span class="metric-k">Partidos evaluados</span><span class="metric-v">${data.evaluatedMatches ?? '—'}</span></div>
        </div>
        <div class="backtest-details backtest-details-single">
          <div class="backtest-detail-block">
            <p class="detail-title">Acierto por resultado</p>
            <ul class="detail-list">
              <li><span>Local</span><strong>${by.home?.accuracy ?? '—'}%</strong> <small>(${by.home?.count ?? 0} partidos)</small></li>
              <li><span>Empate</span><strong>${by.draw?.accuracy ?? '—'}%</strong> <small>(${by.draw?.count ?? 0} partidos)</small></li>
              <li><span>Visitante</span><strong>${by.away?.accuracy ?? '—'}%</strong> <small>(${by.away?.count ?? 0} partidos)</small></li>
            </ul>
          </div>
        </div>
      `;
      backtestSubtitle.textContent = `Resumen histórico de ${LEAGUE_NAMES[league] || league}.`;
    } catch (err) {
      console.error(err);
      backtestBox.innerHTML = `<div class="error-inline"><strong>Error de conexión.</strong><br>No se pudo cargar el rendimiento histórico.</div>`;
      backtestSubtitle.textContent = 'No se pudo completar la carga.';
    } finally {
      backtestBtn.disabled = false;
      backtestBtn.textContent = 'Ver rendimiento';
    }
  }

  refreshBtn.addEventListener('click', loadMatches);
  leagueSelect.addEventListener('change', () => {
    loadMatches();
    backtestBox.innerHTML = '<p class="backtest-empty">Pulsa "Ver rendimiento" para mostrar el resumen histórico de la competición.</p>';
    backtestSubtitle.textContent = 'Consulta el rendimiento histórico de la competición seleccionada.';
  });
  backtestBtn.addEventListener('click', loadBacktest);

  initTheme();
  // Initial load
  loadMatches();
})();
