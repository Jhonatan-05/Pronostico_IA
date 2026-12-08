# Pronóstico IA (Fútbol)

Página web + API local para mostrar pronósticos de partidos de las 5 grandes ligas europeas y la UEFA Champions League, con datos actualizados desde [football-data.org](https://www.football-data.org/).

## Qué incluye

- **Frontend** (HTML/CSS/JS): lista de próximos partidos por liga, con:
  - Probabilidades 1X2 (Local / Empate / Visitante)
  - Goles esperados (xG aproximado) por equipo
  - Marcadores más probables
  - Forma reciente (últimos 5 partidos)
- **Backend** (Node.js + Express): se conecta a la API de football-data.org, calcula el pronóstico y lo expone en endpoints locales.
- **Modelo de pronóstico**: Poisson basado en fuerza ofensiva/defensiva por equipo (local/visitante) usando partidos finalizados de la temporada, con un ajuste leve por forma reciente.

> Nota: el pronóstico es una estimación estadística, no una garantía.

## Competiciones soportadas

- `PL` Premier League (Inglaterra)
- `PD` LaLiga (España)
- `SA` Serie A (Italia)
- `BL1` Bundesliga (Alemania)
- `FL1` Ligue 1 (Francia)
- `CL` UEFA Champions League (Europa)

## Requisitos

- Node.js 18+ (recomendado; ya tienes Node 24 instalado)
- Una API key gratuita de football-data.org

## Configuración (API key)

1. Regístrate gratis en: https://www.football-data.org/client/register
2. Copia tu token (API key).
3. Crea un archivo `.env` en la raíz del proyecto (junto a `server.js`) con este contenido:

```env
PORT=3000
FOOTBALL_DATA_API_KEY=TU_TOKEN_AQUI
```

También puedes usar `.env.example` como plantilla.

## Cómo ejecutar

```bash
npm install
npm start
```

Luego abre en el navegador:

- http://localhost:3000

## Endpoints locales

- `GET /api/health` — estado del servidor y si hay API key configurada
- `GET /api/leagues` — ligas soportadas
- `GET /api/matches?league=PL` — próximos partidos + pronósticos (`PL`, `PD`, `SA`, `BL1`, `FL1`, `CL`)
- `GET /api/standings?league=PL` — tabla/clasificación de la competición (útil para extender la app)

## Cómo funciona el pronóstico (resumen)

1. Se descargan los partidos finalizados de la liga (temporada actual) desde football-data.org.
2. Se calculan promedios de goles de la liga y fuerzas de ataque/defensa de cada equipo (separando local/visitante).
3. Se estiman goles esperados para el partido (`λ` local y visitante).
4. Se usa una distribución de Poisson para obtener probabilidades de marcadores, 1X2 y marcadores más probables.
5. Se aplica un ajuste pequeño (±10%) según la forma de los últimos 5 partidos.

## Limitaciones y siguientes mejoras

- El plan gratuito de football-data.org tiene límite de peticiones (por eso el servidor usa caché en memoria).
- No incluye lesiones, alineaciones, clima ni cuotas de mercado (se pueden integrar con otras fuentes/APIs).
- Mejoras posibles: historial de aciertos, backtesting, modelo Elo, más ligas, página de detalle por partido/equipo.

## Estructura

```text
.
├── server.js          # API local + lógica de predicción
├── public/
│   ├── index.html     # UI
│   ├── styles.css     # Estilos
│   └── app.js         # Lógica frontend
├── .env.example       # Plantilla de configuración
├── package.json
└── README.md
```