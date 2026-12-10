# 05 — Flujos Principales

## Convenciones

- Todos los flujos operan contra SQLite local.
- Cada operación se envuelve en una transacción SQLite.
- El sync a Supabase es asíncrono y ocurre en segundo plano.
- `sincronizado = 0` hasta que el sync engine confirme la subida.

---

## Flujo: Venta

1. Usuario selecciona productos (código de barras, búsqueda o catálogo).
2. Por cada ítem:
   - Se valida stock en `inventario_sucursal` (si el producto controla inventario).
   - Se aplican promociones vigentes (según `promociones`, `promocion_sucursales`, `promociones_perdida_permitida`).
   - Se registra en `detalle_ventas` con `precio_unitario`, `cantidad`, `descuento`.
3. Se calcula total, se registra en `ventas`.
4. Si aplica, se registra abono en `creditos_abonos` (venta al crédito).
5. Se descuenta del inventario (`inventario_sucursal.stock -= cantidad`).
6. Si aplica, se genera `facturas_emitidas` (CFDI/factura electrónica).
7. Se imprime ticket (vía `printpdf` o integración con impresora térmica).

Transacción: `ventas` + `detalle_ventas` + `inventario_sucursal` (update stock).

---

## Flujo: Compra

1. Usuario registra compra a proveedor: `compras` con `id_proveedor`, `fecha`, `total`.
2. Se registran ítems en `detalle_compras`: `id_producto`, `cantidad`, `costo_unitario`.
3. Se actualiza `inventario_sucursal.stock += cantidad`.
4. Se actualiza `productos.costo_promedio` (promedio ponderado).
5. Se registran pagos en `pagos_compras` (pueden ser múltiples parciales).

Transacción: `compras` + `detalle_compras` + `inventario_sucursal` + `productos` (costo).

---

## Flujo: Traspaso entre Sucursales

1. Se crea `traspasos` con `id_sucursal_origen`, `id_sucursal_destino`, `estado`.
2. Se registran ítems en `detalle_traspasos`.
3. Origen: descuenta stock (`inventario_sucursal.stock -= cantidad`).
4. Destino: aumenta stock cuando el traspaso se confirma.
5. Si aplica, se registra en `movimientos_inventario`.

Transacción: `traspasos` + `detalle_traspasos` + `inventario_sucursal` (origen y destino).

---

## Flujo: Devolución

1. Usuario selecciona venta original y productos a devolver.
2. Se crea `devoluciones` con referencia a `ventas.id`.
3. Se registran ítems en `detalle_devoluciones` con `motivo`, `cantidad`, `precio_unitario`.
4. Se restituye stock (`inventario_sucursal.stock += cantidad`).
5. Si la venta fue al crédito, se ajusta `creditos_abonos`.
6. Se registra en `movimientos_inventario`.

Transacción: `devoluciones` + `detalle_devoluciones` + `inventario_sucursal`.

---

## Flujo: Cierre de Caja

1. Se cierra la sesión activa en `cajas_sesiones` (fecha_fin, total_esperado, total_realizado).
2. Se listan todos los movimientos de `caja_movimientos` de la sesión.
3. Se genera reporte de diferencias.
4. Opcional: se sube el reporte a Supabase.

No hay transacción única — el cierre es un update sobre `cajas_sesiones` y una consulta de `caja_movimientos`.

---

## Flujo: Backup

### Backup Local
1. Lee registros de `BACKUP_TABLES` (40 tablas).
2. Serializa a JSON comprimido.
3. Guarda en archivo local (`backup_ferre_pos_{fecha}.json.zip`).
4. Incluye `notificaciones` (solo local, `LOCAL_ONLY_BACKUP_TABLES`).

### Backup Remoto
1. Lee registros de `BACKUP_TABLES`.
2. Serializa a JSON.
3. Envía POST a Supabase como `backup` en una tabla de respaldo.

El backup se puede ejecutar manualmente o programado.

---

## Notas

- `movimientos_inventario` se usa como registro de auditoría para todo cambio de stock (venta, compra, traspaso, merma, ajuste, devolución).
- `bitacora_auditoria` registra operaciones críticas (inicio/cierre de sesión, cambios de precio, anulaciones).
- `garantias` se vincula a `detalle_ventas` para productos con garantía extendida.
- `apartados` funciona como una "venta diferida" — el cliente paga un anticipo y retira después.
- `cotizaciones` / `cotizacion_detalles`: cotizaciones a cliente que pueden convertirse en venta.
