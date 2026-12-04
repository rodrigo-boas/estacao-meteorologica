"""Gera externas.json: estações de outras redes abertas (sem chave de acesso).

Roda no GitHub Actions a cada 15 minutos (.github/workflows/dados-externos.yml) e o arquivo
vai para a branch "dados". O site lê de raw.githubusercontent.com (web/js/api.js).
Antes era uma função da Vercel, mas baixar o data.json leva ~15 s e, com o cache vencido,
o primeiro visitante às vezes recebia erro 504.

Fontes:
- Sensor.Community (antiga Luftdaten): o mundo todo (~10 mil locais), média dos últimos 5 minutos,
  do arquivo público data.json que a rede publica para esse uso.
- openSenseMap: só o Brasil. A API deles não devolve o mundo todo com valores em tempo útil.

Sensores internos (indoor) ficam de fora. Formato compacto (são milhares de estações):
"colunas" diz a ordem dos campos de cada linha em "estacoes".

Uso: python scripts/gerar_externas.py saida.json
"""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen


def buscar_json(url, tempo_limite=60):
    pedido = Request(url, headers={"User-Agent": "estacao-meteorologica (projeto escolar)", "Accept": "application/json"})
    with urlopen(pedido, timeout=tempo_limite) as resposta:
        return json.loads(resposta.read())


COLUNAS = ["id", "rede", "nome", "lat", "lng", "t", "temp", "hum", "press", "pm25", "pm10"]

# Retângulo que cobre o Brasil (oeste, sul, leste, norte), usado no openSenseMap.
BBOX_BRASIL = (-74.0, -34.0, -34.0, 6.0)
# Leituras mais antigas que isso não entram (estação parada).
MAX_IDADE = timedelta(hours=3)

FAIXAS = {"temp": (-40, 60), "hum": (0, 100), "press": (300, 1100), "pm25": (0, 1000), "pm10": (0, 1000)}


def numero(valor, campo):
    try:
        v = float(valor)
    except (TypeError, ValueError):
        return None
    a, b = FAIXAS[campo]
    return round(v, 1) if a <= v <= b else None


def sensor_community():
    url = "https://data.sensor.community/static/v2/data.json"
    try:
        dados = buscar_json(url)
    except Exception:  # o servidor deles às vezes falha uma vez: tenta de novo
        dados = buscar_json(url)
    locais = {}
    for item in dados:
        loc = item.get("location") or {}
        if str(loc.get("indoor")) == "1":
            continue
        try:
            lat, lng = float(loc["latitude"]), float(loc["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        t = datetime.strptime(item["timestamp"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        e = locais.setdefault(loc["id"], {"id": f"sc-{loc['id']}", "rede": "Sensor.Community", "nome": None,
                                          "lat": lat, "lng": lng, "ultima": {"t": t}})
        u = e["ultima"]
        u["t"] = max(u["t"], t)
        for v in item.get("sensordatavalues", []):
            tipo, valor = v.get("value_type"), v.get("value")
            if tipo == "temperature":
                u["temp"] = numero(valor, "temp")
            elif tipo == "humidity":
                u["hum"] = numero(valor, "hum")
            elif tipo == "pressure":  # em Pa
                try:
                    u["press"] = numero(float(valor) / 100, "press")
                except (TypeError, ValueError):
                    pass
            elif tipo == "P2":
                u["pm25"] = numero(valor, "pm25")
            elif tipo == "P1":
                u["pm10"] = numero(valor, "pm10")
    return list(locais.values())


def campo_opensensemap(sensor):
    titulo = (sensor.get("title") or "").lower()
    unidade = sensor.get("unit") or ""
    if "pm2.5" in titulo or "pm2,5" in titulo:
        return "pm25"
    if "pm10" in titulo:
        return "pm10"
    if unidade == "°C" and ("temp" in titulo):
        return "temp"
    if unidade == "%" and ("feucht" in titulo or "humid" in titulo or "umid" in titulo):
        return "hum"
    if unidade == "hPa" and "sea level" not in titulo and "meeresh" not in titulo:
        return "press"
    return None


def opensensemap():
    bbox = ",".join(str(x) for x in BBOX_BRASIL)
    caixas = buscar_json(f"https://api.opensensemap.org/boxes?bbox={bbox}&full=true")
    estacoes = []
    for caixa in caixas:
        if caixa.get("exposure") == "indoor":
            continue
        try:
            lng, lat = caixa["currentLocation"]["coordinates"][:2]
        except (KeyError, TypeError, ValueError):
            continue
        ultima, quando = {}, None
        for sensor in caixa.get("sensors") or []:
            campo = campo_opensensemap(sensor)
            medida = sensor.get("lastMeasurement")
            if not campo or not isinstance(medida, dict) or campo in ultima:
                continue
            valor = numero(medida.get("value"), campo)
            if valor is None:
                continue
            ultima[campo] = valor
            t = datetime.fromisoformat(medida["createdAt"].replace("Z", "+00:00"))
            quando = max(quando, t) if quando else t
        if not quando:
            continue
        ultima["t"] = quando
        estacoes.append({"id": f"osm-{caixa['_id']}", "rede": "openSenseMap", "nome": (caixa.get("name") or "")[:60] or None,
                         "lat": lat, "lng": lng, "ultima": ultima})
    return estacoes


def sem_duplicadas(estacoes):
    """Muitos sensores mandam dados para as duas redes: o mesmo aparelho viraria duas
    estações no mesmo lugar (e pesaria em dobro no mapa). Junta os que estão a ~100 m um
    do outro, um de cada rede: fica o do openSenseMap (tem nome), completado com o que
    só o Sensor.Community tiver."""
    celula = lambda e: (round(e["lat"] * 1000), round(e["lng"] * 1000))
    sc = {}
    for e in estacoes:
        if e["rede"] == "Sensor.Community":
            sc.setdefault(celula(e), []).append(e)
    juntadas = set()
    for e in estacoes:
        if e["rede"] != "openSenseMap":
            continue
        cy, cx = celula(e)
        candidatos = [o for dy in (-1, 0, 1) for dx in (-1, 0, 1) for o in sc.get((cy + dy, cx + dx), [])
                      if id(o) not in juntadas]
        if not candidatos:
            continue
        # Dois aparelhos podem estar no mesmo lugar: o par é o de leitura mais parecida.
        def diferenca(o):
            a, b = e["ultima"].get("temp"), o["ultima"].get("temp")
            return abs(a - b) if a is not None and b is not None else 99
        par = min(candidatos, key=diferenca)
        juntadas.add(id(par))
        for campo, valor in par["ultima"].items():
            if e["ultima"].get(campo) is None:
                e["ultima"][campo] = valor
    print(f"{len(juntadas)} estações duplicadas entre as duas redes foram juntadas")
    return [e for e in estacoes if id(e) not in juntadas]


def main(destino):
    limite = datetime.now(timezone.utc) - MAX_IDADE
    estacoes, falhas = [], []
    with ThreadPoolExecutor(2) as pool:
        tarefas = {"Sensor.Community": pool.submit(sensor_community), "openSenseMap": pool.submit(opensensemap)}
        for rede, tarefa in tarefas.items():
            try:
                estacoes += tarefa.result()
            except Exception as e:  # uma rede fora do ar não derruba a outra
                print(f"{rede} falhou:", repr(e))
                falhas.append(rede)
    if len(falhas) == 2:
        sys.exit("As duas redes falharam: mantém o arquivo anterior")

    saida = []
    for e in sem_duplicadas(estacoes):
        u = e["ultima"]
        if not any(u.get(c) is not None for c in FAIXAS) or u["t"] < limite:
            continue
        saida.append([e["id"], e["rede"], e["nome"], round(e["lat"], 4), round(e["lng"], 4), int(u["t"].timestamp()),
                      u.get("temp"), u.get("hum"), u.get("press"), u.get("pm25"), u.get("pm10")])

    dados = {
        "geradoEm": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "colunas": COLUNAS, "estacoes": saida, "total": len(saida), "falhas": falhas,
    }
    with open(destino, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(saida)} estações salvas em {destino}" + (f" (falhou: {', '.join(falhas)})" if falhas else ""))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "externas.json")
