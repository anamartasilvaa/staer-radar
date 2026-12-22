"""
Espaço aéreo oficial: em que CTR, TMA, FIR, zona restrita... está cada avião?

Os limites (contorno, chão e teto de cada espaço) vêm do openAIP e estão guardados em
espacos_aereos.json, criado por gerar_espacos.py. O site não depende da internet nem de
nenhuma chave para os usar. Licença dos dados: CC BY-NC 4.0, https://www.openaip.net

Um avião está dentro de um espaço se:
  1. a posição está dentro do contorno (algoritmo do raio: conta quantas vezes uma linha
     horizontal que parte do avião cruza o contorno; ímpar = dentro);
  2. a altitude está entre o limite inferior e o superior.

Sobre as altitudes: o Modo S transmite a altitude de pressão (1013,25 hPa), a mesma referência
dos níveis de voo (FL), por isso com limites em FL a comparação é direta. Com limites em pés
acima do mar (AMSL) há um erro de cerca de 27 pés por cada hPa de diferença do QNH para 1013.
Limites acima do solo (AGL) são tratados como AMSL, porque o site não tem o relevo: ficam
marcados com "aprox". Um avião sem altitude conhecida não é dado como dentro de nenhum espaço.
"""
import json
import logging
import math
import os

import config

log = logging.getLogger("espaco_aereo")
FICHEIRO = os.path.join(config.BASE_DIR, "espacos_aereos.json")

# códigos do openAIP -> (sigla, nome em português)
TIPOS = {
    0: ("Outro", "Outros"), 1: ("R", "Zona restrita"), 2: ("D", "Zona perigosa"), 3: ("P", "Zona proibida"),
    4: ("CTR", "Zona de controlo"), 5: ("TMZ", "Zona de transponder obrigatório"),
    6: ("RMZ", "Zona de rádio obrigatório"), 7: ("TMA", "Área de controlo terminal"),
    8: ("TRA", "Área temporariamente reservada"), 9: ("TSA", "Área temporariamente segregada"),
    10: ("FIR", "Região de informação de voo"), 11: ("UIR", "Região superior de informação de voo"),
    12: ("ADIZ", "Zona de identificação de defesa aérea"), 13: ("ATZ", "Zona de tráfego de aeródromo"),
    14: ("MATZ", "Zona de tráfego de aeródromo militar"), 15: ("AWY", "Aerovia"), 16: ("MTR", "Rota de treino militar"),
    17: ("Alerta", "Área de alerta"), 18: ("Aviso", "Área de aviso"), 19: ("Protegida", "Área protegida"),
    20: ("HTZ", "Zona de tráfego de helicópteros"), 21: ("Planadores", "Setor de planadores"),
    22: ("TRP", "Código de transponder"), 23: ("TIZ", "Zona de informação de tráfego"),
    24: ("TIA", "Área de informação de tráfego"), 25: ("MTA", "Área de treino militar"),
    26: ("CTA", "Área de controlo"), 27: ("ACC", "Setor de controlo de área"),
    28: ("Desporto", "Atividade aérea desportiva"), 29: ("LAO", "Restrição de sobrevoo a baixa altitude"),
    30: ("MRT", "Rota militar"), 31: ("TFR", "Rota de acesso a TSA/TRA"), 32: ("VFR", "Setor VFR"),
    33: ("FIS", "Setor de informação de voo"), 34: ("LTA", "Área de tráfego inferior"),
    35: ("UTA", "Área de tráfego superior"), 36: ("MCTR", "Zona de controlo militar"),
}
CLASSES = {0: "A", 1: "B", 2: "C", 3: "D", 4: "E", 5: "F", 6: "G"}
CONTROLADO = {4, 7, 26, 36}          # CTR, TMA, CTA e CTR militar


def _tipo(x):
    """O openAIP publica as TMA portuguesas com o tipo 0 (outro). Quando o nome diz TMA, conta como TMA;
    os outros espaços sem tipo mas com classe A a E (ex.: setores de aproximação) são espaço controlado."""
    cod, nome = x["type"], x["name"].upper().replace("-", " ").split()
    if cod == 0 and "TMA" in nome:
        cod = 7
    sigla, tipo = TIPOS.get(cod, TIPOS[0])
    classe = CLASSES.get(x.get("icaoClass"))
    controlado = cod in CONTROLADO or (cod == 0 and classe is not None and classe <= "E")
    if cod == 0 and controlado:
        sigla, tipo = "", "Outro espaço controlado"
    return cod, sigla, tipo, classe, controlado

_espacos = []
_por_id = {}
_grelha = {}          # (lon, lat) inteiros -> espaços que tocam nesse quadrado de 1 grau
_info = {"data": None, "fonte": "openAIP"}


def _limite(lim):
    """Limite do openAIP -> (pés, texto, é aproximado?). Unidade: 0 = m, 1 = ft, 6 = FL.
    Referência: 0 = solo, 1 = nível do mar, 2 = atmosfera padrão."""
    v, un, ref = lim["value"], lim["unit"], lim["referenceDatum"]
    if un == 6:
        return v * 100, f"FL{v:03d}", False
    pes = round(v / 0.3048) if un == 0 else v
    if ref == 0:
        return pes, ("solo" if v == 0 else f"{pes} ft acima do solo"), v != 0
    return pes, ("mar" if v == 0 else f"{pes} ft"), False


def _aneis(geo):
    """Lista de polígonos; cada polígono = [contorno, buraco, ...]; cada anel = [[lon, lat], ...]."""
    if geo["type"] == "Polygon":
        return [geo["coordinates"]]
    if geo["type"] == "MultiPolygon":
        return geo["coordinates"]
    raise ValueError("geometria " + geo["type"])


def carregar(caminho=None):
    """Lê o ficheiro dos limites. Se faltar, o site funciona à mesma, sem este filtro."""
    global _espacos
    try:
        with open(caminho or FICHEIRO, encoding="utf-8") as f:
            dados = json.load(f)
    except (OSError, ValueError) as e:
        log.warning("Sem limites do espaço aéreo (%s): corre gerar_espacos.py", e)
        dados = {"items": []}
    lista = []
    for x in dados["items"]:
        pol = _aneis(x["geometry"])
        chao, t_chao, ap1 = _limite(x["lowerLimit"])
        teto, t_teto, ap2 = _limite(x["upperLimit"])
        # chão na superfície: um avião na pista está dentro, mesmo com altitude de pressão negativa
        if chao == 0:
            chao = -10000
        xs = [p[0] for g in pol for p in g[0]]
        ys = [p[1] for g in pol for p in g[0]]
        cod, sigla, tipo, classe, controlado = _tipo(x)
        lista.append({
            "id": x["_id"], "nome": x["name"], "pais": x.get("country"), "cod": cod, "sigla": sigla,
            "tipo": tipo, "classe": classe, "controlado": controlado, "chao": chao, "teto": teto,
            "limites": f"{t_chao} a {t_teto}", "aprox": ap1 or ap2, "caixa": (min(xs), min(ys), max(xs), max(ys)),
            # só está mesmo ativo quando um NOTAM ou o horário o diz: o site não sabe
            "ocasional": bool(x.get("byNotam") or x.get("onDemand") or x.get("onRequest")),
            "pol": pol})
    lista.sort(key=lambda e: ((e["caixa"][2] - e["caixa"][0]) * (e["caixa"][3] - e["caixa"][1]), e["nome"]))
    _espacos = lista                 # do mais pequeno para o maior: o primeiro é o mais específico
    _por_id.clear()
    _por_id.update((e["id"], e) for e in lista)
    _grelha.clear()
    for e in lista:
        x0, y0, x1, y1 = (math.floor(v) for v in e["caixa"])
        for gx in range(x0, x1 + 1):
            for gy in range(y0, y1 + 1):
                _grelha.setdefault((gx, gy), []).append(e)
    _info["data"] = dados.get("data")
    return len(lista)


def _no_anel(lon, lat, anel):
    dentro = False
    x2, y2 = anel[-1][0], anel[-1][1]
    for p in anel:
        x1, y1 = p[0], p[1]
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            dentro = not dentro
        x2, y2 = x1, y1
    return dentro


def contem(e, lat, lon, alt, no_solo=False):
    """O ponto (e a altitude, em pés) está dentro do espaço?"""
    if lat is None or lon is None:
        return False
    x0, y0, x1, y1 = e["caixa"]
    if not (x0 <= lon <= x1 and y0 <= lat <= y1):
        return False
    if no_solo:
        alt = 0
        if e["chao"] > 0:
            return False
    if alt is None or not e["chao"] <= alt <= e["teto"]:
        return False
    return any(_no_anel(lon, lat, g[0]) and not any(_no_anel(lon, lat, b) for b in g[1:]) for g in e["pol"])


def _perto(a):
    """Espaços que vale a pena testar: só os do quadrado de 1 grau onde está o avião."""
    if a.get("lat") is None or a.get("lon") is None:
        return ()
    return _grelha.get((math.floor(a["lon"]), math.floor(a["lat"])), ())


def dentro(a):
    """Ids dos espaços onde está o avião, do mais específico para o maior."""
    return [e["id"] for e in _perto(a) if contem(e, a["lat"], a["lon"], a["alt"], a["on_ground"])]


def juntar(avioes):
    for a in avioes:
        a["espacos"] = dentro(a)
    return avioes


def filtro(valor):
    """Função que diz se um avião está no espaço pedido.
    valor = id de um espaço, "controlado" (CTR, TMA, CTA...) ou "tipo:4" (todos os de um tipo)."""
    if valor == "controlado":
        alvo = {e["id"] for e in _espacos if e["controlado"]}
    elif valor.startswith("tipo:"):
        alvo = {e["id"] for e in _espacos if str(e["cod"]) == valor[5:]}
    else:
        alvo = {valor} if valor in _por_id else set()     # espaço desconhecido: nenhum avião
    return lambda a: any(e["id"] in alvo and contem(e, a["lat"], a["lon"], a["alt"], a["on_ground"])
                         for e in _perto(a))


def lista():
    """Todos os espaços, com o contorno, para o site desenhar e pôr na lista."""
    campos = ("id", "nome", "pais", "cod", "sigla", "tipo", "classe", "controlado", "limites", "aprox", "ocasional", "pol")
    return {"data": _info["data"], "fonte": _info["fonte"], "licenca": "CC BY-NC 4.0",
            "espacos": [{k: e[k] for k in campos} for e in _espacos]}


carregar()
