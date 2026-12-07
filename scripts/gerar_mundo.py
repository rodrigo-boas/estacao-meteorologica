"""Gera a grade mundial do mapa de calor (web/js lê de raw.githubusercontent.com, branch "dados").

Roda no GitHub Actions a cada 6 horas (.github/workflows/grade-mundial.yml).
Não é medição: são os valores dos modelos de previsão do Open-Meteo, hora a hora, das
últimas 25 horas até 18 horas à frente (o site escolhe a hora atual e mostra as 24 anteriores
na linha do tempo; as horas à frente cobrem o intervalo até a próxima execução, que o
GitHub costuma atrasar: o agendamento de 6 h já levou 13 h para rodar).
Pedir 2 dias de horas custa o mesmo que pedir só a hora atual: o Open-Meteo conta por ponto.
- Clima (temperatura e umidade): um ponto a cada 6° (1.740 pontos, oceanos inclusive).
- CO2 (modelo atmosférico CAMS): um ponto a cada 12° (450 pontos), porque varia pouco.

Limites do Open-Meteo gratuito (cada ponto conta como uma chamada): 600 por minuto,
5 mil por hora e 10 mil por dia. Por isso o script vai devagar (no máximo 500 por minuto)
e roda só 4 vezes por dia (~8.800 chamadas). Não aumente a grade sem refazer essa conta.

Uso: python scripts/gerar_mundo.py saida.json
"""

import json
import sys
import time
from datetime import datetime, timezone
from urllib.error import HTTPError
from urllib.request import Request, urlopen

PASSO_CLIMA = 6
PASSO_AR = 12
LAT_MAX = 84        # o mapa (Mercator) não mostra além disso
LOTE = 100          # pontos por pedido (a URL não pode ficar enorme)
POR_MINUTO = 500    # abaixo do limite de 600 por minuto

_janela = [time.monotonic(), 0]  # início do minuto atual e chamadas feitas nele


def grade(passo):
    return [(lat, lng) for lat in range(-LAT_MAX, LAT_MAX + 1, passo) for lng in range(-180, 180, passo)]


def respeitar_limite(n):
    inicio, feitas = _janela
    if feitas + n > POR_MINUTO:
        espera = 62 - (time.monotonic() - inicio)
        if espera > 0:
            time.sleep(espera)
        _janela[:] = [time.monotonic(), 0]
    _janela[1] += n


def buscar_lote(base, variaveis, pontos):
    lats = ",".join(str(p[0]) for p in pontos)
    lngs = ",".join(str(p[1]) for p in pontos)
    url = (f"{base}?latitude={lats}&longitude={lngs}&hourly={variaveis}"
           "&past_days=1&forecast_days=2&timezone=GMT&timeformat=unixtime")
    for tentativa in range(4):
        respeitar_limite(len(pontos))
        try:
            pedido = Request(url, headers={"User-Agent": "estacao-meteorologica (projeto escolar)"})
            with urlopen(pedido, timeout=60) as r:
                dados = json.loads(r.read())
            return [d.get("hourly", {}) for d in (dados if isinstance(dados, list) else [dados])]
        except HTTPError as e:
            if e.code != 429 or tentativa == 3:
                raise
            print("Limite por minuto do Open-Meteo: esperando 65 s")
            time.sleep(65)
            _janela[:] = [time.monotonic(), 0]


def buscar_grade(base, variaveis, pontos):
    saida = []
    for i in range(0, len(pontos), LOTE):
        saida += buscar_lote(base, variaveis, pontos[i:i + LOTE])
        print(f"  {min(i + LOTE, len(pontos))}/{len(pontos)}")
    return saida


def arredondar(v, casas=1):
    return None if v is None else round(v, casas)


def por_hora(series, horas, campo, casas):
    """[[valor de cada ponto] para cada hora], alinhado pela lista de horas."""
    indices = [{t: i for i, t in enumerate(h.get("time", []))} for h in series]
    return [[arredondar(h[campo][ind[t]], casas) if t in ind else None for h, ind in zip(series, indices)]
            for t in horas]


def main(destino):
    pontos_clima, pontos_ar = grade(PASSO_CLIMA), grade(PASSO_AR)
    print("Clima:")
    clima = buscar_grade("https://api.open-meteo.com/v1/forecast", "temperature_2m,relative_humidity_2m", pontos_clima)
    print("CO2:")
    ar = buscar_grade("https://air-quality-api.open-meteo.com/v1/air-quality", "carbon_dioxide", pontos_ar)

    agora = int(time.time())
    horas = [t for t in clima[0]["time"] if agora - 25 * 3600 <= t <= agora + 18 * 3600]
    dados = {
        "fonte": "Open-Meteo (modelos de previsão; não é medição)",
        "atribuicao": "Dados: Open-Meteo.com (CC BY 4.0)",
        "geradoEm": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "passoClima": PASSO_CLIMA,
        "passoAr": PASSO_AR,
        "horas": [t * 1000 for t in horas],
        # pontos: [lat, lng]; temp, hum e co2: uma lista por hora, com um valor por ponto
        "clima": {
            "pontos": [list(p) for p in pontos_clima],
            "temp": por_hora(clima, horas, "temperature_2m", 1),
            "hum": por_hora(clima, horas, "relative_humidity_2m", 0),
        },
        "ar": {
            "pontos": [list(p) for p in pontos_ar],
            "co2": por_hora(ar, horas, "carbon_dioxide", 0),
        },
    }
    atual = min(range(len(horas)), key=lambda i: abs(horas[i] - agora))
    vazios = sum(v is None for v in dados["clima"]["temp"][atual])
    if vazios > len(pontos_clima) // 10:
        sys.exit(f"Pontos demais sem dado ({vazios}): não publica uma grade quebrada")
    with open(destino, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Grade salva em {destino}: {len(horas)} horas, {len(pontos_clima)} pontos de clima, {len(pontos_ar)} de CO2")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "mundo.json")
