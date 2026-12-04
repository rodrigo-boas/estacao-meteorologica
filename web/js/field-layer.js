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
 *   points():  [{ lat, lng, value, weight?, reachKm?, fadeKm?, base? }]
 *              base: ponto do modelo (fundo). Os outros (estações) corrigem o fundo perto deles.
 *   color(v):  [r, g, b, alpha 0..1]
 *   norm(v):   valor normalizado 0..1 (usado nas ondas)
 *   cell:      tamanho da célula em px (menor = mais detalhe, mais lento)
 *   reachKm:   alcance padrão: até esta distância o ponto pesa inteiro (cada ponto pode ter o seu)
 *   fadeKm:    depois dela, o peso e o campo somem aos poucos nesta distância (não inventa dado longe)
 *   smoothDeg: suavização (em graus); evita "alvos" em volta de cada ponto
 *   animate:   liga/desliga as ondas
 *   onda:      força das ondas (0,1 = a opacidade oscila entre 80% e 100%)
 *   margem:    fração da tela desenhada além de cada borda (o arrasto não mostra vazio)
 */
const FieldLayer = L.Layer.extend({
  initialize(options) {
    this.opts = Object.assign({ cell: 6, margem: 0.5, reachKm: 2.5, fadeKm: 2.5, smoothDeg: 0.004, animate: true, bands: 5, onda: 0.1, pane: "overlayPane" }, options);
    this._phase = 0;
  },

  onAdd(map) {
    this._map = map;
    this._canvas = L.DomUtil.create("canvas", "field-layer leaflet-zoom-hide");
    this._small = document.createElement("canvas");
    map.getPane(this.opts.pane).appendChild(this._canvas);
    map.on("moveend resize", this.refresh, this);
    map.on("move", this._aoMover, this);
    this.refresh();
    this._loop();
  },

  onRemove(map) {
    cancelAnimationFrame(this._raf);
    map.off("moveend resize", this.refresh, this);
    map.off("move", this._aoMover, this);
    this._canvas.remove();
  },

  setOptions(o) {
    Object.assign(this.opts, o);
    if (this._map) this.refresh();
  },

  /* Ao arrastar: o canvas tem meia tela de margem em cada lado e anda junto com o mapa.
     Se o arrasto chegar perto do fim da margem, recalcula sem esperar o mapa parar. */
  _aoMover() {
    if (this._pendente || !this._origem) return;
    const map = this._map, size = map.getSize();
    const desvio = map.containerPointToLayerPoint([0, 0]).subtract(this._origem);
    const folgaX = size.x * this.opts.margem * 0.6, folgaY = size.y * this.opts.margem * 0.6;
    if (Math.abs(desvio.x) < folgaX && Math.abs(desvio.y) < folgaY) return;
    this._pendente = requestAnimationFrame(() => { this._pendente = 0; this.refresh(); });
  },

  /* Recalcula a interpolação (quando os dados ou a vista mudam). */
  refresh() {
    const map = this._map;
    const tela = map.getSize();
    if (!tela.x || !tela.y) return; // mapa ainda sem tamanho (página carregando ou escondida)
    const cell = this.opts.cell;
    // Área desenhada = tela + margem em cada lado, para o arrasto não mostrar borda vazia.
    const mx = Math.round(tela.x * this.opts.margem), my = Math.round(tela.y * this.opts.margem);
    const size = L.point(tela.x + 2 * mx, tela.y + 2 * my);
    const w = Math.ceil(size.x / cell);
    const h = Math.ceil(size.y / cell);
    this._origem = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(this._canvas, this._origem.subtract([mx, my]));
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
    // A tela é dividida em blocos de 8×8 células. Cada ponto se registra nos blocos que o
    // alcance dele toca, e cada célula só percorre a lista do seu bloco: assim milhares de
    // estações e a grade mundial não travam o mapa.
    const bloco = cell * 8;
    const nbx = Math.ceil(size.x / bloco), nby = Math.ceil(size.y / bloco);
    const blocos = new Array(nbx * nby);
    const P = { x: [], y: [], v: [], w: [], reach: [], fade: [], alc2: [], base: [] };
    this.opts.points().forEach((p) => {
      const rKm = p.reachKm ?? this.opts.reachKm, fKm = p.fadeKm ?? this.opts.fadeKm;
      const escala = pxKm(p.lat);
      const reach = rKm * escala, fadeLen = Math.max(1, fKm * escala), alcance = reach + fadeLen;
      const c = map.latLngToContainerPoint([p.lat, p.lng]).add([mx, my]);
      if (c.x < -alcance || c.y < -alcance || c.x > size.x + alcance || c.y > size.y + alcance) return;
      const n = P.x.length;
      P.x.push(c.x); P.y.push(c.y); P.v.push(p.value); P.w.push(p.weight || 1);
      P.reach.push(reach); P.fade.push(fadeLen); P.alc2.push(alcance * alcance); P.base.push(p.base ? 1 : 0);
      const x0 = Math.max(0, Math.floor((c.x - alcance) / bloco)), x1 = Math.min(nbx - 1, Math.floor((c.x + alcance) / bloco));
      const y0 = Math.max(0, Math.floor((c.y - alcance) / bloco)), y1 = Math.min(nby - 1, Math.floor((c.y + alcance) / bloco));
      for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) {
        const k = by * nbx + bx;
        (blocos[k] || (blocos[k] = [])).push(n);
      }
    });
    const X = Float64Array.from(P.x), Y = Float64Array.from(P.y), V = Float64Array.from(P.v), W = Float64Array.from(P.w);
    const R = Float64Array.from(P.reach), F = Float64Array.from(P.fade), A2 = Float64Array.from(P.alc2), BASE = Uint8Array.from(P.base);

    // Fundo (pontos "base", a grade do modelo) num lugar: média ponderada pela distância.
    const fundoEm = (px, py, lista) => {
      let num = 0, den = 0, cobre = 0;
      for (let k = 0; k < lista.length; k++) {
        const n = lista[k];
        if (!BASE[n]) continue;
        const dx = px - X[n], dy = py - Y[n], d2 = dx * dx + dy * dy;
        if (d2 >= A2[n]) continue;
        const d = Math.sqrt(d2);
        const taper = d <= R[n] ? 1 : 1 - (d - R[n]) / F[n];
        if (taper > cobre) cobre = taper;
        const wt = (W[n] * taper) / (d2 + s2 + 1e-6);
        num += wt * V[n];
        den += wt;
      }
      return { v: den ? num / den : null, cobre };
    };
    // As estações não substituem o fundo: corrigem. Cada uma guarda a diferença entre o que
    // mediu e o fundo no lugar dela, e essa diferença some suave com a distância.
    const DIF = new Float64Array(X.length);
    const limitar = (v, max) => Math.min(max - 1, Math.max(0, v));
    for (let n = 0; n < X.length; n++) {
      if (BASE[n]) continue;
      const lista = blocos[limitar(Math.floor(Y[n] / bloco), nby) * nbx + limitar(Math.floor(X[n] / bloco), nbx)] || [];
      const f = fundoEm(X[n], Y[n], lista).v;
      DIF[n] = f === null ? NaN : V[n] - f;
    }

    const values = new Float32Array(w * h);
    const fade = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const py = (j + 0.5) * cell;
      const linhaBloco = Math.floor(py / bloco) * nbx;
      for (let i = 0; i < w; i++) {
        const px = (i + 0.5) * cell;
        const lista = blocos[linhaBloco + Math.floor(px / bloco)];
        if (!lista) continue;
        let bNum = 0, bDen = 0, bCobre = 0, eDif = 0, eVal = 0, eDen = 0, eForca = 0;
        for (let k = 0; k < lista.length; k++) {
          const n = lista[k];
          const dx = px - X[n], dy = py - Y[n];
          const d2 = dx * dx + dy * dy;
          if (d2 >= A2[n]) continue;
          const d = Math.sqrt(d2);
          const taper = d <= R[n] ? 1 : 1 - (d - R[n]) / F[n];
          if (BASE[n]) {
            if (taper > bCobre) bCobre = taper;
            const wt = (W[n] * taper) / (d2 + s2 + 1e-6);
            bNum += wt * V[n];
            bDen += wt;
          } else {
            const suave = taper * taper * (3 - 2 * taper); // some sem degrau na borda
            if (suave > eForca) eForca = suave;
            const wt = (W[n] * suave) / (d2 + s2 + 1e-6);
            eVal += wt * V[n];
            if (DIF[n] === DIF[n]) eDif += wt * DIF[n];
            eDen += wt;
          }
        }
        const idx = j * w + i;
        if (bDen) {
          values[idx] = bNum / bDen + (eDen ? eForca * (eDif / eDen) : 0);
          fade[idx] = Math.max(bCobre, eForca);
        } else {
          // Sem fundo (ex.: filtro "Só reais"): só as estações, sumindo longe delas.
          values[idx] = eDen ? eVal / eDen : 0;
          fade[idx] = eForca;
        }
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
    const { color, norm, bands, animate, onda } = this.opts;
    const twoPi = Math.PI * 2;
    for (let idx = 0; idx < values.length; idx++) {
      const f = fade[idx];
      if (f <= 0) continue;
      const v = values[idx];
      const [r, g, b, a] = color(v);
      // Ondas: faixas que andam dos valores altos para os baixos.
      const wave = animate ? 1 - onda + onda * Math.sin(norm(v) * bands * twoPi + this._phase) : 1;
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
