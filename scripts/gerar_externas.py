"""Gera externas.json (estações de outras redes abertas) para a branch "dados".

Roda no GitHub Actions (.github/workflows/dados-externos.yml). A lógica fica em
api/_externas.py, a mesma da rota /api/externas da Vercel.

Uso: python scripts/gerar_externas.py saida.json
"""

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))

from _externas import gerar  # noqa: E402


def main(destino):
    try:
        dados = gerar()
    except RuntimeError as e:
        sys.exit(f"{e}: mantém o arquivo anterior")
    with open(destino, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
    falhas = dados["falhas"]
    print(f"{dados['total']} estações salvas em {destino}" + (f" (falhou: {', '.join(falhas)})" if falhas else ""))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "externas.json")
