/*
 * Telas do painel web. Toda a informação vem de DataSource (js/mock-data.js).
 * Cores: só tokens do css/style.css (skill weather-dashboard-ui). Nada de cor literal aqui.
 */

const app = document.getElementById("app");
let activeMap = null;
let activeCharts = [];

/* ---------- Tokens de cor ---------- */

// Lê o valor atual de um token CSS (muda com o tema).
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// "#RRGGBB" + opacidade → "#RRGGBBAA"
const withAlpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");

function lerpHex(c0, c1, k) {
  const a = c0.match(/\w\w/g).map((x) => parseInt(x, 16));
  const b = c1.match(/\w\w/g).map((x) => parseInt(x, 16));
  return "#" + a.map((x, j) => Math.round(x + (b[j] - x) * k).toString(16).padStart(2, "0")).join("");
}

// Escala contínua: stops = [[valor, nomeDoToken], ...]
function scaleColor(stops, v) {
  if (v <= stops[0][0]) return token(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const k = (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
      return lerpHex(token(stops[i - 1][1]), token(stops[i][1]), k);
    }
  }
  return token(stops[stops.length - 1][1]);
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

// Temperatura: frio → quente; vermelho só no calor extremo.
const TEMP_STOPS = [[15, "--color-temp-cold"], [30, "--color-temp-hot"], [36, "--color-critical"]];

// Umidade: uma só cor (ciano), mais forte quanto mais úmido.
function humidityColor(v) {
  const k = Math.min(1, Math.max(0, (v - 30) / 60));
  return lerpHex(token("--bg-surface"), token("--color-humidity"), 0.3 + 0.7 * k);
}

const METRICS = {
  aqi: {
    label: "Qualidade do ar",
    value: (r) => r.aqi,
    color: (v) => token(AQI_LEVELS[v].token),
    text: (v) => `${v} · ${AQI_LEVELS[v].label}`,
    legend: () => [
      [token("--color-air-good"), "1–2 Excelente / Bom"],
      [token("--color-warning"), "3 Moderado"],
      [token("--color-critical"), "4 Ruim"],
      [token("--color-critical-strong"), "5 Insalubre"],
    ],
  },
  temp: {
    label: "Temperatura",
    value: (r) => r.temp,
    color: (v) => scaleColor(TEMP_STOPS, v),
    text: (v) => `${fmt(v)} °C`,
    legend: () => [
      [token("--color-temp-cold"), "≤ 15 °C (frio)"],
      [scaleColor(TEMP_STOPS, 22.5), "22 °C"],
      [token("--color-temp-hot"), "30 °C (quente)"],
      [token("--color-critical"), "≥ 36 °C (calor extremo)"],
    ],
  },
  hum: {
    label: "Umidade",
    value: (r) => r.hum,
    color: humidityColor,
    text: (v) => `${Math.round(v)} %`,
    legend: () => [30, 50, 70, 90].map((v) => [humidityColor(v), `${v} %`]),
  },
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

// Leitura antiga (estação sem sinal) fica neutra: não finge que o dado está ativo.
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
  if (activeMap) { activeMap.remove(); activeMap = null; }
  activeCharts.forEach((c) => c.destroy());
  activeCharts = [];
}

function router() {
  cleanup();
  const [, route, param] = (location.hash || "#/mapa").split("/");
  document.querySelectorAll(".nav a").forEach((a) => {
    const r = a.dataset.route;
    a.classList.toggle("active", r === route || (r === "estacoes" && route === "estacao"));
  });
  if (route === "estacao" && DataSource.getStation(param)) return renderStation(DataSource.getStation(param));
  if (route === "estacoes") return renderStationList();
  if (route === "sobre") return renderAbout();
  return renderMap();
}

window.addEventListener("hashchange", () => { window.scrollTo(0, 0); router(); });
window.addEventListener("DOMContentLoaded", () => {
  setTheme(localStorage.getItem("theme") || "dark");
  document.getElementById("theme-toggle").addEventListener("click", () => {
    setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
    router(); // gráficos e mapa leem os tokens de novo
  });
  router();
});

/* ---------- Tela: Mapa ---------- */

let mapMetric = "aqi";

function renderMap() {
  const stations = DataSource.getStations();
  const online = stations.filter(isOnline);
  const latest = online.map(DataSource.latest);
  const avgTemp = latest.reduce((s, r) => s + r.temp, 0) / latest.length;
  const avgHum = latest.reduce((s, r) => s + r.hum, 0) / latest.length;
  const worst = online.reduce((a, b) => (DataSource.latest(a).aqi >= DataSource.latest(b).aqi ? a : b));
  const m = METRICS[mapMetric];
  const offColor = token("--text-secondary");

  app.innerHTML = `
    <section class="map-layout">
      <aside class="sidebar">
        <div class="summary">
          <div class="summary-item"><span class="muted">Estações online</span><strong>${online.length} de ${stations.length}</strong></div>
          <div class="summary-item"><span class="muted">Temp. média</span><strong>${fmt(avgTemp)} °C</strong></div>
          <div class="summary-item"><span class="muted">Umidade média</span><strong>${Math.round(avgHum)} %</strong></div>
          <div class="summary-item"><span class="muted">Pior qualidade do ar agora</span><strong>${worst.place}</strong>${aqiBadge(DataSource.latest(worst).aqi)}</div>
        </div>

        <div class="segmented" role="tablist">
          ${Object.entries(METRICS).map(([k, x]) =>
            `<button data-metric="${k}" class="${k === mapMetric ? "active" : ""}">${x.label}</button>`).join("")}
        </div>

        <ul class="station-list">
          ${stations.map((s) => {
            const r = DataSource.latest(s);
            const on = isOnline(s);
            const v = m.value(r);
            return `
              <li>
                <a href="#/estacao/${s.id}" class="station-item ${on ? "" : "offline"}" data-id="${s.id}">
                  <span class="dot" style="background:${on ? m.color(v) : offColor};opacity:${on ? 1 : 0.5}"></span>
                  <span class="station-text">
                    <strong>${s.place}</strong>
                    <span class="muted">${s.name} · ${on ? timeAgo(r.t) : `sem sinal ${timeAgo(r.t)}`}</span>
                  </span>
                  <span class="station-value">${on ? m.text(v) : "—"}</span>
                </a>
              </li>`;
          }).join("")}
        </ul>
      </aside>

      <div class="map-wrap">
        <div id="map"></div>
        <div class="legend">
          <strong>${m.label}</strong>
          ${m.legend().map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}
          <span><i style="background:${offColor};opacity:.5"></i>Sem leitura recente</span>
        </div>
      </div>
    </section>`;

  app.querySelectorAll(".segmented button").forEach((b) =>
    b.addEventListener("click", () => { mapMetric = b.dataset.metric; cleanup(); renderMap(); }));

  if (typeof L === "undefined") {
    document.getElementById("map").innerHTML = `<div class="placeholder">O mapa precisa de internet para carregar (Leaflet + OpenStreetMap).</div>`;
    return;
  }

  activeMap = L.map("map").setView(CONFIG.mapCenter, CONFIG.mapZoom);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
    className: "map-tiles", // filtro do tema: escuro e neutro no dark, dessaturado no light
  }).addTo(activeMap);

  const ring = token("--bg-primary");
  stations.forEach((s) => {
    const r = DataSource.latest(s);
    const on = isOnline(s);
    const color = on ? m.color(m.value(r)) : offColor;
    // Mancha hiperlocal ao redor de cada módulo (só para dados ativos).
    if (on) L.circle([s.lat, s.lng], { radius: 450, stroke: false, fillColor: color, fillOpacity: 0.22 }).addTo(activeMap);
    const marker = L.circleMarker([s.lat, s.lng], {
      radius: 10, color: ring, weight: 3, fillColor: color, fillOpacity: on ? 1 : 0.5,
    }).addTo(activeMap);
    marker.bindPopup(`
      <div class="popup">
        <strong>${s.place}</strong>
        <div class="muted">${s.name} · ${statusChip(s)}</div>
        <div class="popup-grid">
          <span>Ar</span>${aqiBadge(r.aqi, !on)}
          <span>Temperatura</span><b>${fmt(r.temp)} °C</b>
          <span>Umidade</span><b>${Math.round(r.hum)} %</b>
          <span>Atualizado</span><b>${timeAgo(r.t)}</b>
        </div>
        <a href="#/estacao/${s.id}" class="btn btn-small">Ver detalhes</a>
      </div>`);
    s._marker = marker;
  });

  // Passar o mouse na lista destaca a estação no mapa.
  app.querySelectorAll(".station-item").forEach((el) => {
    const s = DataSource.getStation(el.dataset.id);
    el.addEventListener("mouseenter", () => s._marker && s._marker.setStyle({ radius: 14 }));
    el.addEventListener("mouseleave", () => s._marker && s._marker.setStyle({ radius: 10 }));
  });
}

/* ---------- Tela: Lista de estações ---------- */

function renderStationList() {
  const stations = DataSource.getStations();
  app.innerHTML = `
    <section class="page">
      <div class="page-head">
        <div>
          <h1>Estações</h1>
          <p class="muted">Cada módulo acorda do Deep Sleep a cada ${CONFIG.sleepMinutes} minutos, mede e envia os dados.</p>
        </div>
      </div>
      <div class="table-wrap card">
        <table class="table">
          <thead>
            <tr>
              <th>Estação</th><th>Status</th><th>Qualidade do ar</th><th>Temp. média</th>
              <th>Umidade</th><th>Pressão</th><th>Bateria</th><th>Última leitura</th>
            </tr>
          </thead>
          <tbody>
            ${stations.map((s) => {
              const r = DataSource.latest(s);
              const on = isOnline(s);
              return `
                <tr class="${on ? "" : "offline"}" onclick="location.hash='#/estacao/${s.id}'">
                  <td><strong>${s.place}</strong><div class="muted">${s.name}</div></td>
                  <td>${statusChip(s)}</td>
                  <td>${aqiBadge(r.aqi, !on)}</td>
                  <td>${fmt(r.temp)} °C</td>
                  <td>${Math.round(r.hum)} %</td>
                  <td>${fmt(r.press)} hPa</td>
                  <td>${batteryBar(batteryPct(r.batV))}</td>
                  <td>${timeAgo(r.t)}</td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </section>`;
}

/* ---------- Tela: Detalhe da estação ---------- */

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
          <h1>${s.place}</h1>
          <p class="muted">${s.name} · ${fmt(s.lat, 4)}, ${fmt(s.lng, 4)} · ${s.alt} m de altitude</p>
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
      <p class="lead">Módulos de baixo custo e código aberto, espalhados pelo bairro, que geram um mapa hiperlocal da qualidade do ar e do clima.</p>

      <div class="card">
        <h2>O problema</h2>
        <p>Regiões periféricas têm poucos dados sobre poluição do ar. As estações do governo custam centenas de milhares de reais, têm manutenção cara e cobrem áreas grandes demais para perceber o que acontece em cada bairro.</p>
      </div>

      <h2>Como funciona</h2>
      <ol class="flow">
        <li><span>1</span><b>Acorda</b><small>O ESP32 sai do Deep Sleep a cada ${CONFIG.sleepMinutes} min</small></li>
        <li><span>2</span><b>Mede</b><small>Lê os sensores e calcula a média das três temperaturas</small></li>
        <li><span>3</span><b>Envia</b><small>Manda a leitura com data e hora para a nuvem</small></li>
        <li><span>4</span><b>Dorme</b><small>Volta ao Deep Sleep para poupar a bateria</small></li>
        <li><span>5</span><b>Mostra</b><small>Este painel exibe o mapa e o histórico para a comunidade</small></li>
      </ol>

      <h2>Hardware de cada módulo</h2>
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
