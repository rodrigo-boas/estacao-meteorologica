/* Telas do painel web. Toda a informação vem de DataSource (js/mock-data.js). */

const app = document.getElementById("app");
let activeMap = null;
let activeCharts = [];

/* ---------- Escalas e formatação ---------- */

const AQI_LEVELS = {
  1: { label: "Excelente", color: "#2e9e5b" },
  2: { label: "Bom", color: "#8cc152" },
  3: { label: "Moderado", color: "#f2b632" },
  4: { label: "Ruim", color: "#ef7d2a" },
  5: { label: "Insalubre", color: "#d64541" },
};

function lerpStops(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    const [v0, c0] = stops[i - 1];
    if (v <= v1) {
      const k = (v - v0) / (v1 - v0);
      const a = c0.match(/\w\w/g).map((x) => parseInt(x, 16));
      const b = c1.match(/\w\w/g).map((x) => parseInt(x, 16));
      return "#" + a.map((x, j) => Math.round(x + (b[j] - x) * k).toString(16).padStart(2, "0")).join("");
    }
  }
  return stops[stops.length - 1][1];
}

const TEMP_STOPS = [[14, "#3b6fd8"], [20, "#46b3c9"], [25, "#f2c14e"], [30, "#ef7d2a"], [35, "#d64541"]];
const HUM_STOPS = [[30, "#f2d7a6"], [55, "#7fc4d9"], [80, "#2f6fb5"], [100, "#1f3f7a"]];

const METRICS = {
  aqi: {
    label: "Qualidade do ar",
    value: (r) => r.aqi,
    color: (v) => AQI_LEVELS[v].color,
    text: (v) => `${v} · ${AQI_LEVELS[v].label}`,
    legend: Object.entries(AQI_LEVELS).map(([k, l]) => [l.color, `${k} ${l.label}`]),
  },
  temp: {
    label: "Temperatura",
    value: (r) => r.temp,
    color: (v) => lerpStops(TEMP_STOPS, v),
    text: (v) => `${fmt(v)} °C`,
    legend: TEMP_STOPS.map(([v, c]) => [c, `${v} °C`]),
  },
  hum: {
    label: "Umidade",
    value: (r) => r.hum,
    color: (v) => lerpStops(HUM_STOPS, v),
    text: (v) => `${Math.round(v)} %`,
    legend: HUM_STOPS.map(([v, c]) => [c, `${v} %`]),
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

function nextWake(station) {
  const last = DataSource.latest(station).t.getTime();
  return new Date(last + CONFIG.sleepMinutes * 60000);
}

function signalLabel(rssi) {
  if (rssi >= -60) return "Ótimo";
  if (rssi >= -70) return "Bom";
  if (rssi >= -80) return "Fraco";
  return "Muito fraco";
}

function statusChip(station) {
  return isOnline(station)
    ? `<span class="chip chip-ok">● Online</span>`
    : `<span class="chip chip-off">● Sem sinal</span>`;
}

function aqiBadge(aqi) {
  const l = AQI_LEVELS[aqi];
  return `<span class="aqi-badge" style="--c:${l.color}">${aqi} · ${l.label}</span>`;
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
  window.scrollTo(0, 0);
  if (route === "estacao" && DataSource.getStation(param)) return renderStation(DataSource.getStation(param));
  if (route === "estacoes") return renderStationList();
  if (route === "sobre") return renderAbout();
  return renderMap();
}

window.addEventListener("hashchange", router);
window.addEventListener("DOMContentLoaded", router);

/* ---------- Tela: Mapa ---------- */

let mapMetric = "aqi";

function renderMap() {
  const stations = DataSource.getStations();
  const online = stations.filter(isOnline);
  const latest = online.map(DataSource.latest);
  const avgTemp = latest.reduce((s, r) => s + r.temp, 0) / latest.length;
  const avgHum = latest.reduce((s, r) => s + r.hum, 0) / latest.length;
  const worst = online.reduce((a, b) => (DataSource.latest(a).aqi >= DataSource.latest(b).aqi ? a : b));

  app.innerHTML = `
    <section class="map-layout">
      <aside class="sidebar">
        <div class="summary">
          <div class="summary-item"><span class="muted">Estações online</span><strong>${online.length} de ${stations.length}</strong></div>
          <div class="summary-item"><span class="muted">Temperatura média</span><strong>${fmt(avgTemp)} °C</strong></div>
          <div class="summary-item"><span class="muted">Umidade média</span><strong>${Math.round(avgHum)} %</strong></div>
          <div class="summary-item"><span class="muted">Pior qualidade do ar</span><strong>${worst.place}</strong>${aqiBadge(DataSource.latest(worst).aqi)}</div>
        </div>

        <div class="segmented" role="tablist">
          ${Object.entries(METRICS).map(([k, m]) =>
            `<button data-metric="${k}" class="${k === mapMetric ? "active" : ""}">${m.label}</button>`).join("")}
        </div>

        <ul class="station-list">
          ${stations.map((s) => {
            const r = DataSource.latest(s);
            const m = METRICS[mapMetric];
            const v = m.value(r);
            return `
              <li>
                <a href="#/estacao/${s.id}" class="station-item ${isOnline(s) ? "" : "offline"}" data-id="${s.id}">
                  <span class="dot" style="background:${m.color(v)}"></span>
                  <span class="station-text">
                    <strong>${s.place}</strong>
                    <span class="muted">${s.name} · ${timeAgo(r.t)}</span>
                  </span>
                  <span class="station-value">${m.text(v)}</span>
                </a>
              </li>`;
          }).join("")}
        </ul>
      </aside>

      <div class="map-wrap">
        <div id="map"></div>
        <div class="legend">
          <strong>${METRICS[mapMetric].label}</strong>
          ${METRICS[mapMetric].legend.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join("")}
          <span class="muted legend-note">Círculos transparentes: estação sem sinal</span>
        </div>
      </div>
    </section>`;

  app.querySelectorAll(".segmented button").forEach((b) =>
    b.addEventListener("click", () => { mapMetric = b.dataset.metric; cleanup(); renderMap(); }));

  if (typeof L === "undefined") {
    document.getElementById("map").innerHTML = `<div class="placeholder">O mapa precisa de internet para carregar (Leaflet + OpenStreetMap).</div>`;
    return;
  }

  activeMap = L.map("map", { zoomControl: true }).setView(CONFIG.mapCenter, CONFIG.mapZoom);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
    className: "map-tiles",
  }).addTo(activeMap);

  const m = METRICS[mapMetric];
  stations.forEach((s) => {
    const r = DataSource.latest(s);
    const v = m.value(r);
    const color = m.color(v);
    const on = isOnline(s);
    // Mancha de calor hiperlocal ao redor de cada módulo.
    L.circle([s.lat, s.lng], {
      radius: 450, stroke: false, fillColor: color, fillOpacity: on ? 0.28 : 0.08,
    }).addTo(activeMap);
    const marker = L.circleMarker([s.lat, s.lng], {
      radius: 11, color: "#fff", weight: 3, fillColor: color, fillOpacity: on ? 1 : 0.35,
    }).addTo(activeMap);
    marker.bindPopup(`
      <div class="popup">
        <strong>${s.place}</strong>
        <div class="muted">${s.name} · ${statusChip(s)}</div>
        <div class="popup-grid">
          <span>Ar</span>${aqiBadge(r.aqi)}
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
    el.addEventListener("mouseenter", () => s._marker && s._marker.setStyle({ radius: 15 }));
    el.addEventListener("mouseleave", () => s._marker && s._marker.setStyle({ radius: 11 }));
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
              const pct = batteryPct(r.batV);
              return `
                <tr onclick="location.hash='#/estacao/${s.id}'">
                  <td><strong>${s.place}</strong><div class="muted">${s.name}</div></td>
                  <td>${statusChip(s)}</td>
                  <td>${aqiBadge(r.aqi)}</td>
                  <td>${fmt(r.temp)} °C</td>
                  <td>${Math.round(r.hum)} %</td>
                  <td>${fmt(r.press)} hPa</td>
                  <td>${batteryBar(pct)}</td>
                  <td>${timeAgo(r.t)}</td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </section>`;
}

function batteryBar(pct) {
  const color = pct > 50 ? "#2e9e5b" : pct > 20 ? "#f2b632" : "#d64541";
  return `<span class="battery"><span class="battery-fill" style="width:${pct}%;background:${color}"></span></span> ${pct}%`;
}

/* ---------- Tela: Detalhe da estação ---------- */

let detailHours = 24;

function renderStation(s) {
  const r = DataSource.latest(s);
  const pct = batteryPct(r.batV);
  const online = isOnline(s);
  const perHour = 60 / CONFIG.sleepMinutes;
  const hist = s.history.slice(-detailHours * perHour);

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
          <span class="chip">${online ? `Próximo despertar: ${fmtTime(nextWake(s))}` : "Aguardando o módulo acordar"}</span>
        </div>
      </div>

      ${online ? "" : `<div class="alert">Este módulo não envia dados há ${timeAgo(r.t).replace("há ", "")}. Verifique a bateria ou o Wi-Fi do local.</div>`}

      <div class="kpis">
        <div class="card kpi kpi-air" style="--c:${AQI_LEVELS[r.aqi].color}">
          <span class="kpi-label">Qualidade do ar <small>ENS160</small></span>
          <span class="kpi-value">${r.aqi}<small>/5</small></span>
          <span class="kpi-sub">${AQI_LEVELS[r.aqi].label}</span>
          <div class="kpi-split">
            <span><b>${r.eco2}</b> ppm eCO₂</span>
            <span><b>${r.tvoc}</b> ppb TVOC</span>
          </div>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Temperatura média</span>
          <span class="kpi-value">${fmt(r.temp)}<small> °C</small></span>
          <div class="kpi-split three">
            <span><b>${fmt(r.tAht)}</b> AHT21</span>
            <span><b>${fmt(r.tBmp)}</b> BMP180</span>
            <span><b>${fmt(r.tDs)}</b> DS18B20</span>
          </div>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Umidade <small>AHT21</small></span>
          <span class="kpi-value">${Math.round(r.hum)}<small> %</small></span>
          <span class="kpi-sub">Umidade relativa do ar</span>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Pressão <small>BMP180</small></span>
          <span class="kpi-value">${fmt(r.press)}<small> hPa</small></span>
          <span class="kpi-sub">Pressão atmosférica local</span>
        </div>
        <div class="card kpi">
          <span class="kpi-label">Módulo</span>
          <div class="device-rows">
            <span>Bateria</span><span>${batteryBar(pct)} <span class="muted">(${fmt(r.batV, 2)} V)</span></span>
            <span>Wi-Fi</span><span>${r.rssi} dBm <span class="muted">(${signalLabel(r.rssi)})</span></span>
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

function drawCharts(hist) {
  if (typeof Chart === "undefined") {
    document.querySelectorAll(".chart-box").forEach((el) =>
      (el.innerHTML = `<div class="placeholder">Os gráficos precisam de internet para carregar (Chart.js).</div>`));
    return;
  }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = "#5b6472";
  const labels = hist.map((r) => fmtTime(r.t));
  const base = (extra = {}) => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { display: false } },
    elements: { point: { radius: 0, hoverRadius: 4 }, line: { tension: 0.35, borderWidth: 2 } },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } },
      y: { grid: { color: "#eef0f3" } },
    },
    ...extra,
  });
  const line = (id, datasets, opts) => activeCharts.push(new Chart(document.getElementById(id), { type: "line", data: { labels, datasets }, options: base(opts) }));

  line("c-temp", [
    { label: "AHT21", data: hist.map((r) => r.tAht), borderColor: "#7fb3e6", borderWidth: 1.5 },
    { label: "BMP180", data: hist.map((r) => r.tBmp), borderColor: "#f2b632", borderWidth: 1.5 },
    { label: "DS18B20", data: hist.map((r) => r.tDs), borderColor: "#8cc152", borderWidth: 1.5 },
    { label: "Média", data: hist.map((r) => r.temp), borderColor: "#1f2a37", borderWidth: 2.5 },
  ], { plugins: { legend: { display: true, position: "top", align: "end", labels: { boxWidth: 12, boxHeight: 2 } } } });

  line("c-air", [
    { label: "eCO₂ (ppm)", data: hist.map((r) => r.eco2), borderColor: "#ef7d2a", yAxisID: "y" },
    { label: "TVOC (ppb)", data: hist.map((r) => r.tvoc), borderColor: "#8e6bd8", yAxisID: "y1" },
  ], {
    plugins: { legend: { display: true, position: "top", align: "end", labels: { boxWidth: 12, boxHeight: 2 } } },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } },
      y: { grid: { color: "#eef0f3" }, title: { display: true, text: "ppm" } },
      y1: { position: "right", grid: { display: false }, title: { display: true, text: "ppb" } },
    },
  });

  line("c-hum", [{ label: "Umidade (%)", data: hist.map((r) => r.hum), borderColor: "#2f6fb5", fill: true, backgroundColor: "rgba(47,111,181,.08)" }]);
  line("c-press", [{ label: "Pressão (hPa)", data: hist.map((r) => r.press), borderColor: "#5b6472" }]);
  line("c-bat", [{ label: "Bateria (V)", data: hist.map((r) => r.batV), borderColor: "#2e9e5b", fill: true, backgroundColor: "rgba(46,158,91,.08)" }],
    { scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 6, maxRotation: 0 } }, y: { min: 3.2, max: 4.3, grid: { color: "#eef0f3" } } } });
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
        <div class="card"><b>ESP32 DevKit (WROOM-32)</b><p>Microcontrolador com Wi-Fi e modo Deep Sleep.</p></div>
        <div class="card"><b>ENS160 + AHT21</b><p>Qualidade do ar (índice 1 a 5, eCO₂ e TVOC), temperatura e umidade.</p></div>
        <div class="card"><b>BMP180</b><p>Pressão atmosférica e temperatura.</p></div>
        <div class="card"><b>DS18B20 à prova d'água</b><p>Temperatura no ponto externo.</p></div>
        <div class="card"><b>Bateria de lítio 3,7 V</b><p>Com módulo TP4056 para recarga via USB-C e MT3608 para elevar a tensão.</p></div>
        <div class="card"><b>Chave liga/desliga</b><p>Para desligar o módulo na manutenção.</p></div>
      </div>

      <h2>Objetivos de Desenvolvimento Sustentável</h2>
      <div class="ods">
        <div class="card ods-11"><b>ODS 11</b><p>Cidades e comunidades sustentáveis</p></div>
        <div class="card ods-13"><b>ODS 13</b><p>Ação contra a mudança global do clima</p></div>
      </div>

      <p class="muted small">Projeto de IoT · Docente: Yanes Costa Nascimento · Alunos: Euzebio Souza, Rodrigo Miranda, Juan Souza e Lucas Augusto</p>
    </section>`;
}
