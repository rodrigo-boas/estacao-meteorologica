/*
 * DADOS SIMULADOS (mock)
 * ----------------------
 * Nada aqui vem de um sensor de verdade. Este arquivo gera dados falsos, mas
 * realistas para Feira de Santana (BA), só para desenhar as telas.
 *
 * Como o mapa funciona com UM módulo só:
 *   1. O módulo físico (ESP32 + sensores) é o ponto medido de verdade.
 *   2. Em volta dele, uma GRADE REGIONAL de pontos estimados preenche o mapa.
 *      Aqui ela é inventada; no futuro pode vir de dados abertos
 *      (ex.: API gratuita do Open-Meteo, para temperatura, umidade e poluentes).
 *   3. O painel interpola tudo (IDW), dando mais peso ao módulo físico.
 * Se mais módulos forem montados depois, é só adicioná-los em STATIONS.
 *
 * Formato de uma leitura do módulo (o mesmo que o ESP32 vai enviar):
 * {
 *   t: Date,  tAht, tBmp, tDs: °C (três sensores),  temp: média (°C),
 *   hum: % (AHT21),  press: hPa (BMP180),
 *   aqi: 1..5, eco2: ppm, tvoc: ppb (ENS160),
 *   batV: V,  rssi: dBm
 * }
 * Uma leitura da grade regional tem só: { temp, hum, eco2, tvoc }.
 */

const CONFIG = {
  city: "Feira de Santana · BA",
  mapCenter: [-12.2580, -38.9580],
  mapZoom: 13,
  altitude: 234, // m
  sleepMinutes: 15, // Deep Sleep: o ESP32 acorda e envia a cada N minutos
  historyHours: 24,
  gridSize: 15, // grade regional de 15 x 15 pontos (~850 m entre eles)
  gridSpanDeg: 0.06, // ± graus em volta do centro (~6,5 km)
};

// O módulo físico, no bairro Queimadinha (coordenada aproximada do bairro).
const STATIONS = [
  { id: "m01", name: "Módulo 01", place: "Queimadinha", lat: -12.2445, lng: -38.9620, alt: CONFIG.altitude },
];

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

/* ---------- Histórico do módulo físico ---------- */

function generateHistory(station, index) {
  const rand = mulberry32(1000 + index * 97);
  const noise = (a) => (rand() - 0.5) * 2 * a;
  let batV = 4.12 - index * 0.08;

  return TIMES.map((t) => {
    const e = envAt(station.lat, station.lng, t);
    const tAht = round(e.temp + 0.3 + noise(0.25));
    const tBmp = round(e.temp + 0.7 + noise(0.25)); // fica perto do ESP32 e esquenta um pouco
    const tDs = round(e.temp - 0.2 + noise(0.2));
    const eco2 = Math.max(400, Math.round(e.eco2 + noise(35)));
    const tvoc = Math.max(0, Math.round(e.tvoc + noise(18)));
    batV = Math.max(3.3, batV - 0.0009 - rand() * 0.0006);
    return {
      t, tAht, tBmp, tDs,
      temp: round((tAht + tBmp + tDs) / 3),
      hum: round(e.hum + noise(1.5)),
      press: round(1013.25 - station.alt / 8.3 + 1.2 * Math.sin((e.h / 12) * 2 * Math.PI) + noise(0.3)),
      eco2, tvoc, aqi: aqiFrom(eco2, tvoc),
      batV: round(batV, 2),
      rssi: Math.round(-61 + noise(5)),
    };
  });
}

STATIONS.forEach((s, i) => { s.history = generateHistory(s, i); });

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

/* Interface que o app usa. No futuro, estas funções viram chamadas à API. */
const DataSource = {
  times: TIMES,
  getStations: () => STATIONS,
  getStation: (id) => STATIONS.find((s) => s.id === id),
  latest: (station) => station.history[station.history.length - 1],
  getGrid: () => GRID,
};
