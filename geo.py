"""Funções geográficas e de rádio auxiliares."""
import math

EARTH_R_KM = 6371.0


def haversine_km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R_KM * math.asin(math.sqrt(a))


def bearing_deg(lat1, lon1, lat2, lon2):
    """Azimute (0..360, 0 = Norte) do ponto 1 para o ponto 2."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    x = math.sin(dl) * math.cos(p2)
    y = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def radio_horizon_km(h_rx_m, h_tx_m):
    """Horizonte rádio com atmosfera padrão (k = 4/3): d = 4.12 (sqrt(h1) + sqrt(h2)) km."""
    return 4.12 * (math.sqrt(max(h_rx_m, 0)) + math.sqrt(max(h_tx_m, 0)))


def ft_to_m(ft):
    return ft * 0.3048


# Blocos de endereços ICAO 24 bits atribuídos por país (Anexo 10 da ICAO).
# Permite saber o país de registo SEM internet, apenas a partir do endereço Modo S.
ICAO_BLOCKS = [
    (0x490000, 0x497FFF, "Portugal"),
    (0x340000, 0x37FFFF, "Espanha"),
    (0x380000, 0x3BFFFF, "França"),
    (0x3C0000, 0x3FFFFF, "Alemanha"),
    (0x400000, 0x43FFFF, "Reino Unido"),
    (0x300000, 0x33FFFF, "Itália"),
    (0x440000, 0x447FFF, "Áustria"),
    (0x448000, 0x44FFFF, "Bélgica"),
    (0x458000, 0x45FFFF, "Dinamarca"),
    (0x460000, 0x467FFF, "Finlândia"),
    (0x468000, 0x46FFFF, "Grécia"),
    (0x470000, 0x477FFF, "Hungria"),
    (0x478000, 0x47FFFF, "Noruega"),
    (0x480000, 0x487FFF, "Países Baixos"),
    (0x488000, 0x48FFFF, "Polónia"),
    (0x498000, 0x49FFFF, "Chéquia"),
    (0x4A8000, 0x4AFFFF, "Suécia"),
    (0x4B0000, 0x4B7FFF, "Suíça"),
    (0x4B8000, 0x4BFFFF, "Turquia"),
    (0x4CA000, 0x4CAFFF, "Irlanda"),
    (0x4D0000, 0x4D03FF, "Luxemburgo"),
    (0x4D2000, 0x4D23FF, "Malta"),
    (0x020000, 0x027FFF, "Marrocos"),
    (0x090000, 0x090FFF, "Angola"),
    (0x096000, 0x0963FF, "Cabo Verde"),
    (0x06A000, 0x06A3FF, "Catar"),
    (0x896000, 0x896FFF, "Emirados Árabes Unidos"),
    (0x100000, 0x1FFFFF, "Rússia"),
    (0x780000, 0x7BFFFF, "China"),
    (0xA00000, 0xAFFFFF, "Estados Unidos"),
    (0xC00000, 0xC3FFFF, "Canadá"),
    (0xE40000, 0xE7FFFF, "Brasil"),
]


def icao_country(hex_code):
    try:
        v = int(hex_code, 16)
    except (TypeError, ValueError):
        return None
    for lo, hi, name in ICAO_BLOCKS:
        if lo <= v <= hi:
            return name
    return None


SQUAWK_EMERGENCY = {"7500": "Interferência ilícita (sequestro)",
                    "7600": "Falha de comunicações rádio",
                    "7700": "Emergência geral"}
