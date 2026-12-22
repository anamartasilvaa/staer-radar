"""
Cria espacos_aereos.json com os limites oficiais do espaço aéreo (openAIP).

    python gerar_espacos.py            # Portugal e Espanha (o alcance da antena)
    python gerar_espacos.py PT ES FR

Precisa da chave gratuita do openAIP (openaip_key.txt ou OPENAIP_KEY). Só é preciso correr
para atualizar os limites: o site lê o ficheiro e não a chave.
Dados: (c) openAIP, https://www.openaip.net, licença CC BY-NC 4.0 (uso não comercial, com atribuição).
"""
import json
import sys
import time

import requests

import config
import espaco_aereo

URL = "https://api.core.openaip.net/api/airspaces"
CAMPOS = ("_id", "name", "country", "type", "icaoClass", "lowerLimit", "upperLimit",
          "byNotam", "onDemand", "onRequest", "geometry")


def _arredondar(c):
    return [_arredondar(x) for x in c] if isinstance(c[0], list) else [round(c[0], 4), round(c[1], 4)]      # cerca de 11 m


def ler(pais):
    out, pagina = [], 1
    while pagina:
        r = requests.get(URL, params={"country": pais, "limit": 1000, "page": pagina}, timeout=60,
                         headers={"x-openaip-api-key": config.OPENAIP_KEY, "User-Agent": config.USER_AGENT})
        r.raise_for_status()
        d = r.json()
        out += d["items"]
        pagina = d.get("nextPage")
    return out


def main():
    if not config.OPENAIP_KEY:
        sys.exit("Falta a chave do openAIP (openaip_key.txt).")
    items = []
    for pais in sys.argv[1:] or ["PT", "ES"]:
        novos = ler(pais)
        print(pais, len(novos), "espaços")
        if not novos:
            sys.exit(f"O openAIP não devolveu nada para {pais}: o ficheiro antigo fica como está.")
        items += novos
    for x in items:
        x["geometry"]["coordinates"] = _arredondar(x["geometry"]["coordinates"])
    dados = {"fonte": "openAIP, https://www.openaip.net", "licenca": "CC BY-NC 4.0",
             "data": time.strftime("%Y-%m-%d"), "items": [{k: x.get(k) for k in CAMPOS} for x in items]}
    with open(espaco_aereo.FICHEIRO, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
    print(espaco_aereo.carregar(), "espaços guardados em", espaco_aereo.FICHEIRO)


if __name__ == "__main__":
    main()
