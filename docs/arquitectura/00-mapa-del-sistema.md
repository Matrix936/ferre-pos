# 00 — Mapa del sistema (Fase 0)

Fecha: 2026-12-11 · Base: `main` en `5308bcd7` + árbol de trabajo con cambios sin commit en `cash.rs`, `sales.rs` y `.ai/TASKS_BOARD.md` · Modo: solo lectura.
Convención: **[V]** verificado en esta revisión leyendo el código; **[H]** tomado de auditorías previas (`.ai/planes/T-11-resultado.md`, `T-13-resultado.md`) y no reverificado línea por línea; **[HIPÓTESIS]** sin confirmar.

## 1. Stack
| Capa | Tecnología | Evidencia |
|---|---|---|
| Shell de escritorio | Tauri v2 (WebView2 en Windows), `productName` Ferre-POS, `version` **0.1.0**, `bundle.targets: all`, sin updater | `src-tauri/tauri.conf.json:3-5,35` [V] |
| Frontend | React 19.1, TypeScript 5.8 (`strict`), Vite 7, MUI 9, Tailwind 4, react-router 7, recharts, jspdf, xlsx 0.18.5 | `package.json` [V] |
| Backend | Rust 2021, Tauri commands vía `invoke()`; 207 `#[tauri::command]` en `lib.rs` | `src-tauri/Cargo.toml`, `grep -c` [V] |
| BD local | SQLite cifrada con SQLCipher (`rusqlite 0.31` `bundled-sqlcipher-vendored-openssl`), pool r2d2 `max_size(4)`, WAL, `busy_timeout=5000`, `foreign_keys=ON` | `Cargo.toml:22-26`, `src-tauri/src/db.rs:30-39` [V] |
| Llave de cifrado | Gestor de credenciales de Windows (crate `keyring`) | `db_crypto.rs` [V] |
| Nube | Supabase/PostgreSQL vía REST (`reqwest` blocking), upsert `resolution=merge-duplicates` | `supabase_client.rs:60-62` [V] |
| Correo | `lettre` SMTP | `email.rs` [V] |
| Impresión | ESC/POS y TSPL a térmicas, PowerShell para modo silencioso | `printing.rs`, `lib.rs` (`imprimir_silencioso`) [V] |
| Logging | Crate `log` **sin implementación registrada** (no hay `env_logger`, `tauri-plugin-log`, `fern`, etc.): los `log::warn!` no van a ningún lado | `Cargo.toml:43`; `grep set_logger\|env_logger\|tauri_plugin_log` = 0 [V] |

**Compilar y ejecutar:** `npm install` → `npm run tauri dev` (desarrollo) / `npm run tauri build` (instalador). QA: `npm run qa` (checkers en `scripts/*.mjs` + `tsc` + `cargo check` + `cargo test` + build). No hay CI (`.github/` no existe) [V].

## 2. Estructura y responsabilidades
| Ruta | Responsabilidad |
|---|---|
| `src-tauri/src/lib.rs` (**34,404 líneas**) | Punto de entrada, esquema SQLite (CREATE/ALTER en código), ~200 comandos, motor de sincronización, compras, traspasos, apartados, cotizaciones, requisiciones, usuarios, configuración. Es el monolito real. [V] |
| `src-tauri/src/sales.rs` (2,456) | Registro y cancelación de ventas, cálculo de precios, descuento de inventario [V] |
| `cash.rs` (952) | Apertura/cierre de caja, movimientos, resumen esperado [V] |
| `credit.rs`, `layaways.rs`, `warranties.rs`, `billing.rs` | Crédito/abonos, apartados, garantías, CFDI 4.0 |
| `stock_operations.rs`, `inventory.rs`, `traceability.rs` | Mermas/ajustes, kárdex, lotes/series |
| `backup.rs`, `db_crypto.rs`, `db.rs` | Respaldos JSON, cifrado y pool |
| `authorization.rs`, `validation.rs`, `money.rs`, `errors.rs` | Roles/sucursales, validación, conversión a centavos, errores |
| `supabase_client.rs`, `sync_status.rs` | Cliente REST y estado de sync |
| `src/<dominio>/` | Un módulo React por dominio (ventas, caja, inventario, compras, traspasos, etc.). `NuevaVenta.tsx` = **5,005 líneas** [V] |
| `supabase/*.sql` | Esquema remoto, RLS, triggers de `updated_at` y `*_centavos`, y un script `Borrar todo_ Supabase.sql` versionado [V] |
| `src-tauri/migrations/` | Una sola migración (`20260519_facturacion_cfdi40.sql`); el resto del esquema evoluciona con 95 `ALTER TABLE` dentro de `lib.rs` [V] |
| `.ai/`, `AGENTS.md`, `ROL_ARQUITECTA.md` | Coordinación con el implementador de IA (tablero, planes, auditorías T-11/T-13) |

## 3. Modelo de datos (local)
Montos en `REAL` (float). En el remoto, triggers rellenan columnas `*_centavos` (`supabase/trigger_sync_centavos.sql`); en local **no existen** columnas en centavos (`grep -c _centavos lib.rs` = 0) [V].

| Entidad | Tabla(s) | Claves y relaciones (evidencia `lib.rs`) |
|---|---|---|
| Sucursales | `sucursales` | `:6579` |
| Usuarios | `usuarios`, `usuarios_sucursales_autorizadas` | `usuarios.sucursal_id` → sucursales; grants N:M `:6667,6680` |
| Productos | `productos` (catálogo global), `marcas`, `categorias`, `unidades`, `catalogo_dun` | `:6718` |
| Inventario | `inventario_sucursal` PK `(producto_id, sucursal_id)`, `stock REAL`, precios por sucursal | `:6743-6756` |
| Kárdex | `movimientos_inventario`, `mermas_ajustes`, `producto_trazabilidad` | `:7262, 7235, 7005` |
| Ventas | `ventas` (`metodo_pago` ∈ EFECTIVO/TARJETA/TRANSFERENCIA/CREDITO/APARTADO, `estado` COMPLETADA/CANCELADA), `detalle_ventas` | `:6871-6915` |
| Devoluciones/garantías | `devoluciones`, `detalle_devoluciones`, `garantias` | `:6916-6986` |
| Caja | `cajas_sesiones` (por usuario y sucursal), `caja_movimientos` (`afecta_efectivo`) | `:7153-7176` |
| Clientes / crédito | `clientes` (`saldo_deudor`), `clientes_datos_fiscales`, `creditos_abonos` | `:7087-7119` |
| Apartados | `apartados`, `detalle_apartados`, `apartados_pagos` | `:7027-7086` |
| Proveedores / compras | `proveedores`, `compras`, `detalle_compras`, `pagos_compras`, `ordenes_compra_sugeridas` | `:6693, 6808-6851, 7734` |
| Traspasos | `traspasos` (EN_TRANSITO → RECIBIDO), `detalle_traspasos` | `:7177-7201` |
| Otros | `cotizaciones`, `proyectos`, `presupuestos_obra`, `requisiciones`, `promociones*`, `facturas_emitidas`, `bitacora_auditoria`, `notificaciones`, `tickets_espera` | varias |

Observación: varias tablas tienen **dos** `CREATE TABLE IF NOT EXISTS` en `lib.rs` (p. ej. `promociones` en `:6767` y `:7597`, `devoluciones` en `:6916` y `:7667`). Solo la primera que se ejecute define el esquema real; la otra queda como código engañoso [V].

```mermaid
erDiagram
  SUCURSALES ||--o{ INVENTARIO_SUCURSAL : tiene
  PRODUCTOS ||--o{ INVENTARIO_SUCURSAL : "stock y precios"
  SUCURSALES ||--o{ USUARIOS : pertenece
  USUARIOS ||--o{ CAJAS_SESIONES : abre
  CAJAS_SESIONES ||--o{ CAJA_MOVIMIENTOS : registra
  USUARIOS ||--o{ VENTAS : registra
  VENTAS ||--|{ DETALLE_VENTAS : contiene
  CLIENTES ||--o{ VENTAS : compra
  VENTAS ||--o{ DEVOLUCIONES : revierte
  PROVEEDORES ||--o{ COMPRAS : surte
  COMPRAS ||--|{ DETALLE_COMPRAS : contiene
  TRASPASOS ||--|{ DETALLE_TRASPASOS : contiene
  PRODUCTOS ||--o{ MOVIMIENTOS_INVENTARIO : kardex
```

## 4. Multisucursal: cómo funciona hoy
- **Modelo:** cada terminal tiene su propia SQLite local (fuente de verdad). Supabase es un **hub de réplica**: cada terminal sube sus filas `sincronizado = 0` y descarga deltas por `updated_at` filtrando por las sucursales locales (`docs/arquitectura/03-sincronizacion.md`; motor en `lib.rs` ~26700-30900) [V].
- **Cuenta en la nube:** cada terminal usa la llave **service_role** de Supabase, que se salta RLS (`lib.rs:2568`, comentario: "La `anon_key` almacenada es en realidad la service_role key"; `supabase/migracion_rls_seguridad.sql:24-26`) [V].
- **Conflictos:** gana el último que escribe, fila completa (`should_apply_remote_row`, `lib.rs` ~27527-27584): una fila local pendiente solo se conserva si su `updated_at` (corregido por `CLOCK_OFFSET_MS`) es más reciente que el remoto. Si la comparación falla, `.unwrap_or(0)` hace que **gane el remoto** [V]. El remoto fija `updated_at = now()` con un trigger (`supabase/schema_ferre_pos_completo.sql:9-27`) [V].
- **Inventario:** `stock` es un valor absoluto en una fila por `(producto, sucursal)`; no se sincronizan deltas. Los traspasos están bien partidos (el origen descuenta y el destino suma, cada quien en su BD; `lib.rs:32975+, 33167+`), pero un SUPERADMIN puede recibir traspasos de cualquier sucursal desde su terminal (`is_superadmin` en la validación de `recibir_traspaso_blocking`) [V].
- **Ciclo:** worker en segundo plano (`tauri::async_runtime::spawn`, `lib.rs:30276`), cada 30 s con espera adaptativa hasta 300 s. Full pull de tablas sin cursor cada 6 h (`FULL_PULL_INTERVAL_SECS`) [V vía doc 03 + código].
- **Sin red:** la sucursal sigue vendiendo en local; la cola de `sincronizado = 0` se sube al reconectar. La consulta de stock en otras sucursales usa la última réplica local, que puede estar desactualizada [V].
- **Plan de Supabase:** la doc 03 indica que el proyecto corre en el **plan Free** (cuota de egress de 5 GB) [V en doc; HIPÓTESIS sobre el plan vigente].

## 5. Calidad, pruebas y operación
| Aspecto | Estado |
|---|---|
| Pruebas Rust | 154 `#[test]` en el árbol actual (150 en `main` + nuevas sin commit), concentradas en 16 de 32 módulos [V conteo; H distribución] |
| Pruebas frontend | 0 (sin vitest/jest) [V] |
| Checkers propios | 7 scripts en `scripts/` dentro de `npm run qa`; `check-rust-silent-errors.mjs` existe pero **no** está en `qa` [V] |
| CI/CD | No existe; el build y la instalación por sucursal son manuales; versión fija 0.1.0 y sin updater [V] |
| Logs | Sin backend de logs (ver §1). Solo 11 `eprintln!` en `lib.rs`, que en un `.exe` de Windows sin consola no se ven [V] |
| Configuración | En tablas (`configuracion_general`, `supabase_config`, `perifericos_config`), no en archivos [V] |
| Respaldos | JSON plano en `%APPDATA%\Ferre-POS\respaldos\` (sin cifrar) [H A-13] |
| Migraciones | Sin versionado de esquema (`PRAGMA user_version` no se usa); `CREATE IF NOT EXISTS` + `ALTER` idempotentes en arranque [V] |

## 6. Diagrama de arquitectura
```mermaid
flowchart LR
  subgraph S1[Sucursal Matriz - terminal]
    UI1[React 19 en WebView2] -->|invoke| RS1[Rust Tauri: lib.rs + módulos]
    RS1 --> DB1[(SQLite SQLCipher local)]
    RS1 --> P1[Impresora térmica / cajón]
    K1[Credential Manager: llave SQLCipher] -.-> RS1
  end
  subgraph S2[Sucursal 2 - terminal]
    RS2[Rust Tauri] --> DB2[(SQLite local)]
  end
  subgraph S3[Sucursal 3 - terminal]
    RS3[Rust Tauri] --> DB3[(SQLite local)]
  end
  subgraph Cloud[Supabase - plan Free según doc 03]
    PG[(PostgreSQL: 45 tablas, trigger updated_at=now, triggers *_centavos)]
  end
  RS1 <-->|REST con service_role, push sincronizado=0 / pull delta updated_at, LWW por fila| PG
  RS2 <-->|igual| PG
  RS3 <-->|igual| PG
  RS1 -->|SMTP| MAIL[Servidor de correo]
```
