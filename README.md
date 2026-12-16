# STAER Radar – Modo S / ADS-B

Recolha, tratamento e visualização de dados de radar secundário Modo S / ADS-B
(ISEP · LETI · STAER). Autora: Ana Marta Silva.

- `app.py` – servidor web (Flask) + API REST; arranca o coletor (`collector.py`)
- `fontes.py` – fonte "Local" (recetor dump1090) e "Rede mundial" (adsb.lol)
- `static/` – site (mapa Leaflet, vista 3D Three.js) e `static/app_movel/` – app React Native (versão web, em `/app`)
- `render.yaml` – alojamento no Render (grátis)

Mais detalhes em `LEIAME_codigo.md`.
