/*
 * Telas do painel web.
 *   - Estações (reais e simuladas): API pública (js/api.js).
 *   - Estações de outras redes abertas (Sensor.Community e openSenseMap): externas.json (branch "dados").
 *   - Estimativa do modelo do Open-Meteo (não é medição), grade mundial hora a hora: mundo.json (branch "dados").
 * Cores: só tokens do css/style.css (skill weather-dashboard-ui). Nada de cor literal aqui.
 * Textos que vêm da API (nome, local, id) são escritos por qualquer pessoa: sempre passam por esc().
 */

const app = document.getElementById("app");
let activeMap = null;
let vistaMapa = null; // centro e zoom do mapa: trocar o tema ou voltar de uma estação não perde o lugar
let activeCharts = [];
let activeTimers = [];
let renderId = 0; // muda a cada troca de tela: respostas atrasadas da API são ignoradas

/* ---------- Tokens de cor ---------- */

// Lê o valor atual de um token CSS (muda com o tema).
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const hexRgb = (hex) => hex.match(/\w\w/g).map((x) => parseInt(x, 16));
const rgbHex = (rgb) => "#" + rgb.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
const withAlpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");

// Escala contínua a partir de tokens: stops = [[valor, "--token"], ...] → v => [r, g, b]
function makeScale(stops) {
  const s = stops.map(([v, t]) => [v, hexRgb(token(t))]);
  return (v) => {
    if (v <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (v <= s[i][0]) {
        const k = (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
        return s[i - 1][1].map((x, j) => x + (s[i][1][j] - x) * k);
      }
    }
    return s[s.length - 1][1];
  };
}

/* ---------- Escalas e formatação ---------- */

// Escala UBA do ENS160 → token semântico (amarelo/vermelho só a partir de "Moderado").
const AQI_LEVELS = {
  1: { label: "Excelente", token: "--color-air-good" },
  2: { label: "Bom", token: "--color-air-good" },
  3: { label: "Moderado", token: "--color-warning" },
  4: { label: "Ruim", token: "--color-critical" },
  5: { label: "Insalubre", token: "--color-critical-strong" },
};

const temValor = (v) => v !== null && v !== undefined && !Number.isNaN(v);
const fmt = (v, d = 1) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtOu = (v, d = 1, un = "") => (temValor(v) ? `${fmt(v, d)}${un}` : "—");

// Sensação térmica (índice de calor da NOAA, fórmula de Rothfusz com os ajustes oficiais).
// Calculada da temperatura e da umidade; abaixo de ~27 °C fica quase igual à temperatura.
function sensacaoTermica(tC, ur) {
  if (!temValor(tC) || !temValor(ur)) return null;
  const T = tC * 9 / 5 + 32;
  let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + ur * 0.094);
  if ((hi + T) / 2 >= 80) {
    hi = -42.379 + 2.04901523 * T + 10.14333127 * ur - 0.22475541 * T * ur - 0.00683783 * T * T
      - 0.05481717 * ur * ur + 0.00122874 * T * T * ur + 0.00085282 * T * ur * ur - 0.00000199 * T * T * ur * ur;
    if (ur < 13 && T >= 80 && T <= 112) hi -= ((13 - ur) / 4) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
    else if (ur > 85 && T >= 80 && T <= 87) hi += ((ur - 85) / 10) * ((87 - T) / 5);
  }
  return (hi - 32) * 5 / 9;
}
const fmtTime = (d) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const fmtDateTime = (d) => d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const batteryPct = (v) => Math.round(Math.min(100, Math.max(0, ((v - 3.3) / (4.2 - 3.3)) * 100)));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Uma estação é "online" se mandou leitura nos últimos 35 min (o módulo real envia a cada 15).
const ONLINE_MIN = 35;
const isOnline = (st) => !!st.ultima && Date.now() - st.ultima.t.getTime() <= ONLINE_MIN * 60000;

// O cadastro é aberto, então o mapa só mostra estações que já enviaram leitura e que mandaram
// alguma nos últimos ATIVA_DIAS dias. Cadastro abandonado não fica sujando o mapa; se a estação
// voltar a enviar, ela reaparece sozinha. A página dela (#/estacao/<id>) continua abrindo.
const ATIVA_DIAS = 7;
const estacaoAtiva = (st) => !!st.ultima && Date.now() - st.ultima.t.getTime() <= ATIVA_DIAS * 86400000;

function timeAgo(date) {
  const min = Math.round((Date.now() - date.getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `há ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
  return `há ${Math.floor(h / 24)} dias`;
}

// Bateria e Wi-Fi: neutro no normal, amarelo se baixo/fraco, vermelho se crítico.
const batteryToken = (pct) => (pct > 30 ? "--text-secondary" : pct > 15 ? "--color-warning" : "--color-critical");
function signalInfo(rssi) {
  if (rssi >= -60) return { label: "Ótimo", token: "--text-secondary" };
  if (rssi >= -70) return { label: "Bom", token: "--text-secondary" };
  if (rssi >= -80) return { label: "Fraco", token: "--color-warning" };
  return { label: "Muito fraco", token: "--color-critical" };
}

function statusChip(st) {
  if (!st.ultima) return `<span class="chip">Sem leituras</span>`;
  return isOnline(st)
    ? `<span class="chip chip-status" style="--c:var(--color-air-good)"><i></i>Online</span>`
    : `<span class="chip chip-status" style="--c:var(--color-critical)"><i></i>Sem sinal</span>`;
}

// Selo que diz se a estação mede de verdade ou é simulação. Neutro: não é alerta.
function tipoTag(st) {
  if (st.tipo === "externa") {
    return `<span class="tag tag-ext" title="Medida de verdade por outra rede aberta (${esc(st.rede)})">Externa</span>`;
  }
  const real = st.tipo === "real";
  return `<span class="tag ${real ? "tag-real" : "tag-sim"}" title="${real ? "Mede com sensores de verdade" : "Dados de simulação ou teste (ex.: Wokwi)"}">${real ? "Real" : "Simulada"}</span>`;
}

// Distância aproximada em km (suficiente para ordenar estações por proximidade).
function distKm(a, b) {
  const rad = Math.PI / 180;
  const dLng = ((b.lng - a.lng + 540) % 360) - 180; // o caminho mais curto, mesmo cruzando o meridiano 180
  const x = dLng * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return 6371 * Math.hypot(x, y);
}

// Leitura antiga (estação sem sinal) fica neutra: não finge que o dado está ativo.
function aqiBadge(aqi, stale = false) {
  const l = AQI_LEVELS[aqi];
  if (!l) return `<span class="muted">—</span>`;
  return stale
    ? `<span class="badge stale" style="--c:var(--text-secondary)">${aqi} · ${l.label} (última)</span>`
    : `<span class="badge" style="--c:var(${l.token})">${aqi} · ${l.label}</span>`;
}

function batteryBar(pct) {
  return `<span class="battery"><span class="battery-fill" style="width:${pct}%;--c:var(${batteryToken(pct)})"></span></span> ${pct}%`;
}

/* ---------- Tema claro/escuro ---------- */

function setTheme(theme) {
  if (theme === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  localStorage.setItem("theme", theme);
  const btn = document.getElementById("theme-toggle");
  btn.textContent = theme === "light" ? "☾" : "☀";
  btn.title = theme === "light" ? "Usar tema escuro" : "Usar tema claro (uso externo)";
}

/* ---------- Mapa de fundo ---------- */

// Ruas e contornos do OpenStreetMap. Algumas redes (como a do curso) bloqueiam o
// tile.openstreetmap.org: se os primeiros pedaços falham, o mapa passa a buscá-los pelo
// próprio domínio do site (/mapa-base, repassado pela Vercel ao OpenStreetMap; veja o vercel.json).
function mapaBase(extra = {}) {
  const camada = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19, ...extra,
    className: "map-tiles", // filtro do tema: escuro e neutro no dark, dessaturado no light
  });
  let carregou = false, falhas = 0;
  camada.on("tileload", () => { carregou = true; });
  camada.on("tileerror", () => {
    if (carregou || ++falhas < 3) return;
    carregou = true; // troca uma vez só
    console.warn("OpenStreetMap bloqueado nesta rede: usando o mapa pelo domínio do site.");
    camada.setUrl(`${API_BASE || location.origin}/mapa-base/{z}/{x}/{y}`);
  });
  return camada;
}

/* ---------- Roteamento ---------- */

function cleanup() {
  activeTimers.forEach(clearInterval);
  activeTimers = [];
  if (activeMap) { activeMap.remove(); activeMap = null; }
  activeCharts.forEach((c) => c.destroy());
  activeCharts = [];
}

function router() {
  cleanup();
  renderId += 1;
  const [, route, param] = (location.hash || "#/mapa").split("/");
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  if (route === "estacao") return renderStation(decodeURIComponent(param || ""));
  if (route === "cadastrar") return renderCadastro();
  if (route === "sobre") return renderAbout();
  return renderMap();
}

window.addEventListener("hashchange", () => { window.scrollTo(0, 0); router(); });
window.addEventListener("DOMContentLoaded", () => {
  setTheme(localStorage.getItem("theme") || "dark");
  document.getElementById("theme-toggle").addEventListener("click", () => {
    setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
    router(); // mapa e gráficos leem os tokens de novo
  });
  router();
});

/* ---------- Tela: Mapa ---------- */

// Marcador quadrado desenhado no canvas: aguenta milhares de estações de outras redes
// (um elemento HTML para cada uma travaria o mapa).
const SquareMarker = L.CircleMarker.extend({
  _updatePath() {
    const r = this._renderer;
    if (!r._drawing || this._empty()) return;
    const p = this._point, s = this._radius, ctx = r._ctx;
    ctx.beginPath();
    ctx.rect(p.x - s, p.y - s, 2 * s, 2 * s);
    r._fillStroke(ctx, this);
  },
});

// Camadas do mapa. A COR segue a escala absoluta (semântica da skill);
// a OPACIDADE "alpha(n, rel)" usa também a posição do valor no momento (rel: 0 = menor
// valor do mapa agora, 1 = maior), para os focos se destacarem mesmo com pouca variação.
const LAYERS = {
  calor: {
    label: "Calor", title: "Temperatura",
    // Escala do mundo todo: do frio do Sul (e do inverno) ao calor extremo.
    // Uma escala só de Feira (23 a 35 °C) pintava tudo abaixo de 23 °C com o mesmo azul.
    // Entre o frio e o quente passa por um tom neutro claro (azul → claro → laranja): misturar
    // azul com laranja direto dá um cinza que some no mapa escuro.
    stops: [[5, "--color-temp-cold"], [20, "--scale-neutral"], [33, "--color-temp-hot"], [40, "--color-critical"]],
    range: [5, 40], ticks: [5, 15, 25, 35],
    alpha: (n, rel) => 0.12 + 0.58 * rel, legendAlpha: () => 1,
    read: (r) => r.temp, fmt: (v) => `${fmt(v)} °C`,
    minSpan: 4, // diferença mínima para as ondas: abaixo disso, variações pequenas não viram listras
  },
  gases: {
    label: "Gases", title: "Gases (eCO₂)",
    stops: [[400, "--color-air-good"], [800, "--color-air-good"], [1000, "--color-warning"], [1500, "--color-critical"], [2000, "--color-critical-strong"]],
    range: [400, 1800], ticks: [400, 1000, 1500],
    alpha: (n, rel) => 0.08 + 0.3 * n + 0.35 * rel, legendAlpha: () => 1,
    read: (r) => r.eco2, fmt: (v) => `${Math.round(v)} ppm`,
    minSpan: 80,
  },
  umidade: {
    label: "Umidade", title: "Umidade relativa",
    stops: [[0, "--color-humidity"], [100, "--color-humidity"]],
    range: [35, 97], ticks: [40, 60, 80, 95],
    alpha: (n, rel) => 0.05 + 0.3 * n + 0.35 * rel, legendAlpha: (n) => 0.15 + 0.85 * n,
    read: (r) => r.hum, fmt: (v) => `${Math.round(v)} %`,
    minSpan: 15,
  },
};

const VIEWS = { campo: "Mapa de calor", pontos: "Pontos", ambos: "Ambos" };
const FONTES = { todas: "Todas", reais: "Só reais", simuladas: "Só simuladas" };
const mapState = {
  layer: "calor", view: "campo",
  fonte: FONTES[localStorage.getItem("fonte")] ? localStorage.getItem("fonte") : "todas",
  t: -1, playing: false, // -1 = "agora" (o fim da linha do tempo)
};

function renderMap() {
  const minhaVez = renderId;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  mapState.playing = false;

  // Tudo chega da API depois do mapa desenhado.
  let estacoes = [];
  let externas = [];
  let grid = []; // grade mundial do Open-Meteo, hora a hora
  let versaoDados = 0; // sobe a cada busca nova (a página aberta busca de novo a cada 5 min)
  let times = [];
  let last = 0;
  let carregando = true;
  let erroApi = null;
  let erroEstimativa = false;
  let erroExternas = false;

  app.innerHTML = `
    <section class="map-layout">
      <aside class="sidebar">
        <div class="sidebar-head">
          <span class="muted small">Mapa coletivo · região inicial</span>
          <h2>${CONFIG.city}</h2>
        </div>

        <div class="control">
          <span class="control-label">Mostrar</span>
          <div class="segmented" id="fonte-switch">
            ${Object.entries(FONTES).map(([k, l]) => `<button data-fonte="${k}">${l}</button>`).join("")}
          </div>
          <span class="muted small" id="fonte-info"></span>
        </div>

        <div class="control">
          <span class="control-label">Camada</span>
          <div class="segmented" id="layer-switch">
            ${Object.entries(LAYERS).map(([k, l]) => `<button data-layer="${k}">${l.label}</button>`).join("")}
          </div>
        </div>

        <div class="control">
          <span class="control-label">Visualização</span>
          <div class="segmented" id="view-switch">
            ${Object.entries(VIEWS).map(([k, l]) => `<button data-view="${k}">${l}</button>`).join("")}
          </div>
        </div>

        <div class="control" id="timeline-control">
          <span class="control-label">Linha do tempo da estimativa <b id="time-label"></b></span>
          <div class="timeline">
            <button class="play" id="play" aria-label="Reproduzir as últimas 24 horas da estimativa">▶</button>
            <input type="range" id="time" min="0" max="${last}" step="1" />
          </div>
          <div class="timeline-scale muted"><span id="time-start"></span><span>agora</span></div>
        </div>

        <div class="control">
          <span class="control-label">Estações</span>
          <div class="station-list" id="station-list"></div>
        </div>

        <div class="control" id="ext-control" hidden>
          <span class="control-label">Outras redes abertas <span class="muted small" id="ext-info"></span></span>
          <div class="station-list" id="ext-list"></div>
        </div>

        <div class="summary" id="region-stats"></div>

        <a href="#/cadastrar" class="cta card">
          <strong>Tem uma estação? Coloque no mapa</strong>
          <span class="muted small">O cadastro é aberto e gratuito. A sua estação aparece para todo mundo.</span>
        </a>

        <details class="note">
          <summary>Como este mapa é feito</summary>
          <p><b>Estações reais</b> medem com sensores de verdade. <b>Estações simuladas</b> vêm de simulações (como o Wokwi) ou de testes, e aparecem com o selo "Simulada" e contorno tracejado.</p>
          <p><b>Estações externas</b> são de redes abertas de cidadãos (Sensor.Community e openSenseMap): medem de verdade, mas não são cadastradas aqui. Aparecem como quadrados e abrem a página da rede de origem.</p>
          <p>Enquanto há poucas estações, uma <b>estimativa</b> preenche o mapa: uma grade no mundo todo (um ponto a cada 6°, hora a hora, atualizada a cada 6 h). Clique em qualquer lugar do mapa para ver a estimativa dali. Ela vem dos modelos de previsão do <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a>: <b>não é medição</b>. O mapa de calor mistura as estações (com mais peso) e a estimativa. Escolha <b>Só reais</b> para ver apenas o que foi medido de verdade.</p>
        </details>
      </aside>

      <div class="map-wrap">
        <div id="map"></div>
        <div class="map-msg" id="map-msg" hidden></div>
        <div class="legend" id="legend"></div>
      </div>
    </section>`;

  const $ = (id) => document.getElementById(id);
  const layerNow = () => LAYERS[mapState.layer];
  const usaEstimativa = () => mapState.fonte !== "reais";
  const usaExternas = () => mapState.fonte !== "simuladas";
  const filtradas = () => estacoes.filter((s) =>
    mapState.fonte === "todas" || (mapState.fonte === "reais" ? s.tipo === "real" : s.tipo !== "real"));
  const externasVisiveis = () => (usaExternas() ? externas : []);
  const valor = (s) => (s.ultima ? layerNow().read(s.ultima) : null);
  const tAgora = () => (mapState.t < 0 || mapState.t > last ? last : mapState.t);
  const valorGrade = (g, l = layerNow()) => { const r = g.series[tAgora()]; return r ? l.read(r) : null; };
  const CENTRO = { lat: CONFIG.mapCenter[0], lng: CONFIG.mapCenter[1] };
  const naRegiao = (p) => distKm(CENTRO, p) <= CONFIG.regiaoKm;

  // Pontos que entram no mapa de calor (e na estimativa do clique) para uma camada.
  // A grade do modelo é o fundo ("base"); cada estação corrige o fundo até ~10 km dela
  // (até ~4 km se não tiver estações próximas para conferir a leitura).
  // Leitura com mais de RECENTE_H horas não entra: o campo mostra o agora, não o passado.
  const RECENTE_H = 3;
  const ALCANCE_ESTACAO = { reachKm: 1.5, fadeKm: 8.5 };
  const recente = (s) => Date.now() - s.ultima.t.getTime() <= RECENTE_H * 3600000;
  // Conferência das leituras antes de pintarem o mapa de calor (camadas calor e umidade).
  // - Com pelo menos VIZINHAS_MIN estações a até VIZINHAS_KM: compara com a mediana delas.
  //   Discordar muito de todas as vizinhas é sinal forte de problema no sensor.
  // - Sem vizinhas suficientes: não há como conferir. A estação entra, mas corrige o mapa só
  //   bem perto dela (ALCANCE_SOZINHA), e só sai se a diferença para o modelo for grosseira.
  //   O modelo (um ponto a cada ~660 km) erra vários graus sozinho em montanha e no litoral,
  //   então ele não serve para julgar diferenças pequenas: um microclima real seria descartado.
  // A estação descartada continua no mapa, apagada, e o tooltip diz o motivo (sem inventar causa).
  const CONFERENCIA = { calor: { vizinhas: 7, modelo: 15 }, umidade: { vizinhas: 30, modelo: 50 } };
  const VIZINHAS_KM = 25, VIZINHAS_MIN = 2;
  const ALCANCE_SOZINHA = { reachKm: 0.5, fadeKm: 3.5 };
  const chaveCamada = (l) => Object.keys(LAYERS).find((k) => LAYERS[k] === l);

  let indiceGrade = null; // pontos da grade por célula de 12°, para achar os vizinhos rápido
  const fundoNaEstacao = (s, l) => {
    if (!grid.length) return null;
    if (!indiceGrade || indiceGrade.n !== grid.length) {
      indiceGrade = { n: grid.length, celulas: new Map() };
      grid.forEach((g) => {
        const k = Math.floor(g.lat / 12) + "," + Math.floor(g.lng / 12);
        if (!indiceGrade.celulas.has(k)) indiceGrade.celulas.set(k, []);
        indiceGrade.celulas.get(k).push(g);
      });
    }
    const cy = Math.floor(s.lat / 12), cx = Math.floor(s.lng / 12);
    let num = 0, den = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const g of indiceGrade.celulas.get(cy + dy + "," + (cx + dx)) || []) {
        const v = valorGrade(g, l);
        if (!temValor(v)) continue;
        const d = distKm(s, g), t = d <= g.reachKm ? 1 : 1 - (d - g.reachKm) / g.fadeKm;
        if (t <= 0) continue;
        const w = t / (d * d + 0.2);
        num += w * v; den += w;
      }
    }
    return den ? num / den : null;
  };

  // Resultado por estação: { tipo: "ok" | "sozinha" | "vizinhas" | "modelo", ref, n }.
  // "vizinhas" e "modelo" ficam fora do mapa de calor; ref é a mediana das vizinhas ou o modelo.
  const conferencias = new Map(); // chave → Map(id → resultado); guarda as últimas, por camada e hora
  function conferir(s, l = layerNow()) {
    const camada = chaveCamada(l), lim = CONFERENCIA[camada];
    const v = s.ultima ? l.read(s.ultima) : null;
    if (!lim || !temValor(v)) return { tipo: "ok" };
    // Refaz quando muda a camada, a hora da grade, os dados ou a cada 10 min (o "recente" muda).
    const chave = [camada, tAgora(), versaoDados, Math.floor(Date.now() / 600000)].join("|");
    if (!conferencias.has(chave)) {
      const todas = [...estacoes, ...externas].filter((e) => e.ultima && recente(e) && temValor(l.read(e.ultima)));
      // Índice por célula de 0,25° (~28 km): cada estação só olha as células vizinhas.
      const celulas = new Map();
      const cel = (e) => Math.floor(e.lat * 4) + "," + Math.floor(e.lng * 4);
      todas.forEach((e) => { const k = cel(e); if (!celulas.has(k)) celulas.set(k, []); celulas.get(k).push(e); });
      const porId = new Map();
      todas.forEach((e) => {
        const ve = l.read(e.ultima);
        const cy = Math.floor(e.lat * 4), cx = Math.floor(e.lng * 4);
        const viz = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          for (const o of celulas.get(cy + dy + "," + (cx + dx)) || []) {
            if (o === e || distKm(e, o) > VIZINHAS_KM) continue;
            viz.push(l.read(o.ultima));
          }
        }
        if (viz.length >= VIZINHAS_MIN) {
          viz.sort((a, b) => a - b);
          const meio = viz.length >> 1;
          const mediana = viz.length % 2 ? viz[meio] : (viz[meio - 1] + viz[meio]) / 2;
          porId.set(e.id, Math.abs(ve - mediana) > lim.vizinhas
            ? { tipo: "vizinhas", ref: mediana, n: viz.length } : { tipo: "ok", n: viz.length });
        } else {
          const f = fundoNaEstacao(e, l);
          porId.set(e.id, f !== null && Math.abs(ve - f) > lim.modelo ? { tipo: "modelo", ref: f } : { tipo: "sozinha" });
        }
      });
      conferencias.set(chave, porId);
      if (conferencias.size > 60) conferencias.delete(conferencias.keys().next().value); // as mais antigas saem
    }
    return conferencias.get(chave).get(s.id) || { tipo: "ok" };
  }
  const descartada = (s, l) => { const c = conferir(s, l).tipo; return c === "vizinhas" || c === "modelo"; };

  function pontosDoCampo(l = layerNow()) {
    const est = [...filtradas(), ...externasVisiveis()]
      .filter((s) => s.ultima && recente(s) && temValor(l.read(s.ultima)) && !descartada(s, l))
      .map((s) => ({ lat: s.lat, lng: s.lng, value: l.read(s.ultima), weight: 2, estacao: s,
        ...(conferir(s, l).tipo === "sozinha" ? ALCANCE_SOZINHA : ALCANCE_ESTACAO) }));
    const gr = usaEstimativa() ? grid.filter((g) => temValor(valorGrade(g, l)))
      .map((g) => ({ lat: g.lat, lng: g.lng, value: valorGrade(g, l), reachKm: g.reachKm, fadeKm: g.fadeKm, base: true })) : [];
    return [...gr, ...est];
  }

  // Estimativa num lugar qualquer: a mesma conta do mapa de calor (FieldLayer), em km.
  // Fundo = média ponderada da grade; cada estação soma a diferença entre o que mediu e o
  // fundo no lugar dela, cada vez menos com a distância.
  function estimarEm(lat, lng, l) {
    const pts = pontosDoCampo(l);
    const taperDe = (p, d) => (d <= p.reachKm ? 1 : 1 - (d - p.reachKm) / p.fadeKm);
    const fundo = (a) => {
      let num = 0, den = 0;
      for (const p of pts) {
        if (!p.base) continue;
        const d = distKm(a, p), t = taperDe(p, d);
        if (t <= 0) continue;
        const w = t / (d * d + 0.2);
        num += w * p.value; den += w;
      }
      return den ? num / den : null;
    };
    const aqui = { lat, lng };
    const f = fundo(aqui);
    let eDif = 0, eVal = 0, eDen = 0, forca = 0;
    const perto = [];
    for (const p of pts) {
      if (p.base) continue;
      const d = distKm(aqui, p), t = taperDe(p, d);
      if (t <= 0) continue;
      const suave = t * t * (3 - 2 * t);
      forca = Math.max(forca, suave);
      const w = (p.weight * suave) / (d * d + 0.2);
      const fp = f === null ? null : fundo(p);
      eVal += w * p.value;
      if (fp !== null) eDif += w * (p.value - fp);
      eDen += w;
      perto.push({ s: p.estacao, d });
    }
    if (f !== null) return { v: f + (eDen ? forca * (eDif / eDen) : 0), perto };
    return eDen ? { v: eVal / eDen, perto } : null;
  }

  /* Painel lateral */
  function updateSidebar() {
    const t = tAgora();
    const l = layerNow();
    const lista = filtradas();

    document.querySelectorAll("#fonte-switch button").forEach((b) => b.classList.toggle("active", b.dataset.fonte === mapState.fonte));
    document.querySelectorAll("#layer-switch button").forEach((b) => b.classList.toggle("active", b.dataset.layer === mapState.layer));
    document.querySelectorAll("#view-switch button").forEach((b) => b.classList.toggle("active", b.dataset.view === mapState.view));

    const reais = estacoes.filter((s) => s.tipo === "real").length;
    const sims = estacoes.length - reais;
    $("fonte-info").innerHTML = carregando ? "Carregando estações…"
      : erroApi ? "Não foi possível carregar as estações agora."
      : `${reais} ${reais === 1 ? "estação real" : "estações reais"} · ${sims} ${sims === 1 ? "simulada" : "simuladas"}`
        + (usaExternas() && externas.length ? ` · ${externas.length.toLocaleString("pt-BR")} de outras redes` : "")
        + (usaEstimativa() ? (erroEstimativa ? " · estimativa indisponível agora" : " · + estimativa do modelo no mundo todo") : "");

    $("timeline-control").hidden = !usaEstimativa() || !times.length;
    $("time-label").textContent = t === last ? "agora" : fmtDateTime(times[t]);
    $("time-start").textContent = times.length ? `${fmtTime(times[0])} (ontem)` : "";
    $("time").max = last;
    $("time").value = t;
    $("play").textContent = mapState.playing ? "❚❚" : "▶";

    const ordenadas = [...lista].sort((a, b) =>
      (b.tipo === "real") - (a.tipo === "real") || (!!b.ultima) - (!!a.ultima) || a.nome.localeCompare(b.nome));
    const vazio = carregando ? "Carregando…"
      : erroApi ? "A API não respondeu. Tente de novo em instantes."
      : mapState.fonte === "reais" ? "Nenhuma estação real enviando leituras."
      : mapState.fonte === "simuladas" ? "Nenhuma estação simulada enviando leituras."
      : "Nenhuma estação enviando leituras.";
    $("station-list").innerHTML = ordenadas.length ? ordenadas.map((s) => {
      const v = valor(s);
      return `
        <a class="station-row" href="#/estacao/${encodeURIComponent(s.id)}">
          <span class="station-dot ${s.tipo === "real" ? "real" : "sim"} ${isOnline(s) ? "" : "parado"}"></span>
          <span class="station-info">
            <strong>${esc(s.nome)} ${tipoTag(s)}</strong>
            <small>${esc(s.local || "Local não informado")} · ${s.ultima ? timeAgo(s.ultima.t) : "sem leituras"}</small>
          </span>
          <b>${temValor(v) ? l.fmt(v) : "—"}</b>
        </a>`;
    }).join("") : `<div class="station-empty muted small">${vazio}</div>`;

    // Outras redes: as mais próximas do centro do mapa primeiro.
    $("ext-control").hidden = !usaExternas() || (!externas.length && !erroExternas);
    const proximas = [...externas].sort((a, b) => distKm(CENTRO, a) - distKm(CENTRO, b)).slice(0, 6);
    $("ext-info").textContent = erroExternas ? "(indisponível agora)" : `· ${externas.length.toLocaleString("pt-BR")} no mundo`;
    $("ext-list").innerHTML = proximas.map((s) => {
      const v = valor(s);
      return `
        <button class="station-row" data-ext="${esc(s.id)}">
          <span class="station-dot ext"></span>
          <span class="station-info">
            <strong>${esc(s.nome)} ${tipoTag(s)}</strong>
            <small>${esc(s.rede)} · ${Math.round(distKm(CENTRO, s)).toLocaleString("pt-BR")} km · ${timeAgo(s.ultima.t)}</small>
          </span>
          <b>${temValor(v) ? l.fmt(v) : "—"}</b>
        </button>`;
    }).join("");

    const aqui = estimarEm(CENTRO.lat, CENTRO.lng, l);
    const comDados = lista.filter((s) => s.ultima).length;
    $("region-stats").innerHTML = `
      <div class="summary-item"><span class="muted">${usaEstimativa() ? "Estimativa em Feira" : "Medido em Feira"}</span><strong>${aqui ? l.fmt(aqui.v) : "—"}</strong></div>
      <div class="summary-item"><span class="muted">Estações com dados</span><strong>${comDados}</strong></div>`;
  }

  /* Legenda com barra de gradiente */
  function updateLegend() {
    const l = layerNow();
    const scale = makeScale(l.stops);
    const [a, b] = l.range;
    const norm = (v) => (v - a) / (b - a);
    const samples = Array.from({ length: 12 }, (_, i) => {
      const v = a + ((b - a) * i) / 11;
      return `${withAlpha(rgbHex(scale(v)), Math.min(1, l.legendAlpha(norm(v))))} ${((i / 11) * 100).toFixed(1)}%`;
    });
    $("legend").innerHTML = `
      <strong>${l.title}</strong>
      <div class="legend-bar" style="background:linear-gradient(90deg, ${samples.join(", ")})"></div>
      <div class="legend-ticks">${l.ticks.map((v) => `<span style="left:${norm(v) * 100}%;transform:translateX(-${norm(v) * 100}%)">${l.fmt(v)}</span>`).join("")}</div>
      <button class="legend-toggle" type="button" aria-expanded="false">Símbolos do mapa</button>
      <div class="legend-keys">
        ${mapState.fonte !== "simuladas" ? `<span><i class="key-real"></i>Estação real (medida)</span>` : ""}
        ${mapState.fonte !== "reais" ? `<span><i class="key-sim"></i>Estação simulada</span>` : ""}
        ${usaExternas() ? `<span><i class="key-ext"></i>Estação de outra rede (medida)</span>
          <span><i class="key-ext vazia"></i>Outra rede, sem este dado (ex.: só partículas)</span>` : ""}
        ${usaEstimativa() && mapState.view !== "campo" ? `<span><i class="key-point"></i>Ponto da grade do modelo (não medido)</span>` : ""}
        <span class="legend-note">${usaEstimativa() ? "Mapa de calor: estações + modelo do Open-Meteo" : "Mapa de calor: só estações que medem de verdade"}</span>
      </div>`;
  }

  // No celular a legenda começa compacta; um toque mostra os símbolos.
  $("legend").addEventListener("click", (e) => {
    if (!e.target.closest(".legend-toggle")) return;
    const aberta = $("legend").classList.toggle("aberta");
    e.target.setAttribute("aria-expanded", aberta);
  });

  updateSidebar();
  updateLegend();

  if (typeof L === "undefined") {
    $("map").innerHTML = `<div class="placeholder">O mapa precisa de internet para carregar (Leaflet + OpenStreetMap).</div>`;
    return;
  }

  /* Mapa */
  // Um mundo só: sem as cópias lado a lado (o mapa de calor e as estações não se repetem nelas).
  const map = (activeMap = L.map("map", {
    zoomControl: true, worldCopyJump: false,
    maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 1,
  }).setView(vistaMapa ? vistaMapa.centro : CONFIG.mapCenter, vistaMapa ? vistaMapa.zoom : CONFIG.mapZoom));
  map.on("moveend", () => { vistaMapa = { centro: map.getCenter(), zoom: map.getZoom() }; });
  // O menor zoom é o que ainda enche a largura da tela com um mundo só.
  const ajustarZoomMinimo = () => map.setMinZoom(Math.max(1, Math.ceil(Math.log2(map.getSize().x / 256))));
  ajustarZoomMinimo();
  map.on("resize", ajustarZoomMinimo);
  mapaBase({ noWrap: true }).addTo(map);
  map.createPane("field").style.zIndex = 350;

  const field = new FieldLayer({ pane: "field", cell: 6, animate: !reduceMotion });
  const pointsLayer = L.layerGroup();
  // Um canvas só para os pontos da grade e as estações externas: com dois, o de cima
  // "come" o mouse e o tooltip das estações de baixo não aparece.
  const pontosRenderer = L.canvas({ padding: 0.3, tolerance: 4 });
  let gridMarkers = []; // um círculo (no canvas) por ponto da grade mundial
  const stationLayer = L.layerGroup().addTo(map);
  const extLayer = L.layerGroup();
  const extMarkers = new Map();
  // Quadrados menores com o mapa afastado, para milhares de estações não virarem um borrão.
  const tamanhoExt = () => (map.getZoom() < 6 ? 2.5 : map.getZoom() < 10 ? 4 : 6);
  map.on("zoomend", () => { const r = tamanhoExt(); extMarkers.forEach((m) => m.setRadius(r)); });

  // Janela com os dados de uma estação de outra rede (não temos o histórico dela).
  function popupExterna(s) {
    const u = s.ultima;
    const linha = (rotulo, v, d, un) => (temValor(v) ? `<tr><td>${rotulo}</td><td><b>${fmt(v, d)}${un}</b></td></tr>` : "");
    return `
      <div class="ext-popup">
        <strong>${esc(s.nome)}</strong> ${tipoTag(s)}
        <div class="muted small">${esc(s.rede)} · ${timeAgo(u.t)}</div>
        <table>
          ${linha("Temperatura", u.temp, 1, " °C")}${linha("Umidade", u.hum, 0, " %")}${linha("Pressão", u.press, 0, " hPa")}
          ${linha("PM2,5", u.pm25, 1, " µg/m³")}${linha("PM10", u.pm10, 1, " µg/m³")}
        </table>
        <a href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">Ver na rede de origem ↗</a>
      </div>`;
  }

  let invalidarFaixa = () => {};
  map.on("movestart", () => invalidarFaixa());
  map.on("moveend", () => invalidarFaixa());

  // Rótulos das estações: sempre visíveis só de perto e com poucas estações ativas na tela.
  // Com muitas estações (ou de longe), o rótulo aparece ao passar o mouse.
  const ROTULOS_ZOOM = 11, ROTULOS_MAX = 6;
  function atualizarRotulos() {
    const b = map.getBounds();
    const ativas = filtradas().filter((s) => isOnline(s) && temValor(valor(s)) && b.contains([s.lat, s.lng])).length;
    map.getContainer().classList.toggle("rotulos-on", map.getZoom() >= ROTULOS_ZOOM && ativas <= ROTULOS_MAX);
  }
  map.on("moveend", atualizarRotulos);

  function updateMap() {
    const t = tAgora();
    const l = layerNow();
    const scale = makeScale(l.stops);
    const norm = (v) => Math.min(1, Math.max(0, (v - l.range[0]) / (l.range[1] - l.range[0])));
    const ring = token("--bg-primary");
    const pts = pontosDoCampo();
    const regiao = pts.filter((p) => p.estacao && naRegiao(p)); // estações medidas perto de Feira
    // Intensidade relativa ao que está na tela (em Feira ou na Europa, os focos se destacam).
    // Recalculada quando o mapa se move; a cor continua na escala absoluta.
    let faixa = null;
    const faixaTela = () => {
      if (!faixa) {
        // Pontos que pintam alguma parte da tela (de perto, a grade está fora dela mas alcança).
        const b = map.getBounds(), c = b.getCenter();
        const raio = distKm(c, b.getNorthEast());
        const vis = pts.filter((p) => distKm(c, p) <= raio + (p.reachKm ?? 0) + (p.fadeKm ?? 0));
        const vs = (vis.length ? vis : pts).map((p) => p.value);
        faixa = vs.reduce(([a, z], v) => [Math.min(a, v), Math.max(z, v)], [Infinity, -Infinity]);
      }
      return faixa;
    };
    invalidarFaixa = () => { faixa = null; };
    const rel = (v) => {
      let [a, z] = faixaTela();
      if (z - a < l.minSpan) { const meio = (a + z) / 2; a = meio - l.minSpan / 2; z = meio + l.minSpan / 2; }
      return Math.min(1, Math.max(0, (v - a) / (z - a)));
    };

    // Aviso quando o filtro não deixa nada para desenhar
    const semDados = !carregando && !usaEstimativa() && !regiao.length;
    $("map-msg").hidden = !semDados;
    if (semDados) {
      const longe = pts.length ? " Afaste o zoom para ver as estações de outras redes pelo mundo." : "";
      $("map-msg").innerHTML = (mapState.fonte === "reais"
        ? "Nenhuma estação real com dados nesta região ainda."
        : "Nenhuma estação com dados para mostrar nesta região.") + longe;
    }

    // Campo contínuo (calor / gases / umidade)
    if (mapState.view !== "pontos" && pts.length) {
      // No tema claro o fundo do mapa é claro: cor mais densa e ondas mais fortes para aparecerem.
      const claro = document.documentElement.dataset.theme === "light";
      const reforco = claro ? 1.35 : 1;
      field.setOptions({
        points: () => pts,
        onda: claro ? 0.22 : 0.1,
        color: (v) => [...scale(v), Math.min(0.9, l.alpha(norm(v), rel(v)) * reforco)],
        norm: rel, // as ondas saem dos focos do momento
      });
      if (!map.hasLayer(field)) field.addTo(map);
    } else if (map.hasLayer(field)) {
      map.removeLayer(field);
    }

    // Pontos da estimativa
    if (usaEstimativa() && mapState.view !== "campo") {
      gridMarkers.forEach((m, i) => {
        const v = valorGrade(grid[i]);
        if (!temValor(v)) { pointsLayer.removeLayer(m); return; } // ponto de outra camada (CO₂ × clima)
        m.setStyle({ radius: mapState.view === "ambos" ? 3 : 5, color: ring, fillColor: rgbHex(scale(v)), fillOpacity: 0.9 });
        if (!pointsLayer.hasLayer(m)) pointsLayer.addLayer(m);
      });
      if (!map.hasLayer(pointsLayer)) pointsLayer.addTo(map);
    } else if (map.hasLayer(pointsLayer)) {
      map.removeLayer(pointsLayer);
    }

    // Estações: real = núcleo cheio com ondas; simulada = contorno tracejado, sem ondas.
    // Fora do "agora" na linha do tempo, ficam apagadas (mostram a última leitura, não a do horário).
    stationLayer.clearLayers();
    filtradas().forEach((s) => {
      const v = valor(s);
      const tem = temValor(v);
      const real = s.tipo === "real";
      const classes = ["module-marker", real ? "real" : "sim", tem ? "" : "vazio", isOnline(s) ? "" : "parado",
        tem && isOnline(s) ? "fixo" : "", // só estação ativa pode ter o rótulo sempre visível
        usaEstimativa() && t !== last ? "dim" : ""].join(" ");
      const ondas = real && tem && isOnline(s) ? `<span class="pulse"></span><span class="pulse late"></span>` : "";
      const marker = L.marker([s.lat, s.lng], {
        zIndexOffset: real ? 1000 : 900,
        icon: L.divIcon({
          className: "", iconSize: [22, 22], iconAnchor: [11, 11],
          html: `<div class="${classes}" style="--c:${tem ? rgbHex(scale(v)) : token("--text-secondary")}">
                   ${ondas}<span class="core"></span>
                   <span class="module-label"><b>${tem ? l.fmt(v) : "sem leituras"}</b>${esc(s.nome)} · ${real ? "Real" : "Simulada"}</span>
                 </div>`,
        }),
      });
      marker.on("click", () => (location.hash = `#/estacao/${encodeURIComponent(s.id)}`));
      stationLayer.addLayer(marker);
    });
    atualizarRotulos();

    // Estações de outras redes: quadrado (não é cadastrada aqui), sem ondas; clique abre os dados.
    if (usaExternas()) {
      const semDado = token("--text-secondary");
      const fundo = token("--bg-primary");
      const apagada = usaEstimativa() && t !== last;
      externas.forEach((s) => {
        let m = extMarkers.get(s.id);
        if (m) m.s = s; // leitura nova da mesma estação
        else {
          m = new SquareMarker([s.lat, s.lng], { renderer: pontosRenderer, radius: tamanhoExt(), weight: 1, bubblingMouseEvents: false })
            .bindPopup(() => popupExterna(m.s))
            .bindTooltip(() => {
              const s = m.s;
              const v = valor(s);
              if (temValor(v)) {
                const l = layerNow(), c = conferir(s);
                const texto = !recente(s) ? `Última leitura ${timeAgo(s.ultima.t)}: antiga demais para o mapa de calor.`
                  : c.tipo === "vizinhas" ? `Muito diferente das ${c.n} estações próximas (mediana: ${l.fmt(c.ref)}). Fica fora do mapa de calor.`
                  : c.tipo === "modelo" ? `Sem estações próximas para conferir, e muito longe do modelo aqui (${l.fmt(c.ref)}). Fica fora do mapa de calor.`
                  : c.tipo === "sozinha" ? "Sem estações próximas para conferir esta leitura: corrige o mapa só bem perto dela."
                  : "";
                const nota = texto ? `<br><span class="muted">${texto}</span>` : "";
                return `<b>${layerNow().fmt(v)}</b> · ${esc(s.nome)}${nota}`;
              }
              // Muitas estações de redes abertas só medem partículas: não é defeito, é outro sensor.
              const mede = [["temp", "temperatura"], ["hum", "umidade"], ["press", "pressão"], ["pm25", "PM2,5"], ["pm10", "PM10"]]
                .filter(([k]) => temValor(s.ultima?.[k])).map(([, n]) => n);
              return `${esc(s.nome)}<br><span class="muted">Não mede ${layerNow().title.toLowerCase()}${mede.length ? ` · mede ${mede.join(", ")}` : ""}</span>`;
            }, { direction: "top" });
          m.s = s;
          extMarkers.set(s.id, m);
          extLayer.addLayer(m);
        }
        const v = valor(s);
        const tem = temValor(v);
        // Sem o dado desta camada: só o contorno, apagado (a estação funciona, mede outra coisa).
        m.setStyle(tem
          ? { color: fundo, fillColor: rgbHex(scale(v)), fillOpacity: apagada || descartada(s, layerNow()) || !recente(s) ? 0.4 : 0.95, opacity: apagada ? 0.4 : 1 }
          : { color: semDado, fillColor: fundo, fillOpacity: 0, opacity: apagada ? 0.2 : 0.45 });
      });
      if (!map.hasLayer(extLayer)) extLayer.addTo(map);
    } else if (map.hasLayer(extLayer)) {
      map.removeLayer(extLayer);
    }
  }

  updateMap();

  /* Controles */
  const refreshAll = () => { updateSidebar(); updateLegend(); updateMap(); };
  let timer = null;
  const stop = () => { clearInterval(timer); mapState.playing = false; updateSidebar(); };

  $("fonte-switch").addEventListener("click", (e) => {
    if (!e.target.dataset.fonte) return;
    mapState.fonte = e.target.dataset.fonte;
    localStorage.setItem("fonte", mapState.fonte);
    if (!usaEstimativa()) { stop(); mapState.t = -1; } // a linha do tempo é só da estimativa
    refreshAll();
  });
  $("layer-switch").addEventListener("click", (e) => {
    if (!e.target.dataset.layer) return;
    mapState.layer = e.target.dataset.layer;
    refreshAll();
  });
  $("view-switch").addEventListener("click", (e) => {
    if (!e.target.dataset.view) return;
    mapState.view = e.target.dataset.view;
    refreshAll();
  });
  $("ext-list").addEventListener("click", (e) => {
    const linha = e.target.closest("[data-ext]");
    const marker = linha && extMarkers.get(linha.dataset.ext);
    if (marker) { map.setView(marker.getLatLng(), 13); setTimeout(() => marker.openPopup(), 300); }
  });
  $("time").addEventListener("input", (e) => {
    mapState.t = +e.target.value >= last ? -1 : +e.target.value;
    updateSidebar(); updateMap();
  });
  $("play").addEventListener("click", () => {
    if (mapState.playing || !times.length) return stop();
    mapState.playing = true;
    mapState.t = tAgora() >= last ? 0 : tAgora();
    timer = setInterval(() => {
      mapState.t += 1;
      if (mapState.t >= last) { mapState.t = -1; stop(); }
      updateSidebar(); updateMap();
    }, 350); // uma hora da estimativa por passo
    activeTimers.push(timer); // sair da tela também para a reprodução
    updateSidebar();
  });

  /* Dados da API (chegam depois do mapa já desenhado; cada parte pode falhar sozinha) */
  // Cada busca respeita o cache do api.js (estações 1 min, externas 10 min, grade 30 min):
  // repetir só traz o que já mudou. Mesma resposta de antes = nada a redesenhar.
  const aplicar = (fn) => { if (minhaVez === renderId) { fn(); versaoDados += 1; refreshAll(); } }; // ignora se já mudou de tela
  let ultimas = {};
  const novo = (nome, valor) => { if (ultimas[nome] === valor) return false; ultimas[nome] = valor; return true; };
  function buscarDados() {
    Api.estacoes()
      .then((lista) => { if (novo("estacoes", lista)) aplicar(() => { estacoes = lista.filter(estacaoAtiva); erroApi = null; carregando = false; }); })
      .catch((e) => aplicar(() => { if (carregando) erroApi = e; carregando = false; console.warn("API:", e.message); }));
    Api.externas()
      .then((lista) => { if (novo("externas", lista)) aplicar(() => {
        externas = lista.filter((s) => s.ultima); erroExternas = false;
        const ids = new Set(externas.map((s) => s.id)); // estação que saiu da rede sai do mapa
        extMarkers.forEach((m, id) => { if (!ids.has(id)) { extLayer.removeLayer(m); extMarkers.delete(id); } });
      }); })
      .catch((e) => aplicar(() => { if (!externas.length) erroExternas = true; console.warn("Externas:", e.message); }));
    Api.mundo()
      .then((e) => { if (novo("mundo", e)) aplicar(() => {
        const naHora = mapState.t < 0 ? -1 : times[mapState.t]?.getTime(); // a linha do tempo fica no mesmo horário
        grid = e.grid; times = e.times; last = Math.max(0, times.length - 1);
        if (naHora !== -1) { const i = times.findIndex((d) => d.getTime() === naHora); mapState.t = i < 0 ? -1 : i; }
        gridMarkers.forEach((m) => pointsLayer.removeLayer(m));
        gridMarkers = grid.map((g) => L.circleMarker([g.lat, g.lng], { renderer: pontosRenderer, weight: 1, bubblingMouseEvents: false })
          .bindTooltip(() => { const v = valorGrade(g); return temValor(v) ? `Modelo (não medido): <b>${layerNow().fmt(v)}</b>` : ""; }, { direction: "top" }));
      }); })
      .catch((e) => aplicar(() => { if (!grid.length) erroEstimativa = true; console.warn("Grade mundial:", e.message); }));
  }
  buscarDados();
  // A página aberta se atualiza sozinha: a cada 5 min e ao voltar para a aba (o navegador
  // segura os timers de abas escondidas). Durante a reprodução da linha do tempo, espera.
  const seAtualizar = () => {
    if (minhaVez !== renderId) return document.removeEventListener("visibilitychange", seAtualizar); // já saiu do mapa
    if (!mapState.playing && !document.hidden) buscarDados();
  };
  activeTimers.push(setInterval(seAtualizar, 30000)); // TEMPORÁRIO (apresentação): o normal é 5 * 60000
  document.addEventListener("visibilitychange", seAtualizar);

  /* Clique em qualquer lugar: estimativa daquele ponto (as 3 camadas) */
  map.on("click", (e) => {
    const { lat } = e.latlng;
    const lng = ((e.latlng.lng + 540) % 360) - 180;
    const est = {};
    const linhas = Object.entries(LAYERS).map(([k, l]) => {
      const r = (est[k] = estimarEm(lat, lng, l));
      return `<tr><td>${l.title}</td><td><b>${r ? l.fmt(r.v) : "—"}</b></td></tr>`;
    }).join("");
    const st = est.calor && est.umidade ? sensacaoTermica(est.calor.v, est.umidade.v) : null;
    const linhaSensacao = `<tr title="Calculada da temperatura e da umidade (índice de calor)"><td>Sensação térmica</td><td><b>${temValor(st) ? LAYERS.calor.fmt(st) : "—"}</b></td></tr>`;
    const perto = estimarEm(lat, lng, LAYERS.calor)?.perto ?? [];
    const maisPerto = perto.sort((a, b) => a.d - b.d)[0];
    const origem = !usaEstimativa()
      ? (perto.length ? "Só das estações que medem de verdade, perto daqui." : "Nenhuma estação perto daqui. Escolha <b>Todas</b> para ver a estimativa do modelo.")
      : maisPerto
        ? `Modelo do Open-Meteo corrigido pela estação <b>${esc(maisPerto.s.nome)}</b>, a ${fmt(maisPerto.d, 1)} km.`
        : "Modelo do Open-Meteo (sem estação perto daqui). Não é medição.";
    L.popup({ maxWidth: 260 })
      .setLatLng(e.latlng)
      .setContent(`
        <div class="ext-popup">
          <strong>Estimativa neste local</strong>
          <div class="muted small">${fmt(Math.abs(lat), 2)}° ${lat < 0 ? "S" : "N"}, ${fmt(Math.abs(lng), 2)}° ${lng < 0 ? "O" : "L"}${tAgora() !== last && times[tAgora()] ? ` · ${fmtDateTime(times[tAgora()])}` : ""}</div>
          <table>${linhas}${linhaSensacao}</table>
          <div class="muted small">${origem}</div>
        </div>`)
      .openOn(map);
  });
}

/* ---------- Tela: Detalhe da estação ---------- */

let detailHours = 24;

async function renderStation(id) {
  const minhaVez = renderId;
  app.innerHTML = `<section class="page"><a href="#/mapa" class="back">← Voltar ao mapa</a><div class="placeholder">Carregando a estação…</div></section>`;
  let dados;
  try {
    dados = await Api.historico(id, 24);
  } catch (e) {
    if (minhaVez !== renderId) return;
    app.innerHTML = `
      <section class="page"><a href="#/mapa" class="back">← Voltar ao mapa</a>
        <div class="placeholder">${e.status === 404 ? "Estação não encontrada." : "Não foi possível carregar a estação agora. Tente de novo em instantes."}</div>
      </section>`;
    return;
  }
  if (minhaVez !== renderId) return;
  drawStation(dados.estacao, dados.leituras);
}

function drawStation(s, leituras) {
  const r = s.ultima || leituras[leituras.length - 1] || null;
  const on = isOnline(s);
  const real = s.tipo === "real";
  const accent = (t) => (on ? `--c:var(${t})` : "--c:var(--text-secondary)");
  const desde = Date.now() - detailHours * 3600 * 1000;
  const hist = leituras.filter((x) => x.t.getTime() >= desde);

  const cabecalho = `
    <a href="#/mapa" class="back">← Voltar ao mapa</a>
    <div class="page-head">
      <div>
        <h1>${esc(s.nome)} ${tipoTag(s)}</h1>
        <p class="muted">${esc(s.local || "Local não informado")} · ${fmt(s.lat, 4)}, ${fmt(s.lng, 4)}${temValor(s.alt) ? ` · ${Math.round(s.alt)} m de altitude` : ""}</p>
      </div>
      <div class="head-chips">
        ${statusChip(s)}
        ${r ? `<span class="chip">Última leitura: ${fmtDateTime(r.t)} (${timeAgo(r.t)})</span>` : ""}
      </div>
    </div>
    ${real ? "" : `<div class="alert" style="--c:var(--text-secondary)">ⓘ <span><strong>Estação simulada.</strong> Os dados vêm de uma simulação ou de testes, não de sensores instalados no local.</span></div>`}`;

  if (!r) {
    app.innerHTML = `
      <section class="page">${cabecalho}
        <div class="card empty-state">
          <h2>Esta estação ainda não enviou leituras</h2>
          <p class="muted">Assim que ela enviar a primeira leitura para <code>POST /api/leituras</code>, os valores e os gráficos aparecem aqui e no mapa.</p>
          <a href="#/cadastrar" class="btn">Como enviar leituras</a>
        </div>
      </section>`;
    return;
  }

  const air = AQI_LEVELS[r.aqi];
  const pct = temValor(r.batV) ? batteryPct(r.batV) : null;
  const sig = temValor(r.rssi) ? signalInfo(r.rssi) : null;

  app.innerHTML = `
    <section class="page">
      ${cabecalho}

      ${on ? "" : `<div class="alert" style="--c:var(--color-critical)">⚠ <span><strong>Sem sinal.</strong> Esta estação não envia dados ${timeAgo(r.t)}. Os valores abaixo são a última leitura recebida.</span></div>`}

      <div class="kpis">
        <div class="card kpi kpi-accent ${on ? "" : "stale"}" style="${air ? accent(air.token) : "--c:var(--text-secondary)"}">
          <span class="kpi-label">Qualidade do ar <small>ENS160</small></span>
          <span class="kpi-value">${temValor(r.aqi) ? r.aqi : "—"}<small>/5</small></span>
          <span class="kpi-sub">${air ? air.label : "Sem leitura"}</span>
          <div class="kpi-split">
            <span><b>${fmtOu(r.eco2, 0)}</b> ppm eCO₂</span>
            <span><b>${fmtOu(r.tvoc, 0)}</b> ppb TVOC</span>
          </div>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-temp-hot")}">
          <span class="kpi-label">Temperatura média</span>
          <span class="kpi-value">${fmtOu(r.temp)}<small> °C</small></span>
          <span class="kpi-sub" title="Calculada da temperatura média e da umidade (índice de calor), não medida">Sensação térmica ${fmtOu(sensacaoTermica(r.temp, r.hum), 1, " °C")}</span>
          <div class="kpi-split three">
            <span><b>${fmtOu(r.tAht)}</b> AHT21</span>
            <span><b>${fmtOu(r.tBmp)}</b> BMP180</span>
            <span><b>${fmtOu(r.tDs)}</b> DS18B20</span>
          </div>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-humidity")}">
          <span class="kpi-label">Umidade <small>AHT21</small></span>
          <span class="kpi-value">${fmtOu(r.hum, 0)}<small> %</small></span>
          <span class="kpi-sub">Umidade relativa do ar</span>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-pressure")}">
          <span class="kpi-label">Pressão <small>BMP180</small></span>
          <span class="kpi-value">${fmtOu(r.press)}<small> hPa</small></span>
          <span class="kpi-sub">Pressão atmosférica local</span>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Estação</span>
          <div class="device-rows">
            <span>Tipo</span><span>${real ? "Real (sensores)" : "Simulada"}</span>
            <span>Bateria</span><span>${pct === null ? "—" : `${batteryBar(pct)} <span class="muted">(${fmt(r.batV, 2)} V)</span>`}</span>
            <span>Wi-Fi</span><span>${sig ? `${r.rssi} dBm <span style="color:var(${sig.token})">(${sig.label})</span>` : "—"}</span>
          </div>
        </div>
      </div>

      <div class="section-head">
        <h2>Histórico</h2>
        <div class="segmented small">
          ${[6, 12, 24].map((h) => `<button data-hours="${h}" class="${h === detailHours ? "active" : ""}">${h} h</button>`).join("")}
        </div>
      </div>

      ${hist.length ? `
      <div class="charts">
        <div class="card chart-card wide"><h3>Temperatura: três sensores e média</h3><div class="chart-box"><canvas id="c-temp"></canvas></div></div>
        <div class="card chart-card"><h3>Qualidade do ar</h3><div class="chart-box"><canvas id="c-air"></canvas></div></div>
        <div class="card chart-card"><h3>Umidade</h3><div class="chart-box"><canvas id="c-hum"></canvas></div></div>
        <div class="card chart-card"><h3>Pressão</h3><div class="chart-box"><canvas id="c-press"></canvas></div></div>
        <div class="card chart-card"><h3>Bateria</h3><div class="chart-box"><canvas id="c-bat"></canvas></div></div>
      </div>` : `<div class="placeholder">Nenhuma leitura nas últimas ${detailHours} h.</div>`}

      <div class="section-head">
        <h2>Últimas leituras</h2>
        <button class="btn" id="export" ${leituras.length ? "" : "disabled"}>Baixar CSV</button>
      </div>
      <div class="table-wrap card">
        <table class="table compact">
          <thead><tr><th>Horário</th><th>AQI</th><th>eCO₂</th><th>TVOC</th><th>AHT21</th><th>BMP180</th><th>DS18B20</th><th>Média</th><th>Umidade</th><th title="Calculada da temperatura média e da umidade">Sensação</th><th>Pressão</th><th>Bateria</th></tr></thead>
          <tbody>
            ${(leituras.length ? leituras : [r]).slice(-12).reverse().map((x) => `
              <tr>
                <td>${fmtDateTime(x.t)}</td><td>${aqiBadge(x.aqi)}</td><td>${fmtOu(x.eco2, 0, " ppm")}</td><td>${fmtOu(x.tvoc, 0, " ppb")}</td>
                <td>${fmtOu(x.tAht, 1, " °C")}</td><td>${fmtOu(x.tBmp, 1, " °C")}</td><td>${fmtOu(x.tDs, 1, " °C")}</td><td><b>${fmtOu(x.temp, 1, " °C")}</b></td>
                <td>${fmtOu(x.hum, 0, " %")}</td><td>${fmtOu(sensacaoTermica(x.temp, x.hum), 1, " °C")}</td><td>${fmtOu(x.press, 1, " hPa")}</td><td>${fmtOu(x.batV, 2, " V")}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  app.querySelectorAll("[data-hours]").forEach((b) =>
    b.addEventListener("click", () => { detailHours = +b.dataset.hours; cleanup(); drawStation(s, leituras); }));
  document.getElementById("export").addEventListener("click", () => exportCsv(s, leituras));

  if (hist.length) drawCharts(hist);
}

/* ---------- Gráficos ---------- */

// Gradiente vertical da cor da série: 20% no topo → 0% na base.
const areaGradient = (hex) => (ctx) => {
  const { chart } = ctx;
  if (!chart.chartArea) return "transparent";
  const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
  g.addColorStop(0, withAlpha(hex, 0.2));
  g.addColorStop(1, withAlpha(hex, 0));
  return g;
};

// Linha de limite. A faixa acima dela só fica vermelha se algum valor passar do limite.
const limitPlugin = (value, label) => ({
  id: "limit",
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea: a, scales } = chart;
    const y = scales.y.getPixelForValue(value);
    if (y < a.top || y > a.bottom) return;
    const exceeded = chart.data.datasets[0].data.some((v) => v > value);
    ctx.save();
    if (exceeded) {
      ctx.fillStyle = withAlpha(token("--color-critical"), 0.1);
      ctx.fillRect(a.left, a.top, a.right - a.left, y - a.top);
    }
    ctx.strokeStyle = exceeded ? token("--color-critical") : token("--text-secondary");
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke();
    ctx.fillStyle = token("--text-secondary");
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText(exceeded ? `${label} · ultrapassado` : label, a.left + 6, y - 5);
    ctx.restore();
  },
});

function drawCharts(hist) {
  if (typeof Chart === "undefined") {
    document.querySelectorAll(".chart-box").forEach((el) =>
      (el.innerHTML = `<div class="placeholder">Os gráficos precisam de internet para carregar (Chart.js).</div>`));
    return;
  }
  const c = {
    text: token("--text-primary"), muted: token("--text-secondary"), border: token("--border-subtle"),
    surface: token("--bg-surface"), hot: token("--color-temp-hot"), hum: token("--color-humidity"),
    press: token("--color-pressure"), air: token("--color-air-good"),
  };
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = c.muted;
  Chart.defaults.borderColor = c.border;

  const serie = (campo) => hist.map((r) => (temValor(r[campo]) ? r[campo] : null));
  const labels = hist.map((r) => fmtTime(r.t));
  const xAxis = { grid: { display: false }, border: { color: c.border }, ticks: { maxTicksLimit: 7, maxRotation: 0 } };
  const yAxis = { grid: { color: c.border }, border: { display: false } };
  // Legenda como um pedaço da própria linha (altura 0): mostra o tracejado de cada série,
  // para dar para saber qual linha é de qual sensor.
  const legend = { display: true, position: "top", align: "end", labels: { boxWidth: 42, boxHeight: 0, padding: 14, color: c.muted } };
  const options = (extra = {}) => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: c.surface, borderColor: c.border, borderWidth: 1,
        titleColor: c.text, bodyColor: c.text, padding: 10, usePointStyle: true,
      },
      ...extra.plugins,
    },
    elements: { point: { radius: hist.length < 3 ? 3 : 0, hoverRadius: 4 }, line: { tension: 0.35, borderWidth: 2 } },
    scales: { x: xAxis, y: yAxis, ...extra.scales },
  });
  // Séries sem nenhum valor (sensor que a estação não tem) não entram no gráfico.
  const line = (id, datasets, extra, plugins = []) => {
    const comDados = datasets.filter((d) => d.data.some((v) => v !== null));
    const canvas = document.getElementById(id);
    if (!comDados.length) {
      canvas.parentElement.innerHTML = `<div class="placeholder">Esta estação não envia este dado.</div>`;
      return;
    }
    activeCharts.push(new Chart(canvas, { type: "line", data: { labels, datasets: comDados }, options: options(extra), plugins }));
  };

  // Temperatura: média em cor cheia e traço grosso; sensores na mesma cor, mais fracos e tracejados.
  line("c-temp", [
    { label: "Média", data: serie("temp"), borderColor: c.hot, borderWidth: 3, fill: true, backgroundColor: areaGradient(c.hot), order: 0 },
    { label: "AHT21", data: serie("tAht"), borderColor: withAlpha(c.hot, 0.6), borderWidth: 2, borderDash: [8, 5] },
    { label: "BMP180", data: serie("tBmp"), borderColor: withAlpha(c.hot, 0.6), borderWidth: 2, borderDash: [2, 4] },
    { label: "DS18B20", data: serie("tDs"), borderColor: withAlpha(c.hot, 0.6), borderWidth: 2, borderDash: [12, 4, 2, 4] },
  ], { plugins: { legend } });

  // Qualidade do ar: linhas verdes; a faixa vermelha só aparece se eCO₂ passar de 1000 ppm (índice "Ruim").
  line("c-air", [
    { label: "eCO₂ (ppm)", data: serie("eco2"), borderColor: c.air, fill: true, backgroundColor: areaGradient(c.air), yAxisID: "y" },
    { label: "TVOC (ppb)", data: serie("tvoc"), borderColor: withAlpha(c.air, 0.55), borderDash: [5, 4], borderWidth: 1.5, yAxisID: "y1" },
  ], {
    plugins: { legend },
    scales: {
      y: { ...yAxis, suggestedMax: 1100, title: { display: true, text: "eCO₂ ppm" } },
      y1: { position: "right", grid: { display: false }, border: { display: false }, title: { display: true, text: "TVOC ppb" } },
    },
  }, [limitPlugin(1000, "Limite eCO₂ 1000 ppm")]);

  line("c-hum", [{ label: "Umidade (%)", data: serie("hum"), borderColor: c.hum, fill: true, backgroundColor: areaGradient(c.hum) }]);
  line("c-press", [{ label: "Pressão (hPa)", data: serie("press"), borderColor: c.press, fill: true, backgroundColor: areaGradient(c.press) }]);

  // Bateria: neutra no normal; muda para amarelo/vermelho só se estiver baixa.
  const bat = serie("batV").filter((v) => v !== null);
  const batColor = token(batteryToken(bat.length ? batteryPct(bat[bat.length - 1]) : 100));
  line("c-bat", [{ label: "Bateria (V)", data: serie("batV"), borderColor: batColor, fill: true, backgroundColor: areaGradient(batColor) }],
    { scales: { y: { ...yAxis, min: 3.2, max: 4.3 } } });
}

// CSV no formato que o Excel em português abre direto: separador ";", vírgula decimal,
// data no horário local e BOM do UTF-8 (para os acentos do cabeçalho).
function exportCsv(s, leituras) {
  const campos = ["aqi", "eco2", "tvoc", "tAht", "tBmp", "tDs", "temp", "hum", "sensacao", "press", "batV", "rssi"];
  const head = ["Data e hora", "Índice do ar (1-5)", "eCO2 (ppm)", "TVOC (ppb)", "Temp. AHT21 (°C)", "Temp. BMP180 (°C)",
    "Temp. DS18B20 (°C)", "Temp. média (°C)", "Umidade (%)", "Sensação térmica (°C)", "Pressão (hPa)", "Bateria (V)", "Wi-Fi (dBm)"].join(";");
  const dois = (n) => String(n).padStart(2, "0");
  const data = (d) => `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()} ${dois(d.getHours())}:${dois(d.getMinutes())}:${dois(d.getSeconds())}`;
  // A sensação térmica é calculada aqui (a estação não envia), com uma casa decimal.
  const comSensacao = leituras.map((l) => {
    const st = sensacaoTermica(l.temp, l.hum);
    return { ...l, sensacao: temValor(st) ? Math.round(st * 10) / 10 : null };
  });
  const rows = comSensacao.map((r) => [data(r.t), ...campos.map((k) => (temValor(r[k]) ? String(r[k]).replace(".", ",") : ""))].join(";"));
  const blob = new Blob(["﻿" + [head, ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${s.id}-leituras.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Tela: Cadastrar estação ---------- */

function renderCadastro() {
  const api = API_BASE || location.origin;
  app.innerHTML = `
    <section class="page cadastro">
      <a href="#/mapa" class="back">← Voltar ao mapa</a>
      <h1>Cadastrar uma estação</h1>
      <p class="lead">Qualquer pessoa pode colocar a sua estação no mapa, sem criar conta. Depois do cadastro, a estação envia as leituras pela API e aparece para todo mundo.</p>

      <div class="cadastro-grid">
        <form class="card form" id="form-cadastro" novalidate>
          <label>Nome da estação
            <input name="nome" required minlength="3" maxlength="60" placeholder="Ex.: Estação da Escola Municipal" />
          </label>
          <div class="campo-local">
            <label for="f-local">Bairro e cidade</label>
            <div class="local-linha">
              <div class="autocompletar">
                <input id="f-local" name="local" maxlength="80" autocomplete="off" placeholder="Comece a digitar: Queimadinha, Feira de Santana"
                  role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="sugestoes" />
                <ul class="sugestoes" id="sugestoes" role="listbox" hidden></ul>
              </div>
              <button type="button" class="btn" id="geo">Usar meu local atual</button>
            </div>
            <small class="muted" id="local-status" aria-live="polite"></small>
          </div>

          <fieldset>
            <legend>Tipo</legend>
            <label class="radio"><input type="radio" name="tipo" value="real" checked />
              <span><b>Real</b><small>Sensores de verdade medindo o ar no local.</small></span></label>
            <label class="radio"><input type="radio" name="tipo" value="simulada" />
              <span><b>Simulada</b><small>Simulação (como o Wokwi) ou testes. Aparece marcada como simulada no mapa.</small></span></label>
          </fieldset>

          <div class="form-row">
            <label>Latitude <input name="lat" type="number" step="any" min="-90" max="90" required /></label>
            <label>Longitude <input name="lng" type="number" step="any" min="-180" max="180" required /></label>
          </div>
          <div class="mini-map" id="mini-map"></div>
          <small class="muted">Clique no mapa para ajustar o ponto exato da estação.</small>

          <label>Altitude em metros (opcional)
            <input name="alt" type="number" step="any" placeholder="Ex.: 234" />
          </label>

          <div id="form-erro"></div>
          <button class="btn btn-primary" type="submit" id="enviar">Cadastrar estação</button>
        </form>

        <div class="card" id="resultado">
          <h2>Como funciona</h2>
          <ol class="passos">
            <li>Cadastre a estação aqui. Você recebe um <b>id</b> e uma <b>chave</b>.</li>
            <li>Coloque o id e a chave no firmware da estação (por exemplo, o <a href="https://github.com/rodrigo-boas/estacao-meteorologica/blob/main/wokwi/sketch.ino" target="_blank" rel="noopener">código do ESP32 deste projeto</a>).</li>
            <li>A estação envia cada leitura para <code>POST ${esc(api)}/api/leituras</code>, com a chave no cabeçalho <code>Authorization</code>.</li>
            <li>Na primeira leitura ela aparece no mapa (em até um minuto), com o selo <b>Real</b> ou <b>Simulada</b>. Estação que passa 7 dias sem enviar sai do mapa e volta quando enviar de novo.</li>
          </ol>
          <p class="muted small">A chave é a única forma de enviar dados em nome da estação. Ela aparece uma vez só: guarde num lugar seguro e não publique.</p>
        </div>
      </div>
    </section>`;

  const form = document.getElementById("form-cadastro");
  const campo = (n) => form.elements[n];

  // Mapa pequeno para escolher o ponto
  let marcador = null;
  const marcar = (lat, lng, centralizar = false) => {
    campo("lat").value = lat.toFixed(5);
    campo("lng").value = lng.toFixed(5);
    if (!activeMap) return;
    if (marcador) marcador.setLatLng([lat, lng]);
    else marcador = L.circleMarker([lat, lng], { radius: 8, weight: 3, color: token("--text-primary"), fillColor: token("--bg-primary"), fillOpacity: 1 }).addTo(activeMap);
    if (centralizar) activeMap.setView([lat, lng], 15);
  };
  // Bairro e cidade: autocompletar e preenchimento pelo ponto marcado, pelo Photon (OpenStreetMap, sem chave).
  const local = campo("local");
  const status = document.getElementById("local-status");
  const lista = document.getElementById("sugestoes");
  let localAutomatico = false; // true enquanto o texto do campo veio do mapa, não da pessoa
  const preencherPeloPonto = async (lat, lng) => {
    if (local.value.trim() && !localAutomatico) return; // não apaga o que a pessoa escreveu
    const p = await Lugares.reverso(lat, lng);
    if (p && (!local.value.trim() || localAutomatico)) { local.value = p.rotulo.slice(0, 80); localAutomatico = true; }
  };

  if (typeof L !== "undefined") {
    activeMap = L.map("mini-map").setView(CONFIG.mapCenter, 12);
    mapaBase().addTo(activeMap);
    activeMap.on("click", (e) => { marcar(e.latlng.lat, e.latlng.lng); preencherPeloPonto(e.latlng.lat, e.latlng.lng); });
  }
  ["lat", "lng"].forEach((n) => campo(n).addEventListener("change", () => {
    const lat = parseFloat(campo("lat").value), lng = parseFloat(campo("lng").value);
    if (temValor(lat) && temValor(lng)) marcar(lat, lng, true);
  }));

  document.getElementById("geo").addEventListener("click", () => {
    if (!navigator.geolocation) { status.textContent = "Este navegador não informa a localização."; return; }
    status.textContent = "Buscando a sua localização…";
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        marcar(p.coords.latitude, p.coords.longitude, true);
        status.textContent = `Local marcado no mapa (precisão de ~${Math.round(p.coords.accuracy)} m). Confira o ponto.`;
        await preencherPeloPonto(p.coords.latitude, p.coords.longitude);
      },
      (err) => {
        status.textContent = err.code === err.PERMISSION_DENIED
          ? "Sem permissão para usar a localização. Libere no navegador ou marque o ponto no mapa."
          : "Não deu para descobrir a localização agora. Marque o ponto no mapa.";
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });

  let sugestoes = [], ativa = -1, espera = null, pedido = 0;
  const fecharLista = () => { lista.hidden = true; local.setAttribute("aria-expanded", "false"); ativa = -1; };
  const desenharLista = () => {
    if (!sugestoes.length) return fecharLista();
    lista.innerHTML = sugestoes.map((s, i) =>
      `<li role="option" id="sug-${i}" aria-selected="${i === ativa}" data-i="${i}">${esc(s.rotulo)}${s.detalhe ? `<small>${esc(s.detalhe)}</small>` : ""}</li>`).join("");
    lista.hidden = false;
    local.setAttribute("aria-expanded", "true");
    if (ativa >= 0) local.setAttribute("aria-activedescendant", `sug-${ativa}`); else local.removeAttribute("aria-activedescendant");
  };
  const escolher = (s) => {
    local.value = s.rotulo.slice(0, 80);
    localAutomatico = false;
    marcar(s.lat, s.lng, true);
    status.textContent = "O ponto foi para o centro do lugar escolhido. Clique no mapa para ajustar o local exato.";
    fecharLista();
  };
  local.addEventListener("input", () => {
    localAutomatico = false;
    clearTimeout(espera);
    const q = local.value.trim();
    if (q.length < 3) { sugestoes = []; return fecharLista(); }
    espera = setTimeout(async () => {
      const meu = ++pedido;
      const r = await Lugares.buscar(q, activeMap ? activeMap.getCenter() : null);
      if (meu !== pedido) return; // chegou uma resposta velha
      sugestoes = r; ativa = -1; desenharLista();
    }, 350);
  });
  local.addEventListener("keydown", (e) => {
    if (lista.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ativa = (ativa + (e.key === "ArrowDown" ? 1 : -1) + sugestoes.length) % sugestoes.length;
      desenharLista();
    } else if (e.key === "Enter" && ativa >= 0) {
      e.preventDefault(); escolher(sugestoes[ativa]);
    } else if (e.key === "Escape") fecharLista();
  });
  lista.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li");
    if (li) { e.preventDefault(); escolher(sugestoes[+li.dataset.i]); }
  });
  local.addEventListener("blur", () => setTimeout(fecharLista, 100));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const erro = document.getElementById("form-erro");
    const num = (n) => (campo(n).value === "" ? null : Number(campo(n).value));
    const dados = {
      nome: campo("nome").value.trim(),
      local: campo("local").value.trim(),
      tipo: form.querySelector("input[name=tipo]:checked").value,
      lat: num("lat"), lng: num("lng"),
    };
    if (num("alt") !== null) dados.alt = num("alt");

    const problema = dados.nome.length < 3 ? "Dê um nome com pelo menos 3 letras."
      : dados.lat === null || dados.lng === null ? "Marque o local da estação no mapa ou digite a latitude e a longitude."
      : null;
    if (problema) { erro.innerHTML = `<div class="alert" style="--c:var(--color-warning)">⚠ <span>${problema}</span></div>`; return; }

    const botao = document.getElementById("enviar");
    botao.disabled = true; botao.textContent = "Cadastrando…";
    erro.innerHTML = "";
    try {
      const r = await Api.cadastrar(dados);
      mostrarChave(r, dados, api);
      botao.textContent = "Estação cadastrada";
    } catch (err) {
      erro.innerHTML = `<div class="alert" style="--c:var(--color-critical)">⚠ <span>${esc(err.message)}</span></div>`;
      botao.disabled = false; botao.textContent = "Cadastrar estação";
    }
  });
}

function mostrarChave(r, dados, api) {
  const exemplo = `curl -X POST ${api}/api/leituras \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${r.chave}" \\
  -d '{"id":"${r.id}","temp":28.1,"hum":62,"press":985.8,"eco2":650,"tvoc":120,"aqi":2}'`;
  document.getElementById("resultado").innerHTML = `
    <h2>Estação cadastrada ${tipoTag(dados)}</h2>
    <div class="alert" style="--c:var(--color-warning)">⚠ <span><strong>Guarde a chave agora.</strong> Ela não aparece de novo, e quem tiver a chave pode enviar dados em nome da estação.</span></div>
    <div class="key-rows">
      <span>Id</span><code>${esc(r.id)}</code><span></span>
      <span>Chave</span><code id="chave">${esc(r.chave)}</code><button class="btn btn-small" id="copiar">Copiar</button>
    </div>
    <h3>Teste enviando uma leitura</h3>
    <pre class="code">${esc(exemplo)}</pre>
    <h3>No firmware do ESP32 deste projeto</h3>
    <pre class="code">${esc(`const char *ESTACAO_ID = "${r.id}";\nconst char *ESTACAO_CHAVE = "${r.chave}";`)}</pre>
    <a class="btn" href="#/estacao/${encodeURIComponent(r.id)}">Ver a página da estação</a>`;
  document.getElementById("copiar").addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(r.chave); e.target.textContent = "Copiada"; } catch { e.target.textContent = "Copie manualmente"; }
  });
}

/* ---------- Tela: Sobre ---------- */

function renderAbout() {
  app.innerHTML = `
    <section class="page about">
      <h1>Monitoramento cidadão da qualidade do ar</h1>
      <p class="lead">Estações de baixo custo e código aberto que medem o ar e o clima, e um mapa público e coletivo onde qualquer pessoa pode colocar a sua estação. O projeto começou em ${CONFIG.city.replace(" · ", ", ")}.</p>

      <div class="card">
        <h2>O problema</h2>
        <p>Regiões periféricas têm poucos dados sobre poluição do ar. As estações do governo custam centenas de milhares de reais, têm manutenção cara e cobrem áreas grandes demais para perceber o que acontece em cada bairro.</p>
      </div>

      <h2>Como funciona</h2>
      <ol class="flow">
        <li><span>1</span><b>Acorda</b><small>O ESP32 sai do Deep Sleep a cada ${CONFIG.sleepMinutes} min</small></li>
        <li><span>2</span><b>Mede</b><small>Lê os sensores e calcula a média das três temperaturas</small></li>
        <li><span>3</span><b>Envia</b><small>Manda a leitura com data e hora para a API pública via Wi-Fi</small></li>
        <li><span>4</span><b>Dorme</b><small>Volta ao Deep Sleep para poupar a bateria</small></li>
        <li><span>5</span><b>Mostra</b><small>O mapa junta todas as estações cadastradas</small></li>
      </ol>

      <div class="card">
        <h2>Um mapa de todo mundo</h2>
        <p>O grupo montou <b>um módulo</b>, no bairro Queimadinha. Pela <a href="#/cadastrar">página de cadastro</a> ou pela API, qualquer pessoa cadastra a própria estação e ela entra no mesmo mapa. Cada estação diz se é <b>real</b> (sensores no local) ou <b>simulada</b> (simulação ou teste), e o mapa permite filtrar. Estações de redes abertas de cidadãos (Sensor.Community e openSenseMap) também aparecem, marcadas como <b>externas</b>. Enquanto há poucas estações, uma estimativa do <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> (modelo de previsão, não medição) preenche o resto do mundo.</p>
      </div>

      <h2>Hardware do módulo</h2>
      <div class="hw-grid">
        <div class="card"><b><i></i>ESP32 DevKit (WROOM-32)</b><p>Microcontrolador com Wi-Fi e modo Deep Sleep.</p></div>
        <div class="card"><b><i style="--c:var(--color-air-good)"></i>ENS160 + AHT21</b><p>Qualidade do ar (índice 1 a 5, eCO₂ e TVOC), temperatura e umidade.</p></div>
        <div class="card"><b><i style="--c:var(--color-pressure)"></i>BMP180</b><p>Pressão atmosférica e temperatura.</p></div>
        <div class="card"><b><i style="--c:var(--color-temp-hot)"></i>DS18B20 à prova d'água</b><p>Temperatura no ponto externo.</p></div>
        <div class="card"><b><i></i>Bateria de lítio 3,7 V</b><p>Com módulo TP4056 para recarga via USB-C e MT3608 para elevar a tensão.</p></div>
        <div class="card"><b><i></i>Chave liga/desliga</b><p>Para desligar o módulo na manutenção.</p></div>
      </div>

      <h2>Objetivos de Desenvolvimento Sustentável</h2>
      <div class="ods">
        <div class="card"><b>ODS 11</b><p>Cidades e comunidades sustentáveis</p></div>
        <div class="card"><b>ODS 13</b><p>Ação contra a mudança global do clima</p></div>
      </div>

      <p class="muted small">Projeto de IoT · Docente: Yanes Costa Nascimento · Alunos: Euzebio Souza, Rodrigo Miranda, Juan Souza e Lucas Augusto</p>
    </section>`;
}
