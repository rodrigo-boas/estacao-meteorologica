"""GET /api/historico?id=<estação>&horas=24 -> leituras das últimas horas (máx. 168 h = 7 dias).

Também responde em /api/estacoes/<id>/historico (veja o vercel.json).
"""

import os
import sys
from datetime import timedelta

sys.path.insert(0, os.path.dirname(__file__))

from google.cloud.firestore_v1.base_query import FieldFilter  # noqa: E402

from _comum import BaseHandler, ErroApi, agora, db, estacao_publica, id_valido, serializar  # noqa: E402


class handler(BaseHandler):
    def do_GET(self):
        self.executar(self.historico)

    def historico(self):
        p = self.parametros()
        estacao_id = p.get("id")
        if not id_valido(estacao_id):
            raise ErroApi(400, "Informe o id da estação")
        try:
            horas = int(p.get("horas", 24))
        except ValueError:
            raise ErroApi(400, "O parâmetro horas precisa ser um número inteiro")
        horas = max(1, min(horas, 168))

        ref = db().collection("estacoes").document(estacao_id)
        snap = ref.get()
        if not snap.exists:
            raise ErroApi(404, "Estação não encontrada")

        desde = agora() - timedelta(hours=horas)
        consulta = ref.collection("leituras").where(filter=FieldFilter("t", ">=", desde)).order_by("t").limit(5000)
        leituras = [serializar(doc.to_dict()) for doc in consulta.stream()]

        self.responder(
            200,
            {"estacao": estacao_publica(snap.id, snap.to_dict()), "horas": horas, "leituras": leituras},
            cache="public, s-maxage=10, stale-while-revalidate=10",  # TEMPORÁRIO (apresentação): o normal é s-maxage=120, stale-while-revalidate=600
        )
