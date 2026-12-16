# ARCHITECTURE.md — Arquitectura actual (cómo está hoy)

Fecha de diagnóstico: 2026-12-09. Fuente: código y `docs/arquitectura/`. Donde ambos difieran, manda el código.

## Piezas
- **Frontend:** React 19 + TypeScript + Vite 7, MUI 9, Tailwind 4. Se ejecuta en el webview de Tauri (WebView2 en Windows). Un módulo por dominio bajo `src/`. Comunicación con el backend con `invoke()`.
- **Backend:** Rust, Tauri v2. Punto de entrada `src-tauri/src/lib.rs` (34,070 líneas al 2026-12-09; la documentación dice ~30,700 y está desactualizada). Módulos auxiliares en `src-tauri/src/` (ver `.ai/MODULES_MAP.md`).
- **Base local:** SQLite cifrada con SQLCipher vía rusqlite (feature bundled-sqlcipher). La llave se guarda en el gestor de credenciales del SO (keyring) mediante `db_crypto.rs`.
- **Base remota:** PostgreSQL vía Supabase. Solo recibe datos desde las instancias locales; no hay escritura remota directa.
- **Sincronización:** motor en `lib.rs` y `supabase_client.rs`, por lotes con watermarks (RPC). Ver `docs/arquitectura/03-sincronizacion.md`.
- **Impresión:** `printing.rs` envía comandos TSPL/ESC a impresoras térmicas. No genera PDF en el backend. El frontend usa jspdf para PDFs.

## Flujo de datos
UI (React) → `invoke()` → comando Tauri (Rust) → SQLite local (fuente de verdad) → sincronización por lotes → Supabase.
- Desde OT-037, `ventas.usuario_autorizo_diverso_id` y `ventas.motivo_autorizacion_diverso` guardan la autorización única de la venta (artículo diverso fuera de tope y/o precio manual bajo el mínimo); el detalle por renglón se registra en `bitacora_auditoria` con la acción `AUTORIZACION_VENTA`.

## Migraciones
- Toda migración de datos de `init_db` debe converger: el segundo arranque escribe 0 filas.
- Una limpieza de una sola vez se registra en `schema_migrations` y no vuelve a correr.

## Seguridad (estado actual)
- Llave de SQLCipher en keyring del SO.
- La service_role key no se expone al renderer (commit `dbf062ae`).
- No hay bloqueo de sesión por inactividad: se revirtió por decisión del cliente (commit `c0480906`), porque en producción WebView2 no se recuperaba tras suspensión.
- Permisos por rol (ADMIN, SUPERADMIN, etc.) y acceso por sucursal con `usuarios_sucursales_autorizadas`. Hallazgo I abierto: ver `.ai/TASKS_BOARD.md`.

## Verificación
Scripts en `package.json` y `scripts/*.mjs`. Orden completo en `npm run qa`. Checklist manual: `docs/qa-regresion-operativa.md`.

## Deuda conocida
- Archivos gigantes: `lib.rs` (34k líneas), `NuevaVenta.tsx` (5,005 líneas).
- Documentación de arquitectura con cifras desactualizadas (en corrección, tarea T-02).
- Sin pruebas en el frontend (no hay vitest ni jest). Sin CI en el repo (no existe `.github/`).
