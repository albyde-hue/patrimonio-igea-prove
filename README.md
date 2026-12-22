# Patrimonio IGEA – ambiente di prova (non ufficiale)

Pagine di prova per valutare migliorie a mappe.igeaspa.it e patrimonio.igeaspa.it.
Non sono in produzione e non vanno usate come fonte ufficiale.

- `mappa/` – mappa dei beni con poligoni, ortofoto (Esri, Regione Sardegna 2025/1954/1940-45), catasto Agenzia delle Entrate (CC BY 4.0), confronto ieri/oggi.
- Concessioni minerarie: 41 perimetri (KML IGEA 29/09/2026) in `dati/concessioni.geojson`, con i beni IGEA che ricadono in ciascuna. Link diretto: `mappa/?concessione=c15`.
- Parametri compatibili con l'app: `?id=…&lat=…&lng=…&zoom=…`.
- Librerie e dati serviti dal sito: Leaflet 1.9.4 (BSD-2), `dati/beni.json` (solo campi già pubblici), `dati/poligoni.geojson` (unione: My Maps di produzione "ProprietàIGEA - Poligoni e Concessioni" letta in sola lettura + GeoJSON del repo mappa-igea per i beni mancanti; 3.673 beni su 3.694).
