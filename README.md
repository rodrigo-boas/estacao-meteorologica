# Monitoramento Cidadão de Qualidade do Ar

Projeto de IoT (Projeto 08 · Meteorologia e clima) em **Feira de Santana (BA)**: módulos autônomos, de baixo custo e código aberto, que geram um mapa hiperlocal da qualidade do ar e do clima. O protótipo tem **um módulo físico**. Cada módulo acorda do Deep Sleep em intervalos programados, lê os sensores, calcula a média de três temperaturas, envia os dados para a nuvem e volta a dormir.

**Docente:** Yanes Costa Nascimento
**Alunos:** Euzebio Souza, Rodrigo Miranda, Juan Souza e Lucas Augusto

## Hardware

| Peça | Função |
|---|---|
| ESP32 DevKit (WROOM-32) | Microcontrolador com Wi-Fi e Deep Sleep |
| ENS160 + AHT21 (I²C) | Qualidade do ar (índice 1–5, eCO₂, TVOC), temperatura e umidade |
| BMP180 (I²C) | Pressão atmosférica e temperatura |
| DS18B20 à prova d'água (1-Wire) | Temperatura no ponto externo |
| Bateria de lítio 3,7 V 2600 mAh | Alimentação |
| TP4056 (USB-C) | Carregamento da bateria |
| MT3608 | Elevador de tensão |
| Chave gangorra KCD1-101 | Liga/desliga |
| Capacitores 470 µF, resistores, protoboard e jumpers | Montagem |

### Mudanças em relação à proposta original

- **DHT22 + MQ2 → ENS160 + AHT21:** um só módulo I²C mede umidade, temperatura e qualidade do ar. Ele gasta bem menos energia que o MQ2, que precisa de aquecimento.
- **LoRaWAN → Wi-Fi:** o ESP32 comprado não tem rádio LoRa.
- **Supercapacitor → bateria de lítio recarregável.**
- **Vários módulos → um módulo do grupo + mapa coletivo:** o grupo monta um módulo, e qualquer pessoa pode cadastrar a própria estação no mesmo mapa. O mapa também mostra estações de redes abertas de cidadãos, e uma estimativa regional do Open-Meteo preenche o resto enquanto há poucas estações.
- As três temperaturas da média passam a vir do **AHT21, do BMP180 e do DS18B20**.

## Estrutura

- [`web/`](web/): painel web com o mapa coletivo, a página de cada estação e o cadastro de estações. As estações vêm da API ([`web/js/api.js`](web/js/api.js)). As estações externas e a estimativa regional também passam pela API.
- [`api/`](api/): API pública em Python (funções da Vercel + Firestore).
- [`wokwi/`](wokwi/): firmware do ESP32 em C++ e simulação no Wokwi (circuito completo + Custom Chip do ENS160/AHT21).

## Site e API pública

O painel está no ar em **https://estacao-meteorologica-five.vercel.app**. O mapa é público e não precisa de conta. Qualquer pessoa pode montar uma estação, cadastrá-la pela API e aparecer no mesmo mapa.

| Rota | O que faz |
|---|---|
| `GET /api/estacoes` | Lista as estações com a última leitura |
| `POST /api/estacoes` | Cadastra uma estação: `{"nome", "local", "lat", "lng", "tipo", "alt"?, "id"?}`, com `tipo` igual a `"real"` ou `"simulada"`. Devolve o `id` e a `chave` (guarde a chave, ela só aparece uma vez) |
| `POST /api/leituras` | Envia uma leitura com o cabeçalho `Authorization: Bearer <chave>`. Corpo: `{"id", "temp", "hum", "press", "aqi", "eco2", "tvoc", ...}` |
| `GET /api/estacoes/<id>/historico?horas=24` | Leituras das últimas horas (até 168) |
| `externas.json` (branch `dados`) | Estações de redes abertas com a última leitura, a cada 15 min: [Sensor.Community](https://sensor.community) no mundo todo e [openSenseMap](https://opensensemap.org) no Brasil ([`scripts/gerar_externas.py`](scripts/gerar_externas.py)) |
| `mundo.json` (branch `dados`) | Grade mundial do Open-Meteo (temperatura e umidade a cada 6°, CO₂ a cada 12°), gerada a cada 6 h pelo GitHub Actions ([`scripts/gerar_mundo.py`](scripts/gerar_mundo.py)) |
| `GET /api/estimativa` | Estimativa regional de Feira de Santana nas últimas 24 h, vinda dos modelos do [Open-Meteo](https://open-meteo.com) (não é medição) |

A API recusa valores fora das faixas físicas e aceita no máximo uma leitura a cada 10 s por estação. Os dados ficam no Firestore e as funções rodam na Vercel (pasta [`api/`](api/)).

## Como abrir o painel web

Abra `web/index.html` no navegador, ou rode um servidor local:

```bash
python -m http.server 8080 --directory web
```

Depois acesse http://localhost:8080. O mapa (Leaflet + OpenStreetMap) e os gráficos (Chart.js) são carregados da internet.

### Telas

- **Mapa:** campo contínuo e animado ("ondas") de **calor**, **gases (eCO₂)** ou **umidade**, com as visualizações **Mapa de calor**, **Pontos** ou **Ambos**.
  - O filtro **Mostrar** alterna entre **Todas**, **Só reais** e **Só simuladas**. "Só reais" inclui as estações externas, que também medem de verdade.
  - Cada estação aparece com o selo **Real** (núcleo cheio e ondas) ou **Simulada** (contorno tracejado).
  - Estações de outras redes (Sensor.Community e openSenseMap) aparecem como quadrados com o selo **Externa**. O clique mostra a última leitura (inclusive PM2,5 e PM10) e o link para a rede de origem.
  - A estimativa regional vem do Open-Meteo: uma grade de 5 × 5 pontos com temperatura, umidade e CO₂ hora a hora. Ela e a linha do tempo dela somem no filtro "Só reais".
  - O mapa de calor é um campo só, no mundo todo: a grade mundial do Open-Meteo preenche tudo, e as estações e a grade fina de Feira dão o detalhe por cima. Estações próximas se misturam numa mancha só.
- **Estação:** leituras atuais, as três temperaturas e a média, bateria e Wi-Fi, gráficos de 6/12/24 h, últimas leituras e exportação em CSV.
- **Cadastrar estação:** formulário aberto, com um mapa para marcar o local. Mostra o id e a chave da estação nova, com exemplos de envio.
- **Sobre o projeto:** problema, funcionamento, hardware e ODS 11 e 13.

As cores seguem a skill [`weather-dashboard-ui`](.claude/skills/weather-dashboard-ui/SKILL.md) (dark mode padrão, com botão para o tema claro).
