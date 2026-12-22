# STAER – Recolha, tratamento e visualização de dados Modo S (SSR)

Programa em Python que recolhe a informação do **dump1090** (`aircraft.json`), guarda-a numa
**base de dados local (SQLite)**, completa-a com **APIs externas**, mostra-a num **mapa web
(OpenStreetMap)** com filtros e está disponível como **app instalável (PWA)**.

## Estrutura

| Ficheiro | Fase | Função |
|---|---|---|
| `config.py` | – | URL do dump1090, posição da antena, BD, parâmetros |
| `collector.py` | 1 | Lê o `aircraft.json` a cada 2 s, normaliza e grava na BD |
| `db.py` | 1 | Esquema SQLite: `aircraft`, `latest`, `positions`, `routes` |
| `enrich.py` | 1 | Completa a informação Modo S (matrícula, tipo, operador, rota) |
| `geo.py` | 1/2 | Distância, azimute, horizonte rádio, país pelo endereço ICAO |
| `app.py` | 2 | Servidor web Flask + API REST + proxy no formato dump1090 |
| `templates/`, `static/` | 2/3 | Mapa Leaflet/OSM, filtros, app PWA (manifest + service worker) |
| `analysis.py`, `analise_cobertura.py` | 2 | Cobertura do recetor e deteção de obstruções (relatório) |
| `gerar_ceu.py`, `static/ceu.js`, `static/ceu.css`, `static/ceu_antena.json` | 2 | Vista do céu a partir da antena ou da localização de quem vê, com o relevo e a zona sem receção medida |

## Instalação

```bash
python -m venv venv
venv\Scripts\activate            # Windows   (Linux/macOS: source venv/bin/activate)
pip install -r requirements.txt
```

## Execução

**Com o feed real** (substituir pelo link do recetor):
```bash
python app.py --url "http://<servidor>/dump1090/data/aircraft.json"
```
Abrir http://127.0.0.1:5000

Opções úteis: `--interval 1`, `--no-enrich`, `--no-collector` (o coletor pode correr à parte com
`python collector.py --url ...`). A posição da antena é lida do `receiver.json` do dump1090; se não
existir, usa `RECEIVER_LAT/LON/ALT_M` do `config.py`.

## Fase 1 – Recolha e manutenção da informação

* O `aircraft.json` tem, por aeronave: `hex` (endereço ICAO 24 bits), `flight` (callsign),
  `alt_baro`/`altitude`, `gs`/`speed`, `track`, `baro_rate`/`vert_rate`, `squawk`, `lat`, `lon`,
  `seen`, `seen_pos`, `rssi`, `messages`. O coletor aceita as variantes do dump1090 original,
  dump1090-fa e readsb, e ignora endereços não-ICAO (`~`).
* Tabelas: `latest` (estado atual), `positions` (histórico, para trajetos e cobertura; só grava
  quando a posição muda), `aircraft` (dados estáticos), `routes` (origem/destino por callsign).
  Limpeza automática do histórico após `RETENTION_DAYS`.
* **Completar a informação** (o Modo S não tem matrícula, tipo, companhia, origem nem destino):
  1. **Sem internet** – país de registo a partir dos blocos de endereços ICAO (Anexo 10 ICAO).
  2. **Virtual Radar Server** ([standing-data](https://github.com/vradarserver/standing-data), licença
     CC0) – rota do voo pelo callsign, e matrícula/tipo/operador das aeronaves que o adsbdb não
     conhece. Os dados estão em `dados_vrs.db`; para os atualizar: `python gerar_dados_vrs.py`.
  3. **adsbdb.com** – matrícula, tipo, fabricante, operador e foto. As rotas do adsbdb não são
     usadas, porque os termos não deixam guardá-las sem autorização. As que já estavam guardadas
     passam para a tabela `routes_antigas`, que o site não lê.
  Os pedidos são feitos numa thread à parte, com cache na BD (7 dias aeronave, 12 h rota) e
  pausa entre pedidos. Nota: as rotas são a rota *habitual* do callsign, não um plano de voo.
* **Proxy**: `GET /data/aircraft.json` devolve os dados da BD local no formato do dump1090.

## Fase 2 – Visualização

* Mapa OpenStreetMap (Leaflet) com ícones orientados pelo rumo e cor pela altitude,
  emergências (squawk 7500/7600/7700) a vermelho, etiquetas opcionais, anéis de distância.
* Clicar numa aeronave: detalhe (matrícula, tipo, rota, velocidade, RSSI…), trajeto recente
  colorido por altitude e rota planeada a tracejado.
* **Filtros**: texto (callsign/hex/matrícula), **aeroporto de destino** e de origem, altitude
  mín/máx, raio ao recetor, **espaço aéreo oficial**, país, só com posição, esconder no solo,
  só emergências. Também disponíveis na API: `/api/aircraft?dest=LPPR&alt_min=10000`.
* **Alcance da antena e recordes** (`antena.py`, botão "Alcance"): até onde a antena ouviu em cada direção (setores de
  5 graus), as zonas de sombra e o avião mais distante, mais alto, mais rápido e mais raro. Usa só posições gravadas e
  confirmadas por outra do mesmo avião. Parte de `antena_base.json` (refaz-se com `python antena.py`).
* **Espaço aéreo oficial** (`espaco_aereo.py`): CTR, TMA, zonas restritas, etc. de Portugal e Espanha. Um avião
  está dentro se a posição estiver no contorno e a altitude entre o chão e o teto do espaço. Os limites estão em
  `espacos_aereos.json`, por isso não é preciso chave nem internet; para os atualizar: `python gerar_espacos.py`.
  Dados do [openAIP](https://www.openaip.net), licença CC BY-NC 4.0. O openAIP não tem a FIR de Lisboa, e os
  limites "acima do solo" são tratados como acima do mar.
* Camada **Cobertura / obstruções**: alcance máximo observado por setor de 5°, horizonte rádio
  teórico e setores suspeitos de obstrução a vermelho.

### Interface (tema rosa 🌸)

* Tema rosa e tema noite 🌙 (botão no canto), mapa OSM tingido de rosa, radar animado a varrer
  a partir da antena, aviões que **deslizam** entre leituras (estimativa por velocidade e rumo),
  entram com animação e deixam **rasto** colorido pela altitude.
* **Cartão do voo** com rota e barra de progresso, perfil de altitude e curiosidades
  (altitude em Torres dos Clérigos, tempo Porto→Lisboa à velocidade atual, tempo que o sinal
  1090 MHz demorou a chegar à antena, hora estimada de chegada).
* **Painel** com contadores animados, recordes do momento, histograma de altitudes, países
  (24 h) e alcance do radar; confetti quando há um novo recorde de alcance.
* **Caderneta de spotter**: 15 autocolantes para desbloquear (ex.: avião acima de 40 000 ft,
  receção a mais de 300 km, 10 países, emergência…), guardada no browser.
* **⏪ Máquina do tempo** (`/api/replay`): revê os últimos 15/30/60 min a x10/x30/x60.
* **🎬 Modo apresentação**: a câmara visita os aviões um a um, ideal para a demonstração.
* Notificações de aviões novos e de **emergências** (7500/7600/7700) com som opcional 🔊.
* Atalhos: `/` para pesquisar, `Enter` para ir ao voo, `Esc` para fechar.

### Para o relatório: cobertura e obstáculos

Depois de recolher dados durante várias horas (idealmente 24 h ou mais):
```bash
python analise_cobertura.py --hours 24
```
Gera em `relatorio/`: `cobertura_polar.png`, `cobertura_mapa.html`, `cobertura.csv`, `resumo.txt`.

Interpretação:
* **Horizonte rádio** (atmosfera padrão, k = 4/3): d ≈ 4,12 (√h_antena + √h_avião) km, h em
  metros. Ex.: antena a 30 m e avião a 10 000 m → ≈ 435 km. A 1090 MHz a propagação é
  praticamente em linha de vista.
* Um setor cujo alcance é muito inferior aos restantes, com tráfego conhecido nessa direção,
  indica **obstrução**: edifícios/paredes junto à antena, estruturas metálicas, coberturas,
  relevo (ex.: serras a Este do Porto), ou obstrução parcial da 1.ª zona de Fresnel
  (r₁ ≈ 17,3 √(d₁d₂ / (f·d)) m, com d em km e f em GHz).
* Outros fatores de atenuação: perdas no cabo coaxial, betão armado/vidros metalizados,
  multipercurso e diagrama da antena. O RSSI médio por setor (`rssi_avg` no CSV) ajuda a
  distinguir atenuação parcial (sinal fraco) de bloqueio total (sem posições).
* O critério automático marca um setor quando tem ≥ 20 posições mas o alcance é inferior a 40%
  do alcance de referência (percentil 75 dos setores). Com poucos dados há falsos positivos.

## Fase 3 – App

A interface é uma **PWA** (Progressive Web App): `manifest.webmanifest`, ícones e service worker.
* **Android (Chrome)**: abrir o endereço do servidor → menu ⋮ → *Instalar app*.
* **iPhone (Safari)**: Partilhar → *Adicionar ao ecrã principal*.
* **PC (Chrome/Edge)**: ícone de instalar na barra de endereço.

Notas: para instalar a partir de outro dispositivo é preciso **HTTPS** (exceto em `localhost`).
Para a demonstração pode usar-se um túnel, por exemplo `cloudflared tunnel --url http://localhost:5000`
ou `ngrok http 5000`. Se for pedido um **APK**, a PWA pode ser empacotada com o
**PWABuilder** (pwabuilder.com) ou com **Capacitor**, sem alterar o código.

## API

| Endpoint | Descrição |
|---|---|
| `GET /api/aircraft` | aeronaves atuais (filtros: `q, dest, origin, alt_min, alt_max, radius_km, country, hide_ground, only_pos, emergency, espaco, max_age`) |
| `GET /api/antena` | alcance por direção, sombras e recordes da antena |
| `GET /api/espacos` | limites do espaço aéreo (contorno, chão, teto e classe) |
| `GET /api/aircraft/<hex>` | detalhe |
| `GET /api/track/<hex>?minutes=60` | trajeto |
| `GET /api/airports` | aeroportos de origem/destino presentes agora |
| `GET /api/coverage?sector=5&hours=24` | cobertura por azimute |
| `GET /api/replay?minutes=30` | histórico de posições para a máquina do tempo |
| `GET /api/stats` | totais, tipos e países mais frequentes (24 h) |
| `GET /api/status` | estado do coletor |
| `GET /data/aircraft.json` | proxy no formato dump1090 |
