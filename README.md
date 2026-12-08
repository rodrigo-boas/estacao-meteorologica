# Monitoramento Cidadão de Qualidade do Ar

Projeto de IoT (Projeto 08 · Meteorologia e clima) em **Feira de Santana (BA)**: módulos autônomos, de baixo custo e código aberto, que geram um mapa hiperlocal da qualidade do ar e do clima. O protótipo tem **um módulo físico**. Cada módulo acorda do Deep Sleep em intervalos programados, lê os sensores, calcula a média de três temperaturas, envia os dados para a nuvem e volta a dormir.

**Docente:** Yanes Costa Nascimento
**Alunos:** Euzebio Souza, Rodrigo Miranda, Juan Souza e Lucas Augusto

**Mapa ao vivo:** https://estacao-meteorologica-five.vercel.app · **Quer pôr a sua estação no mapa?** Veja [Coloque a sua estação no mapa](#coloque-a-sua-estação-no-mapa).

![Mapa de calor animado na América do Sul, com o Módulo 01 em Feira de Santana](docs/img/ondas.gif)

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
- **Vários módulos → um módulo do grupo + mapa coletivo:** o grupo monta um módulo, e qualquer pessoa pode cadastrar a própria estação no mesmo mapa. O mapa também mostra estações de redes abertas de cidadãos, e uma estimativa do Open-Meteo preenche o resto do mundo enquanto há poucas estações.
- As três temperaturas da média passam a vir do **AHT21, do BMP180 e do DS18B20**.

## Estrutura

- [`web/`](web/): painel web com o mapa coletivo, a página de cada estação e o cadastro de estações. As estações vêm da API ([`web/js/api.js`](web/js/api.js)). As estações externas vêm da rota `/api/externas`, e a grade mundial é gerada pelo GitHub Actions ([`scripts/`](scripts/)) e lida por `/dados/`.
- [`api/`](api/): API pública em Python (funções da Vercel + Firestore).
- [`wokwi/`](wokwi/): firmware do ESP32 em C++ e simulação no Wokwi (circuito completo + Custom Chip do ENS160/AHT21). [Abrir a simulação no Wokwi](https://wokwi.com/projects/482869209531176961).

## Coloque a sua estação no mapa

O mapa é coletivo: qualquer pessoa pode cadastrar uma estação, sem criar conta, e ela aparece para todo mundo. Pode ser uma placa montada como a deste projeto, outra placa qualquer que fale HTTPS, ou uma simulação no Wokwi.

![Página de cadastro de estação](docs/img/cadastro.png)

1. **Cadastre a estação.** Abra [Cadastrar estação](https://estacao-meteorologica-five.vercel.app/#/cadastrar), dê um nome, escreva o bairro e a cidade, clique no mapa para marcar o local e escolha o tipo:
   - **Real:** sensores de verdade medindo o ar naquele lugar.
   - **Simulada:** Wokwi ou testes. Aparece com contorno tracejado e o selo "Simulada", para não ser confundida com medição.
2. **Guarde o id e a chave.** O site mostra os dois logo depois do cadastro. A chave aparece **uma vez só** e é ela que autoriza o envio de leituras: não publique (nem no GitHub).
3. **Faça a estação enviar as leituras.** Escolha um caminho:
   - **Com o firmware deste projeto (ESP32):** copie os arquivos de [`wokwi/`](wokwi/) e, no começo do [`sketch.ino`](wokwi/sketch.ino), troque `ESTACAO_ID` pelo seu id, `ESTACAO_CHAVE` pela sua chave e `WIFI_SSID`/`WIFI_SENHA` pela sua rede. A lista de peças está em [Hardware](#hardware) e as ligações em [`wokwi/README.md`](wokwi/README.md).
   - **Sem placa, no Wokwi:** abra [a simulação deste projeto](https://wokwi.com/projects/482869209531176961) e salve uma cópia na sua conta do Wokwi (ou crie um projeto ESP32 e cole os arquivos de [`wokwi/`](wokwi/), inclusive o Custom Chip). Troque `ESTACAO_ID` e `ESTACAO_CHAVE` pelos seus e cadastre a estação como **Simulada**. Deixe o Wi-Fi como `Wokwi-GUEST`.
   - **Com qualquer outro aparelho:** mande um `POST` para a API com o `id` e pelo menos um destes campos: `temp`, `hum`, `press` ou `eco2`. Mande só os sensores que tiver: o mapa mostra "—" nos outros. Valores fora da faixa física são recusados.

     ```bash
     curl -X POST https://estacao-meteorologica-five.vercel.app/api/leituras        -H "Authorization: Bearer SUA_CHAVE"        -H "Content-Type: application/json"        -d '{"id": "SEU_ID", "temp": 27.4, "hum": 63, "press": 1009.8, "aqi": 2, "eco2": 650, "tvoc": 120}'
     ```

4. **Veja no mapa.** Em até um minuto a estação aparece no [mapa](https://estacao-meteorologica-five.vercel.app), com página própria, gráficos e exportação em CSV. Envie no máximo uma leitura a cada 10 s; para clima, uma a cada 5 a 15 min já basta.

| Campo | O que é | Unidade |
|---|---|---|
| `temp` | Temperatura (média, se houver mais de um sensor) | °C |
| `tAht`, `tBmp`, `tDs` | Temperatura de cada sensor (opcional) | °C |
| `hum` | Umidade relativa | % |
| `press` | Pressão atmosférica | hPa |
| `aqi` | Índice de qualidade do ar do ENS160 | 1 a 5 |
| `eco2`, `tvoc` | CO₂ equivalente e compostos orgânicos voláteis | ppm, ppb |
| `batV`, `rssi` | Bateria e sinal do Wi-Fi (opcional) | V, dBm |

## Site e API pública

O painel está no ar em **https://estacao-meteorologica-five.vercel.app**. O mapa é público e não precisa de conta. Qualquer pessoa pode montar uma estação, cadastrá-la pela API e aparecer no mesmo mapa.

| Rota | O que faz |
|---|---|
| `GET /api/estacoes` | Lista as estações com a última leitura |
| `POST /api/estacoes` | Cadastra uma estação: `{"nome", "local", "lat", "lng", "tipo", "alt"?, "id"?}`, com `tipo` igual a `"real"` ou `"simulada"`. Devolve o `id` e a `chave` (guarde a chave, ela só aparece uma vez) |
| `POST /api/leituras` | Envia uma leitura com o cabeçalho `Authorization: Bearer <chave>`. Corpo: `{"id", "temp", "hum", "press", "aqi", "eco2", "tvoc", ...}` |
| `GET /api/estacoes/<id>/historico?horas=24` | Leituras das últimas horas (até 168) |
| `GET /api/externas` | Estações de redes abertas com a última leitura, atualizadas a cada 10 min: [Sensor.Community](https://sensor.community) no mundo todo e [openSenseMap](https://opensensemap.org) no Brasil ([`api/_externas.py`](api/_externas.py)). O `externas.json` da branch `dados` é a cópia de reserva |
| `mundo.json` (branch `dados`) | Grade mundial do Open-Meteo (temperatura e umidade a cada 6°, CO₂ a cada 12°), gerada a cada 6 h pelo GitHub Actions ([`scripts/gerar_mundo.py`](scripts/gerar_mundo.py)) |

A API recusa valores fora das faixas físicas e aceita no máximo uma leitura a cada 10 s por estação. Os dados ficam no Firestore e as funções rodam na Vercel (pasta [`api/`](api/)).

## Como abrir o painel web

Abra `web/index.html` no navegador, ou rode um servidor local:

```bash
python -m http.server 8080 --directory web
```

Depois acesse http://localhost:8080. O mapa (Leaflet + OpenStreetMap) e os gráficos (Chart.js) são carregados da internet.

### Telas

![Mapa do mundo com a camada de calor e as estações](docs/img/mapa-mundo.png)

- **Mapa:** campo contínuo e animado ("ondas") de **calor**, **gases (eCO₂)** ou **umidade**, com as visualizações **Mapa de calor**, **Pontos** ou **Ambos**.
  - O filtro **Mostrar** alterna entre **Todas**, **Só reais** e **Só simuladas**. "Só reais" inclui as estações externas, que também medem de verdade.
  - Cada estação aparece com o selo **Real** (núcleo cheio e ondas) ou **Simulada** (contorno tracejado).
  - Estações de outras redes (Sensor.Community e openSenseMap) aparecem como quadrados com o selo **Externa**. O clique mostra a última leitura (inclusive PM2,5 e PM10) e o link para a rede de origem.
  - A estimativa vem do Open-Meteo: uma grade mundial com temperatura, umidade e CO₂ hora a hora. Ela e a linha do tempo dela somem no filtro "Só reais".
  - Clicar em qualquer lugar do mapa mostra a estimativa daquele ponto (temperatura, umidade e gases), corrigida pelas estações próximas.
  - O mapa de calor é um campo só, no mundo todo: a grade mundial do Open-Meteo preenche tudo, e as estações dão o detalhe por cima. Estações próximas se misturam numa mancha só.

![Clique em qualquer lugar do mapa: estimativa do local](docs/img/clique-estimativa.png)

- **Estação:** leituras atuais, as três temperaturas e a média, bateria e Wi-Fi, gráficos de 6/12/24 h, últimas leituras e exportação em CSV.

![Página de uma estação, com as leituras e os gráficos](docs/img/estacao.png)

- **Cadastrar estação:** formulário aberto, com um mapa para marcar o local. Mostra o id e a chave da estação nova, com exemplos de envio.
- **Sobre o projeto:** problema, funcionamento, hardware e ODS 11 e 13.

As cores seguem a skill [`weather-dashboard-ui`](.claude/skills/weather-dashboard-ui/SKILL.md) (dark mode padrão, com botão para o tema claro).
