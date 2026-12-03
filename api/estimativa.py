"""GET /api/estimativa -> estimativa regional de Feira de Santana, vinda do Open-Meteo.

Não é medição: são valores de modelos de previsão (clima: modelos meteorológicos;
CO2: modelo atmosférico CAMS) num grade de 5 x 5 pontos em volta da cidade,
das últimas 24 horas até agora, hora a hora.

O Open-Meteo é gratuito e sem chave para uso não comercial (até 10 mil chamadas por dia;
cada ponto conta como uma chamada). A CDN guarda a resposta por 1 hora.
"""

import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(__file__))

from _comum import BaseHandler, buscar_json  # noqa: E402

CENTRO = (-12.2580, -38.9580)  # o mesmo centro do mapa (web/js/config.js)
LADO = 5                        # grade de 5 x 5 pontos (~3,3 km entre eles)
SPAN = 0.06                     # ± graus em volta do centro (~6,5 km)
HORAS = 24


def grade():
    passo = 2 * SPAN / (LADO - 1)
    return [(round(CENTRO[0] - SPAN + i * passo, 4), round(CENTRO[1] - SPAN + j * passo, 4))
            for i in range(LADO) for j in range(LADO)]


def url(base, variaveis, pontos):
    lats = ",".join(str(p[0]) for p in pontos)
    lngs = ",".join(str(p[1]) for p in pontos)
    return (f"{base}?latitude={lats}&longitude={lngs}&hourly={variaveis}"
            "&past_days=1&forecast_days=1&timezone=GMT&timeformat=unixtime")


class handler(BaseHandler):
    def do_GET(self):
        self.executar(self.estimativa)

    def estimativa(self):
        pontos = grade()
        with ThreadPoolExecutor(2) as pool:
            clima = pool.submit(buscar_json, url("https://api.open-meteo.com/v1/forecast",
                                                 "temperature_2m,relative_humidity_2m", pontos))
            ar = pool.submit(buscar_json, url("https://air-quality-api.open-meteo.com/v1/air-quality",
                                              "carbon_dioxide", pontos))
            clima, ar = clima.result(), ar.result()

        # Horas cheias das últimas 24 h até a hora atual (as duas fontes usam a mesma grade de horas).
        agora = int(time.time())
        horas = [t for t in clima[0]["hourly"]["time"] if t <= agora][-(HORAS + 1):]
        indice_ar = {t: i for i, t in enumerate(ar[0]["hourly"]["time"])}

        saida = []
        for k, (lat, lng) in enumerate(pontos):
            hc, ha = clima[k]["hourly"], ar[k]["hourly"]
            indice = {t: i for i, t in enumerate(hc["time"])}
            serie = []
            for t in horas:
                i, j = indice[t], indice_ar.get(t)
                serie.append({
                    "temp": hc["temperature_2m"][i],
                    "hum": hc["relative_humidity_2m"][i],
                    "eco2": ha["carbon_dioxide"][j] if j is not None else None,
                })
            saida.append({"lat": lat, "lng": lng, "serie": serie})

        self.responder(
            200,
            {
                "fonte": "Open-Meteo (modelos de previsão; não é medição)",
                "atribuicao": "Dados: Open-Meteo.com (CC BY 4.0)",
                "horas": [t * 1000 for t in horas],
                "pontos": saida,
            },
            cache="public, s-maxage=3600, stale-while-revalidate=7200",
        )
