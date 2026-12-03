/*
 * Telas do painel web. Toda a informação vem de DataSource (js/mock-data.js).
 * Cores: só tokens do css/style.css (skill weather-dashboard-ui). Nada de cor literal aqui.
 */

const app = document.getElementById("app");
let activeMap = null;
let activeCharts = [];
let activeTimers = [];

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

const fmt = (v, d = 1) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtTime = (d) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const fmtDateTime = (d) => d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const batteryPct = (v) => Math.round(Math.min(100, Math.max(0, ((v - 3.3) / (4.2 - 3.3)) * 100)));

function isOnline(station) {
  const last = DataSource.latest(station).t;
  return Date.now() - last.getTime() <= CONFIG.sleepMinutes * 2 * 60 * 1000;
}

function timeAgo(date) {
  const min = Math.round((Date.now() - date.getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return `há ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

const nextWake = (s) => new Date(DataSource.latest(s).t.getTime() + CONFIG.sleepMinutes * 60000);

// Bateria e Wi-Fi: neutro no normal, amarelo se baixo/fraco, vermelho se crítico.
const batteryToken = (pct) => (pct > 30 ? "--text-secondary" : pct > 15 ? "--color-warning" : "--color-critical");
function signalInfo(rssi) {
  if (rssi >= -60) return { label: "Ótimo", token: "--text-secondary" };
  if (rssi >= -70) return { label: "Bom", token: "--text-secondary" };
  if (rssi >= -80) return { label: "Fraco", token: "--color-warning" };
  return { label: "Muito fraco", token: "--color-critical" };
}

function statusChip(station) {
  return isOnline(station)
    ? `<span class="chip chip-status" style="--c:var(--color-air-good)"><i></i>Online</span>`
    : `<span class="chip chip-status" style="--c:var(--color-critical)"><i></i>Sem sinal</span>`;
}

// Leitura antiga (módulo sem sinal) fica neutra: não finge que o dado está ativo.
function aqiBadge(aqi, stale = false) {
  const l = AQI_LEVELS[aqi];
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
  const [, route, param] = (location.hash || "#/mapa").split("/");
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  if (route === "estacao") return renderStation(DataSource.getStation(param) || DataSource.getStations()[0]);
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

// Camadas do mapa. A COR segue a escala absoluta (semântica da skill);
// a OPACIDADE "alpha(n, rel)" usa também a posição do valor no momento (rel: 0 = menor
// valor da região agora, 1 = maior), para os focos se destacarem mesmo com pouca variação.
const LAYERS = {
  calor: {
    label: "Calor", title: "Temperatura",
    // Escala ajustada ao clima de Feira de Santana (raramente abaixo de 20 °C).
    stops: [[23, "--color-temp-cold"], [30, "--color-temp-hot"], [35, "--color-critical"]],
    range: [23, 35], ticks: [23, 27, 30, 35],
    alpha: (n, rel) => 0.12 + 0.58 * rel, legendAlpha: () => 1,
    read: (r) => r.temp, fmt: (v) => `${fmt(v)} °C`,
  },
  gases: {
    label: "Gases", title: "Gases (eCO₂)",
    stops: [[400, "--color-air-good"], [800, "--color-air-good"], [1000, "--color-warning"], [1500, "--color-critical"], [2000, "--color-critical-strong"]],
    range: [400, 1800], ticks: [400, 1000, 1500],
    alpha: (n, rel) => 0.08 + 0.3 * n + 0.35 * rel, legendAlpha: () => 1,
    read: (r) => r.eco2, fmt: (v) => `${Math.round(v)} ppm`,
  },
  umidade: {
    label: "Umidade", title: "Umidade relativa",
    stops: [[0, "--color-humidity"], [100, "--color-humidity"]],
    range: [35, 97], ticks: [40, 60, 80, 95],
    alpha: (n, rel) => 0.05 + 0.3 * n + 0.35 * rel, legendAlpha: (n) => 0.15 + 0.85 * n,
    read: (r) => r.hum, fmt: (v) => `${Math.round(v)} %`,
  },
};

const VIEWS = { campo: "Mapa de calor", pontos: "Pontos", ambos: "Ambos" };
const mapState = { layer: "calor", view: "campo", t: DataSource.times.length - 1, playing: false };

function renderMap() {
  const station = DataSource.getStations()[0];
  const grid = DataSource.getGrid();
  const times = DataSource.times;
  const last = times.length - 1;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  mapState.playing = false;

  app.innerHTML = `
    <section class="map-layout">
      <aside class="sidebar">
        <div class="sidebar-head">
          <span class="muted small">Região monitorada</span>
          <h2>${CONFIG.city}</h2>
        </div>

        <div class="module-card card" id="module-card"></div>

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

        <div class="control">
          <span class="control-label">Linha do tempo <b id="time-label"></b></span>
          <div class="timeline">
            <button class="play" id="play" aria-label="Reproduzir as últimas 24 horas">▶</button>
            <input type="range" id="time" min="0" max="${last}" step="1" />
          </div>
          <div class="timeline-scale muted"><span>${fmtTime(times[0])} (ontem)</span><span>agora</span></div>
        </div>

        <div class="summary" id="region-stats"></div>

        <details class="note">
          <summary>Como este mapa é feito</summary>
          <p>Há <b>um módulo físico</b> medindo de verdade. O resto do mapa é uma <b>estimativa regional</b> (por enquanto simulada; no futuro, dados abertos como os do Open-Meteo). O painel mistura os dois por interpolação, dando mais peso ao módulo. Cada módulo novo deixa o mapa mais preciso.</p>
        </details>
      </aside>

      <div class="map-wrap">
        <div id="map"></div>
        <div class="legend" id="legend"></div>
      </div>
    </section>`;

  const $ = (id) => document.getElementById(id);

  /* Painel lateral */
  function updateSidebar() {
    const t = mapState.t;
    const r = station.history[t];
    const layer = LAYERS[mapState.layer];
    const isNow = t === last;
    $("time-label").textContent = isNow ? "agora" : fmtDateTime(times[t]);
    $("time").value = t;
    $("play").textContent = mapState.playing ? "❚❚" : "▶";

    $("module-card").innerHTML = `
      <div class="module-card-head">
        <span class="module-icon" style="--c:var(--color-air-good)"></span>
        <div>
          <strong>${station.name}</strong>
          <span class="muted small">${station.place} · sensor físico · ${isNow ? timeAgo(r.t) : fmtTime(r.t)}</span>
        </div>
        ${statusChip(station)}
      </div>
      <div class="module-readings">
        <span class="${mapState.layer === "calor" ? "on" : ""}"><small>Temperatura</small><b>${fmt(r.temp)} °C</b></span>
        <span class="${mapState.layer === "umidade" ? "on" : ""}"><small>Umidade</small><b>${Math.round(r.hum)} %</b></span>
        <span class="${mapState.layer === "gases" ? "on" : ""}"><small>eCO₂ / TVOC</small><b>${r.eco2} <small>ppm</small> · ${r.tvoc} <small>ppb</small></b></span>
        <span><small>Qualidade do ar</small>${aqiBadge(r.aqi)}</span>
      </div>
      <a href="#/estacao/${station.id}" class="btn btn-small btn-block">Ver detalhes do módulo</a>`;

    const vals = grid.map((g) => layer.read(g.series[t]));
    const min = Math.min(...vals), max = Math.max(...vals);
    $("region-stats").innerHTML = `
      <div class="summary-item"><span class="muted">Mínima estimada</span><strong>${layer.fmt(min)}</strong></div>
      <div class="summary-item"><span class="muted">Máxima estimada</span><strong>${layer.fmt(max)}</strong></div>
      <div class="summary-item"><span class="muted">No módulo</span><strong>${layer.fmt(layer.read(r))}</strong></div>`;

    document.querySelectorAll("#layer-switch button").forEach((b) => b.classList.toggle("active", b.dataset.layer === mapState.layer));
    document.querySelectorAll("#view-switch button").forEach((b) => b.classList.toggle("active", b.dataset.view === mapState.view));
  }

  /* Legenda com barra de gradiente */
  function updateLegend() {
    const l = LAYERS[mapState.layer];
    const scale = makeScale(l.stops);
    const [a, b] = l.range;
    const norm = (v) => (v - a) / (b - a);
    const samples = Array.from({ length: 12 }, (_, i) => {
      const v = a + ((b - a) * i) / 11;
      const [r, g, bl] = scale(v);
      return `${withAlpha(rgbHex([r, g, bl]), Math.min(1, l.legendAlpha(norm(v))))} ${((i / 11) * 100).toFixed(1)}%`;
    });
    $("legend").innerHTML = `
      <strong>${l.title}</strong>
      <div class="legend-bar" style="background:linear-gradient(90deg, ${samples.join(", ")})"></div>
      <div class="legend-ticks">${l.ticks.map((v) => `<span style="left:${norm(v) * 100}%">${l.fmt(v)}</span>`).join("")}</div>
      <div class="legend-keys">
        <span><i class="key-module"></i>Módulo físico (medido)</span>
        ${mapState.view !== "campo" ? `<span><i class="key-point"></i>Ponto estimado</span>` : ""}
      </div>`;
  }

  updateSidebar();
  updateLegend();

  if (typeof L === "undefined") {
    $("map").innerHTML = `<div class="placeholder">O mapa precisa de internet para carregar (Leaflet + OpenStreetMap).</div>`;
    return;
  }

  /* Mapa */
  const map = (activeMap = L.map("map", { zoomControl: true }).setView(CONFIG.mapCenter, CONFIG.mapZoom));
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
    className: "map-tiles", // filtro do tema: escuro e neutro no dark, dessaturado no light
  }).addTo(map);
  map.createPane("field").style.zIndex = 350;

  const field = new FieldLayer({ pane: "field", cell: 6, animate: !reduceMotion });
  const pointsLayer = L.layerGroup();
  const gridMarkers = grid.map((g) => L.circleMarker([g.lat, g.lng], { weight: 1.5, fillOpacity: 0.9 }).addTo(pointsLayer));
  const moduleMarker = L.marker([station.lat, station.lng], { zIndexOffset: 1000 }).addTo(map);
  moduleMarker.on("click", () => (location.hash = `#/estacao/${station.id}`));

  function updateMap() {
    const t = mapState.t;
    const l = LAYERS[mapState.layer];
    const scale = makeScale(l.stops);
    const norm = (v) => Math.min(1, Math.max(0, (v - l.range[0]) / (l.range[1] - l.range[0])));
    const ring = token("--bg-primary");
    const r = station.history[t];
    const moduleValue = l.read(r);
    const frame = [...grid.map((g) => l.read(g.series[t])), moduleValue];
    const fMin = Math.min(...frame), fMax = Math.max(...frame);
    const rel = (v) => (fMax > fMin ? Math.min(1, Math.max(0, (v - fMin) / (fMax - fMin))) : 0.5);

    // Campo contínuo (calor / gases / umidade)
    const showField = mapState.view !== "pontos";
    if (showField) {
      field.setOptions({
        points: () => [
          ...grid.map((g) => ({ lat: g.lat, lng: g.lng, value: l.read(g.series[t]) })),
          { lat: station.lat, lng: station.lng, value: moduleValue, weight: 2 }, // medido: pesa mais
        ],
        color: (v) => [...scale(v), l.alpha(norm(v), rel(v))],
        norm: rel, // as ondas saem dos focos do momento
      });
      if (!map.hasLayer(field)) field.addTo(map);
    } else if (map.hasLayer(field)) {
      map.removeLayer(field);
    }

    // Pontos estimados
    const showPoints = mapState.view !== "campo";
    if (showPoints) {
      gridMarkers.forEach((m, i) => {
        const v = l.read(grid[i].series[t]);
        m.setStyle({ radius: mapState.view === "ambos" ? 4 : 7, color: ring, fillColor: rgbHex(scale(v)) });
        m.bindTooltip(`Estimativa: <b>${l.fmt(v)}</b>`, { direction: "top" });
      });
      if (!map.hasLayer(pointsLayer)) pointsLayer.addTo(map);
    } else if (map.hasLayer(pointsLayer)) {
      map.removeLayer(pointsLayer);
    }

    // Módulo físico: núcleo + ondas pulsando na cor do valor medido
    moduleMarker.setIcon(L.divIcon({
      className: "",
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      html: `<div class="module-marker" style="--c:${rgbHex(scale(moduleValue))}">
               <span class="pulse"></span><span class="pulse late"></span><span class="core"></span>
               <span class="module-label"><b>${l.fmt(moduleValue)}</b>${station.name} · ${station.place}</span>
             </div>`,
    }));
  }

  updateMap();

  /* Controles */
  const refreshAll = () => { updateSidebar(); updateLegend(); updateMap(); };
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
  $("time").addEventListener("input", (e) => {
    mapState.t = +e.target.value;
    updateSidebar(); updateMap();
  });

  let timer = null;
  const stop = () => { clearInterval(timer); mapState.playing = false; updateSidebar(); };
  $("play").addEventListener("click", () => {
    if (mapState.playing) return stop();
    mapState.playing = true;
    if (mapState.t === last) mapState.t = 0;
    timer = setInterval(() => {
      mapState.t += 1;
      if (mapState.t >= last) { mapState.t = last; stop(); }
      updateSidebar(); updateMap();
    }, 180);
    activeTimers.push(timer); // sair da tela também para a reprodução
    updateSidebar();
  });
}

/* ---------- Tela: Detalhe do módulo ---------- */

let detailHours = 24;

function renderStation(s) {
  const r = DataSource.latest(s);
  const pct = batteryPct(r.batV);
  const on = isOnline(s);
  const sig = signalInfo(r.rssi);
  const hist = s.history.slice(-detailHours * (60 / CONFIG.sleepMinutes));
  const air = AQI_LEVELS[r.aqi];
  const accent = (t) => (on ? `--c:var(${t})` : "--c:var(--text-secondary)");

  app.innerHTML = `
    <section class="page">
      <a href="#/mapa" class="back">← Voltar ao mapa</a>
      <div class="page-head">
        <div>
          <h1>${s.name}</h1>
          <p class="muted">${s.place}, ${CONFIG.city} · ${fmt(s.lat, 4)}, ${fmt(s.lng, 4)} · ${s.alt} m de altitude</p>
        </div>
        <div class="head-chips">
          ${statusChip(s)}
          <span class="chip">Última leitura: ${fmtDateTime(r.t)} (${timeAgo(r.t)})</span>
          <span class="chip">${on ? `Próximo despertar: ${fmtTime(nextWake(s))}` : "Aguardando o módulo acordar"}</span>
        </div>
      </div>

      ${on ? "" : `<div class="alert" style="--c:var(--color-critical)">⚠ <span><strong>Sem sinal.</strong> Este módulo não envia dados ${timeAgo(r.t)}. Os valores abaixo são a última leitura recebida. Verifique a bateria ou o Wi-Fi do local.</span></div>`}

      <div class="kpis">
        <div class="card kpi kpi-accent ${on ? "" : "stale"}" style="${accent(air.token)}">
          <span class="kpi-label">Qualidade do ar <small>ENS160</small></span>
          <span class="kpi-value">${r.aqi}<small>/5</small></span>
          <span class="kpi-sub">${air.label}</span>
          <div class="kpi-split">
            <span><b>${r.eco2}</b> ppm eCO₂</span>
            <span><b>${r.tvoc}</b> ppb TVOC</span>
          </div>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-temp-hot")}">
          <span class="kpi-label">Temperatura média</span>
          <span class="kpi-value">${fmt(r.temp)}<small> °C</small></span>
          <div class="kpi-split three">
            <span><b>${fmt(r.tAht)}</b> AHT21</span>
            <span><b>${fmt(r.tBmp)}</b> BMP180</span>
            <span><b>${fmt(r.tDs)}</b> DS18B20</span>
          </div>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-humidity")}">
          <span class="kpi-label">Umidade <small>AHT21</small></span>
          <span class="kpi-value">${Math.round(r.hum)}<small> %</small></span>
          <span class="kpi-sub">Umidade relativa do ar</span>
        </div>
        <div class="card kpi ${on ? "" : "stale"}" style="${accent("--color-pressure")}">
          <span class="kpi-label">Pressão <small>BMP180</small></span>
          <span class="kpi-value">${fmt(r.press)}<small> hPa</small></span>
          <span class="kpi-sub">Pressão atmosférica local</span>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Módulo</span>
          <div class="device-rows">
            <span>Bateria</span><span>${batteryBar(pct)} <span class="muted">(${fmt(r.batV, 2)} V)</span></span>
            <span>Wi-Fi</span><span>${r.rssi} dBm <span style="color:var(${sig.token})">(${sig.label})</span></span>
            <span>Intervalo</span><span>${CONFIG.sleepMinutes} min</span>
          </div>
        </div>
      </div>

      <div class="section-head">
        <h2>Histórico</h2>
        <div class="segmented small">
          ${[6, 12, 24].map((h) => `<button data-hours="${h}" class="${h === detailHours ? "active" : ""}">${h} h</button>`).join("")}
        </div>
      </div>

      <div class="charts">
        <div class="card chart-card wide"><h3>Temperatura: três sensores e média</h3><div class="chart-box"><canvas id="c-temp"></canvas></div></div>
        <div class="card chart-card"><h3>Qualidade do ar</h3><div class="chart-box"><canvas id="c-air"></canvas></div></div>
        <div class="card chart-card"><h3>Umidade</h3><div class="chart-box"><canvas id="c-hum"></canvas></div></div>
        <div class="card chart-card"><h3>Pressão</h3><div class="chart-box"><canvas id="c-press"></canvas></div></div>
        <div class="card chart-card"><h3>Bateria</h3><div class="chart-box"><canvas id="c-bat"></canvas></div></div>
      </div>

      <div class="section-head">
        <h2>Últimas leituras</h2>
        <button class="btn" id="export">Baixar CSV</button>
      </div>
      <div class="table-wrap card">
        <table class="table compact">
          <thead><tr><th>Horário</th><th>AQI</th><th>eCO₂</th><th>TVOC</th><th>AHT21</th><th>BMP180</th><th>DS18B20</th><th>Média</th><th>Umidade</th><th>Pressão</th><th>Bateria</th></tr></thead>
          <tbody>
            ${s.history.slice(-12).reverse().map((x) => `
              <tr>
                <td>${fmtDateTime(x.t)}</td><td>${aqiBadge(x.aqi)}</td><td>${x.eco2} ppm</td><td>${x.tvoc} ppb</td>
                <td>${fmt(x.tAht)} °C</td><td>${fmt(x.tBmp)} °C</td><td>${fmt(x.tDs)} °C</td><td><b>${fmt(x.temp)} °C</b></td>
                <td>${Math.round(x.hum)} %</td><td>${fmt(x.press)} hPa</td><td>${fmt(x.batV, 2)} V</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  app.querySelectorAll("[data-hours]").forEach((b) =>
    b.addEventListener("click", () => { detailHours = +b.dataset.hours; cleanup(); renderStation(s); }));
  document.getElementById("export").addEventListener("click", () => exportCsv(s));

  drawCharts(hist);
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

  const labels = hist.map((r) => fmtTime(r.t));
  const xAxis = { grid: { display: false }, border: { color: c.border }, ticks: { maxTicksLimit: 7, maxRotation: 0 } };
  const yAxis = { grid: { color: c.border }, border: { display: false } };
  const legend = { display: true, position: "top", align: "end", labels: { usePointStyle: true, pointStyle: "line", boxWidth: 22, color: c.muted } };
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
    elements: { point: { radius: 0, hoverRadius: 4 }, line: { tension: 0.35, borderWidth: 2 } },
    scales: { x: xAxis, y: yAxis, ...extra.scales },
  });
  const line = (id, datasets, extra, plugins = []) =>
    activeCharts.push(new Chart(document.getElementById(id), { type: "line", data: { labels, datasets }, options: options(extra), plugins }));

  // Temperatura: média em cor cheia e traço grosso; sensores na mesma cor, mais fracos e tracejados.
  line("c-temp", [
    { label: "Média", data: hist.map((r) => r.temp), borderColor: c.hot, borderWidth: 3, fill: true, backgroundColor: areaGradient(c.hot), order: 0 },
    { label: "AHT21", data: hist.map((r) => r.tAht), borderColor: withAlpha(c.hot, 0.55), borderWidth: 1.5, borderDash: [6, 4] },
    { label: "BMP180", data: hist.map((r) => r.tBmp), borderColor: withAlpha(c.hot, 0.5), borderWidth: 1.5, borderDash: [2, 3] },
    { label: "DS18B20", data: hist.map((r) => r.tDs), borderColor: withAlpha(c.hot, 0.45), borderWidth: 1.5, borderDash: [10, 3, 2, 3] },
  ], { plugins: { legend } });

  // Qualidade do ar: linhas verdes; a faixa vermelha só aparece se eCO₂ passar de 1000 ppm (índice "Ruim").
  line("c-air", [
    { label: "eCO₂ (ppm)", data: hist.map((r) => r.eco2), borderColor: c.air, fill: true, backgroundColor: areaGradient(c.air), yAxisID: "y" },
    { label: "TVOC (ppb)", data: hist.map((r) => r.tvoc), borderColor: withAlpha(c.air, 0.55), borderDash: [5, 4], borderWidth: 1.5, yAxisID: "y1" },
  ], {
    plugins: { legend },
    scales: {
      y: { ...yAxis, suggestedMax: 1100, title: { display: true, text: "eCO₂ ppm" } },
      y1: { position: "right", grid: { display: false }, border: { display: false }, title: { display: true, text: "TVOC ppb" } },
    },
  }, [limitPlugin(1000, "Limite eCO₂ 1000 ppm")]);

  line("c-hum", [{ label: "Umidade (%)", data: hist.map((r) => r.hum), borderColor: c.hum, fill: true, backgroundColor: areaGradient(c.hum) }]);
  line("c-press", [{ label: "Pressão (hPa)", data: hist.map((r) => r.press), borderColor: c.press, fill: true, backgroundColor: areaGradient(c.press) }]);

  // Bateria: neutra no normal; muda para amarelo/vermelho só se estiver baixa.
  const lastPct = batteryPct(hist[hist.length - 1].batV);
  const batColor = token(batteryToken(lastPct));
  line("c-bat", [{ label: "Bateria (V)", data: hist.map((r) => r.batV), borderColor: batColor, fill: true, backgroundColor: areaGradient(batColor) }],
    { scales: { y: { ...yAxis, min: 3.2, max: 4.3 } } });
}

function exportCsv(s) {
  const head = "data_hora,aqi,eco2_ppm,tvoc_ppb,temp_aht21,temp_bmp180,temp_ds18b20,temp_media,umidade,pressao_hpa,bateria_v,rssi_dbm";
  const rows = s.history.map((r) =>
    [r.t.toISOString(), r.aqi, r.eco2, r.tvoc, r.tAht, r.tBmp, r.tDs, r.temp, r.hum, r.press, r.batV, r.rssi].join(","));
  const blob = new Blob([[head, ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${s.id}-leituras.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Tela: Sobre ---------- */

function renderAbout() {
  app.innerHTML = `
    <section class="page about">
      <h1>Monitoramento cidadão da qualidade do ar</h1>
      <p class="lead">Módulo de baixo custo e código aberto que mede o ar e o clima em ${CONFIG.city.replace(" · ", ", ")}, e um mapa que mostra a região ao redor.</p>

      <div class="card">
        <h2>O problema</h2>
        <p>Regiões periféricas têm poucos dados sobre poluição do ar. As estações do governo custam centenas de milhares de reais, têm manutenção cara e cobrem áreas grandes demais para perceber o que acontece em cada bairro.</p>
      </div>

      <h2>Como funciona</h2>
      <ol class="flow">
        <li><span>1</span><b>Acorda</b><small>O ESP32 sai do Deep Sleep a cada ${CONFIG.sleepMinutes} min</small></li>
        <li><span>2</span><b>Mede</b><small>Lê os sensores e calcula a média das três temperaturas</small></li>
        <li><span>3</span><b>Envia</b><small>Manda a leitura com data e hora para a nuvem via Wi-Fi</small></li>
        <li><span>4</span><b>Dorme</b><small>Volta ao Deep Sleep para poupar a bateria</small></li>
        <li><span>5</span><b>Mostra</b><small>O painel junta a leitura com a estimativa regional no mapa</small></li>
      </ol>

      <div class="card">
        <h2>Um módulo hoje, uma rede amanhã</h2>
        <p>O protótipo tem <b>um módulo físico</b>. Para o mapa não ficar vazio, o painel combina a medição do módulo com uma estimativa regional (dados abertos de modelos meteorológicos e de poluição). O sistema já aceita vários módulos: cada novo módulo montado pela comunidade entra no mapa e deixa a estimativa mais precisa.</p>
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
