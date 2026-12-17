# OT-047 · Paso 1 — Diagnóstico: IVA en compras, costos y cuentas por pagar

- Fecha: 2026-12-15 · Rama: `fix/OT-047-iva-compras` · Sin cambios en código del producto.
- Método:
  - Lectura de código.
  - Historial de git.
  - Una prueba de diagnóstico sobre `crate::init_db` que recorre los caminos reales:
    - `registrar_compra_blocking` → `post_purchase`;
    - `parse_csv_compra_truper_blocking`;
    - `parse_xml_compra_truper_blocking`;
    - `listar_compras_pendientes_blocking`.
- Dónde corrió la prueba:
  - En una **copia** del crate en el scratchpad de la sesión, con su propio `target`. No se agregó al repositorio.
  - Datos ficticios. La base temporal se borró al terminar.
  - Los payloads se armaron con el mismo JSON camelCase que envía `NuevaCompra.tsx`.
- Release: se reutiliza la traza de la compra manual hecha con el arnés en OT-035 (62 × $16.15).
  - No se repitió la importación por CSV en release: abre el diálogo nativo de Windows (`seleccionar_archivo_pedido`). La prueba sobre `init_db` ejecuta el mismo parser del backend.

## 1. Convención actual de los datos (lo que ya hay en la base)

| Origen | Qué guarda | Base |
|---|---|---|
| Importación del catálogo Truper | `productos.precio_costo` y `productos.costo_promedio` = **"precio distribuidor con IVA"**. Si falta, "sin IVA" × (1 + IVA). `lib.rs:16040-16050`; actualización de catálogo `lib.rs:17234-17242` | **CON IVA** |
| Aplicar catálogo a sucursal | `inventario_sucursal.costo_promedio` = `p.precio_distribuidor_con_iva`; `precio_venta` = `precio_publico_con_iva`. `lib.rs:16945` (y el `UPDATE inventario_sucursal` de `aplicar_sucursal_truper`, `lib.rs:16900-16960`) | **CON IVA** |
| Precios de venta (público, mayoreo, medio mayoreo, distribuidor) | Columnas `*_con_iva`. El POS vende con IVA incluido. | **CON IVA** |

Columnas de `catalogoActualizado.csv`:
- `precio` = precio público con IVA. Ejemplo PET-15X: `precio` 585.0 = "precio público con IVA" 585.00.
- El catálogo **no trae columna de costo de adquisición**. "precio distribuidor con IVA" (375.00) es un **nivel de venta**: coincide con "precio mínimo de venta" (375.00). Aun así se usa como costo.

## 2. Traza de las tres formas de capturar una compra

Producto de partida (como lo deja el catálogo):
- `precio_costo` = `costo_promedio` = 18.00 (distribuidor con IVA);
- `precio_venta` = 24.00 (público con IVA);
- stock 10 a costo 18.00.

IVA de la sucursal: 16 %. Condición: Crédito 30 días.

### 2.1 Manual: 10 piezas a $18.00 en "Costo pactado (con IVA)"

| Dato | Valor | ¿IVA? |
|---|---|---|
| Pantalla: renglón | $180.00 | con IVA (el costo se capturó con IVA, según la etiqueta) |
| Pantalla: "Subtotal sin IVA" | **$180.00** | ❌ rotulado sin IVA, pero es la suma con IVA |
| Pantalla: "Total con IVA" | **$208.80** | ❌ **IVA doble** (180 × 1.16) |
| `compras.subtotal_sin_iva` / `iva_total` / `total_con_iva` / `total` | 180.00 / 28.80 / 208.80 / **208.80** | ❌ deuda con IVA doble |
| `detalle_compras.precio_costo_pactado` | 18.0000 | con IVA |
| `detalle_compras.costo_promedio_resultante` | 18.00 | con IVA (consistente con el catálogo) |
| `inventario_sucursal.costo_promedio` | 18.00 | con IVA |
| `productos.precio_costo` / `costo_promedio` | 18.00 / 18.00 (no cambian: solo se llenan si están en 0) | con IVA |
| Cuentas por pagar | total 208.80 · saldo **208.80** | ❌ +$28.80 (+16 %) |

En release (OT-035, arnés): 62 × $16.15 dio renglón $1,001.30, "Subtotal sin IVA" $1,001.30, "Total con IVA" **$1,161.51**. Cuentas mostró pendiente **$1,161.51** y se liquidó por $1,161.51: **$160.21 de más**.

### 2.2 CSV de pedido Truper: 24 piezas, "Precio Unitario" 13.64, "Subtotal" 327.29

| Dato | Valor | ¿IVA? |
|---|---|---|
| Parser | `precio_unitario_con_iva` = 13.64, `subtotal_con_iva` = 327.29, **`subtotal` = 327.29** (`lib.rs:18169-18185`: `let subtotal = subtotal_con_iva;`) | se **asume** con IVA |
| Pantalla: "Subtotal sin IVA" / "Total con IVA" | **$327.29 / $327.29** (QA-19) | ❌ subtotal = total |
| `compras.subtotal_sin_iva` / `iva_total` / `total_con_iva` / `total` | 327.29 / **0.00** / 327.29 / 327.29 | ❌ IVA en 0 |
| `detalle_compras.precio_costo_pactado` | **13.6371** (327.29 / 24, sin redondear; `stock_operations.rs:373-377`) | se asume con IVA |
| `detalle_compras.costo_promedio_resultante` | 14.92 = (10 × 18 + 327.29) / 34 | mezcla (ver §2.4) |
| `inventario_sucursal.costo_promedio` | 14.92 | mezcla |
| `productos.precio_costo` / `costo_promedio` | 18.00 / 18.00 | con IVA |
| Kárdex `costo_unitario` | 13.64 | — |
| Cuentas por pagar | saldo **327.29** | correcto **solo si** el precio de Truper ya incluye IVA |

### 2.3 XML (CFDI) de Truper: mismo renglón, `ValorUnitario` 13.64, `Importe` 327.36, `SubTotal` 327.36, `Total` 379.74

| Dato | Valor | ¿IVA? |
|---|---|---|
| Parser | `precio_unitario` = ValorUnitario, `subtotal` = Importe (`lib.rs:18467-18470`, `18500-18503`); totales del comprobante (`lib.rs:18343-18344`) | **SIN IVA** (así lo define el CFDI) |
| Pantalla: "Subtotal sin IVA" / "Total con IVA" | $327.36 / $379.74 | ✅ |
| `compras.subtotal_sin_iva` / `iva_total` / `total_con_iva` / `total` | 327.36 / 52.38 / 379.74 / 379.74 | ✅ |
| `detalle_compras.precio_costo_pactado` | 13.6400 | **SIN IVA** |
| `costo_promedio_resultante` / `inventario_sucursal.costo_promedio` | 14.92 = (10 × 18 **con IVA** + 24 × 13.64 **sin IVA**) / 34 | ❌ mezcla de bases |
| Cuentas por pagar | saldo **379.74** | ✅ (Total del CFDI) |

### 2.4 Lectura cruzada

- **El mismo precio de Truper (13.64) da dos deudas distintas** según el archivo: 327.29 por CSV y 379.74 por XML (+16 %). Al costo promedio entra igual (14.92) en los dos casos. Una de las dos interpretaciones está mal.
- Base de "Precio Unitario" en el pedido CSV de Truper, comparada con el catálogo en los 18 renglones de `renglonaje.csv` (pedido real):
  - Precio Unitario / "distribuidor con IVA" está entre 0.75 y 0.86 (casi siempre ≈ 0.80).
  - Precio Unitario × 1.16 / "distribuidor con IVA" ≈ 0.93.
  - El archivo **no dice** si incluye IVA y no trae total con IVA.
  - **Pendiente de confirmar** con un pedido y su CFDI: si el `SubTotal` del CFDI es la suma de "Subtotal" del CSV, el CSV es **sin IVA**. En ese caso hoy las compras por CSV quedan con la deuda **13.8 % por debajo**.
  - Con `renglonaje.csv`: suma de Subtotal $11,210.56. Si es sin IVA, la deuda real es $13,004.25 (faltan $1,793.69). En QA-19 ($230,337.25) faltarían $36,853.96.
- Un costo nuevo **no actualiza `productos.precio_costo`** si ya tiene valor (`stock_operations.rs:455`); solo cambia el promedio de la sucursal. Las validaciones de venta leen primero `inventario_sucursal.costo_promedio` (`products.rs:498-499`), así que eso no rompe la validación, pero `productos.precio_costo` queda desactualizado.

## 3. Tabla "dato → dónde se guarda → con o sin IVA"

| Dato | Dónde se guarda / calcula | Con o sin IVA hoy |
|---|---|---|
| Costo de catálogo (`productos.precio_costo`, `costo_promedio`) | `lib.rs:16040-16050`, `lib.rs:17234-17242` | **Con IVA** (distribuidor con IVA) |
| Costo de sucursal al aplicar catálogo | `lib.rs:16945` (`inventario_sucursal.costo_promedio` = `precio_distribuidor_con_iva`) | **Con IVA** |
| Precio de venta y niveles | `productos.*_con_iva`, `inventario_sucursal.precio_*` | **Con IVA** |
| Costo capturado a mano | `NuevaCompra.tsx:1252` (etiqueta "Costo pactado (con IVA)", desde `0e3a0108`, 2026-09-01; antes "(sin IVA)") | Con IVA, según la etiqueta |
| Costo sugerido en recepción de reabasto | `NuevaCompra.tsx:416` (`precioCostoSugerido` = costo del producto) | Con IVA (viene del catálogo) |
| "Subtotal sin IVA" de pantalla (manual / reabasto) | `NuevaCompra.tsx:332-339` (Σ cantidad × costo), `:1419` | ❌ es con IVA, rotulado sin IVA |
| "Total con IVA" de pantalla (manual / reabasto) | `NuevaCompra.tsx:341-344` (subtotal × (1 + IVA)), `:1425` | ❌ IVA doble |
| Subtotal y total del CSV Truper | `lib.rs:18169-18185`; `NuevaCompra.tsx:506-508` | Se asume con IVA; subtotal = total |
| Costo unitario y subtotal del XML (CFDI) | `lib.rs:18467-18470`, `18500-18503`; totales `lib.rs:18343-18344` | **Sin IVA** (renglones); total con IVA |
| Payload de compra (`subtotalSinIva`, `ivaTotal`, `totalConIva`) | `NuevaCompra.tsx:790-794` | Lo que calculó la pantalla |
| `compras.subtotal_sin_iva`, `iva_total`, `total_con_iva`, `total` | `stock_operations.rs:222-264` (`resolve_purchase_tax_totals`), insert `:289-316`; `total` = `total_con_iva` | Copia del payload (manual: IVA doble; CSV: IVA 0; XML: correcto) |
| Pago automático de compra CONTADO | `stock_operations.rs:326-338` (`pagos_compras.monto` = `total_con_iva`) | Hereda el IVA doble en manual |
| `detalle_compras.precio_costo_pactado` | `stock_operations.rs:373-377`, insert `:396-410` (= `subtotal_pactado` / cantidad, sin redondear) | Manual: con IVA · CSV: "con IVA" supuesto · XML: **sin IVA** |
| `detalle_compras.costo_promedio_resultante` y `inventario_sucursal.costo_promedio` | `stock_operations.rs:378-387`, upsert `:415-449` | Promedio ponderado sin normalizar: mezcla bases |
| `productos.precio_costo` / `costo_promedio` tras compra | `stock_operations.rs:454-463` (solo si estaban en 0) | La base del primer costo |
| Saldo en Cuentas por pagar | `lib.rs:20517-20600` (`c.total − Σ pagos_compras`) | Hereda `compras.total` |
| Monto sugerido / tope del pago | `PagoCompraModal.tsx` (tope = saldo; desde OT-035 ya no se precarga) | Hereda `compras.total` |
| Indicador financiero: cuentas por pagar y compras del periodo | `lib.rs:24914-24920`, `lib.rs:24824-24830` (`SUM(c.total)`) | Hereda `compras.total` |
| Migración de totales fiscales | `lib.rs:12189-12230` (`migrate_compras_tax_totals`): compras sin columnas fiscales → `total` × 1.16; luego `total = total_con_iva` | Supone que el `total` antiguo era sin IVA |
| Validación "precio bajo costo" (precio manual) | `sales.rs:399-404`: `manual_price < product.costo_promedio` | Precio **con IVA** vs costo **en la base que tenga** |
| Promociones bajo costo | `products.rs:297`, `:319`, `:371` | Igual: precio con IVA vs costo |
| Costo guardado en la venta | `sales.rs:475` (`unit_cost` = `costo_promedio` → `detalle_ventas.costo_unitario_pactado`) | La base del costo |
| Rentabilidad | `lib.rs:24308` y `:24342` (venta = Σ cant × `precio_venta_pactado`; costo = Σ cant × `costo_unitario_pactado` o `p.precio_costo`), `lib.rs:24376` | Venta **con IVA** − costo (base mixta) |
| "Margen actual" en Inventario | `InventarioView.tsx:660-661`: (precioVenta − costoPromedio) / precioVenta | Precio con IVA vs costo de la sucursal |

## 4. Inconsistencias y su impacto en dinero

| # | Inconsistencia | Dónde | Impacto |
|---|---|---|---|
| I-1 | **IVA doble** en compras capturadas a mano y en recepciones de reabasto: costo capturado con IVA y total × 1.16 | `NuevaCompra.tsx:332-346` + `:1252` + `:416` | Deuda con el proveedor **+16 %** del importe real (OT-035: +$160.21 sobre $1,001.30). Si se paga lo que dice el sistema, se paga de más. En compras CONTADO, el pago automático se registra por el monto inflado (no mueve la caja, pero infla egresos y reportes). |
| I-2 | CSV Truper: **"Subtotal sin IVA" = "Total con IVA"** e `iva_total` = 0 (QA-19) | `lib.rs:18180` | Desglose fiscal incorrecto (IVA acreditable $0). Si "Precio Unitario" del pedido es sin IVA (por confirmar), la deuda queda **13.8 % por debajo** (QA-19: $36,853.96 de menos) y los costos entran 16 % bajos. |
| I-3 | XML (CFDI): costo de renglón **sin IVA**, mientras el catálogo y la captura manual son **con IVA** | `lib.rs:18467-18470`, `stock_operations.rs:373-387` | `costo_promedio` de la sucursal queda subvaluado hasta 13.8 % en esos productos. El candado de "precio bajo costo" deja vender hasta 16 % por debajo del costo real y la rentabilidad sale inflada. |
| I-4 | Misma mercancía, deuda distinta según el archivo (CSV 327.29 vs XML 379.74) | I-2 + I-3 | Una de las dos rutas está mal por 16 %. |
| I-5 | Venta vs costo en bases distintas cuando el costo vino del XML (o, si se decide B, de cualquier lado) | `sales.rs:399`, `products.rs:297/319/371`, `lib.rs:24308-24376`, `InventarioView.tsx:660` | Con costos con IVA, la utilidad bruta incluye el IVA del margen. Con un costo sin IVA, la utilidad se infla 16 % del costo. |
| I-6 | La migración `migrate_compras_tax_totals` multiplicó × 1.16 el `total` de las compras previas a las columnas fiscales | `lib.rs:12189-12230` | Si esas compras ya traían total con IVA, su deuda quedó con IVA doble. Se corrió una vez por base (las filas ya migradas no se tocan). |
| I-7 | El costo de catálogo es "precio distribuidor con IVA", que es un **nivel de venta** (= precio mínimo de venta), no el costo de compra a Truper | `lib.rs:16043-16050` | En `renglonaje.csv` el costo real de Truper es ≈ 0.80 × ese valor. Hasta la primera compra, el costo está sobrevaluado ~20 %: margen subestimado y el candado bajo costo bloquea de más. No es de IVA, pero define qué significa "costo". |
| I-8 | `detalle_compras.precio_costo_pactado` sin redondear (13.6371) cuando hay `subtotalPactado` | `stock_operations.rs:373-377` | Centavos; afecta reportes que multiplican por cantidad. |
| I-9 | El XML no lee `Descuento` del CFDI; `Importe` es antes de descuento | `lib.rs:18348-18372` | Si Truper factura con descuento por renglón: costo y "subtotal sin IVA" sobrevaluados, e `iva_total` = Total − SubTotal subvaluado. Por confirmar con un CFDI real. |
| I-10 | Indicador financiero (cuentas por pagar y compras del periodo) suma `compras.total` | `lib.rs:24824-24830`, `:24914-24920` | Hereda I-1, I-2 e I-6. |

## 5. Consulta de solo lectura para la copia de producción (actualizada en Paso 2 / Revisión 2)

> **Nota (OT-047 Revisión 2, 2026-12-16):** Las compras nuevas registradas a partir de 0.5.0 ya calculan totales en centavos una sola vez y normalizan el costo a la base interna CON IVA según `empresa_config_fiscal.captura_costo_base` (manual), `proveedores.precios_csv_con_iva` (CSV) y el CFDI (XML). **No se reescriben compras ni costos pasados**; esta consulta de solo lectura permite a Dev 1 y a la dueña revisar las compras previas a 0.5.0 (acotando `hasta` a la fecha/hora de instalación de 0.5.0) para decidir ajustes manuales con el proveedor.

Para Dev 1, sobre una **copia** de la base (SQLCipher abierto con la clave, en modo lectura).
- No escribe nada. Ajusta `desde` a la fecha en que se instaló la versión con `0e3a0108` (2026-09-01 o posterior) y `hasta` a la fecha de instalación de 0.5.0.
- Cuenta las compras con IVA aplicado sobre el subtotal capturado, separadas por origen.
- `de_mas_*` supone que el costo se capturó con IVA (como decía la etiqueta).
- Las compras por XML también cumplen el filtro (su `total_con_iva` ≈ subtotal × 1.16 y son correctas). La columna `razon_costo_vs_catalogo_con_iva` (costo capturado / "distribuidor con IVA") ayuda a separarlas:
  - ≥ 0.85: costo capturado con IVA (costo de catálogo ≈ 1.00, o precio Truper × 1.16 ≈ 0.87-1.00) → IVA doble.
  - < 0.85: costo sin IVA (XML con precio Truper ≈ 0.75-0.86, o captura sin IVA) → total correcto.
  - **Límite:** los casos cercanos a 0.80–0.90 conviene revisarlos compra por compra contra la factura del proveedor usando la consulta 2.

```sql
-- OT-047 · Compras históricas previas a 0.5.0 con posible IVA doble (SOLO LECTURA)
WITH params AS (
    SELECT '2026-09-01' AS desde,           -- ajustar a la fecha real de instalación de 0e3a0108
           '2026-12-31' AS hasta            -- ajustar a la fecha de instalación de 0.5.0
),
pagos AS (
    SELECT compra_id, ROUND(SUM(monto), 2) AS pagado
    FROM pagos_compras
    WHERE COALESCE(eliminado, 0) = 0
    GROUP BY compra_id
),
costo_vs_catalogo AS (
    SELECT dc.compra_id,
           ROUND(SUM(dc.cantidad * dc.precio_costo_pactado)
                 / NULLIF(SUM(dc.cantidad * NULLIF(p.precio_distribuidor_con_iva, 0)), 0), 3) AS razon
    FROM detalle_compras dc
    JOIN productos p ON p.id = dc.producto_id
    GROUP BY dc.compra_id
),
base AS (
    SELECT c.id, c.fecha, c.sucursal_id, c.condicion_pago, c.estado_pago,
           c.subtotal_sin_iva, c.iva_total, c.total_con_iva, c.total, c.iva_porcentaje,
           COALESCE(pg.pagado, 0) AS pagado,
           cv.razon AS razon_costo_vs_catalogo_con_iva,
           CASE WHEN c.id LIKE 'COMPRA-OC-%' OR c.id LIKE 'COMPRA-REABASTO-%'
                THEN 'REABASTO' ELSE 'DIRECTA' END AS origen
    FROM compras c
    CROSS JOIN params
    LEFT JOIN pagos pg ON pg.compra_id = c.id
    LEFT JOIN costo_vs_catalogo cv ON cv.compra_id = c.id
    WHERE COALESCE(c.eliminado, 0) = 0
      AND c.estado_pago <> 'COTIZACION'
      AND c.fecha >= params.desde
      AND c.fecha < params.hasta
      AND c.iva_total > 0
      AND ABS(c.total_con_iva - ROUND(c.subtotal_sin_iva * (1 + c.iva_porcentaje / 100.0), 2)) <= 0.05
)
-- 1) Resumen
SELECT origen,
       CASE WHEN razon_costo_vs_catalogo_con_iva >= 0.85 THEN 'COSTO CON IVA (IVA DOBLE)'
            WHEN razon_costo_vs_catalogo_con_iva IS NULL THEN 'SIN REFERENCIA DE CATÁLOGO'
            ELSE 'COSTO SIN IVA (probable XML; total correcto)' END AS clasificacion,
       COUNT(*)                                              AS compras,
       ROUND(SUM(total), 2)                                  AS total_registrado,
       ROUND(SUM(iva_total), 2)                              AS de_mas_si_costo_con_iva,
       ROUND(SUM(MAX(MIN(iva_total, total - pagado), 0)), 2) AS de_mas_aun_en_saldo_pendiente,
       ROUND(SUM(MAX(MIN(iva_total, pagado - subtotal_sin_iva), 0)), 2) AS de_mas_ya_registrado_como_pagado
FROM base
GROUP BY 1, 2
ORDER BY 1, 2;

-- 2) Detalle para revisar compra por compra (misma CTE; reemplazar el SELECT final por):
-- SELECT id, fecha, sucursal_id, origen, condicion_pago, estado_pago, subtotal_sin_iva, iva_total,
--        total, pagado, ROUND(total - pagado, 2) AS saldo, razon_costo_vs_catalogo_con_iva
-- FROM base ORDER BY fecha;

-- 3) Compras por CSV Truper (I-2: IVA en 0 y subtotal = total), para dimensionar si el CSV es sin IVA:
-- SELECT COUNT(*) AS compras, ROUND(SUM(total), 2) AS total_registrado,
--        ROUND(SUM(total) * 0.16, 2) AS faltante_si_el_csv_es_sin_iva
-- FROM compras
-- WHERE COALESCE(eliminado, 0) = 0 AND estado_pago <> 'COTIZACION'
--   AND iva_total = 0 AND ABS(subtotal_sin_iva - total_con_iva) <= 0.01 AND total > 0;
```

Notas:
- Validada en SQLite con datos de ejemplo de las tres rutas: el caso manual queda como IVA doble y el XML como costo sin IVA.
- `compras.eliminado` existe en bases migradas (`lib.rs:9827`). Si la copia es muy antigua y no la tiene, quitar esa condición.
- La clasificación por razón es una ayuda, no una prueba. La confirmación final es comparar contra la factura del proveedor.

## 6. Propuestas de corrección (paso 2, sujeto a la decisión D-10)

### Propuesta A: los costos del sistema son **CON IVA** (lo que ya hace el catálogo)

Corrección de código:
1. **`src/compras/components/NuevaCompra.tsx`** (manual y reabasto):
   - lo capturado es el total: `totalConIva = Σ cantidad × costo`;
   - `subtotalSinIva = totalConIva / (1 + IVA)`;
   - `ivaTotal` = diferencia;
   - cálculo en centavos;
   - corregir los rótulos del pie (líneas 332-346, 790-794, 1419-1425).
2. **CSV Truper** (`src-tauri/src/lib.rs:18169-18185` y `NuevaCompra.tsx:506-508`):
   - `subtotal` = con IVA / (1 + IVA).
   - Si se confirma que el pedido es **sin IVA**: costo unitario × (1 + IVA) y total × (1 + IVA).
3. **XML** (`lib.rs:18467-18503` o `buildCompraRowFromCsv`, `NuevaCompra.tsx:553-554`):
   - el costo de renglón que va a `precioCostoPactado` / `subtotalPactado` se pasa a con IVA (× (1 + IVA) del renglón);
   - leer `Descuento` (I-9);
   - los totales del comprobante quedan igual.
4. **`src-tauri/src/stock_operations.rs`**: validar en `resolve_purchase_tax_totals` que `total_con_iva` ≈ Σ renglones con IVA (rechazar un total ≈ Σ × 1.16, que delata IVA doble); redondear `unit_cost` (I-8).
5. Ventas y rentabilidad: **sin cambios de fórmula**; ya comparan con IVA contra con IVA. Si D-10 pide utilidad sin IVA, dividir ambos lados en el reporte, no en los datos.
6. Pruebas sobre `init_db` para las tres rutas: misma mercancía → misma deuda y mismo costo.

Migración de datos: **sí**, solo de compras.
- Compras manuales y de reabasto con IVA doble (consulta §5):
  - `total` = `total_con_iva` = `subtotal_sin_iva` capturado;
  - recalcular `subtotal_sin_iva` e `iva_total`;
  - marcar `sincronizado = 0`.
- Las ya pagadas quedan con pago de más: decisión contable (nota de crédito o saldo a favor). No se borran pagos.
- Costos de inventario de productos comprados por XML: requieren recalcular `costo_promedio`. Opción mínima: reponer el costo con IVA en la siguiente compra y dejar el histórico.
- Agregar migración local nueva y espejo en `supabase/` (columnas existentes; solo datos). `check:sync-schema` en verde.

### Propuesta B: los costos del sistema son **SIN IVA** (la ferretería acredita IVA)

Corrección de código:
1. **Catálogo** (`lib.rs:16040-16050`, `17234-17242`, `16945`): `precio_costo`, `costo_promedio` e `inventario_sucursal.costo_promedio` = "distribuidor **sin** IVA" (o con IVA / (1 + IVA)).
2. **`NuevaCompra.tsx`**:
   - rótulo "Costo pactado (sin IVA)", como antes de `0e3a0108`;
   - se conserva `total × (1 + IVA)`;
   - el costo sugerido de reabasto pasa a sin IVA (línea 416).
3. **CSV Truper** (`lib.rs:18169-18185`): si el pedido es sin IVA, renombrar y usar `subtotal` sin IVA y total × (1 + IVA). Si es con IVA, dividir.
4. **XML**: sin cambios de base (ya es sin IVA); leer `Descuento`.
5. **Comparaciones venta vs costo**: todas pasan a la misma base. Precio / (1 + IVA) frente a costo sin IVA, o costo × (1 + IVA) frente a precio:
   - `src-tauri/src/sales.rs:399-404`;
   - `src-tauri/src/products.rs:297`, `:319`, `:371` (y `find_active_promotions`);
   - `src-tauri/src/lib.rs:24308-24376` (rentabilidad);
   - `src/inventario/components/InventarioView.tsx:660-661`;
   - cualquier pantalla que muestre "margen".
6. Pruebas: bajo costo, promociones y rentabilidad con IVA 16 % y 0 %.

Migración de datos: **sí, amplia**.
- `productos.precio_costo` y `costo_promedio`, `inventario_sucursal.costo_promedio`, `detalle_compras.precio_costo_pactado` y `costo_promedio_resultante` de origen con IVA: dividir entre (1 + IVA). Excepción: los que vinieron del XML, que ya son sin IVA.
- `detalle_ventas.costo_unitario_pactado` histórico, para que la rentabilidad no mezcle bases.
- Las compras manuales desde 2026-09-01 cuyo costo se capturó con IVA también necesitan el ajuste de deuda de la propuesta A.
- Todo con `sincronizado = 0` y espejo en `supabase/`.
- Más riesgo: toca casi todas las tablas de costo y su sincronización.

### Recomendación técnica

La propuesta A sigue la convención que ya tienen el catálogo, los precios de venta y las validaciones. Corrige solo la ruta de compras y requiere migrar solo compras. La B tiene sentido fiscal si la ferretería acredita IVA, pero obliga a migrar costos e históricos de venta. Antes de cualquiera de las dos, conviene confirmar con un pedido CSV de Truper y su CFDI si el "Precio Unitario" del CSV incluye IVA: define I-2 y su monto.

## 7. Datos de prueba

- **Ninguno en la base de QA de la app.** La traza nueva corrió en una base temporal cifrada en `%TEMP%` (`ferre_pos_ot047_traza_*.db`), que la prueba borró al terminar, junto con el CSV y el XML ficticios.
- La copia del crate y su `target` quedan en el scratchpad de la sesión, fuera del repositorio.
- La compra manual de release citada en §2.1 se creó en OT-035 y quedó anotada allí: TRUPER, $1,161.51, liquidada como pago externo.
