/*
 * FieldLayer: camada do Leaflet que transforma pontos soltos num campo contínuo.
 *
 * 1. Interpola os valores dos pontos para cada célula da tela (IDW: inverso da
 *    distância ao quadrado; pontos com "weight" maior pesam mais, como o módulo físico).
 *    É um campo só: estações próximas se misturam numa mancha, nunca empilham duas.
 *    Cada célula só aparece perto de algum ponto, então estações distantes
 *    (outra cidade) não pintam o caminho entre elas.
 * 2. Pinta cada célula com a cor da escala e suaviza ao ampliar.
 * 3. Anima "ondas" (faixas que se movem dos focos para fora), como isolinhas vivas.
 *
 * Opções:
 *   points():  [{ lat, lng, value, weight?, reachKm?, fadeKm? }]
 *   color(v):  [r, g, b, alpha 0..1]
 *   norm(v):   valor normalizado 0..1 (usado nas ondas)
 *   cell:      tamanho da célula em px (menor = mais detalhe, mais lento)
 *   reachKm:   alcance padrão: até esta distância o ponto pesa inteiro (cada ponto pode ter o seu)
 *   fadeKm:    depois dela, o peso e o campo somem aos poucos nesta distância (não inventa dado longe)
 *   smoothDeg: suavização (em graus); evita "alvos" em volta de cada ponto
 *   animate:   liga/desliga as ondas
 */
const FieldLayer = L.Layer.extend({
  initialize(options) {
    this.opts = Object.assign({ cell: 6, reachKm: 2.5, fadeKm: 2.5, smoothDeg: 0.004, animate: true, bands: 5, pane: "overlayPane" }, options);
    this._phase = 0;
  },

  onAdd(map) {
    this._map = map;
    this._canvas = L.DomUtil.create("canvas", "field-layer leaflet-zoom-hide");
    this._small = document.createElement("canvas");
    map.getPane(this.opts.pane).appendChild(this._canvas);
    map.on("moveend resize", this.refresh, this);
    this.refresh();
    this._loop();
  },

  onRemove(map) {
    cancelAnimationFrame(this._raf);
    map.off("moveend resize", this.refresh, this);
    this._canvas.remove();
  },

  setOptions(o) {
    Object.assign(this.opts, o);
    if (this._map) this.refresh();
  },

  /* Recalcula a interpolação (quando os dados ou a vista mudam). */
  refresh() {
    const map = this._map;
    const size = map.getSize();
    const cell = this.opts.cell;
    const w = Math.ceil(size.x / cell);
    const h = Math.ceil(size.y / cell);
    L.DomUtil.setPosition(this._canvas, map.containerPointToLayerPoint([0, 0]));
    this._canvas.width = size.x;
    this._canvas.height = size.y;
    this._small.width = w;
    this._small.height = h;

    // Suavização convertida de graus para pixels no zoom atual.
    const c0 = map.getCenter();
    const s2 = map.latLngToContainerPoint([c0.lat, c0.lng + this.opts.smoothDeg]).distanceTo(map.latLngToContainerPoint(c0)) ** 2;

    // Quilômetros convertidos para pixels no zoom atual (1° de latitude ≈ 111 km).
    // map.project não arredonda (latLngToContainerPoint arredonda e daria 0 com o mapa afastado).
    // Na projeção do mapa (Mercator), 1 km ocupa mais pixels longe do equador: 1 / cos(latitude).
    const z = map.getZoom();
    const pxKmEquador = map.project([1, 0], z).distanceTo(map.project([0, 0], z)) / 111;
    const pxKm = (lat) => pxKmEquador / Math.max(0.1, Math.cos((lat * Math.PI) / 180));

    // Cada ponto tem um alcance: até "reach" pesa inteiro e, nos "fade" seguintes, o peso
    // cai suave até zero (sem degrau na borda). Estações alcançam poucos km; a grade
    // mundial alcança centenas, e assim o campo cobre o mundo e se mistura com as estações.
    // Os pontos ficam em grades de "baldes" (uma por alcance): cada célula só olha os
    // baldes vizinhos, senão milhares de estações travariam o mapa.
    const indices = new Map();
    this.opts.points().forEach((p) => {
      const rKm = p.reachKm ?? this.opts.reachKm, fKm = p.fadeKm ?? this.opts.fadeKm;
      const escala = pxKm(p.lat);
      const reach = rKm * escala, fadeLen = Math.max(1, fKm * escala), alcance = reach + fadeLen;
      const c = map.latLngToContainerPoint([p.lat, p.lng]);
      if (c.x < -alcance || c.y < -alcance || c.x > size.x + alcance || c.y > size.y + alcance) return;
      // Um índice por alcance e faixa de latitude (o alcance em pixels cresce perto dos polos).
      const chave = rKm + "/" + fKm + "/" + Math.round(Math.log2(escala / pxKmEquador));
      if (!indices.has(chave)) indices.set(chave, { balde: Math.max(alcance * 2, 32), baldes: new Map() });
      const ind = indices.get(chave);
      const k = Math.floor(c.x / ind.balde) + "," + Math.floor(c.y / ind.balde);
      if (!ind.baldes.has(k)) ind.baldes.set(k, []);
      ind.baldes.get(k).push({ x: c.x, y: c.y, v: p.value, w: p.weight || 1, reach, fadeLen });
    });
    const grupos = [...indices.values()];
    const vizinhos = (px, py) => {
      const lista = [];
      for (const { balde, baldes } of grupos) {
        const bx = Math.floor(px / balde), by = Math.floor(py / balde);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const b = baldes.get(bx + dx + "," + (by + dy));
          if (b) for (const p of b) lista.push(p);
        }
      }
      return lista;
    };

    const values = new Float32Array(w * h);
    const fade = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const py = (j + 0.5) * cell;
      for (let i = 0; i < w; i++) {
        const px = (i + 0.5) * cell;
        let num = 0, den = 0, cobre = 0;
        const pts = vizinhos(px, py);
        for (let k = 0; k < pts.length; k++) {
          const p = pts[k];
          const dx = px - p.x, dy = py - p.y;
          const d2 = dx * dx + dy * dy;
          const d = Math.sqrt(d2);
          const taper = d <= p.reach ? 1 : 1 - (d - p.reach) / p.fadeLen;
          if (taper <= 0) continue;
          if (taper > cobre) cobre = taper;
          const wt = (p.w * taper) / (d2 + s2 + 1e-6);
          num += wt * p.v;
          den += wt;
        }
        const idx = j * w + i;
        values[idx] = den ? num / den : 0;
        // Longe de todos os pontos, o campo some aos poucos (não inventa dado longe).
        fade[idx] = cobre;
      }
    }
    this._grid = { w, h, values, fade };
    this._paint();
  },

  /* Pinta o campo já interpolado (barato: roda a cada quadro da animação). */
  _paint() {
    if (!this._grid) return;
    const { w, h, values, fade } = this._grid;
    const sctx = this._small.getContext("2d");
    const img = sctx.createImageData(w, h);
    const { color, norm, bands, animate } = this.opts;
    const twoPi = Math.PI * 2;
    for (let idx = 0; idx < values.length; idx++) {
      const f = fade[idx];
      if (f <= 0) continue;
      const v = values[idx];
      const [r, g, b, a] = color(v);
      // Ondas: faixas que andam dos valores altos para os baixos.
      const wave = animate ? 0.8 + 0.2 * Math.sin(norm(v) * bands * twoPi + this._phase) : 1;
      const o = idx * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b;
      img.data[o + 3] = Math.round(255 * a * f * wave);
    }
    sctx.putImageData(img, 0, 0);
    const ctx = this._canvas.getContext("2d");
    ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this._small, 0, 0, w * this.opts.cell, h * this.opts.cell);
  },

  _loop() {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let last = 0;
    const tick = (ts) => {
      this._raf = requestAnimationFrame(tick);
      if (!this.opts.animate || reduce || ts - last < 50) return; // ~20 quadros/s
      last = ts;
      this._phase += 0.12;
      this._paint();
    };
    this._raf = requestAnimationFrame(tick);
  },
});
