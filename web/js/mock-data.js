/*
 * DADOS SIMULADOS (mock)
 * ----------------------
 * Nada aqui vem de um sensor de verdade. Este arquivo gera leituras falsas,
 * mas realistas, para desenhar as telas enquanto o hardware e a nuvem não
 * estão prontos. Quando o back-end existir, basta trocar este arquivo por
 * chamadas à API que devolvam o mesmo formato de objeto.
 *
 * Formato de uma leitura (o mesmo que o ESP32 vai enviar a cada despertar):
 * {
 *   t:      Date     data e hora da leitura
 *   tAht:   number   temperatura do AHT21 (°C)
 *   tBmp:   number   temperatura do BMP180 (°C)
 *   tDs:    number   temperatura do DS18B20 (°C)
 *   temp:   number   média das três temperaturas (°C)
 *   hum:    number   umidade relativa do AHT21 (%)
 *   press:  number   pressão do BMP180 (hPa)
 *   aqi:    1..5     índice de qualidade do ar do ENS160 (escala UBA)
 *   eco2:   number   CO2 equivalente do ENS160 (ppm)
 *   tvoc:   number   compostos orgânicos voláteis do ENS160 (ppb)
 *   batV:   number   tensão da bateria (V)
 *   rssi:   number   sinal Wi-Fi (dBm)
 * }
 */

const CONFIG = {
  // Centro do mapa. Troque pelas coordenadas da região onde os módulos vão ficar.
  mapCenter: [-23.5505, -46.6333],
  mapZoom: 13,
  // Intervalo do Deep Sleep: o ESP32 acorda e envia uma leitura a cada N minutos.
  sleepMinutes: 15,
  // Quantas horas de histórico gerar.
  historyHours: 24,
};

const STATIONS = [
  { id: "m01", name: "Módulo 01", place: "Escola municipal",        lat: -23.5432, lng: -46.6420, pollution: 0.35, alt: 760 },
  { id: "m02", name: "Módulo 02", place: "Praça central",           lat: -23.5521, lng: -46.6305, pollution: 0.55, alt: 752 },
  { id: "m03", name: "Módulo 03", place: "Avenida principal",       lat: -23.5590, lng: -46.6190, pollution: 0.95, alt: 745 },
  { id: "m04", name: "Módulo 04", place: "Unidade básica de saúde", lat: -23.5378, lng: -46.6240, pollution: 0.45, alt: 770 },
  { id: "m05", name: "Módulo 05", place: "Feira livre",             lat: -23.5650, lng: -46.6405, pollution: 0.70, alt: 738 },
  { id: "m06", name: "Módulo 06", place: "Associação de moradores", lat: -23.5465, lng: -46.6110, pollution: 0.25, alt: 781, offlineHours: 3 },
];

/* Gerador pseudoaleatório com semente: os gráficos ficam iguais a cada recarga. */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/* Escala UBA usada pelo ENS160, calculada a partir de eCO2 e TVOC. */
function aqiFrom(eco2, tvoc) {
  const byCo2 = eco2 < 600 ? 1 : eco2 < 800 ? 2 : eco2 < 1000 ? 3 : eco2 < 1500 ? 4 : 5;
  const byVoc = tvoc < 65 ? 1 : tvoc < 220 ? 2 : tvoc < 660 ? 3 : tvoc < 2200 ? 4 : 5;
  return Math.max(byCo2, byVoc);
}

function generateHistory(station, index) {
  const rand = mulberry32(1000 + index * 97);
  const noise = (a) => (rand() - 0.5) * 2 * a;
  const stepMs = CONFIG.sleepMinutes * 60 * 1000;
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const end = now - (station.offlineHours || 0) * 3600 * 1000;
  const count = (CONFIG.historyHours * 60) / CONFIG.sleepMinutes;
  const readings = [];
  let batV = 4.12 - index * 0.08;

  for (let i = count - 1; i >= 0; i--) {
    const t = new Date(end - i * stepMs);
    const h = t.getHours() + t.getMinutes() / 60;
    // Temperatura: mínima às 5h, máxima às 15h.
    const base = 21.5 + 5.5 * Math.sin(((h - 9) / 24) * 2 * Math.PI) + index * 0.25;
    const tAht = round(base + 0.3 + noise(0.25));
    const tBmp = round(base + 0.7 + noise(0.25)); // fica mais perto do ESP32, esquenta um pouco
    const tDs = round(base - 0.2 + noise(0.2));
    const temp = round((tAht + tBmp + tDs) / 3);
    const hum = round(Math.min(98, Math.max(25, 88 - (base - 16) * 3.1 + noise(2))));
    const press = round(1013.25 - station.alt / 8.3 + 1.2 * Math.sin((h / 12) * 2 * Math.PI) + noise(0.3));
    // Poluição: picos de trânsito às 8h e às 18h.
    const traffic = Math.exp(-((h - 8) ** 2) / 3) + Math.exp(-((h - 18) ** 2) / 4);
    const eco2 = Math.round(420 + station.pollution * (450 + 900 * traffic) + noise(40));
    const tvoc = Math.round(30 + station.pollution * (250 + 700 * traffic) + noise(20));
    batV = Math.max(3.3, batV - 0.0009 - rand() * 0.0006);
    readings.push({
      t, tAht, tBmp, tDs, temp, hum, press,
      eco2: Math.max(400, eco2), tvoc: Math.max(0, tvoc),
      aqi: aqiFrom(eco2, tvoc),
      batV: round(batV, 2),
      rssi: Math.round(-58 - index * 4 + noise(5)),
    });
  }
  return readings;
}

STATIONS.forEach((s, i) => { s.history = generateHistory(s, i); });

/* Interface que o app usa. No futuro, estas funções viram chamadas à API. */
const DataSource = {
  getStations: () => STATIONS,
  getStation: (id) => STATIONS.find((s) => s.id === id),
  latest: (station) => station.history[station.history.length - 1],
};
