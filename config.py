"""
Configuração do projeto STAER - Radar Modo S / ADS-B.

Todos os valores podem ser alterados por variáveis de ambiente, por exemplo:
    DUMP1090_URL=http://<servidor>/dump1090/data/aircraft.json python app.py
"""
import atexit
import os

# --- Fonte de dados (dump1090) -------------------------------------------------
# URL do aircraft.json do recetor.
# Também aceita um caminho para um ficheiro local .json.
DUMP1090_URL = os.environ.get(
    "DUMP1090_URL", "https://ads-b.jcboliveira.xyz/dump1090/data/aircraft.json"  # recetor local
)
# Opcional: receiver.json do dump1090 (dá a posição da antena).
# Se vazio, é deduzido a partir do DUMP1090_URL (mesma pasta).
RECEIVER_URL = os.environ.get("RECEIVER_URL", "")

POLL_INTERVAL = float(os.environ.get("POLL_INTERVAL", "2"))  # segundos
MAX_SEEN = 60          # ignora aeronaves sem mensagens há mais de N segundos
MAX_POS_AGE = 60       # posição considerada válida até N segundos

# --- Posição do recetor (antena) ----------------------------------------------
# Por omissão: ISEP / Porto (aproximado). É substituída pelo receiver.json se existir.
RECEIVER = {
    "lat": float(os.environ.get("RECEIVER_LAT", "41.1780")),
    "lon": float(os.environ.get("RECEIVER_LON", "-8.6080")),
    "alt_m": float(os.environ.get("RECEIVER_ALT_M", "30")),  # altura da antena (m)
}

# --- Base de dados -------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(BASE_DIR, "staer_real.db"))
# Dias de histórico de posições (replay). No Render o disco é pequeno e temporário: 14 dias.
RETENTION_DAYS = int(os.environ.get("RETENTION_DAYS", "14" if os.environ.get("RENDER_EXTERNAL_URL") else "30"))

# --- Enriquecimento (completar a informação Modo S) ---------------------------
ENRICH = os.environ.get("ENRICH", "1") == "1"
ADSBDB_URL = "https://api.adsbdb.com/v0"
# Rotas e reserva de matrículas: dados do Virtual Radar Server (CC0), criados por gerar_dados_vrs.py
VRS_DB = os.path.join(BASE_DIR, "dados_vrs.db")
ENRICH_DELAY = 1.0                 # pausa entre pedidos à API (respeitar limites)
AIRCRAFT_TTL = 7 * 24 * 3600       # revalidar dados da aeronave a cada 7 dias
ROUTE_TTL = 12 * 3600              # revalidar rota do callsign a cada 12 h
USER_AGENT = "STAER-ADSB-Project/1.0 (projeto academico)"


# --- Espaço aéreo oficial (openAIP) -------------------------------------------
# A chave gratuita de https://www.openaip.net fica num ficheiro à parte (openaip_key.txt,
# na mesma pasta), para não aparecer no código nem no relatório.
def _read_key(name):
    try:
        with open(os.path.join(BASE_DIR, name), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


OPENAIP_KEY = os.environ.get("OPENAIP_KEY") or _read_key("openaip_key.txt")

# --- Certificados HTTPS no Windows ----------------------------------------------
# Alguns antivírus (ex.: Avast) analisam as ligações HTTPS e apresentam um certificado próprio, que o Windows
# aceita mas a biblioteca requests não conhece. Aqui juntam-se os certificados em que o Windows confia aos
# habituais do requests. A verificação continua sempre ligada.
def _certificados_windows():
    if os.name != "nt" or os.environ.get("REQUESTS_CA_BUNDLE") or os.environ.get("CURL_CA_BUNDLE"):
        return
    import ssl
    import tempfile
    try:
        import certifi
        with open(certifi.where(), encoding="utf-8") as f:
            partes = [f.read()]
        for cert, tipo, usos in ssl.enum_certificates("ROOT"):
            if tipo == "x509_asn" and (usos is True or "1.3.6.1.5.5.7.3.1" in usos):   # só os que servem para sites
                partes.append(ssl.DER_cert_to_PEM_cert(cert))
        fd, caminho = tempfile.mkstemp(prefix="staer_certificados_", suffix=".pem")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("\n".join(partes))
        atexit.register(lambda: os.path.exists(caminho) and os.remove(caminho))
        os.environ["REQUESTS_CA_BUNDLE"] = caminho
    except (ImportError, OSError, ssl.SSLError):
        pass                                   # ficam só os certificados habituais


_certificados_windows()
