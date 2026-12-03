# Estação Meteorológica IoT

Projeto de IoT com ESP32 para monitoramento ambiental.

## Componentes

- ESP32 DevKit (WROOM-32)
- BMP280 — pressão, altitude e temperatura
- ENS160 + AHT21 — qualidade do ar (eCO2/TVOC), temperatura e umidade
- DS18B20 (cabo à prova d'água) — temperatura
- Bateria 3,7 V + módulo TP4056 (carregamento) + MT3608 (elevador de tensão)

## Estrutura (planejada)

- `firmware/` — código do ESP32
- `wokwi/` — simulação no Wokwi (`diagram.json` e custom chips)
- `web/` — aplicação web

> Em desenvolvimento.
