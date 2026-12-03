/*
 * Configuração do painel. A estimativa regional não é mais inventada aqui:
 * ela vem do Open-Meteo pela nossa API (/api/estimativa).
 */
const CONFIG = {
  city: "Feira de Santana · BA",
  mapCenter: [-12.2580, -38.9580], // o mesmo centro da grade em api/estimativa.py
  mapZoom: 13,
  regiaoKm: 40, // raio da região usado no resumo (mínima e máxima)
  sleepMinutes: 15, // Deep Sleep: o ESP32 acorda e envia a cada N minutos
};
