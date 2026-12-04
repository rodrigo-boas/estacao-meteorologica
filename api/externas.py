"""GET /api/externas -> estações de outras redes abertas (Sensor.Community e openSenseMap).

Mesmo formato do externas.json da branch "dados" (veja api/_externas.py). Gerar leva ~15 s,
então a CDN da Vercel guarda a resposta: por 10 min ela vale como nova e, depois, ainda é
entregue na hora enquanto a Vercel refaz em segundo plano (stale-while-revalidate).
Não usa o Firestore.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from _comum import BaseHandler, ErroApi  # noqa: E402
from _externas import gerar  # noqa: E402


class handler(BaseHandler):
    def do_GET(self):
        self.executar(self.listar)

    def listar(self):
        try:
            dados = gerar()
        except RuntimeError as e:
            raise ErroApi(502, str(e))
        self.responder(200, dados, cache="public, s-maxage=600, stale-while-revalidate=86400")
