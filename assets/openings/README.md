Nombres de aperturas de Lichess: https://github.com/lichess-org/chess-openings (dominio público, CC0).
`build.mjs` los convierte en `dist/openings.<hash>.json` (posición → nombre), que la app carga solo al abrir el tablero de «Añadir líneas».
Para actualizarlos, sustituye los archivos `a.tsv` … `e.tsv` por los del repositorio.
