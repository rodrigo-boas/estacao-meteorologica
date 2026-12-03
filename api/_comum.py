"""Código compartilhado pelas funções da API (Vercel + Firestore).

Arquivos que começam com "_" não viram rota na Vercel; este só é importado pelas outras.
A conta de serviço do Firebase vem da variável de ambiente FIREBASE_SERVICE_ACCOUNT
(o conteúdo do JSON da chave privada). Ela nunca fica no repositório.
"""

import hashlib
import hmac
import json
import os
import re
import secrets
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

import firebase_admin
from firebase_admin import credentials, firestore

# Intervalo mínimo entre duas leituras da mesma estação (protege a cota gratuita).
INTERVALO_MINIMO_S = 10

# Faixas aceitas para cada campo da leitura: (mínimo, máximo, tipo).
CAMPOS_LEITURA = {
    "temp": (-40, 85, float),   # média das temperaturas (°C)
    "tAht": (-40, 85, float),
    "tBmp": (-40, 85, float),
    "tDs": (-55, 125, float),
    "hum": (0, 100, float),     # umidade relativa (%)
    "press": (300, 1100, float),  # pressão (hPa)
    "aqi": (1, 5, int),         # índice de qualidade do ar do ENS160
    "eco2": (400, 65000, int),  # ppm
    "tvoc": (0, 65000, int),    # ppb
    "ensValidade": (0, 3, int),
    "batV": (0, 5, float),      # tensão da bateria (V)
    "rssi": (-127, 0, int),     # sinal Wi-Fi (dBm)
    "ciclo": (0, 10**9, int),
}
CAMPOS_PRINCIPAIS = ("temp", "hum", "press", "eco2")

# Toda estação diz se mede de verdade ("real") ou se é uma simulação ("simulada", ex.: Wokwi).
# O mapa mostra essa diferença e permite filtrar.
TIPOS_ESTACAO = ("real", "simulada")

_db = None


class ErroApi(Exception):
    def __init__(self, status, mensagem):
        super().__init__(mensagem)
        self.status = status
        self.mensagem = mensagem


def db():
    global _db
    if _db is None:
        conteudo = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
        if not conteudo:
            raise ErroApi(500, "Servidor sem a variável FIREBASE_SERVICE_ACCOUNT")
        if not firebase_admin._apps:
            firebase_admin.initialize_app(credentials.Certificate(json.loads(conteudo)))
        _db = firestore.client()
    return _db


def agora():
    return datetime.now(timezone.utc)


def hash_chave(chave):
    return hashlib.sha256(chave.encode()).hexdigest()


def nova_chave():
    return secrets.token_urlsafe(24)


def chave_confere(chave, hash_salvo):
    return bool(chave) and hmac.compare_digest(hash_chave(chave), hash_salvo or "")


def id_valido(valor):
    return isinstance(valor, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{2,31}", valor) is not None


def serializar(valor):
    """Converte datas do Firestore em texto ISO 8601 (UTC), recursivamente."""
    if isinstance(valor, datetime):
        return valor.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(valor, dict):
        return {k: serializar(v) for k, v in valor.items()}
    if isinstance(valor, list):
        return [serializar(v) for v in valor]
    return valor


def numero(corpo, campo, minimo, maximo, tipo=float, obrigatorio=False):
    valor = corpo.get(campo)
    if valor is None:
        if obrigatorio:
            raise ErroApi(400, f"Campo obrigatório: {campo}")
        return None
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        raise ErroApi(400, f"O campo {campo} precisa ser um número")
    if not (minimo <= valor <= maximo):
        raise ErroApi(400, f"O campo {campo} está fora da faixa aceita ({minimo} a {maximo})")
    return round(valor) if tipo is int else float(valor)


def validar_leitura(corpo):
    leitura = {}
    for campo, (minimo, maximo, tipo) in CAMPOS_LEITURA.items():
        valor = numero(corpo, campo, minimo, maximo, tipo)
        if valor is not None:
            leitura[campo] = valor
    if not any(c in leitura for c in CAMPOS_PRINCIPAIS):
        raise ErroApi(400, "A leitura precisa ter pelo menos um destes campos: " + ", ".join(CAMPOS_PRINCIPAIS))
    t = corpo.get("t")
    if isinstance(t, str) and 0 < len(t) <= 40:
        leitura["tDispositivo"] = t  # horário informado pela estação (o oficial é o do servidor)
    return leitura


def estacao_publica(doc_id, dados):
    """Dados da estação que podem aparecer na API (sem o hash da chave)."""
    publico = {k: v for k, v in dados.items() if k != "chaveHash"}
    publico["id"] = doc_id
    publico.setdefault("tipo", "real")
    return serializar(publico)


def buscar_json(url, tempo_limite=20):
    """Busca um JSON de outro serviço (Open-Meteo, Sensor.Community, openSenseMap)."""
    pedido = Request(url, headers={"User-Agent": "estacao-meteorologica (projeto escolar)", "Accept": "application/json"})
    with urlopen(pedido, timeout=tempo_limite) as resposta:
        return json.loads(resposta.read())


class BaseHandler(BaseHTTPRequestHandler):
    """Base das rotas: JSON, CORS liberado e tratamento de erros."""

    def responder(self, status, corpo=None, cache="no-store"):
        dados = b"" if corpo is None else json.dumps(corpo, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        if dados:
            self.wfile.write(dados)

    def ler_json(self, limite=4096):
        tamanho = int(self.headers.get("Content-Length") or 0)
        if tamanho <= 0:
            raise ErroApi(400, "Envie um JSON no corpo da requisição")
        if tamanho > limite:
            raise ErroApi(413, "Corpo grande demais")
        try:
            corpo = json.loads(self.rfile.read(tamanho))
        except (ValueError, UnicodeDecodeError):
            raise ErroApi(400, "JSON inválido")
        if not isinstance(corpo, dict):
            raise ErroApi(400, "O JSON precisa ser um objeto")
        return corpo

    def parametros(self):
        return {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}

    def chave_enviada(self, corpo):
        auth = self.headers.get("Authorization") or ""
        if auth.startswith("Bearer "):
            return auth[7:].strip()
        return corpo.get("chave") if isinstance(corpo.get("chave"), str) else None

    def executar(self, funcao):
        try:
            funcao()
        except ErroApi as e:
            self.responder(e.status, {"erro": e.mensagem})
        except Exception as e:  # erro inesperado: registra no log da Vercel e não expõe detalhes
            print("Erro interno:", repr(e))
            self.responder(500, {"erro": "Erro interno do servidor"})

    def do_OPTIONS(self):
        self.responder(204)

    def log_message(self, *args):
        pass
