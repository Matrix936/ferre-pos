# 01 — Stack Tecnológico Detallado

## Frontend

- **React 19 + TypeScript**, compilado con **Vite 7**. SPA con routing vía `react-router-dom` v7.
- UI: **MUI (Material UI) v9** (`@mui/material`, `@mui/icons-material`) + **Tailwind CSS v4** (`@tailwindcss/postcss`) + iconos `@iconify/react` (set Solar) para el sidebar.
- Tema centralizado en `src/theme.ts` (`createAppTheme`), con soporte claro/oscuro vía `ColorModeContext`. Ver [07-diseno-ui.md](07-diseno-ui.md) para el detalle de tokens y componentes.
- Otras libs relevantes: `recharts` (gráficos), `jspdf` + `jspdf-autotable` (PDFs), `xlsx` (exportación Excel).
- Se ejecuta en el webview nativo que provee Tauri (WebView2 en Windows, WebKit en Linux/macOS), comunicándose con el backend vía `invoke()` de `@tauri-apps/api`.
- No hay servidor de desarrollo Node embebido en producción: `vite build` genera assets estáticos que Tauri empaqueta y sirve.

## Backend (Rust)

| Aspecto         | Detalle                                              |
|-----------------|------------------------------------------------------|
| Lenguaje        | Rust (edition 2021)                                  |
| Entry point     | `src-tauri/src/lib.rs` (34,070 líneas al 2026-12-09) + 30 módulos auxiliares (`sales.rs`, `billing.rs`, `stock_operations.rs`, `traceability.rs`, `printing.rs`, `backup.rs`, `cash.rs`, `credit.rs`, `notifications.rs`, `warranties.rs`, `legacy_import.rs`, `validation.rs`, `authorization.rs`, `db_crypto.rs`, etc. — 32 archivos `.rs` en `src-tauri/src/`, 47,683 líneas Rust en total al 2026-12-09) |
| Tauri           | v2 (`tauri = "2"`, `tauri-plugin-dialog`, `tauri-plugin-opener`) |
| Base de datos   | `rusqlite` (bundled SQLCipher) con `r2d2`/`r2d2_sqlite` para pool de conexiones, sin ORM |
| HTTP client     | `reqwest` (blocking, rustls-tls) para comunicación con Supabase |
| Email           | `lettre` (SMTP, tokio1-rustls-tls)                    |
| Serialización   | `serde` / `serde_json`, `quick-xml` (XML/CFDI)        |
| Async           | `tokio` (time, rt) + `std::sync::Mutex`/`r2d2` para estado y conexiones compartidas |
| Cifrado local   | `aes-gcm` + `keyring` (Windows Credential Manager) para la llave de SQLCipher — ver [04-seguridad.md](04-seguridad.md) |
| Hashing         | `bcrypt` (contraseñas)                                |
| Logging         | `log`                                                 |
| Importación legacy | `csv`, `encoding_rs` (catálogos Truper y similares)|
| Diálogos nativos| `rfd` (selección de archivos)                         |
| Backups         | Backup en JSON (sin compresión, `ferre_pos_backup_<timestamp>.json`), `backup.rs` (41 tablas en `BACKUP_TABLES` + 2 en `LOCAL_ONLY_BACKUP_TABLES`) |

## Base de Datos Local

- **SQLite cifrada (SQLCipher)** vía `rusqlite` con feature `bundled-sqlcipher-vendored-openssl`.
- La llave de cifrado se genera/almacena vía `keyring` en el gestor de credenciales del SO (`db_crypto.rs`), no vive en texto plano en disco.
- Archivo único: `ferreteria.db` en el directorio de datos de la app (`Ferre-POS/ferreteria.db`).
- 57 tablas locales; 44 en `SYNC_TABLES` con columnas `updated_at` y `sincronizado`, y 25 en `SOFT_DELETE_TABLES` con borrado lógico vía `eliminado` (`INTEGER` 0/1).

## Base de Datos Remota

- **PostgreSQL** vía Supabase.
- Espejo de las tablas sincronizadas del esquema local: 45 tablas en `supabase/schema_ferre_pos_completo.sql` (las 44 de `SYNC_TABLES` más `perifericos_config`; excluye tablas solo locales como `supabase_config`, `sync_*`, `notificaciones`, `tickets_espera`, `codigos_verificacion`, `tokens_recuperacion`, `requisiciones`, `requisicion_detalles` y `schema_migrations`).
- Solo contiene datos subidos desde las instancias locales (no hay escritura remota directa).

## Build & Deploy

| Herramienta   | Uso                                                    |
|---------------|---------------------------------------------------------|
| `npm run dev` | Desarrollo del frontend (Vite, hot-reload)               |
| `npm run build` | `tsc` + `vite build` — compila frontend a estático     |
| `cargo check` / `cargo test` | Verificación y tests del backend Rust    |
| `npm run qa`  | Corre los 10 pasos de verificación del repo (`sync-schema`, `rust-panics`, `rust-sql-mappers`, `tauri-blocking-work`, `frontend-lifecycle`, `frontend-heavy-imports`, `frontend`, `backend`, `backend-tests` y `build`) |
| `tauri dev`   | Desarrollo con hot-reload de frontend + backend Rust      |
| `tauri build` | Empaquetado en instalador (msi/nsis)                     |

## Generación de documentos e impresión

- `printing.rs` (Rust) construye directamente comandos de impresora (TSPL/ESC-like, incl. `BARCODE`) para tickets y etiquetas en impresoras térmicas — no genera PDF en el backend.
- `jspdf` + `jspdf-autotable` (frontend) — generación de documentos PDF (cotizaciones, reportes) cuando aplica.

*(Nota: las dependencias exactas se verifican en `Cargo.toml` y `package.json`)*
