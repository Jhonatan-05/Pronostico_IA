# Pronóstico IA (Fútbol)

Página web + API local para mostrar pronósticos de partidos de las 5 grandes ligas europeas y la UEFA Champions League, con datos actualizados desde [football-data.org](https://www.football-data.org/).

## Qué incluye

- **Frontend** (HTML/CSS/JS): lista de próximos partidos por competición, con:
  - Probabilidades 1X2 (Local / Empate / Visitante)
  - Goles esperados por equipo
  - Marcadores más probables
  - Forma reciente (últimos 5 partidos)
  - Mercados extra: **Over/Under 2.5** y **BTTS (ambos anotan)**
  - Indicadores de **confianza** y **Elo**
- **Backend** (Node.js + Express): se conecta a football-data.org, calcula el pronóstico y lo expone en endpoints locales.
- **Modelo de pronóstico**: híbrido **Poisson + Elo** (blend) usando partidos finalizados de la temporada, con ajustes por forma reciente y descanso entre partidos.
- **Backtesting**: endpoint y panel en la UI para medir rendimiento histórico (accuracy, Brier score, log loss, calibración) con validación *walk-forward*.
- **Integración secundaria (API-Football / API-Sports)** opcional:
  - Lesiones (para ajustar disponibilidad automáticamente)
  - Alineaciones (cuando están disponibles)
  - Cuotas 1X2 (comparación modelo vs. mercado implícito)

> Nota: el pronóstico es una estimación estadística, no una garantía.

## Competiciones soportadas

- `PL` Premier League (Inglaterra)
- `PD` LaLiga (España)
- `SA` Serie A (Italia)
- `BL1` Bundesliga (Alemania)
- `FL1` Ligue 1 (Francia)
- `PPL` Primeira Liga (Portugal)
- `DED` Eredivisie (Países Bajos)
- `CL` UEFA Champions League (Europa)
- `EL` UEFA Europa League (Europa)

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

## Despliegue en Vercel

En Vercel **no uses un archivo `.env`** subido al proyecto. Debes configurar las variables en el panel:

1. Vercel > Project > **Settings** > **Environment Variables**
2. Agrega:
   - `FOOTBALL_DATA_API_KEY` = tu key de football-data.org
   - `APIFOOTBALL_KEY` = tu key de API-Football (opcional, para bajas/alineaciones/cuotas)
3. Haz **Redeploy** (importante: las variables se aplican en un nuevo deploy)

Este proyecto ya incluye:
- `api/[...path].js` (función serverless para `/api/*`)
- `vercel.json` (ruteo a la API y archivos de `public/`)

## Endpoints locales

- `GET /api/health` — estado del servidor y si hay API key configurada
- `GET /api/leagues` — competiciones soportadas
- `GET /api/matches?league=PL` — próximos partidos + pronósticos (`PL`, `PD`, `SA`, `BL1`, `FL1`, `PPL`, `DED`, `CL`, `EL`)
- `GET /api/standings?league=PL` — tabla/clasificación de la competición
- `GET /api/backtest?league=PL&limit=120&minTrain=40` — backtest histórico (walk-forward) de la competición

## Cómo funciona el pronóstico (resumen)

1. Se descargan los partidos finalizados de la competición (temporada actual) desde football-data.org.
2. Se calculan promedios de goles y fuerzas de ataque/defensa de cada equipo (local/visitante).
3. Se construye un **rating Elo dinámico** por equipo a partir de resultados históricos de la temporada.
4. Se estiman goles esperados (`λ` local/visitante) y se usa **Poisson** para obtener 1X2, marcadores probables, Over/Under 2.5 y BTTS.
5. Se hace un **blend Poisson + Elo** para la probabilidad 1X2 (más estable que usar un solo modelo).
6. Se aplican ajustes suaves por forma reciente y descanso entre partidos.

## Ajustes por lesiones / alineaciones (manual, opcional)

football-data.org (plan gratuito) no trae lesiones ni alineaciones confirmadas. Para no inventar datos, la app soporta un ajuste manual opcional:

1. Copia `data/adjustments.example.json` a `data/adjustments.json`
2. Agrega multiplicadores de disponibilidad (ej. `0.92` si faltan jugadores importantes)
3. Reinicia el servidor

El modelo aplicará esos multiplicadores a los goles esperados del partido/equipo.

## Backtesting (acierto histórico y calibración)

La app incluye un endpoint de validación walk-forward:

- `GET /api/backtest?league=PL&limit=120&minTrain=40`

Métricas:
- **Accuracy 1X2** (acierto del pick más probable)
- **Brier score** (calidad probabilística; menor es mejor)
- **Log loss** (menor es mejor)
- **Calibración** por rangos de confianza (probabilidad predicha vs. acierto real)

Esto ayuda a ver si el modelo está "confiado" de más o de menos y en qué tipo de resultados falla.

## Limitaciones actuales

- El plan gratuito de football-data.org tiene límite de peticiones (por eso el servidor usa caché en memoria).
- Lesiones/alineaciones no se obtienen automáticamente (solo ajuste manual por archivo local, o integración futura con otra API).
- El backtest usa datos de la temporada disponible en la API (no histórico multi-temporada profundo).
- Es un modelo estadístico; no considera clima, rotaciones de último minuto o mercado de apuestas en tiempo real.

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