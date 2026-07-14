# 01 — Stack Tecnológico Detallado

## Frontend

- **HTML5 + CSS3 + Vanilla JavaScript** — sin framework SPA. El DOM se manipula directamente desde JS.
- Se ejecuta en el webview nativo que provee Tauri (WebView2 en Windows, WebKit en Linux/macOS).
- No se utiliza ningún bundler (webpack, vite, etc.). Los archivos se sirven desde `tauri::api::path::resource_dir`.

## Backend (Rust)

| Aspecto         | Detalle                                              |
|-----------------|------------------------------------------------------|
| Lenguaje        | Rust (edition 2021)                                  |
| Entry point     | `src-tauri/src/lib.rs` (~27,000 líneas, monolito)    |
| Tauri           | v1.x (TauriCommands, eventos, ventanas)              |
| Base de datos   | `rusqlite` con conexión directa (sin ORM)            |
| HTTP client     | `reqwest` para comunicación con Supabase             |
| Serialización   | `serde` / `serde_json`                               |
| Async           | `tokio` + `std::sync::Mutex` para estado compartido  |
| Fechas          | `chrono`                                             |
| UUID            | `uuid` v4                                            |
| Hashing         | `sha2` / `bcrypt` (contraseñas)                      |
| Logging         | `log` + `env_logger`                                 |
| Backups         | Backup en JSON comprimido (local y remoto)           |

## Base de Datos Local

- **SQLite** vía `rusqlite` (bundled).
- Archivo único: `ferre_pos.db` en el directorio de datos de la app.
- ~53 tablas, todas con `sync_metadata` (updated_at, sincronizado, deleted_at).

## Base de Datos Remota

- **PostgreSQL** vía Supabase.
- Espejo del esquema local (mismas tablas, mismo naming).
- Solo contiene datos subidos desde las instancias locales (no hay escritura remota directa).

## Build & Deploy

| Herramienta   | Uso                                          |
|---------------|----------------------------------------------|
| `cargo build` | Compilación del binario Tauri + backend Rust |
| `cargo build --release` | Build de producción                |
| `tauri dev`   | Desarrollo con hot-reload del frontend       |
| `tauri build` | Empaquetado en instalador (msi/nsis)         |

## Dependencias indirectas detectadas en código

- `pdfkit` / `printpdf` — generación de tickets, facturas, cotizaciones.
- `qrcode` / `barcode` — generación de códigos en etiquetas y documentos.
- `csv` — exportación de reportes.

*(Nota: las dependencias exactas se verifican en `Cargo.toml`)*
