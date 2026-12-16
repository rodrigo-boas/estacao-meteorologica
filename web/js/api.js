/*
 * Acesso à API pública (pasta api/ do repositório, publicada na Vercel).
 * No site publicado a API está no mesmo endereço. Abrindo localmente
 * (python -m http.server), o painel usa a API publicada.
 */

const API_PUBLICA = "https://estacao-meteorologica-five.vercel.app";
// Arquivos gerados pelo GitHub Actions na branch "dados" (scripts/gerar_mundo.py e gerar_externas.py).
// O site busca pelo próprio domínio (/dados/..., repassado pela Vercel ao GitHub: veja o vercel.json),
// porque algumas redes, como a do curso, bloqueiam o raw.githubusercontent.com. Se falhar, tenta direto.
const DADOS_GITHUB = "https://raw.githubusercontent.com/rodrigo-boas/estacao-meteorologica/dados";

async function pedirArquivo(nome) {
  let ultimoErro;
  for (const base of [`${API_BASE}/dados`, DADOS_GITHUB]) {
    try {
      const resposta = await fetch(`${base}/${nome}`);
      if (resposta.ok) return await resposta.json();
      ultimoErro = new Error(`${nome}: erro ${resposta.status}`);
    } catch (e) {
      ultimoErro = e;
    }
  }
  throw ultimoErro;
}
const API_BASE = ["localhost", "127.0.0.1", ""].includes(location.hostname) ? API_PUBLICA : "";

const comData = (leitura) => (leitura ? { ...leitura, t: new Date(leitura.t) } : null);
const normalizarEstacao = (e) => ({ ...e, tipo: e.tipo || "real", ultima: comData(e.ultima) });

// Guarda uma busca por um tempo (a CDN também guarda; isto evita repetir ao trocar de tela).
function emCache(ms, buscar) {
  let valor = null, quando = 0;
  const f = async (forcar = false) => {
    if (!forcar && valor && Date.now() - quando < ms) return valor;
    valor = await buscar();
    quando = Date.now();
    return valor;
  };
  f.limpar = () => { valor = null; };
  return f;
}

async function pedirJson(caminho, opcoes) {
  const resposta = await fetch(API_BASE + caminho, opcoes);
  let corpo = null;
  try { corpo = await resposta.json(); } catch { /* resposta sem JSON */ }
  if (!resposta.ok) {
    const erro = new Error((corpo && corpo.erro) || `Erro ${resposta.status}`);
    erro.status = resposta.status;
    throw erro;
  }
  return corpo;
}

const Api = {
  // Estações cadastradas no nosso mapa.
  // TEMPORÁRIO (apresentação): o normal é 60000.
  estacoes: emCache(10000, async () => (await pedirJson("/api/estacoes")).estacoes.map(normalizarEstacao)),

  // Estações de outras redes abertas (Sensor.Community e openSenseMap), só leitura,
  // atualizadas a cada 15 min. Vêm em linhas compactas (são milhares); aqui viram objetos
  // como as nossas estações.
  // Primeiro a rota /api/externas (a Vercel atualiza a cada 10 min enquanto houver visitas);
  // se ela falhar ou demorar, o arquivo que o GitHub Actions grava na branch "dados".
  externas: emCache(600000, async () => {
    let corpo;
    try {
      const resposta = await fetch(`${API_BASE}/api/externas`, { signal: AbortSignal.timeout(12000) });
      if (!resposta.ok) throw new Error(`erro ${resposta.status}`);
      corpo = await resposta.json();
    } catch (e) {
      console.warn("Externas pela API:", e.message, "(usando o arquivo da branch dados)");
      corpo = await pedirArquivo("externas.json");
    }
    return corpo.estacoes.map((linha) => {
      const e = Object.fromEntries(corpo.colunas.map((c, i) => [c, linha[i]]));
      const num = e.id.split("-").slice(1).join("-");
      const ultima = { t: new Date(e.t * 1000) };
      for (const c of ["temp", "hum", "press", "pm25", "pm10"]) if (e[c] !== null) ultima[c] = e[c];
      return {
        id: e.id, rede: e.rede, tipo: "externa", lat: e.lat, lng: e.lng, ultima,
        nome: e.nome || `${e.rede} #${num}`,
        link: e.rede === "openSenseMap" ? `https://opensensemap.org/explore/${num}`
          : `https://maps.sensor.community/#14/${e.lat}/${e.lng}`,
      };
    });
  }),

  // Grade mundial do Open-Meteo (gerada a cada 6 h pelo GitHub Actions), hora a hora.
  // Devolve as 25 horas até a hora atual: { times: [Date], grid: [{ lat, lng, reachKm, fadeKm, series }] }.
  // Cada ponto alcança centenas de km, para o mapa de calor cobrir o mundo todo.
  mundo: emCache(1800000, async () => {
    const corpo = await pedirArquivo("mundo.json");
    const agora = Date.now();
    let fim = corpo.horas.findLastIndex((t) => t <= agora);
    if (fim < 0) fim = 0;
    const ini = Math.max(0, fim - 24);
    const idx = Array.from({ length: fim - ini + 1 }, (_, k) => ini + k);
    const { clima, ar } = corpo;
    return {
      geradoEm: new Date(corpo.geradoEm),
      times: idx.map((h) => new Date(corpo.horas[h])),
      grid: [
        ...clima.pontos.map(([lat, lng], i) => ({
          lat, lng, reachKm: 500, fadeKm: 400,
          series: idx.map((h) => ({ temp: clima.temp[h][i], hum: clima.hum[h][i] })),
        })),
        ...ar.pontos.map(([lat, lng], i) => ({
          lat, lng, reachKm: 1000, fadeKm: 800,
          series: idx.map((h) => ({ eco2: ar.co2[h][i] })),
        })),
      ],
    };
  }),

  async historico(id, horas = 24) {
    const corpo = await pedirJson(`/api/historico?id=${encodeURIComponent(id)}&horas=${horas}`);
    return { estacao: normalizarEstacao(corpo.estacao), leituras: corpo.leituras.map(comData) };
  },

  async cadastrar(dados) {
    const corpo = await pedirJson("/api/estacoes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dados),
    });
    this.estacoes.limpar(); // a próxima visita ao mapa busca a lista de novo
    return corpo;
  },
};

/*
 * Busca de lugares para o cadastro (autocompletar "Bairro e cidade" e o nome do ponto marcado).
 * Usa o Photon (photon.komoot.io), feito sobre o OpenStreetMap: sem chave e com autocompletar.
 * Se falhar, devolve vazio e o campo continua funcionando como texto livre.
 */
const PHOTON = "https://photon.komoot.io";
const UFS = {
  Acre: "AC", Alagoas: "AL", "Amapá": "AP", Amazonas: "AM", Bahia: "BA", "Ceará": "CE", "Distrito Federal": "DF",
  "Espírito Santo": "ES", "Goiás": "GO", "Maranhão": "MA", "Mato Grosso": "MT", "Mato Grosso do Sul": "MS",
  "Minas Gerais": "MG", "Pará": "PA", "Paraíba": "PB", "Paraná": "PR", Pernambuco: "PE", "Piauí": "PI",
  "Rio de Janeiro": "RJ", "Rio Grande do Norte": "RN", "Rio Grande do Sul": "RS", "Rondônia": "RO", Roraima: "RR",
  "Santa Catarina": "SC", "São Paulo": "SP", Sergipe: "SE", Tocantins: "TO",
};
const TIPOS_BAIRRO = ["district", "locality", "suburb", "neighbourhood", "quarter"];
const TIPOS_CIDADE = ["city", "town", "village", "municipality"];

// Monta "Bairro, Cidade - UF" a partir de um resultado do Photon.
function lugarDoPhoton(f) {
  const p = f.properties || {};
  const eh = (tipos) => tipos.includes(p.type) || tipos.includes(p.osm_value);
  const bairro = eh(TIPOS_BAIRRO) ? p.name : p.district || p.locality;
  const cidade = p.city || (eh(TIPOS_CIDADE) ? p.name : null) || p.county;
  const partes = [bairro, cidade].filter((v, i, a) => v && a.indexOf(v) === i);
  const lugar = partes.join(", ") || p.name || "";
  const fim = p.countrycode === "BR" ? UFS[p.state] || p.state : [p.state, p.country].filter(Boolean).join(", ");
  const rotulo = [lugar, fim].filter(Boolean).join(" - ");
  // Rua ou ponto específico: mostra o nome dele como detalhe, mas o campo guarda só bairro e cidade.
  const detalhe = p.name && !partes.includes(p.name) && p.name !== p.state ? [p.name, p.street].filter(Boolean).join(", ") : "";
  const [lng, lat] = f.geometry.coordinates;
  return { rotulo, detalhe, lat, lng };
}

const Lugares = {
  async buscar(texto, perto) {
    const q = new URLSearchParams({ q: texto, limit: "8" });
    if (perto) { q.set("lat", perto.lat.toFixed(3)); q.set("lon", perto.lng.toFixed(3)); }
    try {
      const r = await fetch(`${PHOTON}/api/?${q}`);
      if (!r.ok) return [];
      const vistos = new Set();
      return (await r.json()).features.map(lugarDoPhoton)
        .filter((l) => l.rotulo && !vistos.has(l.rotulo + l.detalhe) && vistos.add(l.rotulo + l.detalhe))
        .slice(0, 6);
    } catch {
      return [];
    }
  },

  // Primeiro procura o bairro mais perto (até 3 km): no OSM muitos bairros são só um ponto, e a
  // busca comum devolveria o distrito. Se não houver bairro perto, usa o endereço do ponto.
  async reverso(lat, lng) {
    const base = `${PHOTON}/reverse?lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&limit=1`;
    const bairros = "&radius=3&osm_tag=place:suburb&osm_tag=place:neighbourhood&osm_tag=place:quarter";
    for (const url of [base + bairros, base]) {
      try {
        const r = await fetch(url);
        const f = r.ok ? (await r.json()).features[0] : null;
        if (f) return lugarDoPhoton(f);
      } catch {
        // tenta a próxima
      }
    }
    return null;
  },
};
