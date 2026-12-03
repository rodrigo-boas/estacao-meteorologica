/*
 * Acesso à API pública (pasta api/ do repositório, publicada na Vercel).
 * No site publicado a API está no mesmo endereço. Abrindo localmente
 * (python -m http.server), o painel usa a API publicada.
 */

const API_PUBLICA = "https://estacao-meteorologica-five.vercel.app";
const API_BASE = ["localhost", "127.0.0.1", ""].includes(location.hostname) ? API_PUBLICA : "";

const comData = (leitura) => (leitura ? { ...leitura, t: new Date(leitura.t) } : null);
const normalizarEstacao = (e) => ({ ...e, tipo: e.tipo || "real", ultima: comData(e.ultima) });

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
  _estacoes: null,
  _quando: 0,

  // Lista de estações, guardada por 60 s para não repetir a busca a cada troca de tela.
  async estacoes(forcar = false) {
    if (!forcar && this._estacoes && Date.now() - this._quando < 60000) return this._estacoes;
    const corpo = await pedirJson("/api/estacoes");
    this._estacoes = corpo.estacoes.map(normalizarEstacao);
    this._quando = Date.now();
    return this._estacoes;
  },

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
    this._estacoes = null; // a próxima visita ao mapa busca a lista de novo
    return corpo;
  },
};
