# MODULES_MAP.md — Mapa de módulos (estado actual)

## Backend (`src-tauri/src/`)
| Archivo | Responsabilidad |
|---|---|
| lib.rs | Entrada Tauri, comandos y motor de sincronización (34k líneas) |
| main.rs | Arranque del binario |
| db.rs, db_crypto.rs, schema.rs | Conexión SQLite/SQLCipher, llave en keyring, esquema |
| sales.rs, billing.rs, layaways.rs | Ventas, facturación, apartados |
| stock_operations.rs, inventory.rs, products.rs | Inventario y productos |
| traceability.rs, warranties.rs, credit.rs, cash.rs | Trazabilidad, garantías, crédito, caja |
| authorization.rs | Roles y permisos, acceso por sucursal |
| validation.rs, money.rs, ids.rs, errors.rs | Validación, montos en centavos, IDs, errores |
| supabase_client.rs, sync_status.rs | Cliente remoto y estado de sincronización |
| backup.rs, legacy_import.rs, images.rs | Respaldos, importación legacy, imágenes |
| printing.rs, email.rs, notifications.rs | Impresión térmica, correo, notificaciones |
| audit.rs, process.rs, runtime.rs, sqlite_json.rs | Auditoría, procesos, runtime, utilidades SQL |

## Frontend (`src/`), por dominio
| Carpeta | Responsabilidad |
|---|---|
| ventas/ | Nueva venta, historial, apartados, cotizaciones, devoluciones (NuevaVenta.tsx: 5,005 líneas) |
| compras/ | Compras, cuentas por pagar |
| inventario/ | Inventario, etiquetas de precio, mermas |
| productos/, catalogos/ | Catálogo de productos, categorías, marcas, unidades |
| caja/ | Caja y turnos |
| clientes/, proveedores/ | Clientes y proveedores |
| cotizaciones/, apartados se encuentran en ventas/ | Cotizaciones |
| traspasos/, sucursales/, reabasto/, requisiciones/ | Operación multi-sucursal |
| dashboard/, indicadores/, finanzas/, auditoria/, trazabilidad/ | Reportes y auditoría |
| config/ | Configuración general, fiscal, perifericos, sincronización, importador legacy |
| auth/ | Login, setup inicial, contexto de autenticación, permisos (RoleGuard) |
| usuarios/, perfil/ | Usuarios y perfil |
| promociones/, proyectos/ | Promociones y proyectos |
| shared/ | Componentes, hooks, contextos y utilidades compartidas |
| layout/ | Sidebar, topbar, layout de página |
| utils/ | Dinero (money.ts) e IVA (iva.ts) |

## Puntos de entrada del frontend
- `src/main.tsx` (arranque), `src/App.tsx` (rutas; caliente).
- `src/shared/moduleHelp/moduleHelpContent.ts` (ayuda de módulos; caliente).
