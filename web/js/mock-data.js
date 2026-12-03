/*
 * ESTIMATIVA REGIONAL SIMULADA
 * ----------------------------
 * As estações (reais e simuladas) vêm da API pública (js/api.js). Este arquivo só gera a
 * "estimativa regional": uma grade de pontos inventados, mas realistas para Feira de
 * Santana (BA), que preenche o mapa onde ainda não há estações. No mapa ela aparece
 * sempre marcada como simulada e some no filtro "Reais".
 * No futuro, pode vir de dados abertos (ex.: API gratuita do Open-Meteo).
 *
 * Uma leitura da grade tem: { temp, hum, eco2, tvoc }.
 */

const CONFIG = {
  city: "Feira de Santana · BA",
  mapCenter: [-12.2580, -38.9580],
  mapZoom: 13,
  sleepMinutes: 15, // Deep Sleep: o ESP32 acorda e envia a cada N minutos
  historyHours: 24,
  gridSize: 15, // grade regional de 15 x 15 pontos (~850 m entre eles)
  gridSpanDeg: 0.06, // ± graus em volta do centro (~6,5 km)
};

/* ---------- Utilidades ---------- */

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const gauss = (dLat, dLng, s) => Math.exp(-(dLat * dLat + dLng * dLng) / (2 * s * s));

/* Escala UBA usada pelo ENS160, calculada a partir de eCO2 e TVOC. */
function aqiFrom(eco2, tvoc) {
  const byCo2 = eco2 < 600 ? 1 : eco2 < 800 ? 2 : eco2 < 1000 ? 3 : eco2 < 1500 ? 4 : 5;
  const byVoc = tvoc < 65 ? 1 : tvoc < 220 ? 2 : tvoc < 660 ? 3 : tvoc < 2200 ? 4 : 5;
  return Math.max(byCo2, byVoc);
}

/* ---------- Campo ambiental inventado ---------- */

const [C_LAT, C_LNG] = CONFIG.mapCenter;
const fieldRand = mulberry32(42);

// Focos de poluição (trânsito, comércio, indústria) e de calor, em posições fixas.
const POLLUTION_SPOTS = [
  { lat: C_LAT + 0.004, lng: C_LNG - 0.002, a: 0.75, s: 0.011 }, // centro
  ...Array.from({ length: 4 }, () => ({
    lat: C_LAT + (fieldRand() - 0.5) * 0.09,
    lng: C_LNG + (fieldRand() - 0.5) * 0.09,
    a: 0.35 + fieldRand() * 0.55,
    s: 0.007 + fieldRand() * 0.01,
  })),
];
const HEAT_SPOTS = [
  { lat: C_LAT + 0.002, lng: C_LNG, a: 2.4, s: 0.022 }, // ilha de calor urbana
  ...Array.from({ length: 3 }, () => ({
    lat: C_LAT + (fieldRand() - 0.5) * 0.08,
    lng: C_LNG + (fieldRand() - 0.5) * 0.08,
    a: 0.8 + fieldRand() * 1.2,
    s: 0.008 + fieldRand() * 0.01,
  })),
  // Áreas mais frescas (lagoas, vegetação): "a" negativo.
  ...Array.from({ length: 4 }, () => ({
    lat: C_LAT + (fieldRand() - 0.5) * 0.1,
    lng: C_LNG + (fieldRand() - 0.5) * 0.1,
    a: -(1.2 + fieldRand() * 1.6),
    s: 0.007 + fieldRand() * 0.008,
  })),
];
const sumSpots = (spots, lat, lng) => spots.reduce((v, p) => v + p.a * gauss(lat - p.lat, lng - p.lng, p.s), 0);

// Clima "verdadeiro" (sem ruído) num ponto e numa hora do dia.
function envAt(lat, lng, t) {
  const h = t.getHours() + t.getMinutes() / 60;
  // Feira de Santana: mínima ~21 °C de madrugada, máxima ~30 °C à tarde.
  const temp = 25.3 + 4.4 * Math.sin(((h - 9) / 24) * 2 * Math.PI) + sumSpots(HEAT_SPOTS, lat, lng);
  // A brisa úmida vem do leste (litoral): mais úmido a leste.
  const hum = Math.min(97, Math.max(35, 96 - (temp - 20) * 3.6 + (lng - C_LNG) * 60));
  // Trânsito: picos às 7h30 e às 18h. Os focos se "espalham" um pouco com o vento.
  const traffic = Math.exp(-((h - 7.5) ** 2) / 2.5) + 1.1 * Math.exp(-((h - 18) ** 2) / 3.5);
  const drift = 0.004 * Math.sin((h / 24) * 2 * Math.PI);
  const pollution = 0.12 + sumSpots(POLLUTION_SPOTS, lat + drift, lng - drift);
  const eco2 = 420 + pollution * (380 + 600 * traffic);
  const tvoc = 25 + pollution * (200 + 450 * traffic);
  return { temp, hum, eco2, tvoc, h };
}

/* ---------- Linha do tempo ---------- */

const STEP_MS = CONFIG.sleepMinutes * 60 * 1000;
const NOW = Math.floor(Date.now() / STEP_MS) * STEP_MS;
const STEPS = (CONFIG.historyHours * 60) / CONFIG.sleepMinutes;
const TIMES = Array.from({ length: STEPS }, (_, i) => new Date(NOW - (STEPS - 1 - i) * STEP_MS));

/* ---------- Grade regional (estimativa) ---------- */

const GRID = [];
{
  const n = CONFIG.gridSize;
  const span = CONFIG.gridSpanDeg;
  const rand = mulberry32(7);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      // Leve deslocamento para a grade não parecer um tabuleiro.
      const lat = C_LAT - span + (2 * span * i) / (n - 1) + (rand() - 0.5) * 0.004;
      const lng = C_LNG - span + (2 * span * j) / (n - 1) + (rand() - 0.5) * 0.004;
      GRID.push({
        lat, lng,
        series: TIMES.map((t) => {
          const e = envAt(lat, lng, t);
          return { temp: round(e.temp), hum: round(e.hum), eco2: Math.round(e.eco2), tvoc: Math.round(e.tvoc) };
        }),
      });
    }
  }
}

/* Interface que o app usa para a estimativa regional. */
const Estimativa = { times: TIMES, grid: GRID };
