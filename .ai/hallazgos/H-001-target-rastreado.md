# H-001 — Artefactos de build rastreados por git
Afirmación: `target/` (raíz) tiene 48,428 archivos rastreados por git. `.gitignore` ignora `src-tauri/target/` y `dist`, pero no `/target/`.
Evidencia: `git ls-files target | wc -l` = 48428 (2026-12-09). `git check-ignore target` no devuelve nada.
Estado: abierto, tarea T-07. Decisión de Dev 1 antes de cualquier cambio en el índice.
