# Auditoria Forense Y Recuperacion De Control Ferre-POS

Fecha: 2026-06-10
Ultima verificacion tecnica: 2026-06-14, `npm run qa` pasa completo (`check:sync-schema`, `check:rust-panics`, `check:rust-sql-mappers`, TypeScript, `cargo check` y build Vite).

## Resumen Ejecutivo

El proyecto esta en estado compilable: `npm run qa` pasa completo. Aun asi, la salud de negocio no queda garantizada por la compilacion. Hay cambios masivos en `src-tauri/src/lib.rs`, rutas, modulos nuevos, sincronizacion, UI compartida y esquema Supabase.

Se agrego una compuerta permanente `npm run check:rust-panics` para impedir `unwrap()`, `expect()`, `panic!()`, `todo!()` y `unimplemented!()` directos en `src-tauri/src`. Esta regla reduce el riesgo de cierres inesperados por errores no controlados en backend Rust.

Primeros cortes de modularizacion aplicados: helpers puros de dinero/centavos, paginacion, email, nombre completo, roles y deteccion de hash bcrypt salieron de `lib.rs` hacia `src-tauri/src/validation.rs`. No cambia comportamiento de negocio; reduce acoplamiento y deja una frontera clara para extraer validaciones de dominio por modulo.

El riesgo principal detectado en esta primera pasada no destructiva esta en autorizaciones, sincronizacion y modulos nuevos integrados parcialmente. La prioridad debe ser corregir P0/P1 antes de agregar mas funciones.

## Estado General Por Area

| Area | Estado | Riesgo | Observacion |
|---|---:|---:|---|
| Build backend Rust | Verde | Bajo | `cargo check` pasa. |
| Build frontend React | Verde | Bajo | `npm run build` pasa. |
| Backend `lib.rs` | Amarillo/Rojo | Alto | Archivo concentra DB, migraciones, negocio, sync, perifericos y modulos nuevos. Ya no se detectan `panic!`, `unwrap`, `expect`, `todo!` ni `unimplemented!` en backend. |
| Backend `backup.rs` | Verde/Amarillo | Medio | Centraliza respaldo local, restauracion transaccional, validacion de tablas criticas y mapeo de columnas remotas a locales. |
| Backend `ids.rs` | Verde | Bajo | Centraliza generacion de UUID local, timestamps simples y milisegundos Unix defensivos para sync, respaldos, tickets y movimientos. |
| Backend `validation.rs` | Verde/Amarillo | Medio | Ya concentra normalizacion generica, validacion SAT, dinero/centavos, paginacion, normalizacion de email, armado de nombre completo, roles y deteccion de hash bcrypt. Es la primera frontera estable para seguir extrayendo validaciones de dominio. |
| Backend `printing.rs` | Verde | Bajo | Centraliza tipos de ticket, normalizacion de ancho/densidad/logo y construccion ESC/POS en CP850, separando formato de impresion de los comandos Tauri. |
| Backend `products.rs` | Verde/Amarillo | Medio | Extrae del controlador Tauri el mapper de 29 columnas, reglas de mayoreo y seleccion/aplicacion de promociones. Incluye pruebas unitarias de descuentos y conserva validacion automatica del contrato SQL. |
| Backend `runtime.rs` | Verde | Bajo | Centraliza `run_blocking_task` para comandos Tauri que hacen trabajo pesado de HTTP/SQLite/FS/perifericos sin bloquear la UI. |
| Backend `process.rs` | Verde | Bajo | Centraliza ejecucion de comandos externos con timeout, lectura segura de salida y escape de PowerShell para perifericos/impresion; registra fallas al detener/esperar procesos vencidos sin provocar panic. |
| Backend `schema.rs` | Verde | Bajo | Centraliza introspeccion de esquema SQLite y alta idempotente de columnas para migraciones. |
| Backend `sqlite_json.rs` | Verde | Bajo | Centraliza conversiones SQLite/JSON y serializacion de renglones locales para respaldo y sync. |
| Backend `supabase_client.rs` | Verde | Bajo | Centraliza normalizacion de URL, validacion de credenciales y builders HTTP autenticados para Supabase. |
| Backend `sync_status.rs` | Verde | Bajo | Centraliza conteos pendientes, estado runtime del worker y payload de estatus para Topbar/Sync. |
| Sync/Respaldos manuales | Verde/Amarillo | Medio | `test_and_save_supabase_connect`, `crear_respaldo_local`, `aplicar_respaldo_local`, `sincronizar_hacia_nube`, `subir_base_local_completa_a_nube` y `sincronizar_desde_nube` ahora despachan trabajo pesado mediante `runtime::run_blocking_task`. |
| Reabasto backend | Verde/Amarillo | Medio | Listado de sugerencias, listado de ordenes, creacion y recepcion/cambio de estado de orden ya despachan SQLite pesado mediante `runtime::run_blocking_task`; falta regresion manual con datos reales. |
| Ventas/Caja | Verde/Amarillo | Alto | `registrar_venta`, `cancelar_venta`, `abrir_caja`, `registrar_movimiento_caja` y `cerrar_caja` ya despachan sus transacciones de venta/stock/caja/trazabilidad mediante `runtime::run_blocking_task`; falta regresion manual con caja, tickets, cancelaciones y devoluciones. |
| Traspasos backend | Verde/Amarillo | Alto | `registrar_traspaso` y `recibir_traspaso` ya despachan sus transacciones de stock, kardex, trazabilidad y bitacora mediante `runtime::run_blocking_task`; falta regresion manual con sucursal destino sin inventario previo y productos trazables. |
| Mermas/Ajustes backend | Verde/Amarillo | Alto | `registrar_merma_ajuste` conserva validaciones de rol/sucursal, stock atomico, kardex, trazabilidad y bitacora, pero ahora despacha la transaccion SQLite mediante `runtime::run_blocking_task`; falta regresion manual con producto trazable. |
| Apartados backend | Verde/Amarillo | Alto | `crear_apartado`, `registrar_pago_apartado`, `cancelar_apartado` y `liquidar_apartado` conservan validaciones de rol/sucursal, caja, stock, saldo y bitacora. Los productos trazables ahora reservan serial/lote al crear, liberan al cancelar y consumen al liquidar; los apartados legacy sin reserva se reconcilian. Los reembolsos mixtos separan efectivo de tarjeta/transferencia para no inflar egresos físicos. Falta regresion manual completa. |
| Devoluciones/Garantias | Verde/Amarillo | Alto | P0 de password autorizador fue corregido. Garantias ya vive en `warranties.rs`: payloads, validacion, permisos activos, alcance por sucursal, registro, resolucion, trazabilidad, auditoria y listado. Las reversiones de credito ya no reducen silenciosamente la deuda a cero si parte de la venta fue abonada, y una garantia trazable no puede cerrarse mientras el destino fisico del serial/lote siga pendiente. Falta regresion funcional manual con hardware/datos reales. |
| Compras backend | Verde/Amarillo | Alto | `registrar_compra` conserva validaciones de rol/sucursal, proveedor/productos, costo promedio, upsert de inventario, kardex y bitacora, pero ahora despacha la transaccion SQLite mediante `runtime::run_blocking_task`; falta regresion manual de CPP con inventario real. |
| Caja/Turnos lecturas | Verde/Amarillo | Medio | `get_caja_actual` y `get_turnos_page` ahora ejecutan consultas y calculos de resumen mediante `runtime::run_blocking_task`; `get_caja_actual` ya no convierte errores SQLite en `None` silencioso. Falta prueba manual con historial grande de turnos. |
| Historial ventas lecturas | Verde/Amarillo | Medio | `get_historial_ventas`, `get_historial_ventas_page` y `get_detalle_venta` ahora ejecutan consultas mediante `runtime::run_blocking_task`; cliente opcional se lee como `Option<String>` explicito en lugar de ocultar errores con `.ok()`. Falta prueba manual con historial grande y busqueda por folio. |
| Auditoria/Inventario lecturas | Verde/Amarillo | Medio | `get_bitacora_auditoria`, `get_productos_bajo_stock`, `get_productos_bajo_stock_page` y `get_indicador_inventario` ahora ejecutan consultas mediante `runtime::run_blocking_task`; `get_indicador_inventario` usa el helper de bajo stock directamente en vez de invocar otro comando Tauri. Falta prueba manual con bitacora e inventario grandes. |
| Dashboard principal | Verde/Amarillo | Medio | `get_dashboard_stats` ahora despacha sus agregados de ventas, utilidad y transacciones mediante `runtime::run_blocking_task`, reduciendo riesgo de congelamiento al abrir el panel con historiales grandes. Falta prueba manual con filtros por fecha/sucursal. |
| Indicadores agregados | Verde/Amarillo | Medio | `get_productos_mas_vendidos`, `get_indicador_ventas`, `get_rentabilidad` y `get_indicador_financiero` ahora despachan sus consultas agregadas mediante `runtime::run_blocking_task`; se redujo el riesgo de congelar la UI al calcular dashboards con ventas grandes. Falta prueba manual con historiales masivos y filtros combinados. |
| Facturacion lecturas | Verde/Amarillo | Medio | `get_facturas_emitidas`, `get_facturas_emitidas_page` y `get_facturas_por_ventas` ahora ejecutan joins/listados mediante `runtime::run_blocking_task`; se agrego mapper compartido para reducir duplicacion. Falta prueba manual con historial grande de facturas. |
| Traspasos/Mermas lecturas | Verde/Amarillo | Medio | `get_historial_traspasos`, `get_historial_traspasos_page`, `get_historial_mermas` y `get_historial_mermas_page` ahora ejecutan joins/conteos mediante `runtime::run_blocking_task`; se agregaron mappers compartidos. Falta prueba manual con muchos movimientos. |
| Devoluciones/Garantias/Apartados lecturas | Verde/Amarillo | Medio | `get_devoluciones`, `get_detalle_devolucion`, `get_garantias`, `get_apartados` y `get_detalle_apartado` ahora ejecutan joins/listados/detalles mediante `runtime::run_blocking_task`; se agregaron mappers compartidos y se conserva alcance por sucursal. Falta prueba manual con volumen real. |
| Productos/Inventario lecturas admin | Verde/Amarillo | Medio | `get_productos_catalogo_page`, `get_productos_catalogo` y `get_productos_por_sucursal_page` ahora despachan consultas administrativas/paginadas mediante `runtime::run_blocking_task`; se agrego mapper compartido para catalogo. Las busquedas calientes del POS quedan pendientes para refactor controlado. |
| Catalogos globales | Verde | Bajo | `get_usuarios`, `get_sucursales`, `get_proveedores`, `get_marcas`, `get_categorias` y `get_unidades` ahora ejecutan SQLite mediante `runtime::run_blocking_task`, manteniendo validaciones de sesion/rol antes de entrar al hilo bloqueante. |
| Sync Supabase | Amarillo | Alto | Muchas tablas nuevas en push/pull; riesgo de FK y timeouts. `check:sync-schema` valida columnas/orden de dependencias; la subida completa usa lotes pequenos y reintento adaptativo. Comandos de estado/configuracion/restauracion ya delegan SQLite/HTTP a `run_blocking_task`. Falta prueba real contra Supabase vacio. |
| Roles/Sucursales | Amarillo | Alto | UI tiene RoleGuard; backend reforzado en devoluciones, garantias, traspasos y mermas. Falta barrido manual de roles sobre todos los modulos visibles. |
| Modulos nuevos | Amarillo | Alto | Apartados, Reabasto, Trazabilidad, Auditoria y Turnos ya existen, pero requieren regresion funcional. |
| UI/UX MUI | Verde/Amarillo | Medio | Hay patrones compartidos; `freeSolo` ya quedo acotado al POS por velocidad de mostrador y protegido por resolucion contra backend. Todas las tablas TSX detectadas tienen centrado local de encabezados/datos, y las listas principales usan `TablePager`; quedan sin paginador solo tablas cortas de detalle, previews o captura. |
| Supabase schema | Amarillo | Alto | Incluye nuevas tablas; requiere comparacion estricta con SQLite local. |

## Linea Base QA

- `npm run qa` pasa de punta a punta despues de los ultimos cambios de estabilizacion. Ultima corrida registrada: 16 de junio de 2026.
- Cobertura del pipeline actual: schema Supabase vs sync, panics Rust, mappers SQL, comandos Tauri bloqueantes, ciclo de vida React, imports pesados diferidos, TypeScript, `cargo check`, 74 pruebas Rust y build Vite.
- Estado tecnico: no hay `panic!`, `unwrap`, `expect`, `todo!` ni `unimplemented!` directos detectados en backend Rust; deuda conocida de comandos Tauri con trabajo bloqueante directo: 0.

## Inventario De Cambios Relevantes

### Archivos modificados de alto impacto

- `src-tauri/src/lib.rs`: backend completo, migraciones, transacciones, sync, perifericos, nuevos modulos.
- `supabase/schema_ferre_pos_completo.sql`: esquema remoto maestro actualizado.
- `src/App.tsx` y `src/layout/components/Sidebar.tsx`: rutas y visibilidad por rol.
- `src/ventas/components/NuevaVenta.tsx` y `src/ventas/components/HistorialVentas.tsx`: POS, cancelacion, devoluciones, garantias, impresion.
- `src/productos/components/ProductosView.tsx` e `src/inventario/components/InventarioView.tsx`: separacion catalogo/inventario, trazabilidad, etiquetas.
- `src/config/views/SincronizacionConfigView.tsx`: subida completa/local, restauracion nube y feedback de sync.

### Modulos nuevos o no rastreados aun por git

- `src/apartados/`
- `src/reabasto/`
- `src/trazabilidad/`
- `src/auditoria/`
- `src/caja/components/TurnosView.tsx`
- `src/shared/context/`
- `src/shared/components/SimpleCharts.tsx`
- `src/inventario/utils/`
- `docs/auditoria_integral_ferre_pos.md`

Estos modulos deben considerarse en cuarentena funcional hasta completar regresion.

## Hallazgos Priorizados

### P0 - Critico

#### P0-01: Autorizacion de devoluciones podia validar contra la clave capturada

Evidencia:

- En `registrar_devolucion`, el autorizador se obtiene con `get_active_usuario_by_id`.
- La validacion llama `verify_password_and_migrate(&tx, &devolucion.usuario_autorizo_id, &devolucion.usuario_autorizo_clave, &devolucion.usuario_autorizo_clave)`.
- El cuarto parametro debe ser el `password_hash` almacenado, no la clave enviada por el frontend.

Riesgo comercial:

- Una devolucion podria aprobarse con una clave invalida si el flujo compara el texto capturado consigo mismo.
- Impacta dinero, stock, caja y auditoria.

Correccion recomendada:

- Estado: corregido en `src-tauri/src/lib.rs`.
- Ahora se consulta `password_hash` del usuario autorizador activo, igual que en `cancelar_venta`.
- Ahora se llama `verify_password_and_migrate(&tx, autorizador_id, clave_capturada, stored_password)`.
- Agregar prueba manual: devolucion con password incorrecto debe fallar; con password correcto debe pasar.

### P1 - Alto

#### P1-00: Arranque de Tauri/SQLite podia cerrar la app con `expect`

Evidencia:

- `run()` usaba `expect` al crear pool SQLite, obtener conexion, inicializar esquema y ejecutar Tauri.
- Un error de DB, migracion o runtime podia terminar la aplicacion con panico.

Correccion aplicada:

- Se separo `try_run() -> Result<(), String>`.
- `run()` queda como envoltorio que registra el error con `eprintln!` sin `panic`.
- Se verifico con busqueda que no quedan `panic!`, `unwrap`, `expect`, `todo!` ni `unimplemented!` en `src-tauri/src/lib.rs` ni `src-tauri/src/main.rs`.
- `cargo check` paso despues del cambio.

#### P1-01: Sync completo a Supabase puede fallar por timeout y no tiene estrategia de rehidratacion segura

Evidencia:

- `AUTO_SYNC_BATCH_SIZE = 50`.
- `FULL_UPLOAD_BATCH_SIZE` estaba en `100`; se redujo a `10` para disminuir riesgo de timeout `57014` en Supabase durante subidas completas.
- `subir_base_local_completa_a_nube` usa lotes; el usuario ya observo timeout `57014`.
- Se reforzo el helper de subida para que, si Supabase rechaza un lote por timeout/500/429/`57014`, el backend parta ese lote en mitades y reintente hasta llegar a unidades mas pequenas antes de fallar definitivamente.
- Si Supabase rechaza un registro unico, el error ahora incluye el ID local afectado para ubicar rapidamente el producto/venta/movimiento que bloquea la rehidratacion.
- La logica depende de que tablas padre existan antes de hijas; si Supabase fue vaciado y local cree estar sincronizado, aparecen FK conflicts.
- Se corrigieron `JOIN` de tablas hijas nuevas que ya tienen `sucursal_id` para amarrarlas tambien por sucursal:
  - `detalle_ordenes_compra_sugeridas -> ordenes_compra_sugeridas`.
  - `detalle_devoluciones -> devoluciones/ventas`.
  - `detalle_apartados -> apartados`.
  - `apartados_pagos -> apartados`.

Riesgo comercial:

- Una base Supabase reconstruida puede quedar incompleta aunque local diga "al dia".
- Ventas/detalles/promociones pueden fallar por productos faltantes.
- Antes de la correccion, detalles de reabasto/devoluciones/apartados podian tomar el encabezado incorrecto si existian IDs repetidos entre sucursales.

Correccion recomendada:

- Agregar modo "rehidratar nube" con lotes chicos configurables, orden estricto por dependencias y reintento adaptativo de lotes.
- Marcar avance por tabla y permitir reintento desde la tabla fallida.
- Antes de subir hijas, validar conteos remotos de tablas padre clave: sucursales, proveedores, usuarios, productos, inventario.
- Mantener `FULL_UPLOAD_BATCH_SIZE` bajo o configurable desde configuracion avanzada. El backend ya divide automaticamente lotes problemáticos por timeout, pero la UI aun no permite ajustar el tamaño.

#### P1-02: Modulos nuevos visibles sin regresion funcional completa

Evidencia:

- Rutas y Sidebar incluyen `Apartados`, `Reabasto`, `Trazabilidad`, `Auditoria`, `Turnos`.
- Backend registra comandos para estos modulos.
- Existen tablas nuevas en SQLite y Supabase.
- `ApartadosView` invoca crear, pagar, cancelar y liquidar; los comandos existen y estan registrados.
- Se corrigio `cancelar_apartado` para verificar que el stock reservado realmente regrese a `inventario_sucursal`.
- Se corrigio `liquidar_apartado` para usar transaccion y registrar bitacora.
- `Reabasto` genera ordenes sugeridas; `RECIBIDA` ya crea una compra local, inserta detalle, suma stock, recalcula costo promedio, registra kardex y deja sync pendiente.
- Compras normales y recepcion de reabasto reactivan `inventario_sucursal.eliminado = 0` al hacer upsert, evitando que una entrada de mercancía quede oculta por una fila local previamente borrada logicamente.
- Se corrigio el conteo de items de orden de compra para filtrar `detalle_ordenes_compra_sugeridas` por `orden_id` y `sucursal_id`.
- `Trazabilidad` permite registrar/cambiar estado manualmente y ya se conecta en backend con ventas, devoluciones, garantias, traspasos y mermas/bajas.
- Apartados ya participan en la trazabilidad automatica: la reserva deja seriales/lotes fuera de venta, la cancelacion los libera y la liquidacion los marca consumidos. Se incluyo compatibilidad con apartados creados antes de esta integracion.
- La cancelacion de apartados ya no registra todo el anticipo como salida de efectivo: genera un egreso que afecta caja solo por pagos `EFECTIVO` y un movimiento informativo sin afectacion fisica por pagos electronicos.
- Venta de lotes parciales conserva el lote disponible y genera una traza vendida separada con referencia a la venta; devoluciones parciales de lote reducen la traza vendida y crean traza retornada cuando aplica.
- Cancelaciones, devoluciones, recepciones de traspaso y ajustes de entrada reactivan `inventario_sucursal.eliminado = 0` al regresar stock.

Riesgo comercial:

- El usuario puede operar funciones parcialmente integradas que mueven stock/dinero.
- Errores logicos no aparecen en build.
- Riesgo restante: falta regresion manual completa para confirmar los flujos con datos reales, especialmente productos trazables por lote parcial.
- Riesgo restante: compras normales todavia no generan seriales/lotes automaticamente; la captura inicial sigue siendo manual desde `TrazabilidadView`.

Correccion recomendada:

- Mantener visibles solo si pasan checklist minimo: permisos, transaccion, sync, UI, rollback, regresion por rol.
- Etiquetar temporalmente como "en revision" o restringir a SUPERADMIN si un modulo falla.
- Probar `RECIBIDA` contra una orden real y confirmar compra, stock, costo promedio, kardex, bitacora y sync.
- Integrar captura asistida de serial/lote en compras normales para productos con `requiere_trazabilidad`.

Estado de verificacion:

- `cargo check` y 74 pruebas Rust pasan despues de los parches de sync, apartados, reabasto, garantias, credito, autorizacion y mermas/trazabilidad.

#### P1-03: `lib.rs` concentra demasiados dominios criticos

Evidencia:

- Un solo archivo contiene migraciones, comandos Tauri, sync, ticketing, caja, ventas, inventario, indicadores, apartados, reabasto, trazabilidad y Supabase.

Riesgo tecnico:

- Aumenta la probabilidad de que una IA o cambio humano rompa zonas no relacionadas.
- Dificulta auditoria, pruebas y revisiones.

Correccion recomendada:

- Estado: iniciado con cortes seguros y sin tocar reglas de negocio.
- Se extrajo `src-tauri/src/errors.rs` para centralizar `AppError`, `AppResult` y `to_command_error`.
- Se extrajo `src-tauri/src/db.rs` para centralizar `DbPool`, `DbState` y `get_conn`.
- Se movio tambien la creacion/configuracion del pool SQLite a `create_sqlite_pool`, conservando WAL, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON` y `max_size(4)`.
- Se extrajo `src-tauri/src/validation.rs` para centralizar normalizadores y validaciones puras reutilizables: RFC, regimen fiscal, codigo postal, UUID fiscal, longitudes exactas, digitos exactos, dinero, centavos, paginacion, email, nombre completo, roles, hash bcrypt y filtros.
- Se extrajeron `cash.rs`, `sales.rs`, `inventory.rs` y `traceability.rs` como fronteras de dominio para caja, ventas, kardex y seriales/lotes.
- Se extrajo `stock_operations.rs` para contratos, validaciones y consolidacion defensiva de compras, traspasos y mermas/ajustes. Las sumas de cantidades e importes ahora rechazan desbordamientos y valores no finitos antes de abrir una escritura SQLite.
- La compra manual y la recepcion de una orden de reabasto ya reutilizan `post_purchase`: una sola transaccion calcula total, costo promedio ponderado, detalle de compra, inventario, producto y kardex. Se elimino la segunda formula paralela del flujo de reabasto.
- Las ordenes de compra usan suma de centavos verificada y transiciones de estado monotónicas; no pueden retroceder de `CONFIRMADA` a `SUGERIDA` ni reabrirse despues de `RECIBIDA` o `CANCELADA`.
- Las pruebas demuestran actualizacion atomica de stock/costo/kardex y rollback completo cuando una orden intenta recibir un producto de otro proveedor.
- `sales.rs` concentra validacion, consolidacion de partidas, precio calculado en servidor, descuento atomico de stock, caja, kardex y cancelacion.
- `credit.rs` concentra el contrato de abonos, validacion monetaria, comprobacion de usuario/caja, reduccion atomica de deuda y movimiento de efectivo. El comando Tauri conserva solo permisos, despacho a hilo bloqueante y traduccion de errores.
- Las pruebas de credito cubren centavos, cliente eliminado, reversion superior al saldo, abono completo y rollback total sin abono ni movimiento de caja huerfanos.
- `authorization.rs` centraliza la lectura SQLite de usuario activo, rol normalizado y sucursal; ya lo reutilizan credito, garantias y el adaptador transaccional legacy de `lib.rs`. Sus pruebas cubren usuarios bloqueados/eliminados, rol operativo rechazado, alcance por sucursal y SUPERADMIN global.
- `audit.rs` centraliza la escritura sincronizable de bitacora; el adaptador legado de `lib.rs` delega al servicio para evitar formulas paralelas.
- `warranties.rs` concentra registro, resolucion, consulta, alcance por rol/sucursal, trazabilidad y auditoria de garantias. Sus pruebas cubren registro atomico, auditoria, bloqueo entre sucursales, listado scoped, resolucion y custodia de seriales/lotes.
- Este corte redujo `lib.rs` de 16,382 a 15,913 lineas y de 596,731 a 580,904 bytes sin cambiar los nombres de comandos Tauri.
- `traceability.rs` es la fuente unica para consumir y revertir seriales/lotes durante venta, cancelacion, devolucion y garantia; `lib.rs` conserva solo un adaptador delgado para los comandos aun no extraidos.
- La regresion integrada comprueba que un serial pasa a `VENDIDO` al cobrar y vuelve a `DISPONIBLE` al cancelar dentro de las transacciones del flujo.
- Se corrigio un hueco operativo de traspasos trazables: al registrar la salida, los seriales/lotes exactos quedan reservados con referencia al traspaso y ya no pueden venderse en origen; al recibir, solo esas trazas se mueven al destino y pasan a `TRASPASO_RECIBIDO`, conservando auditoria y quedando disponibles para venta.
- Las pruebas cubren serial reservado no vendible, recepcion posterior y traspaso parcial de lote conservando el remanente exacto en origen.
- Se corrigio la baja trazable de mermas/ajustes: una baja total conserva la cantidad afectada y una baja parcial de lote crea un fragmento `BAJA`, manteniendo separado el remanente disponible. Si faltan trazas, la transaccion puede revertirse sin bajas parciales.
- El alta y la reactivacion manual de trazabilidad ahora validan capacidad contra `inventario_sucursal`; la cantidad trazable disponible no puede superar el stock vendible real.
- `npm run qa` paso el 16 de junio de 2026 con 74 pruebas Rust, verificacion de esquema/sync, ausencia de panicos directos, control de trabajo bloqueante, lifecycle React, imports pesados diferidos, TypeScript, `cargo check` y build de produccion. Incluye autorizacion centralizada, garantias aisladas por sucursal, credito atomico, reservas, cancelaciones, liquidaciones legacy y desglose de reembolsos de apartados.
- Pendiente: continuar la separacion gradual de compras, traspasos, mermas, reabasto y sincronizacion; no hacer un corte masivo sin pruebas equivalentes por dominio.

#### P1-04: Diferencias potenciales SQLite vs Supabase en tablas nuevas

Evidencia:

- Nuevas tablas: `devoluciones`, `detalle_devoluciones`, `garantias`, `bitacora_auditoria`, `apartados`, `detalle_apartados`, `apartados_pagos`, `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas`, `producto_trazabilidad`.
- Supabase usa `uuid` como PK en transaccionales y `unique(id, sucursal_id)`.
- SQLite usa `id TEXT PRIMARY KEY` y `sync_uuid`.
- Hallazgo corregido: `ordenes_compra_sugeridas`, `detalle_ordenes_compra_sugeridas` y `producto_trazabilidad` subian con `on_conflict=id,sucursal_id`, pero el marcador local de sincronizacion usaba solo `id`. Ahora el `__local_id`, la lectura de respuesta remota y el marcado local usan `id|sucursal_id` para evitar colisiones offline entre sucursales.

Riesgo comercial:

- Conflictos FK o duplicados si el mapeo local/remoto no coincide en todas las tablas.

Correccion recomendada:

- Crear matriz por tabla: PK local, PK remota, conflict target, columnas obligatorias, FK padre, orden de subida.
- Validar `sync_upload_plans` contra Supabase schema.
- Parcialmente atendido: se reviso el orden de `PULL_TABLES`/subida, se corrigieron `JOIN` compuestos en tablas nuevas y se blindo el marcado de sync para tablas con conflicto compuesto `id,sucursal_id`.
- Se corrigio una desalineacion concreta en `productos`: SQLite y los formularios ya manejaban `requiere_trazabilidad`, pero Supabase no tenia la columna y el plan de subida no la enviaba. Se agrego al schema maestro y a `sync_upload_plans`.
- Se creo `docs/matriz_sync_supabase.md` con una matriz inicial de tablas criticas revisadas.
- Se agrego `npm run check:sync-schema` y se integro a `npm run qa` para detectar columnas faltantes en Supabase antes de ejecutar sync.
- Se amplio `npm run check:sync-schema` para parsear `sync_upload_plans` y validar el orden de 35 lotes contra dependencias FK criticas. Esto blinda casos como productos antes de `inventario_sucursal`, `detalle_ventas`, `promociones`, trazabilidad y ordenes de compra sugeridas.
- Falta prueba real con Supabase vacio y validacion de lotes grandes/timeouts. El backend ya tiene reintento adaptativo por lote cuando Supabase responde timeout/500/429/`57014`.
- Los comandos manuales de sync/respaldo ya no ejecutan operaciones largas directamente en el comando Tauri: validan permisos de forma ligera y delegan HTTP/SQLite/FS a `runtime::run_blocking_task`, que encapsula `spawn_blocking`.
- `get_sync_status`, `get_supabase_config`, `test_and_save_supabase_connect` y `sincronizar_desde_nube` ya no abren conexiones SQLite directamente en el controlador Tauri; incluso las validaciones de setup inicial/cajas abiertas se ejecutan dentro del bloque dedicado.
- La ejecucion de comandos externos para impresoras/perifericos quedo aislada en `process.rs`, evitando que `lib.rs` concentre timeouts, `stdout/stderr`, `kill/wait` y escape de PowerShell. Las fallas al matar/esperar procesos vencidos ya no se ignoran silenciosamente: quedan registradas en stderr para soporte.
- La construccion del ticket ESC/POS quedo aislada en `printing.rs`: tipos de payload, CP850, ancho 32/42/48, densidad, logo, IVA incluido, aviso de credito y corte de papel viven fuera del controlador Tauri.
- La lectura y logica comercial base de productos con stock quedo aislada en `products.rs`: mapper central de 29 columnas, reglas de mayoreo y promociones activas. El verificador `check:rust-sql-mappers` ahora valida el mapper en su nuevo modulo y sigue revisando que ventas/compras/inventario usen esa frontera.
- Autenticacion, cierre de sesion, actualizacion de perfil, setup inicial y CRUD/bloqueo de usuarios ya delegan SQLite/bcrypt/escrituras a `runtime::run_blocking_task`. La actualizacion del estado de sesion se conserva fuera del bloque pesado para mantener clara la frontera entre trabajo DB/CPU y estado Tauri.
- CRUD de proveedores, marcas, categorias y unidades ya delega escrituras/validaciones SQLite a `runtime::run_blocking_task`. Marcas/categorias comparten helper interno para unicidad y bloqueo de eliminacion con productos asociados; unidades conserva su manejo de `clave_sat`.
- Se agrego `check:tauri-blocking-work` al QA: evita introducir comandos Tauri nuevos con SQLite/FS/HTTP bloqueante directo. La deuda historica de comandos bloqueantes directos quedo reducida a 0.
- La generacion de identificadores/timestamps locales quedo aislada en `ids.rs`, reduciendo utilidades globales sueltas dentro de `lib.rs`.
- La introspeccion de columnas y el alta idempotente de columnas quedaron aisladas en `schema.rs`, como base para separar migraciones SQLite por dominio sin duplicar PRAGMA.
- El respaldo local/restauracion quedo aislado en `backup.rs`; mantiene transaccion, desactiva/reactiva FK de forma controlada, valida tablas criticas y ejecuta `pragma_foreign_key_check` antes de confirmar.
- Las conversiones SQLite/JSON y la serializacion de filas para sync/respaldo quedaron aisladas en `sqlite_json.rs`, evitando duplicidad entre respaldo y motor Supabase.
- Los builders HTTP y validacion de URL/key de Supabase quedaron aislados en `supabase_client.rs`; `lib.rs` conserva por ahora la orquestacion del worker y la lectura SQLite de configuracion.
- Conteos pendientes y estado runtime del worker quedaron aislados en `sync_status.rs`; `lib.rs` conserva la orquestacion de push/pull y el detalle de lotes.
- Lecturas sensibles de devoluciones, detalle de devolucion, garantias, historiales de traspasos e historiales de mermas quedaron restringidas a `ADMIN`/`SUPERADMIN`; `ADMIN` conserva alcance exclusivo de su sucursal.

### P2 - Medio

#### P2-01: Hay `freeSolo` todavia en pantallas operativas

Evidencia:

- `MermasAjustes.tsx` usaba `Autocomplete freeSolo`.
- `NuevaCompra.tsx` y `NuevoTraspaso.tsx` usaban `Autocomplete freeSolo` en flujos que afectan inventario.
- `NuevaVenta.tsx` usa `Autocomplete freeSolo`.

Riesgo:

- En POS puede ser aceptable para busqueda, pero en ajustes/mermas puede permitir texto no homologado si no se valida bien.

Correccion recomendada:

- Estado: atendido en Mermas/Ajustes.
- `MermasAjustes.tsx` ahora exige seleccionar un producto real de las opciones devueltas por backend; al escribir de nuevo limpia el producto anterior para evitar registrar una merma sobre una seleccion vieja.
- `NuevaCompra.tsx` y `NuevoTraspaso.tsx` ahora exigen seleccion real de producto desde las opciones devueltas por backend; ya no aceptan strings libres ni coincidencias en memoria para agregar productos a movimientos de stock.
- Estado: atendido en POS manteniendo velocidad de mostrador.
- `NuevaVenta.tsx` conserva `freeSolo` solo como mecanismo de captura rapida, pero `Enter` y valores libres ahora resuelven contra `buscar_productos_por_sucursal` si no hay coincidencia local exacta/confiable.
- La busqueda evita usar sugerencias viejas del debounce: solo acepta coincidencia local difusa cuando corresponde al texto debounced actual, o coincidencia exacta por codigo/id. Si no, consulta SQLite antes de agregar.
- El carrito sigue recibiendo exclusivamente `ProductoInventario` real; no strings libres.
- Backend reforzado: `validate_registrar_venta_input` ahora rechaza cantidades, precios pactados, efectivo recibido y cambio entregado no finitos o negativos antes de cualquier calculo de caja/stock.
- Backend corregido: las consultas de producto usadas por POS, compras e inventario paginado ahora seleccionan explicitamente los campos extendidos que sus mappers leen (`precio_1..4`, mayoreo, granel, ventas negativas, `requiere_trazabilidad`, caducidad, fotos y descripcion catalogo). Esto evita errores runtime por indices SQL desalineados al abrir inventario, buscar productos o cobrar productos trazables.
- QA reforzada: `npm run check:rust-sql-mappers` quedo integrado a `npm run qa` para detectar desalineaciones obvias en mappers `ProductoConStock` antes de runtime.
- Estabilizacion de busquedas de productos: `buscar_productos_por_sucursal` y `buscar_productos_para_compra` validan sesion/sucursal en el controlador y delegan SQLite a `runtime::run_blocking_task`, evitando bloquear el runtime de Tauri durante el Autocomplete.
- El contrato SQL de `ProductoConStock` quedo centralizado en `map_producto_con_stock`; el verificador de QA valida sus 29 columnas y su reutilizacion en busqueda, compra e inventario paginado.
- Se retiro del `invoke_handler` el comando legado sin paginacion `get_productos_por_sucursal`; Inventario utiliza exclusivamente `get_productos_por_sucursal_page`, reduciendo el riesgo de cargar catalogos completos en memoria.
- El cobro reutiliza `map_producto_con_stock` y normaliza con `COALESCE` los campos opcionales del producto; un articulo sin codigo de barras o clave SAT ya no debe abortar la lectura interna de `registrar_venta` por tipo `NULL`.
- La garantia local de una sola caja abierta por usuario/sucursal se replico en el esquema maestro de Supabase mediante el indice parcial unico `idx_cajas_sesiones_abierta_unica`.
- Perifericos endurecidos: la impresion de etiquetas exige rol administrativo y solo acepta la impresora configurada; la impresion de tickets valida la impresora guardada y exige caja abierta antes de enviar la secuencia de apertura del cajon. La limpieza de archivos temporales de impresion ya no se ignora silenciosamente: si falla, queda registro en stderr sin abortar una impresion ya enviada.
- Configuracion de perifericos movida a tareas bloqueantes y validada contra las impresoras instaladas, liberando la conexion SQLite antes de esperar al spooler de Windows.
- El generador ESC/POS rechaza partidas/importes no finitos, payloads excesivos y logotipos mayores a 512 KB. Cuatro pruebas unitarias cubren validacion, CP850 y apertura condicional del cajon; `cargo test` forma parte de `npm run qa`.

#### P2-02: Timers y listeners frontend en jornadas largas

Evidencia:

- `Topbar` y `Sidebar` ya no usan intervalos asíncronos para sync, notificaciones o caja; únicamente permanece el intervalo local del reloj.
- `useDialogHotkeys`, `useBarcodeScanner` y `useDebouncedValue` limpian listeners/timeouts.
- Se detectaron timeouts de foco/guardado sin cancelacion explicita en `NuevaVenta` y `SeccionApariencia`.

Correccion aplicada:

- `NuevaVenta` ahora cancela timeouts de foco del buscador, referencia de espera y efectivo recibido al desmontar/cambiar estado.
- `NuevaVenta` ahora evita `setState` tardios en consulta de caja y carga de clientes cuando el cajero cambia de modulo antes de que termine el `invoke`.
- `NuevaVenta` ahora usa locks sincronicos con `useRef` para preparar cobro, resolver busqueda y confirmar venta; esto reduce riesgo de doble cobro, doble agregado por Enter rapido o doble disparo de F10/click antes de que React propague `loading`.
- `NuevaVenta` mantiene un unico listener global de teclado montado durante la vida del componente y lee el estado vigente desde una referencia, evitando desmontar/remontar atajos en cada cambio de carrito, total o modal.
- `Caja` ahora evita actualizar su estado si la consulta inicial de caja responde despues de desmontar la vista.
- `HistorialVentas` ahora ignora respuestas tardias de listados, configuracion fiscal y detalle de venta; al abrir dos tickets rapido, solo gana la solicitud mas reciente.
- `ProductosView` e `InventarioView` ahora cierran loaders en `finally` protegido por estado activo, evitando que busquedas/paginaciones viejas dejen barras de carga atoradas o pinten datos despues de desmontar.
- `PromocionesView` ahora usa control de version de solicitud para que, al cambiar alcance/sucursales rapido, solo la ultima carga de productos/promociones pueda actualizar la pantalla.
- `NuevoTraspaso` ahora ignora respuestas tardias del historial paginado de traspasos pendientes, evitando que una pagina anterior reemplace la actual.
- `SeccionApariencia` ahora cancela el timeout de guardado visual si el componente se desmonta.
- `App.tsx` ahora envuelve las rutas lazy protegidas con `AppErrorBoundary`; un error de render en una vista muestra una pantalla recuperable con reintento/recarga en vez de dejar todo el sistema en blanco.
- Se agrego `useSerialPolling`: ejecuta una sola consulta a la vez, pausa cuando la ventana esta oculta, cancela con `AbortController` y limpia timeout/listener al desmontar.
- `Topbar` usa polling serial para sync y notificaciones; `Sidebar` lo usa para el estado de caja. Esto evita acumular peticiones si SQLite o el bridge Tauri tardan mas que el intervalo.
- `AuthContext` y `CatalogosContext` invalidan respuestas tardias mediante identificadores de solicitud. `CatalogosContext` evita invocar catalogos administrativos para el rol `USUARIO`.
- `FeedbackProvider` ahora expone `showSuccess`, `showError`, `showWarning` y `showInfo` como callbacks estables; esto evita que efectos dependientes de feedback se vuelvan a ejecutar solo porque cambió el mensaje visible.
- `FacturacionHub` dejo de montar errores temporales como `Alert` inline y usa feedback global para errores/advertencias/exito. Su carga paginada ignora respuestas tardias si la vista se desmonta durante el `invoke`.
- `ApartadosView` protege la carga inicial y la busqueda asincrona con banderas `active`, evitando setState tardio al navegar rapido.
- Se agrego y reforzo `check:frontend-lifecycle` al pipeline para impedir regresiones en polling, cleanup y control de respuestas tardias. Ahora cubre `useSerialPolling`, `Topbar`, `Sidebar`, `AuthContext`, `CatalogosContext`, `NuevaVenta`, `FacturacionHub` y `ApartadosView`.
- `npm run qa` cubre `check:sync-schema`, `check:rust-panics`, `check:rust-sql-mappers`, `check:frontend-lifecycle`, `check:frontend-heavy-imports`, TypeScript, `cargo check`, pruebas Rust y build de Vite.

Riesgo restante:

- Falta prueba manual navegando rapido entre pantallas y modales para confirmar que no hay foco tardio molesto en UI.

#### P2-03: Build frontend grande por librerias pesadas

Evidencia:

- Build incluye chunks grandes: `xlsx`, `jspdf`, `html2canvas`, `SimpleCharts`, `mui-vendor`.
- `xlsx` y `jspdf` ya se cargan bajo demanda desde acciones de exportacion en `TableActions`.
- Se agrego `LazySimpleCharts` para que Dashboard e Indicadores no importen `recharts` de forma estatica; ahora `SimpleCharts` queda como chunk diferido.
- Se agrego `check:frontend-heavy-imports` al QA para bloquear imports estaticos de `xlsx`, `jspdf`, `jspdf-autotable`, `html2canvas` y `recharts` fuera de contenedores diferidos permitidos.

Riesgo:

- Arranque lento, pantallas que parecen congelarse, mas memoria.

Correccion recomendada:

- Estado: parcialmente atendido para graficas.
- Mantener lazy-load estricto para importador, reportes PDF e impresion visual.
- Revisar en un siguiente corte si `html2canvas`/`jspdf` pueden limitarse aun mas a flujos concretos de impresion/exportacion.
- `npm run build` paso despues del cambio y muestra `LazySimpleCharts` como wrapper pequeno y `SimpleCharts` como chunk separado.

#### P2-05: Consistencia visual de tablas MUI

Evidencia:

- Habia tablas principales con encabezados, datos, acciones o detalles sin alineacion visual consistente.
- La busqueda `rg -n "<Table( |>)" src --glob "*.tsx"` detecta todas las tablas TSX actuales.
- Las listas principales de catalogos, ventas, inventario, compras, traspasos, clientes, usuarios, proveedores, promociones, facturacion, auditoria, turnos, dashboard, indicadores, reabasto y trazabilidad usan `TablePager` o paginacion backend con footer equivalente.

Correccion aplicada:

- Todas las tablas TSX detectadas tienen regla local MUI `& th, & td` con `textAlign: 'center'` y `verticalAlign: 'middle'`.
- Se reforzo `MuiTableCell` en `src/theme.ts` para centrar texto y contenido interno comun (`Box`, `Stack`, `Chip`), evitando que datos compuestos queden cargados aunque la celda este centrada.
- Productos y Punto de Venta ya tenian centrado propio; el resto de vistas fue homologado.
- Se revisaron excepciones sin `TablePager`: tablas de detalle en modales, carrito/formularios, previews limitadas del importador y tabla pequena de metodos de pago. No se paginaron porque romperian el flujo de captura o son conjuntos naturalmente cortos.
- `npm run build` paso despues de la homologacion.

Riesgo restante:

- Falta prueba visual manual en resoluciones chicas para confirmar que las tablas anchas con scroll horizontal conservan buena lectura y no compactan acciones de forma incomoda.

#### P2-04: Auditoria vieja queda desactualizada

Evidencia:

- `docs/auditoria_integral_ferre_pos.md` dice que no hay P0 confirmado.
- Esta pasada encuentra P0 en devoluciones.

Riesgo:

- Confusion de prioridades.

Correccion recomendada:

- Marcar el documento viejo como historico o actualizar encabezado con referencia a este reporte.

## Matriz Inicial De Comandos Criticos

| Comando | Dominio | Riesgo | Estado auditoria |
|---|---|---:|---|
| `registrar_venta` | Ventas/Stock/Caja | Alto | Auditado y reforzado: recalcula precio, mayoreo, promocion, costo y stock desde SQLite; ya no rechaza duplicados por precio enviado desde React antes de recalcular; valida numeros finitos en cantidad, precio pactado, efectivo y cambio; lotes parciales generan traza vendida separada; consulta de producto alineada para leer `requiere_trazabilidad` desde la columna correcta; ahora ejecuta la transaccion SQLite en `run_blocking_task` para no congelar el mostrador durante cobros pesados. Falta regresion manual completa: caja abierta, stock, promocion, mayoreo, trazabilidad, sync. |
| `cancelar_venta` | Ventas/Caja/Stock | Alto | Auditado y reforzado: transaccion atomica, exige caja abierta, venta COMPLETADA, factura no TIMBRADA, autorizador ADMIN/SUPERADMIN activo, motivo normalizado, total valido y reactiva inventario soft-deleted al devolver stock; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual de efectivo/no efectivo y doble cancelacion. |
| `abrir_caja` | Caja | Alto | Auditado y reforzado: transaccion atomica, bloquea doble caja activa, valida usuario activo, registra sesion con sync pendiente y bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual de reapertura tras cierre forzado de app. |
| `registrar_movimiento_caja` | Caja | Alto | Auditado y reforzado: exige caja ABIERTA del usuario/sucursal, normaliza motivo, bloquea egresos mayores al efectivo esperado, actualiza monto esperado desde SQLite y registra bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta prueba manual de ingreso/egreso y doble clic. |
| `cerrar_caja` | Caja | Alto | Auditado y reforzado: exige caja ABIERTA del usuario/sucursal, valida usuario activo, recalcula monto esperado desde SQLite, bloquea cierre con fisico cero cuando deberia haber efectivo y registra bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta prueba manual con diferencia de caja. |
| `get_caja_actual` | Caja | Medio | Refactorizado: valida usuario/sucursal en la capa Tauri y calcula el resumen de caja en `run_blocking_task`; reemplaza `.ok()` por `optional()` para no ocultar errores reales de SQLite. Falta prueba manual con caja abierta/cerrada. |
| `get_turnos_page` | Caja/Turnos | Medio | Refactorizado: mantiene permisos ADMIN/SUPERADMIN y scope por sucursal, pero mueve conteo, subconsultas de ventas/movimientos y armado paginado a `run_blocking_task`. Falta prueba manual con muchos turnos. |
| `get_historial_ventas` / `get_historial_ventas_page` | Ventas/Historial | Medio | Refactorizados: mantienen scope por sucursal/usuario/filtros y mueven conteo/listado a `run_blocking_task`; cliente opcional se lee con errores explicitos. Queda pendiente migrar UI a usar solo paginado si aun existe algun consumo del listado completo. |
| `get_detalle_venta` | Ventas/Historial | Medio | Refactorizado: valida acceso por sucursal y carga detalle en `run_blocking_task`, evitando bloquear el modal de detalle/reimpresion con ventas grandes. Falta prueba manual de detalle y ticket. |
| `get_bitacora_auditoria` | Auditoria | Medio | Refactorizado: conserva permiso ADMIN/SUPERADMIN y alcance por sucursal, pero mueve filtros, conteo y listado paginado a `run_blocking_task`. Falta prueba manual con bitacora grande y filtros combinados. |
| `get_dashboard_stats` | Dashboard | Medio | Refactorizado: conserva permisos ADMIN/SUPERADMIN y alcance por sucursal, pero mueve los agregados de ventas/utilidad/transacciones a `run_blocking_task`. |
| `get_productos_bajo_stock` / `get_productos_bajo_stock_page` / `get_indicador_inventario` | Inventario/Indicadores | Medio | Refactorizados: mantienen permisos y scope por sucursal, pero ejecutan consultas en `run_blocking_task`; el indicador de inventario reutiliza `query_productos_bajo_stock` directamente para evitar dependencia comando-a-comando. |
| `get_productos_mas_vendidos` | Indicadores | Medio | Refactorizado: mantiene permiso ADMIN/SUPERADMIN y alcance por sucursal, pero ejecuta el agregado de ventas/productos en `run_blocking_task`. |
| `get_indicador_ventas` | Indicadores | Medio | Refactorizado: mantiene filtros por sucursal, fechas, metodo y usuario; los agregados, desglose por metodo y productos mas vendidos corren fuera del hilo principal de Tauri. |
| `get_rentabilidad` | Indicadores | Medio/Alto | Refactorizado: mantiene filtros comerciales y scope por sucursal; el calculo de ventas, costos, utilidad, margen y top de productos corre mediante `run_blocking_task`. Falta validar manualmente con promociones, mayoreo y cancelaciones reales. |
| `get_indicador_financiero` | Indicadores | Medio/Alto | Refactorizado: mantiene filtros por sucursal, metodo y usuario; calculos de ventas por metodo, compras, caja y cuentas por cobrar se ejecutan en `run_blocking_task`. Falta prueba manual con caja/ventas/compras grandes. |
| `get_facturas_emitidas` / `get_facturas_emitidas_page` / `get_facturas_por_ventas` | Facturacion | Medio | Refactorizados: conservan permiso ADMIN/SUPERADMIN y alcance por sucursal, pero mueven listados, conteos y joins a `run_blocking_task`; mapper compartido evita divergencias entre consultas. |
| `get_historial_traspasos` / `get_historial_traspasos_page` | Traspasos | Medio | Refactorizados: conservan scope por sucursal origen/destino y filtros de estado, pero mueven listado/conteo a `run_blocking_task`; mapper compartido reduce duplicacion. |
| `get_historial_mermas` / `get_historial_mermas_page` | Inventario/Mermas | Medio | Refactorizados: conservan permisos y scope por sucursal, pero mueven joins con productos/sucursales/usuarios/movimientos a `run_blocking_task`; mapper compartido reduce duplicacion. |
| `get_devoluciones` / `get_detalle_devolucion` | Devoluciones | Medio | Refactorizados: conservan permiso ADMIN/SUPERADMIN, filtros por venta y alcance por sucursal; listados/detalles corren en `run_blocking_task` y usan mappers compartidos. |
| `get_garantias` | Garantias | Medio | Refactorizado: conserva permiso ADMIN/SUPERADMIN y scope por sucursal; join con productos, sucursales, usuarios y clientes corre en `run_blocking_task`. |
| `get_apartados` / `get_detalle_apartado` | Apartados | Medio | Refactorizados: conservan permiso ADMIN/SUPERADMIN y alcance por sucursal; listados/detalles corren en `run_blocking_task` y usan mappers compartidos. |
| `get_productos_catalogo_page` / `get_productos_catalogo` | Productos | Medio | Refactorizados: conservan permiso ADMIN/SUPERADMIN; consultas de catalogo administrativo corren en `run_blocking_task`; mapper compartido reduce riesgo de columnas divergentes. |
| `get_productos_por_sucursal_page` | Inventario | Medio | Refactorizado: conserva alcance por sucursal y paginacion; conteo/listado con promociones activas corre en `run_blocking_task`. Falta prueba manual con inventario grande. |
| `registrar_devolucion` | Devoluciones/Caja/Stock | Alto | Auditado y reforzado: P0 de password corregido, bloquea renglones duplicados en el payload, valida usuario activo, venta COMPLETADA, autorizador ADMIN/SUPERADMIN activo, cantidad ya devuelta, total valido, caja abierta para efectivo, saldo de cliente para credito, stock/trazabilidad/bitacora; devoluciones parciales de lotes conservan saldo vendido pendiente. Para credito usa una reduccion atomica en centavos y aborta si el importe supera el saldo pendiente, evitando borrar silenciosamente una porcion ya pagada. Ejecuta la transaccion en `run_blocking_task`. Falta regresion funcional completa con devolucion parcial/total y efectivo/credito. |
| `registrar_garantia` | Garantias/Trazabilidad | Alto | Auditado y reforzado: valida usuario activo, venta COMPLETADA, producto vendido, cantidad valida y bloquea garantia ABIERTA duplicada para el mismo renglon. Marca trazabilidad en garantia y registra bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual con producto trazable. |
| `resolver_garantia` | Garantias/Auditoria | Medio/Alto | Auditado y reforzado: resuelve dentro de transaccion, valida usuario activo/sucursal, bloquea garantias no ABIERTAS y registra bitacora. Para productos trazables trabaja en modo defensivo: no permite cerrar mientras el serial/lote siga en estado `GARANTIA`; primero debe definirse su destino fisico como devuelto, vendido/reemplazado o baja desde Trazabilidad. Ejecuta la transaccion en `run_blocking_task`. |
| `registrar_compra` | Compras/Inventario | Alto | Auditado y reforzado: transaccion atomica, valida proveedor/sucursal/productos, calcula total y costo promedio, suma stock, reactiva inventario soft-deleted, registra movimientos_inventario con usuario y bitacora sincronizable; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual de CPP con inventario real. |
| `registrar_traspaso` | Traspasos/Stock | Alto | Auditado y reforzado: transaccion atomica, valida usuario activo, salida solo desde sucursal permitida, descuenta origen con `stock >= cantidad`, registra kardex y bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual con sucursal destino sin inventario previo. |
| `recibir_traspaso` | Traspasos/Stock | Alto | Auditado y reforzado: solo ADMIN/SUPERADMIN, ADMIN solo destino, bloquea doble recepcion, crea/actualiza inventario destino con `ON CONFLICT`, reactiva inventario soft-deleted, mueve trazabilidad y registra bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta prueba manual de trazabilidad y recepcion real. |
| `registrar_merma_ajuste` | Inventario | Alto | Auditado y reforzado: solo ADMIN/SUPERADMIN, scope por sucursal, usuario activo, motivo minimo normalizado, descuento atomico con `stock >= cantidad`, entradas con upsert, trazabilidad de baja, kardex y bitacora sincronizable; ahora ejecuta la transaccion en `run_blocking_task`. Falta prueba manual con producto trazable. |
| `crear_apartado` | Apartados/Caja/Stock | Alto | Auditado y reforzado: transaccion atomica, valida usuario activo, cliente, sucursal, stock reservado con `stock >= cantidad`, caja abierta si hay anticipo, movimiento de inventario y bitacora. Reserva tambien los seriales/lotes requeridos y usa suma protegida en centavos para el total. Falta regresion manual de reserva/anticipo y doble clic. |
| `registrar_pago_apartado` | Apartados/Caja | Alto | Auditado y reforzado: valida payload, usuario activo, estado ABIERTO, metodo permitido, caja abierta, saldo maximo, filas afectadas y bitacora; ahora ejecuta la transaccion en `run_blocking_task`. Falta regresion manual con efectivo/tarjeta/transferencia. |
| `cancelar_apartado` | Apartados/Caja/Stock | Alto | Auditado y reforzado: valida usuario activo, motivo normalizado, estado ABIERTO, devuelve stock y libera trazabilidad reservada. El reembolso distingue efectivo de pagos electronicos: solo la parte en efectivo reduce el esperado fisico de caja. Verifica filas afectadas y registra bitacora. Falta regresion manual con pagos mixtos. |
| `liquidar_apartado` | Apartados | Alto | Auditado y reforzado: valida apartado, usuario activo, sucursal permitida, estado ABIERTO y saldo cero antes de marcar LIQUIDADO. Consume la trazabilidad reservada y reconcilia apartados legacy sin reserva previa. Falta definir/probar si la liquidacion debe generar venta formal o solo cerrar apartado pagado. |
| `crear_orden_compra_sugerida` | Reabasto | Medio/Alto | Auditado y reforzado: solo ADMIN/SUPERADMIN, scope por sucursal, usuario activo, sucursal/proveedor activos, fecha obligatoria, productos no duplicados, cantidades/costos/ventas finitos, total calculado en centavos, total positivo, filas afectadas y bitacora. Falta regresion manual de creacion desde bajo stock. |
| `actualizar_estado_orden_compra` | Reabasto/Compras/Inventario | Alto | Auditado y reforzado: al pasar a RECIBIDA crea compra real, detalle_compra, suma inventario, reactiva inventario soft-deleted, recalcula costo promedio, registra movimiento de inventario y bitacora dentro de transaccion; ahora valida usuario activo, orden valida, cantidades/costos finitos, productos no duplicados, total positivo y doble recepcion. Falta regresion manual de recibir, cancelar y reintentar recibir. |
| `get_reabasto_sugerido` / `get_ordenes_compra` | Reabasto | Medio | Refactorizado: comandos async con permisos en la capa Tauri y consultas SQLite en `run_blocking_task`, reduciendo riesgo de congelar UI al consultar inventarios grandes. |
| `registrar_producto_trazabilidad` | Trazabilidad | Medio/Alto | Auditado y reforzado: valida ADMIN/SUPERADMIN, sucursal permitida, usuario activo, producto activo en inventario, producto marcado con trazabilidad, cantidad finita/positiva y serial/lote duplicado antes de insertar. |
| `actualizar_estado_trazabilidad` | Trazabilidad | Medio | Auditado y reforzado: valida usuario activo, campos obligatorios, sucursal permitida, estado permitido y registra bitacora. Sigue pendiente definir reglas mas estrictas de transicion manual de estados si el negocio lo requiere. |
| `sync_upload_plans` | Sync | Alto | Auditado y reforzado: tablas nuevas estan en push/pull/respaldo; reabasto/trazabilidad con `on_conflict=id,sucursal_id` ahora marcan localmente por llave compuesta `id|sucursal_id`; `productos.requiere_trazabilidad` ya existe en Supabase y viaja en el batch; matriz inicial documentada en `docs/matriz_sync_supabase.md`; `npm run check:sync-schema` valida 20 tablas criticas y el orden seguro de 35 lotes contra dependencias FK. La subida completa usa lotes de 10 y reporta ID local cuando un registro unico falla. Falta prueba real contra Supabase vacio y validacion de lotes grandes. |
| `sincronizar_hacia_nube` / `subir_base_local_completa_a_nube` / `sincronizar_desde_nube` | Sync/Respaldos | Medio/Alto | Reforzados: ahora son comandos async que clonan el pool y ejecutan HTTP/SQLite mediante `runtime::run_blocking_task`, conservando permisos y validaciones. Falta prueba manual con Supabase real durante una jornada para confirmar que la UI no se congela. |
| `get_system_printers` | Perifericos/Impresion | Medio | Auditado y reforzado: exige SUPERADMIN y lista impresoras del sistema via PowerShell/WMIC en Windows o `lpstat` en Linux/macOS; ahora corre mediante `runtime::run_blocking_task` y los comandos externos tienen timeout defensivo de 8 segundos para evitar bloqueos del spooler. Falta prueba real con impresoras lentas/desconectadas. |
| `imprimir_ticket_y_abrir_caja` | Tickets/Cajon | Medio/Alto | Auditado y reforzado: genera ESC/POS RAW, permite abrir/no abrir cajon, normaliza ancho 32/42/48 y densidad; en Windows usa spooler RAW nativo; ahora construccion/envio del ticket corre mediante `runtime::run_blocking_task`. En sistemas no Windows, la limpieza del archivo temporal se registra si falla en lugar de quedar silenciada. Falta regresion con impresora 58/80mm real, logo, acentos/ñ y cajon fisico. |
| `imprimir_silencioso` | Etiquetas/Impresion | Medio | Auditado y reforzado: valida sesion y manda contenido a impresora configurada; ahora corre mediante `runtime::run_blocking_task` y los comandos externos de impresion tienen timeout defensivo de 12 segundos. La limpieza del temporal se registra si falla. Riesgo restante: usa archivo temporal y comando externo para texto; conviene migrar etiquetas a RAW/TSPL/ESC/POS por modelo si se requiere control fino por etiquetadora. |

## Checklist De Regresion Obligatoria

### Cajero

- Abrir caja.
- Vender producto normal.
- Vender producto con promocion.
- Vender producto con mayoreo.
- Vender producto trazable.
- Ajustar cantidades con flechas en productos por pieza y validar que no aparezcan residuos decimales.
- Cobrar efectivo y validar recibido/cambio.
- Reimprimir ticket sin abrir cajon.
- Intentar vender con caja cerrada.
- Intentar vender sin stock.
- Imprimir ticket de venta con impresora configurada.
- Confirmar alerta clara con impresora desconectada.

### Administrador

- Crear producto global.
- Asignar inventario por sucursal.
- Registrar compra y validar stock/costo.
- Registrar merma y validar stock.
- Enviar traspaso y recibirlo en destino.
- Crear apartado con anticipo.
- Registrar pago de apartado.
- Cancelar apartado y validar devolucion de stock.
- Registrar devolucion con password incorrecto y correcto.
- Imprimir etiqueta individual y masiva.

### Superadmin

- Ver indicadores globales.
- Revisar auditoria.
- Ejecutar sync pendiente.
- Ejecutar subida local completa en entorno vacio de Supabase.
- Verificar que ADMIN no vea otra sucursal.
- Bloquear usuario y validar login.

## Orden De Correccion Recomendado

1. Probar devoluciones completas: efectivo, tarjeta, transferencia, credito, reintegra stock y garantia.
2. Probar rehidratacion contra Supabase vacio con base local de prueba y registrar tiempos/errores por tabla.
3. Crear modo de rehidratacion Supabase con progreso por tabla, reintento desde tabla fallida y lotes configurables.
4. Ejecutar regresion de ventas/caja/inventario/traspasos.
5. Auditar modulos nuevos uno por uno y restringir cualquiera que no pase.
6. Pulir UI/UX y rendimiento despues de estabilizar negocio.

## Criterio De Cierre

- P0 corregido en backend y probado manualmente en flujo real.
- Ningun flujo de dinero/stock sin transaccion.
- Ningun comando administrativo sin validacion backend de rol/sucursal.
- Supabase puede reconstruirse desde local sin FK conflicts ni timeouts no recuperables.
- Modulos nuevos pasan checklist o quedan ocultos/restringidos.
- Documentacion vieja actualizada o marcada como historica.
