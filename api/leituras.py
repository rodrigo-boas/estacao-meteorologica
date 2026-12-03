"""POST /api/leituras -> recebe a leitura de uma estação.

Autenticação: cabeçalho "Authorization: Bearer <chave>" (ou o campo "chave" no JSON).
Corpo: o mesmo JSON que o firmware monta, com "id" e os campos medidos.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from _comum import INTERVALO_MINIMO_S, BaseHandler, ErroApi, agora, chave_confere, db, id_valido, serializar, validar_leitura  # noqa: E402


class handler(BaseHandler):
    def do_POST(self):
        self.executar(self.receber)

    def receber(self):
        corpo = self.ler_json()
        estacao_id = corpo.get("id")
        if not id_valido(estacao_id):
            raise ErroApi(400, "Informe o id da estação")

        ref = db().collection("estacoes").document(estacao_id)
        snap = ref.get()
        if not snap.exists:
            raise ErroApi(404, "Estação não encontrada")
        estacao = snap.to_dict()
        if not chave_confere(self.chave_enviada(corpo), estacao.get("chaveHash")):
            raise ErroApi(401, "Chave inválida")
        if not estacao.get("ativa", True):
            raise ErroApi(403, "Estação desativada")

        momento = agora()
        ultima = estacao.get("ultimaEm")
        if ultima and (momento - ultima).total_seconds() < INTERVALO_MINIMO_S:
            raise ErroApi(429, f"Espere pelo menos {INTERVALO_MINIMO_S} s entre duas leituras")

        leitura = validar_leitura(corpo)
        leitura["t"] = momento

        lote = db().batch()
        lote.set(ref.collection("leituras").document(), leitura)
        lote.update(ref, {"ultima": leitura, "ultimaEm": momento})
        lote.commit()

        self.responder(201, {"ok": True, "t": serializar(momento)})
