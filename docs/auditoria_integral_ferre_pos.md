# Auditoria integral Ferre-POS

Fecha: 2026-06-07

> Nota 2026-06-10: este documento queda como referencia historica. La auditoria forense actual detecto hallazgos nuevos, incluyendo un P0 en devoluciones. Usar como fuente vigente `docs/auditoria_forense_recuperacion_control_2026-06-10.md`.

## Resumen ejecutivo

Ferre-POS compila correctamente en backend y frontend:

- `cargo check`: OK.
- `npm run build`: OK.

La arquitectura actual ya tiene una base comercial solida: SQLite en WAL, pool limitado, transacciones en operaciones criticas, RBAC defensivo, stock por sucursal, sincronizacion automatica, paginacion en tablas grandes, componentes compartidos de UX y soporte para perifericos.

El riesgo principal encontrado no es de compilacion, sino operativo-contable: la cancelacion de ventas registra siempre un movimiento de caja tipo `EGRESO` por el total, sin distinguir si la venta fue en efectivo, tarjeta, transferencia o credito. Esto puede distorsionar cortes y auditorias si se interpreta como salida fisica de efectivo.

## Evidencia de linea base

### Rutas y modulos principales

- Dashboard.
- Punto de venta.
- Historial de ventas.
- Caja.
- Clientes.
- Compras.
- Traspasos.
- Inventario.
- Productos.
- Promociones.
- Facturacion.
- Proveedores.
- Marcas.
- Categorias.
- Unidades.
- Usuarios.
- Sucursales.
- Configuracion.
- Indicadores: rentabilidad, ventas, inventario y financiero.
- Migracion legacy.

### Backend auditado

Comandos criticos localizados:

- Sesion y seguridad: `iniciar_sesion`, `cerrar_sesion_local`, `get_sesion_actual`.
- Usuarios: `create_usuario`, `update_usuario`, `delete_usuario`.
- Caja: `abrir_caja`, `registrar_movimiento_caja`, `cerrar_caja`, `get_caja_actual`.
- Ventas: `registrar_venta`, `cancelar_venta`, `get_historial_ventas_page`.
- Inventario: `guardar_inventario_sucursal`, `eliminar_inventario_sucursal`.
- Compras: `registrar_compra`.
- Traspasos: `registrar_traspaso`, `recibir_traspaso`.
- Mermas: `registrar_merma_ajuste`.
- Facturacion: `get_payload_factura`, `actualizar_estado_factura`.
- Sincronizacion: `sincronizar_hacia_nube`, `subir_base_local_completa_a_nube`, `sincronizar_desde_nube`, `get_sync_status`.
- Perifericos: `get_system_printers`, `imprimir_silencioso`, `imprimir_ticket_y_abrir_caja`.
- Importacion: `seleccionar_archivo_csv_importacion`, `analizar_csv_importacion`, `importar_csv_productos_mapeado`.

## Hallazgos priorizados

### P0 - Critico

No se detecto un P0 confirmado durante esta pasada estatica. Las operaciones mas sensibles de stock, caja y roles tienen candados importantes ya implementados.

### P1 - Alto

1. Cancelacion de venta registra `EGRESO` para todos los metodos de pago.

   Estado: mitigado en backend.

   Evidencia: `cancelar_venta` inserta siempre en `caja_movimientos` con tipo `EGRESO` y concepto `DEVOLUCION EN VENTA`, sin condicionar por `metodo_pago`.

   Impacto:

   - Una cancelacion de tarjeta/transferencia/credito puede quedar representada como salida de efectivo.
   - El corte puede ser confuso aunque el calculo visible excluya esas devoluciones de egresos ordinarios.
   - La auditoria de caja mezcla devolucion fiscal/contable con retiro fisico.

   Accion aplicada:

   - Se agrego `afecta_efectivo` a `caja_movimientos`.
   - El resumen de caja e indicador financiero solo suman movimientos con `afecta_efectivo = 1`.
   - Las cancelaciones siguen dejando huella en `caja_movimientos`, pero con `afecta_efectivo = 0`.
   - Las devoluciones no efectivas usan concepto `DEVOLUCION CONTABLE`.

   Recomendacion pendiente:

   - Si `metodo_pago = EFECTIVO`, registrar `EGRESO` fisico.
   - Si `TARJETA` o `TRANSFERENCIA`, registrar movimiento separado tipo auditoria/devolucion no fisica, o campo `afecta_efectivo = 0`.
   - Si `CREDITO`, no registrar egreso; solo revertir saldo deudor y dejar bitacora de cancelacion.

2. Modelo monetario aun usa `REAL`/`f64` en backend y `number` en frontend.

   Estado: mitigado parcialmente en flujos criticos.

   Evidencia: montos de productos, caja, inventario, venta, compra y facturacion se representan como `f64`/`number`, aunque existen funciones de redondeo a centavos.

   Impacto:

   - Riesgo de desfases de centavos en acumulados grandes.
   - Dificulta auditoria contable estricta.

   Recomendacion:

   - Mantener UX con decimales, pero persistir dinero como centavos enteros o `TEXT` decimal normalizado.
   - Si no se migra aun, centralizar todo calculo en helpers de centavos y prohibir suma directa de `f64` en flujos nuevos.
   - Ya se reforzaron compras, resumen de caja, indicador financiero, payload CFDI, ticket y corte de caja para sumar/restar con helpers de centavos.

3. `create_sucursal` y `update_sucursal` no actualizan explicitamente banderas de sincronizacion.

   Estado: resuelto en backend.

   Evidencia: crean/actualizan `sucursales` sin listar `sincronizado`/`updated_at`, a diferencia de otros catalogos.

   Impacto:

   - En altas nuevas puede depender del default de migracion.
   - En actualizaciones podria no marcar cambio pendiente si la columna ya existe.

   Accion aplicada:

   - En `create_sucursal`: insertar `sincronizado = 0`, `updated_at = datetime('now')`, `eliminado = 0`.
   - En `update_sucursal`: agregar `sincronizado = 0`, `updated_at = datetime('now')`.
   - Se alineo tambien la sucursal creada durante configuracion inicial.

### P2 - Medio

4. Sincronizacion incremental robusta, pero con riesgo de conflictos silenciosos para tablas transaccionales.

   Estado: mitigado parcialmente en UI.

   Evidencia: worker push/pull corre cada 30 segundos, usa lote de 50, respeta cambios locales pendientes mas nuevos y registra notificacion de conflicto.

   Riesgo:

   - Last-write-wins puede ser aceptable para catalogos, pero no siempre para caja, ventas, inventario o movimientos.

   Recomendacion:

   - Mantener pull incremental para catalogos.
   - Para transaccionales, preferir append-only con `sync_uuid` y evitar reemplazos destructivos.
   - Mostrar en Topbar cuando existan conflictos de sincronizacion, no solo pendientes.
   - Ya se muestra estado visual rojo en Topbar cuando el worker reporta `ultimo_error`.

5. Impresion ESC/POS depende de compatibilidad de driver/encoding.

   Estado: mitigado parcialmente con perfil configurable.

   Evidencia: existe rasterizacion de logo para ESC/POS y comandos de impresion silenciosa, pero la experiencia reportada ya mostro problemas con logo, acentos, intensidad y ancho.

   Recomendacion:

   - Agregar perfil por impresora: ancho, encoding, densidad, escala de logo y corte.
   - Permitir prueba de impresion desde configuracion.
   - Transliterar fallback para impresoras que no soporten UTF-8.
   - Ya se agrego perfil de ticket: ancho, densidad y tamano de logo, mas pruebas de ticket y etiqueta.

6. Algunos modulos aun usan Autocomplete `freeSolo` por necesidad operativa.

   Estado: corregido/aceptado.

   Evidencia: venta, compra, traspasos y mermas usan busquedas libres para producto, pero el envio final queda amarrado a `producto_id`.

   Evaluacion:

   - En POS es correcto permitir busqueda libre, pero no guardar texto libre como producto.
   - Debe mantenerse estricta la seleccion final por `producto_id`.
   - Se agrego `findProductoBySearchText` para resolver Enter de forma determinista: primero codigo exacto, luego descripcion exacta y finalmente coincidencia parcial.

   Regla vigente:

   - Conservar `freeSolo` solo para busqueda.
   - Bloquear operaciones si no existe `productoSeleccionado`.
   - Mantener mensajes de minimo de caracteres.

### P3 - Bajo

7. Catalogos globales se cargan completos en `CatalogosContext`.

   Estado: aceptado como deuda baja vigilada.

   Evaluacion:

   - Correcto para sucursales, proveedores, marcas, categorias, unidades y usuarios en bases chicas/medianas.
   - Puede volverse pesado si usuarios/categorias crecen demasiado.
   - Las tablas grandes ya deben resolverse por paginacion/consulta backend; no por catalogos globales.

   Recomendacion:

   - Mantener por ahora.
   - Pasar a busqueda paginada si algun catalogo supera miles de registros.

8. UI general ya esta bastante homologa, pero conviene cerrar checklist visual.

   Estado: mitigado.

   Evidencia: existen `AsyncButton`, `ConfirmActionDialog`, `FeedbackSnackbar`, `TablePager`, `useDialogHotkeys`, patrones compartidos y paginacion.

   Validacion:

   - Los formularios principales de alta/edicion ya usan `AsyncButton` o spinner/disabled explicito.
   - Los dialogos criticos de caja, ventas, clientes, usuarios, catalogos, inventario, promociones, facturacion y etiquetas ya usan `useDialogHotkeys` o un patron de confirmacion controlado.
   - Queda como pulido continuo revisar pantallas informativas nuevas al agregarlas, no como hallazgo abierto.

## Validacion por area

### Seguridad y roles

Estado: fuerte.

Se encontro:

- Backend valida sesion activa contra actor real.
- ADMIN queda limitado por sucursal en multiples comandos.
- SUPERADMIN conserva alcance global.
- Usuarios tienen restricciones de jerarquia y proteccion de ultimo SUPERADMIN.
- Cancelaciones exigen ADMIN/SUPERADMIN y validan clave/PIN.

Riesgo residual:

- Seguir auditando cada comando nuevo para evitar depender solo de RoleGuard.

### Caja

Estado: fuerte con un ajuste contable pendiente.

Se encontro:

- No se puede abrir doble caja para mismo usuario/sucursal.
- No se registran movimientos en caja cerrada.
- No se puede cerrar caja propia ajena.
- Se bloquea cierre en cero cuando el esperado es mayor a cero.
- El calculo esperado viene de SQLite.

Riesgo:

- Cancelaciones no distinguen salida fisica de efectivo vs reversion no fisica.

### Punto de venta

Estado: fuerte.

Se encontro:

- Venta exige caja abierta.
- Backend recalcula precio desde inventario/producto.
- Promocion se recalcula en backend antes de persistir.
- Stock se descuenta con SQL atomico y `stock >= cantidad`.
- Se consolidan productos duplicados.
- Ventas a credito validan rol, cliente, limite y saldo.
- Efectivo valida recibido/cambio en backend.

Riesgo:

- Persistencia monetaria con `REAL`/`f64`.

### Inventario, compras, traspasos y mermas

Estado: fuerte.

Se encontro:

- Compra suma stock y recalcula costo promedio.
- Traspaso descuenta origen y queda `EN_TRANSITO`.
- Recepcion suma destino y valida sucursal destino para ADMIN.
- Mermas y ajustes salida bloquean stock negativo.
- Movimientos de inventario generan kardex.

Riesgo:

- Revisar politicas de recepcion parcial/rechazo parcial si el negocio lo necesita.

### Facturacion y tickets

Estado: funcional con ajustes de hardware pendientes.

Se encontro:

- Ticket preview calcula IVA incluido con subtotal `total / 1.16`.
- Credito muestra aviso legal y firma.
- Configuracion fiscal alimenta encabezado.
- Factura usa PUE/PPD segun metodo.

Riesgo:

- Impresion fisica no garantiza aun logo/acento/ancho en todos los modelos.

### Sincronizacion

Estado: avanzado.

Se encontro:

- Worker automatico cada 30 segundos.
- Push por lotes.
- Pull incremental.
- Estado de sync consultable.
- Soft delete en catalogos principales.
- `sync_uuid` en tablas transaccionales.
- WAL y `busy_timeout` configurados.

Riesgo:

- `sucursales` debe marcar sync explicitamente en create/update.
- Conflictos deben ser visibles para el usuario administrativo.

### Importador legacy

Estado: util y mejorado.

Se encontro:

- Seleccion visual de CSV.
- Analisis previo.
- Mapeo de columnas.
- Homologacion de catalogos.
- Importacion por streaming/transaccion.
- Reporte de omitidos/errores.

Riesgo:

- Debe quedar claro que el importador mapeado es el flujo principal.
- La homologacion automatica debe priorizar texto exacto antes de pedir equivalencias.

## Simulacion operativa por trabajador

### Cajero

Flujos a probar:

- Abrir caja.
- Buscar producto por codigo y descripcion.
- Escanear multiples codigos.
- Cobrar efectivo con cambio.
- Cobrar tarjeta/transferencia.
- Reimprimir ticket.
- Intentar vender sin caja abierta.
- Intentar vender producto sin stock.

Criterio:

- Puede cobrar sin mouse en el flujo principal.
- Los errores deben ser claros y no tecnicos.

### Encargado de caja

Flujos a probar:

- Registrar ingreso.
- Registrar egreso.
- Bloquear egreso mayor a esperado.
- Cancelar venta con autorizacion.
- Cerrar caja con diferencia.
- Cerrar app y recuperar caja abierta.

Criterio:

- No debe existir forma de alterar caja ajena.

### Bodeguero

Flujos a probar:

- Recibir compra.
- Hacer merma.
- Traspasar mercancia.
- Recibir traspaso destino.
- Traspaso a sucursal sin inventario previo.

Criterio:

- No debe perderse stock si hay interrupcion.

### Administrador de sucursal

Flujos a probar:

- Ver solo su sucursal.
- Crear usuario USUARIO.
- No crear ADMIN/SUPERADMIN.
- No recibir traspaso de otra sucursal.
- Ver indicadores de su sucursal.

Criterio:

- La seguridad debe fallar cerrada en frontend y backend.

### Dueño / SUPERADMIN

Flujos a probar:

- Ver todas las sucursales.
- Configurar fiscal.
- Configurar perifericos.
- Sincronizar nube/local.
- Revisar indicadores globales.
- Crear promociones globales y por sucursal.

Criterio:

- Debe tener visibilidad completa sin romper aislamiento de ADMIN.

### Contador

Flujos a probar:

- Consultar facturas.
- Generar payload CFDI.
- Revisar ticket credito.
- Validar IVA incluido.
- Cancelar venta facturada bloqueada si esta timbrada.

Criterio:

- Total de ticket, venta y payload fiscal deben cuadrar centavo a centavo.

### Soporte tecnico

Flujos a probar:

- Conectar Supabase.
- Probar impresoras.
- Cambiar impresora ticket/etiqueta.
- Restaurar nube.
- Subir base local.
- Revisar errores de sincronizacion.

Criterio:

- Errores deben ser accionables, no solo excepciones.

## Backlog recomendado

### Primer bloque: dinero y sync

1. Corregir cancelacion por metodo de pago.
2. Marcar sincronizacion explicitamente en `create_sucursal` y `update_sucursal`.
3. Mostrar conflictos de sync en Topbar/configuracion.

### Segundo bloque: impresion real

1. Validar con impresora fisica el mejor ancho: 32, 42 o 48 caracteres.
2. Ajustar densidad y tamano de logo desde Configuracion > Perifericos.
3. Agregar, si una marca lo requiere, perfiles avanzados por modelo: encoding alterno, corte y pulso de cajon.

### Tercer bloque: precision contable

1. Definir migracion gradual a centavos enteros para dinero.
2. Mantener compatibilidad leyendo `REAL` mientras se migra.
3. Extender el uso obligatorio de helpers de centavos a cualquier flujo monetario nuevo.

### Cuarto bloque: UX operativa

1. Checklist de dialogos con `Enter`/`Esc`.
2. Checklist de botones largos con `AsyncButton`.
3. Prueba manual de cajero con teclado.
4. Prueba de parpadeos en carga inicial de caja, Supabase y ventas.

## Criterios de cierre de auditoria

- Sin P0 abierto.
- P1 documentados con parche definido.
- Build frontend/backend OK.
- Flujos de caja, venta, stock y sync probados manualmente con datos de prueba.
- Reporte de simulacion por trabajador completado.
- Roadmap de parches aceptado antes de modificar logica productiva.
