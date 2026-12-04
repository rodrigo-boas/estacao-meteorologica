/*
 * Configuração do painel. A estimativa não é inventada aqui: ela vem da grade mundial
 * do Open-Meteo (mundo.json na branch "dados", gerada por scripts/gerar_mundo.py).
 */
const CONFIG = {
  city: "Feira de Santana · BA",
  mapCenter: [-12.2580, -38.9580],
  mapZoom: 13,
  regiaoKm: 40, // raio da região: estações a até essa distância contam como "de Feira"
  sleepMinutes: 15, // Deep Sleep: o ESP32 acorda e envia a cada N minutos
};
