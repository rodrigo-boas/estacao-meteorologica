"""GET /api/estacoes[?tipo=real|simulada] -> lista as estações com a última leitura de cada uma.
POST /api/estacoes -> cadastra uma estação e devolve o id e a chave (a chave só aparece uma vez).
Qualquer pessoa pode cadastrar: o mapa é público e coletivo.
"""

import os
import secrets
import sys

sys.path.insert(0, os.path.dirname(__file__))

from google.api_core.exceptions import AlreadyExists  # noqa: E402

from _comum import TIPOS_ESTACAO, BaseHandler, ErroApi, agora, db, estacao_publica, hash_chave, id_valido, nova_chave, numero  # noqa: E402


class handler(BaseHandler):
    def do_GET(self):
        self.executar(self.listar)

    def do_POST(self):
        self.executar(self.cadastrar)

    def listar(self):
        tipo = self.parametros().get("tipo")
        if tipo is not None and tipo not in TIPOS_ESTACAO:
            raise ErroApi(400, "O filtro tipo deve ser real ou simulada")
        estacoes = [estacao_publica(doc.id, doc.to_dict()) for doc in db().collection("estacoes").stream()]
        estacoes = [e for e in estacoes if e.get("ativa", True) and (tipo is None or e["tipo"] == tipo)]
        # Cache na CDN da Vercel: muitas visitas custam poucas leituras no Firestore.
        self.responder(200, {"estacoes": estacoes}, cache="public, s-maxage=10, stale-while-revalidate=10")  # TEMPORÁRIO (apresentação): o normal é s-maxage=60, stale-while-revalidate=300

    def cadastrar(self):
        corpo = self.ler_json()
        nome = str(corpo.get("nome") or "").strip()
        if not (3 <= len(nome) <= 60):
            raise ErroApi(400, "O nome precisa ter de 3 a 60 caracteres")
        local = str(corpo.get("local") or "").strip()[:80]
        lat = numero(corpo, "lat", -90, 90, obrigatorio=True)
        lng = numero(corpo, "lng", -180, 180, obrigatorio=True)
        alt = numero(corpo, "alt", -500, 9000)
        tipo = corpo.get("tipo", "real")
        if tipo not in TIPOS_ESTACAO:
            raise ErroApi(400, "O tipo deve ser real (sensores de verdade) ou simulada (ex.: Wokwi)")

        estacao_id = corpo.get("id")
        if estacao_id is None:
            estacao_id = "e-" + secrets.token_hex(4)
        elif not id_valido(estacao_id):
            raise ErroApi(400, "O id deve ter de 3 a 32 caracteres: letras minúsculas, números e hífen")

        chave = nova_chave()
        dados = {
            "nome": nome,
            "local": local,
            "lat": lat,
            "lng": lng,
            "tipo": tipo,
            "criadaEm": agora(),
            "ativa": True,
            "chaveHash": hash_chave(chave),
        }
        if alt is not None:
            dados["alt"] = alt
        try:
            db().collection("estacoes").document(estacao_id).create(dados)
        except AlreadyExists:
            raise ErroApi(409, "Já existe uma estação com esse id")

        self.responder(201, {
            "id": estacao_id,
            "chave": chave,
            "aviso": "Guarde a chave: ela não é mostrada de novo e é a única forma de enviar leituras desta estação.",
        })
