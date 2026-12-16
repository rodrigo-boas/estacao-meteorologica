# CLAUDE.md

Guia para o Claude (e para quem mais mexer) neste repositório. Leia antes de alterar qualquer coisa.

## O projeto

**Monitoramento Cidadão de Qualidade do Ar** (Projeto 08 · Meteorologia e clima), trabalho de IoT da disciplina da prof. Yanes Costa Nascimento. Grupo: Euzebio Souza, Rodrigo Miranda, Juan Souza e Lucas Augusto.

- O grupo monta **um módulo físico** (estação `m01`, real), no bairro **Queimadinha, em Feira de Santana (BA)**.
- O mapa é **coletivo**: qualquer pessoa cadastra a sua estação e ela aparece para todos.
- Toda estação é **real** ou **simulada**, e o mapa mostra a diferença e permite filtrar. O mapa também mostra estações **externas** de redes abertas (Sensor.Community e openSenseMap, sem chave de acesso). Enquanto há poucas estações, uma estimativa do **Open-Meteo** (modelo de previsão, não medição) preenche o mundo todo, e clicar em qualquer lugar do mapa mostra a estimativa dali.
- O módulo acorda do Deep Sleep, lê os sensores, faz a **média de três temperaturas** (AHT21, BMP180 e DS18B20), envia por **Wi-Fi** e volta a dormir.
- Tudo é escrito em **português do Brasil**: textos da interface, comentários, README e mensagens de commit.

## Regra principal: só usar as peças que o grupo comprou

A proposta original (PDF) foi alterada por causa do custo. **Não acrescente ao circuito, ao firmware ou à documentação nenhuma peça fora desta lista** (nada de LED externo, display, LoRa, buzzer, MQ2, DHT22 etc.). Se uma ideia precisar de outra peça, pergunte antes.

| Peça comprada | Uso |
|---|---|
| ESP32 DevKit WROOM-32 (ESP32 clássico, **não** é o S2) | Microcontrolador, Wi-Fi e Deep Sleep |
| Placa ENS160 + AHT21 (I²C, 0x53 e 0x38) | Qualidade do ar (AQI 1–5, eCO₂, TVOC), temperatura e umidade |
| BMP180 (I²C, 0x77) | Pressão e temperatura. Confirmado: o módulo tem "BMP180" impresso (4 pinos) |
| DS18B20 à prova d'água (1-Wire) | Temperatura externa |
| Bateria de lítio 3,7 V 2600 mAh, TP4056, MT3608, chave gangorra | Alimentação (não entram na simulação) |
| Capacitores 470 µF, resistores, protoboard, jumpers | Montagem (pull-up de 4,7 kΩ do DS18B20 e divisor da bateria) |

O LED de status do firmware (GPIO 2) é o **LED da própria placa**. Não existe LED externo.

## Estrutura

- `web/`: painel em HTML, CSS e JS puros, **sem build**. Usa Leaflet 1.9.4 com tiles do OpenStreetMap e Chart.js 4, carregados por CDN.
  - `js/api.js`: busca as estações e o histórico na API. Em localhost, usa a API publicada. Também tem `Lugares`, a busca de bairro e cidade do cadastro pelo Photon (photon.komoot.io, OpenStreetMap, sem chave).
  - `js/config.js`: cidade, centro do mapa e raio da região. Não há mais dado inventado no site.
  - Nomes e locais das estações são escritos por qualquer pessoa: sempre passe por `esc()` antes de pôr no HTML.
  - `js/app.js`: rotas por hash (`#/mapa`, `#/estacao/m01`, `#/sobre`), telas e gráficos.
  - `js/field-layer.js`: camada do Leaflet que desenha o campo animado (calor, gases e umidade).
  - Abrir com `python -m http.server 8080 --directory web`.
- `wokwi/`: firmware do ESP32 em **C++ (framework Arduino)** e a simulação no Wokwi.
  - `sketch.ino`: o mesmo código da placa real.
  - `diagram.json`: o circuito.
  - `libraries.txt`: as bibliotecas usadas.
  - `ens160-aht21.chip.*`: Custom Chip em C que imita o ENS160 + AHT21, que o Wokwi não tem.
- `.claude/skills/weather-dashboard-ui/`: sistema de design **obrigatório** para tudo em `web/`.

## Interface web

- Siga a skill `weather-dashboard-ui`:
  - cores só por tokens CSS, nunca cor literal;
  - dark mode é o padrão;
  - cor de acordo com o significado do dado;
  - amarelo e vermelho só para alertas;
  - gradiente de 20% a 0% de opacidade abaixo das linhas dos gráficos.
- O grupo aprovou as telas. Não mude o layout sem pedido.
- Mantenha o formato do JSON que o firmware envia (`id`, `t`, `tAht`, `tBmp`, `tDs`, `temp`, `hum`, `press`, `aqi`, `eco2`, `tvoc`, `batV`, `rssi`, `ciclo`…).
- Estações de outras pessoas podem não ter todos os sensores: mostre "—" e esconda os gráficos sem dados.
- O cadastro é aberto, então o mapa e a lista só mostram estações que enviaram leitura nos últimos 7 dias (`ATIVA_DIAS` no `app.js`). Quem nunca enviou ou parou não aparece; a página `#/estacao/<id>` continua abrindo.
- Simulado nunca pode parecer real: estação simulada tem selo "Simulada" e contorno tracejado, a estimativa regional sempre diz que vem de modelo e não é medição, e estação externa tem selo "Externa", marcador quadrado e o nome da rede de origem.

## API pública e hospedagem

- **Ideia do projeto:** um mapa único e público, sem login para ver. Qualquer pessoa pode cadastrar a sua estação pela API e ela aparece no mesmo mapa.
- **Hospedagem:** Vercel, no endereço https://estacao-meteorologica-five.vercel.app.
  - Cada push na `main` publica o site e a API automaticamente.
  - O `vercel.json` publica `web/` como site e `api/*.py` como funções.
- **Banco:** Firestore do projeto Firebase `estacao-meteorolog`, em modo de produção.
  - Ninguém acessa o banco direto; só a API, pela conta de serviço.
  - Estrutura: `estacoes/{id}` (dados e última leitura) e `estacoes/{id}/leituras/{auto}`.
- **Rotas** em `api/`, todas em Python (não há Node instalado na máquina):
  - `GET /api/estacoes`: lista as estações, com cache de 60 s na CDN;
  - `POST /api/estacoes`: cadastra uma estação e devolve o id e a chave, que aparece uma vez só (o banco guarda só o hash);
  - `POST /api/leituras`: recebe a leitura, com `Authorization: Bearer <chave>`, no mesmo JSON do firmware;
  - `GET /api/historico?id=&horas=` ou `/api/estacoes/<id>/historico`: histórico de até 7 dias;
  - `GET /api/externas`: estações de redes abertas (lógica em `api/_externas.py`). Leva ~15 s para gerar, então usa `s-maxage=600, stale-while-revalidate=86400`: a CDN entrega a cópia guardada e refaz em segundo plano. O site cai no `externas.json` da branch `dados` se a rota falhar ou passar de 12 s;
  - (a grade mundial não é rota: veja abaixo, branch `dados`);
- **Branch `dados`** (sem histórico, force-push por `scripts/publicar_dados.sh`; o site lê de `raw.githubusercontent.com`):
  - `externas.json`: reserva da rota `/api/externas`, de `scripts/gerar_externas.py` (`.github/workflows/dados-externos.yml`, cron de 15 min, mas o GitHub roda o agendamento com horas de atraso). Sensor.Community no mundo todo (~10 mil, do `data.json` público deles) e openSenseMap só no Brasil, sem duplicar sensores que publicam nas duas. Linhas compactas; o painel desenha essas estações no canvas (`SquareMarker`), nunca uma `div` por estação.
  - No mapa de calor só entram leituras de até 3 h, conferidas (`conferir()` no `app.js`, camadas calor e umidade): com 2 ou mais estações a até 25 km, sai quem discorda da mediana delas por mais de 7 °C (30 % de umidade); sem vizinhas, a estação entra com alcance menor (~4 km em vez de ~10 km) e só sai se diferir do modelo por mais de 15 °C (50 %). Não julgue diferenças pequenas pelo modelo: com um ponto a cada 6°, ele erra vários graus em montanha e litoral, e descartaria microclimas reais. A estação descartada continua no mapa, apagada, e o tooltip diz o motivo sem inventar causa.
  - `mundo.json`: grade mundial do Open-Meteo, hora a hora (25 h para trás e 18 h para a frente, porque o GitHub atrasa o agendamento em até ~13 h), de `scripts/gerar_mundo.py`, a cada 6 h (`.github/workflows/grade-mundial.yml`). É a única estimativa do mapa (a antiga grade de Feira, `/api/estimativa`, saiu) e alimenta a linha do tempo. O Open-Meteo limita 600 chamadas por minuto e a grade tem ~2.190 pontos (o script vai a 500 por minuto, ~5 min).
  - O mapa de fundo vem do `tile.openstreetmap.org`; se os primeiros pedaços falham (rede que bloqueia), `mapaBase()` no `app.js` passa a buscá-los por `/mapa-base/z/x/y` no próprio domínio (rewrite no `vercel.json`).
  - O site lê esses arquivos por `/dados/<arquivo>` no próprio domínio (rewrite no `vercel.json`), porque redes como a do curso bloqueiam o `raw.githubusercontent.com`.
  - A página do mapa aberta busca os dados de novo a cada 5 min e ao voltar para a aba (`buscarDados()` no `app.js`); o cache do `api.js` evita pedir antes da hora.
  - O mapa tem um mundo só (`noWrap`, `maxBounds` e zoom mínimo pela largura da tela): o mapa de calor e as estações não se repetem nas cópias laterais.
  - Os dois workflows usam o mesmo grupo de `concurrency` para não sobrescrever um ao outro.
- **Fontes externas:** só as que não pedem chave nem conta (o usuário não quer a WAQI nem a OpenAQ). O Open-Meteo permite 10 mil chamadas por dia e cada ponto da grade conta como uma: não aumente a grade nem diminua o cache sem conferir isso.
- **Limites do plano gratuito do Firestore:** 50 mil leituras e 20 mil escritas por dia.
  - Mantenha o cache das rotas GET.
  - Mantenha o intervalo mínimo entre leituras (`INTERVALO_MINIMO_S`).
  - Nunca faça o site ler o banco direto.
- **Segredos (nunca no repositório nem no chat):**
  - a chave do Firebase fica na variável `FIREBASE_SERVICE_ACCOUNT` da Vercel e em `R:\secrets\estacao-meteorologica\firebase-secret.json`;
  - a chave da estação `m01` (real) fica em `R:\secrets\estacao-meteorologica\m01-chave.json`;
  - o `sketch.ino` do repositório tem `COLE_A_CHAVE_AQUI`, e quem cola a chave na placa é o usuário. A simulação no Wokwi roda sem chave e não envia ao mapa (a antiga estação `sim-wokwi` foi apagada).
- **Teste local:** um ambiente Python com `firebase-admin`, subindo cada `api/*.py` com `http.server`. Use uma estação de teste e apague os dados dela no fim.

## Firmware e Wokwi

- **Sempre C++, nunca MicroPython.**
- O projeto do Wokwi é editado **direto no wokwi.com pelo painel do navegador**:
  - o conteúdo dos arquivos é trocado pelo `window.monaco`;
  - depois, o arquivo local em `wokwi/` precisa ficar idêntico;
  - o usuário faz o login no Wokwi; nunca peça nem digite senha ou token.
- Para recompilar, use **Stop** e depois **Start**. O "Restart" não recompila. O painel do navegador precisa estar visível, senão a simulação congela.
- Limitações do Wokwi já contornadas (não "corrija" de volta):
  - O Deep Sleep reinicia o ESP32 pelo watchdog. Por isso existe `USAR_DEEP_SLEEP = false` na simulação; na placa real é `true`.
  - Um Custom Chip aceita só um `i2c_init`. Por isso o chip usa `address = 0` e responde aos endereços 0x38 e 0x53.
- Configurações da simulação e da placa real ficam no topo do `sketch.ino` (`WIFI_SSID`, `INTERVALO_S`, `USAR_DEEP_SLEEP`, `MEDIR_BATERIA`). A tabela está em `wokwi/README.md`.
- No Wokwi, o potenciômetro no GPIO 34 faz o papel do divisor da bateria (1:1).
- **Visual do circuito no `diagram.json`:**
  - fios em ângulo reto, contornando a placa sem passar por cima dela;
  - cores fixas: vermelho 3V3, preto GND, amarelo SCL, verde SDA, azul dados/GPIO e laranja analógico;
  - sensores I²C à direita do ESP32;
  - ao organizar o visual, mude só posição, rotação e rota dos fios, nunca as ligações.
- Sempre que mudar o circuito ou o firmware, rode a simulação e confira a saída no Serial (linha `DADOS:{...}`) antes de commitar.

## Git e GitHub

- Repositório público no GitHub. O `git` usa o SSH do Git Bash. O `gh` fica em `C:\Program Files\GitHub CLI\gh.exe`.
- **Faça commit e push ao fim de cada etapa concluída**, com mensagem em português explicando o que mudou.
- Nunca versionar segredos: senha do Wi-Fi real, tokens, `secrets.h`, `.env` (já estão no `.gitignore`).
