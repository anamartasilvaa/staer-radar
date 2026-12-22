"""
Cria o ficheiro dados_vrs.db (rotas, aeroportos, companhias e aeronaves) a partir dos dados do
Virtual Radar Server: https://github.com/vradarserver/standing-data
Licença CC0 1.0: podem ser copiados, guardados e publicados.

    python gerar_dados_vrs.py               # descarrega a versão mais recente e atualiza o ficheiro
    python gerar_dados_vrs.py <pasta|.zip>  # usa uma cópia já descarregada

Fechar o servidor antes de correr: o Windows não deixa trocar um ficheiro que está em uso.
"""
import csv
import io
import os
import sqlite3
import sys
import time
import zipfile

import config

URL = "https://codeload.github.com/vradarserver/standing-data/zip/refs/heads/main"

SCHEMA = """
CREATE TABLE rotas (indicativo TEXT PRIMARY KEY, companhia TEXT, aeroportos TEXT) WITHOUT ROWID;
CREATE TABLE aeroportos (codigo TEXT PRIMARY KEY, icao TEXT, iata TEXT, nome TEXT, cidade TEXT,
                         pais TEXT, lat REAL, lon REAL) WITHOUT ROWID;
CREATE TABLE companhias (codigo TEXT PRIMARY KEY, nome TEXT) WITHOUT ROWID;
CREATE TABLE aeronaves (hex TEXT PRIMARY KEY, matricula TEXT, tipo TEXT, modelo TEXT, fabricante TEXT,
                        operador TEXT) WITHOUT ROWID;
CREATE TABLE info (chave TEXT PRIMARY KEY, valor TEXT);
"""


def ler_origem(origem):
    """Devolve {caminho dentro do repositório: função que abre o ficheiro} de todos os CSV."""
    if os.path.isdir(origem):
        nomes = [os.path.join(p, f) for p, _, fs in os.walk(origem) for f in fs if f.endswith(".csv")]
        return {os.path.relpath(n, origem).replace(os.sep, "/"): (lambda n=n: open(n, "rb")) for n in nomes}
    z = zipfile.ZipFile(origem)
    # no zip do GitHub tudo está dentro de uma pasta "standing-data-main/"
    return {n.split("/", 1)[1]: (lambda n=n: z.open(n)) for n in z.namelist() if n.endswith(".csv")}


def linhas(ficheiros, pasta):
    for nome in sorted(ficheiros):
        if nome.startswith(pasta + "/schema-01/"):
            with ficheiros[nome]() as f:
                yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))


def gerar(origem, destino):
    ficheiros = ler_origem(origem)
    tmp = destino + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    c = sqlite3.connect(tmp)
    c.executescript(SCHEMA)
    paises = {r["ISO"]: r["Name"] for r in linhas(ficheiros, "countries")}
    c.executemany("INSERT OR IGNORE INTO rotas VALUES (?,?,?)", (
        (r["Callsign"], r["AirlineCode"], r["AirportCodes"]) for r in linhas(ficheiros, "routes")))
    c.executemany("INSERT OR IGNORE INTO aeroportos VALUES (?,?,?,?,?,?,?,?)", (
        (r["Code"], r["ICAO"] or r["Code"], r["IATA"] or None, r["Name"], r["Location"] or None,
         paises.get(r["CountryISO2"]), float(r["Latitude"]), float(r["Longitude"]))
        for r in linhas(ficheiros, "airports") if r["Latitude"] and r["Longitude"]))
    c.executemany("INSERT OR IGNORE INTO companhias VALUES (?,?)", (
        (r["Code"], r["Name"]) for r in linhas(ficheiros, "airlines")))
    c.executemany("INSERT OR IGNORE INTO aeronaves VALUES (?,?,?,?,?,?)", (
        (r["ICAO"].lower(), r["Registration"], r["ModelICAO"] or None, r["Model"] or None,
         r["Manufacturer"] or None, r["Operator"] or None)
        for r in linhas(ficheiros, "aircraft") if r["Registration"]))
    c.executemany("INSERT INTO info VALUES (?,?)", [
        ("fonte", "https://github.com/vradarserver/standing-data (CC0 1.0)"),
        ("gerado_em", time.strftime("%Y-%m-%d"))])
    # as rotas só precisam dos aeroportos que usam
    usados = {a for (p,) in c.execute("SELECT aeroportos FROM rotas") for a in p.split("-")}
    c.executemany("DELETE FROM aeroportos WHERE codigo = ?",
                  [(a,) for (a,) in c.execute("SELECT codigo FROM aeroportos").fetchall() if a not in usados])
    c.commit()
    contas = {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("rotas", "aeroportos", "companhias", "aeronaves")}
    if not all(contas.values()):
        c.close()
        os.remove(tmp)
        raise SystemExit(f"Os dados descarregados estão incompletos ({contas}); o ficheiro antigo ficou como estava.")
    c.execute("VACUUM")
    c.close()
    os.replace(tmp, destino)
    print(f"{destino}: {contas}, {os.path.getsize(destino) / 1e6:.1f} MB")


def main():
    if len(sys.argv) > 1:
        gerar(sys.argv[1], config.VRS_DB)
        return
    import tempfile
    import requests
    print("A descarregar os dados do Virtual Radar Server...")
    with tempfile.TemporaryDirectory() as pasta:
        zipado = os.path.join(pasta, "vrs.zip")
        with requests.get(URL, stream=True, timeout=60, headers={"User-Agent": config.USER_AGENT}) as r:
            r.raise_for_status()
            with open(zipado, "wb") as f:
                for bloco in r.iter_content(1 << 20):
                    f.write(bloco)
        gerar(zipado, config.VRS_DB)


if __name__ == "__main__":
    main()
