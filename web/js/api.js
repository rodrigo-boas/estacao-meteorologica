/*
 * Acesso à API pública (pasta api/ do repositório, publicada na Vercel).
 * No site publicado a API está no mesmo endereço. Abrindo localmente
 * (python -m http.server), o painel usa a API publicada.
 */

const API_PUBLICA = "https://estacao-meteorologica-five.vercel.app";
// Arquivos gerados pelo GitHub Actions na branch "dados" (scripts/gerar_mundo.py e gerar_externas.py).
const DADOS = "https://raw.githubusercontent.com/rodrigo-boas/estacao-meteorologica/dados";
const GRADE_MUNDIAL = `${DADOS}/mundo.json`;
const ESTACOES_EXTERNAS = `${DADOS}/externas.json`;

async function pedirArquivo(url) {
  const resposta = await fetch(url);
  if (!resposta.ok) throw new Error(`${url.split("/").pop()}: erro ${resposta.status}`);
  return resposta.json();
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
  estacoes: emCache(60000, async () => (await pedirJson("/api/estacoes")).estacoes.map(normalizarEstacao)),

  // Estações de outras redes abertas (Sensor.Community e openSenseMap), só leitura,
  // atualizadas a cada 15 min. Vêm em linhas compactas (são milhares); aqui viram objetos
  // como as nossas estações.
  externas: emCache(600000, async () => {
    const corpo = await pedirArquivo(ESTACOES_EXTERNAS);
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

  // Grade mundial do Open-Meteo (gerada a cada 6 h pelo GitHub Actions, branch "dados").
  // Cada ponto alcança centenas de km, para o mapa de calor cobrir o mundo todo.
  mundo: emCache(1800000, async () => {
    const corpo = await pedirArquivo(GRADE_MUNDIAL);
    return {
      geradoEm: new Date(corpo.geradoEm),
      pontos: [
        ...corpo.clima.map(([lat, lng, temp, hum]) => ({ lat, lng, temp, hum, reachKm: 500, fadeKm: 400 })),
        ...corpo.ar.map(([lat, lng, eco2]) => ({ lat, lng, eco2, reachKm: 1000, fadeKm: 800 })),
      ],
    };
  }),

  // Estimativa regional do Open-Meteo: { times: [Date], grid: [{ lat, lng, series: [{ temp, hum, eco2 }] }] }.
  estimativa: emCache(1800000, async () => {
    const corpo = await pedirJson("/api/estimativa");
    return {
      fonte: corpo.fonte,
      times: corpo.horas.map((t) => new Date(t)),
      grid: corpo.pontos.map((p) => ({ lat: p.lat, lng: p.lng, series: p.serie })),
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
