# OT-010 — Plan (Fase A): devoluciones y caja con la regla D-1

- Rama: `fix/OT-010-devoluciones-caja`
- Estado: **propuesta para aprobación de la Arquitecta**. No se modificó código.
- Fuentes revisadas: `src-tauri/src/cash.rs`, `src-tauri/src/sales.rs` (`register_sale`, `cancel_sale`, pruebas `characterization_04` a `07`), `src-tauri/src/lib.rs` (`registrar_devolucion_blocking`, `get_turnos_page_blocking`, `registrar_pago_compra_blocking`, apartados, `migrate_caja_movimientos_afecta_efectivo`, `migrate_caja_movimientos_origen`, plan de subida de `caja_movimientos`), `src-tauri/src/notifications.rs`, `supabase/schema_ferre_pos_completo.sql`, historial de git del motivo de devolución.
- Las referencias `archivo:línea` corresponden al commit actual de la rama; en Fase B se deben localizar por nombre.

---

## 0. Hallazgos que condicionan el plan

| # | Hallazgo | Dónde | Consecuencia |
|---|---|---|---|
| H-1 | `migrate_caja_movimientos_afecta_efectivo` corre en **cada** `init_db` y pone `afecta_efectivo = 0` (con `sincronizado = 0`) a todo `caja_movimientos` con `motivo LIKE 'DEVOLUCIÓN EN VENTA #%'` y `afecta_efectivo <> 0`. | `lib.rs:9379-9396` | Revertiría la migración de OT-010 en cada arranque. En Fase B ese `UPDATE` se elimina. **Las terminales con versión vieja lo seguirán ejecutando** y revertirán las filas corregidas que reciban por pull (ver §5). |
| H-2 | Entre `dbd16d8b` (2026-05-22) y `43006051` (2026-06-18) la cancelación grababa `DEVOLUCIÓN EN VENTA #…` para **cualquier** método de pago (no existía `metodo_devolucion`; se devolvía por el método original). | historial de `lib.rs` | El motivo por sí solo **no** prueba que la devolución fue en efectivo. El criterio de migración debe cruzar con `ventas.metodo_pago` y con una fecha de corte (§4). |
| H-3 | El corte se calcula **dos veces**: `calculate_cash_summary` (`cash.rs:144`) y una copia en SQL en `get_turnos_page_blocking` (`lib.rs:20690-20716`, vista "Turnos"). | — | Ambas deben cambiar juntas o la vista Turnos y el corte dirán cosas distintas. |
| H-4 | `cajas_sesiones.monto_esperado` almacenado se mantiene de forma **incremental e incompleta**: `register_sale` suma (`sales.rs:494`, `update_open_cash_expected`), `cancel_sale` resta solo si la venta fue EFECTIVO (`sales.rs:767-783`), `registrar_pago_compra_blocking` resta (`lib.rs:20450`), `register_cash_movement` y `close_cash` lo reescriben con el calculado (`cash.rs:322`, `cash.rs:372`). **No lo tocan**: `registrar_devolucion_blocking`, `crear_apartado_blocking`, `registrar_pago_apartado_blocking`, `cancelar_apartado_blocking`. | — | Hoy el almacenado de una sesión ABIERTA ya puede diferir del calculado (alerta de $5,000 en `notifications.rs:289` y respaldo de `repair_duplicate_open_sessions` usan un valor desfasado). |
| H-5 | `cancel_sale` con `devolver_dinero = false` y venta EFECTIVO inserta un **INGRESO `afecta_efectivo = 1`** (`origen = 'CANCELACION_SIN_REEMBOLSO'`) en la caja de quien cancela. Era la compensación porque la fórmula vieja saca la venta cancelada. | `sales.rs:814-850` | Con D-1 la venta ya cuenta en su turno: ese INGRESO la **duplica**. Hay que dejar de insertarlo y neutralizar los históricos (§2, §4). |
| H-6 | Las ventas no guardan `sesion_id`: el corte atribuye ventas por `usuario_id + sucursal_id + ventana [fecha_apertura, fecha_cierre]`. | `cash.rs:148-166` | La atribución "turno donde se cobró" es la ventana del vendedor. No cambia con la cancelación (fecha y usuario de la venta no se modifican), así que D-1.1 se cumple sin tocar la atribución. |
| H-7 | Para las devoluciones, la "caja de quien devuelve" es la sesión ABIERTA de `actor.id` (el usuario en sesión), no la del `authorized_user_id`. | `sales.rs:616-641`, `lib.rs:33368-33389` | Coincide con D-1.2 si "quien devuelve" = quien opera la terminal. Se mantiene. |

---

## 1. Fórmula nueva de `calculate_cash_summary`

### 1.1 Fórmula

Todo en centavos (`money_to_cents`), como hoy en `expected_cash_amount`:

```
esperado = monto_inicial
         + Σ ventas.total      (metodo_pago = 'EFECTIVO', estado IN ('COMPLETADA','CANCELADA'),
                                 mismo usuario y sucursal, fecha dentro de la ventana de la sesión)
         + Σ caja_movimientos  (tipo = 'INGRESO', afecta_efectivo = 1, sesion_id = sesión)
         − Σ caja_movimientos  (tipo = 'EGRESO',  afecta_efectivo = 1, sesion_id = sesión)
```

Único cambio en el SQL: `AND estado = 'COMPLETADA'` → `AND estado IN ('COMPLETADA', 'CANCELADA')`. Se escribe la lista explícita (y no se quita el filtro) para que un estado futuro (p. ej. `ANULADA_SAT`) no entre por accidente. `movement_total` no cambia: ya filtra `afecta_efectivo = 1`.

La misma modificación va en el SQL de `get_turnos_page_blocking` (H-3). Recomendación para Fase B: que esa consulta reutilice una sola expresión/constante de `cash.rs` o, mínimo, una prueba que compare ambos cálculos sobre la misma base.

Lo que cambia en las **escrituras** (no en la fórmula) para cumplir D-1.2 y D-1.3:

| Operación | Hoy | Con D-1 |
|---|---|---|
| `cancel_sale`, `devolver_dinero = true`, método de devolución EFECTIVO | EGRESO `afecta_efectivo = 0` | EGRESO `afecta_efectivo = 1` en la caja abierta de quien devuelve |
| `cancel_sale`, `devolver_dinero = true`, método TARJETA / TRANSFERENCIA | EGRESO `afecta_efectivo = 0` | igual (informativo) |
| `cancel_sale`, `devolver_dinero = true`, cualquier método | resta `total` del almacenado **solo si la venta fue EFECTIVO** | sin aritmética incremental: el almacenado se recalcula (§3) |
| `cancel_sale`, `devolver_dinero = false`, venta EFECTIVO | INGRESO `afecta_efectivo = 1` | sin movimiento de caja (ver §2.1 y P-3) |

### 1.2 Casos de las pruebas de caracterización (antes → después)

Datos comunes (`create_characterization_db_real`): `CAJA-1` de `USR-1` en `SUC-1`, `monto_inicial = 500.00`. Venta de 2 piezas de `PROD-1` → `total = 100.00`.

**Caso A — `characterization_04`**: venta EFECTIVO 100, cancelada en la misma sesión con devolución EFECTIVO.

| Concepto | Antes | Después |
|---|---|---|
| `ventas_efectivo` | 0.00 (la cancelada se excluye) | 100.00 |
| EGRESO devolución | 100.00, `afecta_efectivo = 0` | 100.00, `afecta_efectivo = 1` |
| `egresos` | 0.00 | 100.00 |
| esperado calculado | 500 + 0 − 0 = **500.00** | 500 + 100 − 100 = **500.00** |
| almacenado | 500.00 (+100 venta, −100 cancelación) | 500.00 (recalculado) |

Mismo resultado final, ahora por la razón correcta.

**Caso B — `characterization_05`**: venta TARJETA 100, devolución EFECTIVO.

| Concepto | Antes | Después |
|---|---|---|
| `ventas_efectivo` | 0.00 | 0.00 (no es venta en efectivo) |
| EGRESO devolución | 100.00, `afecta_efectivo = 0` | 100.00, `afecta_efectivo = 1` |
| esperado calculado | **500.00** (falso sobrante de 100 al contar 400) | **400.00** |
| almacenado | 500.00 (no resta: la venta no era EFECTIVO) | 400.00 |

**Caso C — `characterization_06`**: venta EFECTIVO 100, devolución TRANSFERENCIA.

| Concepto | Antes | Después |
|---|---|---|
| `ventas_efectivo` | 0.00 | 100.00 |
| EGRESO devolución | 100.00, `afecta_efectivo = 0` | 100.00, `afecta_efectivo = 0` (informativo) |
| esperado calculado | **500.00** (falso faltante de 100: en caja hay 600) | **600.00** |
| almacenado | 500.00 (restó 100 aunque el efectivo se quedó) | 600.00 |

**Turno cruzado — `characterization_07`**: venta EFECTIVO 100 en `CAJA-1`; `CAJA-1` se cierra con 600.00 contados; se abre `CAJA-2` con 500.00; en `CAJA-2` se cancela la venta con devolución EFECTIVO.

| Concepto | Antes | Después |
|---|---|---|
| S1 almacenado | 600.00 | 600.00 |
| S1 calculado | **500.00** (la venta se excluye retroactivamente → faltante falso de 100 en un turno ya cerrado) | **600.00** (sin cambio tras cerrar) |
| S2 almacenado | 400.00 | 400.00 |
| S2 `egresos` | 0.00 | 100.00 |
| S2 calculado | **500.00** (el EGRESO no cuenta → sobrante falso de 100) | **400.00** |

Con devolución electrónica en S2 en lugar de efectivo, S2 quedaría en 500.00 (EGRESO informativo) y S1 en 600.00, que es el criterio de aceptación de la OT.

---

## 2. Caminos de cancelación y devolución

### 2.1 `cancel_sale` con `devolver_dinero = false` (`sales.rs:814-850`)

**Hoy**:
- Venta EFECTIVO y quien cancela tiene caja abierta → INGRESO de `total`, `afecta_efectivo = 1`, `origen = 'CANCELACION_SIN_REEMBOLSO'`, motivo `RETENCIÓN POR CANCELACIÓN SIN REEMBOLSO - VENTA #…`, en **la caja de quien cancela**.
- Venta EFECTIVO sin caja abierta → solo una entrada de bitácora (`RETENCION_SIN_SESION`).
- Venta no EFECTIVO → nada en caja.
- No toca `monto_esperado` almacenado.

Intención original: compensar que la fórmula vieja saca la venta cancelada del turno.

**Con D-1**: la venta en efectivo sigue contando en su turno y el efectivo físicamente se quedó allí. El INGRESO sobra:
- Misma sesión: hoy 500 + 0 (venta excluida) + 100 (INGRESO) = 600. Con D-1 y el INGRESO: 500 + 100 + 100 = **700** (sobrante falso). Sin el INGRESO: **600** ✔.
- Turno cruzado (venta en S1 cerrada, cancelación en S2): hoy S1 = 500 (retroactivo) y S2 = +100 que nunca entró a S2. Con D-1 y sin INGRESO: S1 = 600, S2 sin cambio ✔.

**Propuesta**: no insertar movimiento de caja en este camino. Conservar la bitácora de cancelación (ya existe la de la venta). La entrada `RETENCION_SIN_SESION` deja de tener sentido, porque no hay que asignar el efectivo a ninguna caja. Los INGRESO históricos se neutralizan en la migración (`afecta_efectivo = 1 → 0`, categoría C en §4). Alternativa: grabar un INGRESO informativo `afecta_efectivo = 0` para que la cancelación sin reembolso quede en el listado de movimientos de caja → **P-3**.

### 2.2 `cancel_sale` con `devolver_dinero = true`

**Hoy** (`sales.rs:636-641`, `745-812`):
1. Exige caja ABIERTA de quien cancela, aunque la devolución sea electrónica.
2. Venta CREDITO → `decrease_customer_debt(total)`.
3. Venta EFECTIVO → `monto_esperado -= total` en la caja de quien cancela (sin importar el método de devolución).
4. Siempre inserta EGRESO de `total` con `afecta_efectivo = 0`; motivo `DEVOLUCIÓN EN VENTA #…` si el método efectivo es EFECTIVO, si no `DEVOLUCIÓN CONTABLE EN VENTA #… (MÉTODO)`.

**Con D-1**:
- EGRESO con `afecta_efectivo = 1` si `metodo_devolucion = 'EFECTIVO'`, `0` en cualquier otro caso.
- Se elimina el paso 3 (aritmética incremental); el almacenado se recalcula al final (§3).
- Motivo nuevo para la devolución en efectivo: `DEVOLUCIÓN EN EFECTIVO EN VENTA #…`. Así H-1 (la migración vieja de las terminales sin actualizar) **no** revierte las filas nuevas, porque su `LIKE 'DEVOLUCIÓN EN VENTA #%'` ya no coincide (§5).
- Ambigüedades: venta CREDITO con devolución EFECTIVO (**P-1**) y método de devolución `CREDITO` (**P-2**).

### 2.3 Devoluciones parciales: `registrar_devolucion_blocking` (`lib.rs:33341+`)

**Hoy**:
- No hay elección de método: se devuelve por el **método original** de la venta.
- Venta EFECTIVO → exige caja abierta de quien registra e inserta EGRESO `total_devuelto`, `afecta_efectivo = 1`, `origen = 'DEVOLUCION'`, motivo `DEVOLUCIÓN PARCIAL EN VENTA #…`. **No** actualiza `monto_esperado` almacenado (H-4).
- Venta CREDITO → `decrease_customer_debt`, sin movimiento de caja.
- Venta TARJETA / TRANSFERENCIA → **ningún** movimiento de caja.
- La venta sigue `COMPLETADA` con su `total` original, así que cuenta completa en su turno y el EGRESO resta en la caja de quien devuelve.

**Con D-1**:
- EFECTIVO: ya cumple D-1.2 en el cálculo. Falta recalcular el almacenado (§3). El motivo `DEVOLUCIÓN PARCIAL…` no coincide con H-1, así que no hay riesgo de reversión.
- TARJETA / TRANSFERENCIA: D-1.3 describe la devolución electrónica como "un EGRESO con `afecta_efectivo = 0`". Hoy no se graba nada. Agregar el EGRESO informativo obligaría a exigir caja abierta para devoluciones electrónicas, cosa que hoy no se pide → **P-4**.
- Una venta TARJETA no puede devolverse parcialmente en efectivo (no hay selector). No contradice D-1, pero es asimétrico con `cancel_sale` → **P-5**.
- Ninguna parcial de la historia necesita migración: todas las de efectivo ya tienen `afecta_efectivo = 1`.

### 2.4 Otros caminos revisados (no cambian de regla)

- **Apartados** (`crear_apartado_blocking`, `registrar_pago_apartado_blocking`, `cancelar_apartado_blocking`): ya separan efectivo (`afecta_efectivo = 1`) de electrónico (`0`; `APARTADO_DEV_ELECTRONICO`). Las ventas que generan tienen `metodo_pago = 'APARTADO'`, que no entra en `ventas_efectivo`. Solo falta recalcular el almacenado (§3).
- **Pago a proveedor** (`registrar_pago_compra_blocking`): EGRESO `afecta_efectivo = 1` solo en efectivo. Cambia únicamente la resta incremental del almacenado por el recálculo.

---

## 3. `cajas_sesiones.monto_esperado` almacenado

### Usos actuales
- `notifications.rs:289` — alerta "más de $5,000 en caja" para sesiones ABIERTA.
- `cash.rs:423` `repair_duplicate_open_sessions` — al cerrar a la fuerza una sesión duplicada usa `COALESCE(monto_final_real, monto_esperado, monto_inicial)` como monto final.
- Se sincroniza a Supabase (`monto_esperado` y `monto_esperado_centavos` vía `trigger_sync_centavos.sql`); es el único "esperado" que ve la nube.
- La vista Turnos y la pantalla Caja **no** lo usan: calculan en vivo.

### Opciones

| | A. Coherente por recálculo (**recomendada**) | B. Solo foto al corte |
|---|---|---|
| ABIERTA | Tras **cada** operación que afecte la caja se escribe `monto_esperado = calculate_cash_summary(...)`. Sin sumas ni restas incrementales. | Se deja de actualizar; vale `monto_inicial` hasta el cierre. |
| CERRADA | Se escribe en `close_cash` (ya lo hace). La migración lo recalcula para las sesiones cerradas donde cambie (con respaldo). | Se escribe en `close_cash`. Los históricos se dejan como están. |
| `notifications.rs` | Sin cambios; ahora con dato correcto. | Debe pasar a calcular en vivo. |
| `repair_duplicate_open_sessions` | Sin cambios; el respaldo es correcto. | Debe calcular por sesión en Rust (deja de ser un solo `UPDATE`). |
| Supabase | Ve el esperado real en vivo de cada caja abierta y el esperado D-1 de las cerradas. | Ve `monto_inicial` en cajas abiertas y, en las históricas, el valor con el bug. |

**Justificación de A**:
- Una sola definición del esperado (la fórmula) y un invariante verificable con pruebas: `almacenado == calculate_cash_summary` después de cualquier operación.
- Corrige de paso el desfase H-4 de apartados, devoluciones parciales y pagos a proveedor.
- La nube (que la dueña consulta entre sucursales) y las alertas usan el valor correcto.
- El valor original de cada corte no se pierde: queda en la bitácora `CERRAR` (`metadata_json.monto_esperado`, `cash.rs:397-408`) y en la tabla de respaldo de la migración (§7).

**Implementación propuesta**: helper nuevo en `cash.rs`, por ejemplo `pub(crate) fn refresh_open_session_expected(tx, session_id) -> Result<CashState, AppError>`. Hace `UPDATE … SET monto_esperado = <calculado>, sincronizado = 0, updated_at … WHERE id = ? AND estado = 'ABIERTA'` y falla con `Conflict` si `affected != 1`, igual que hoy. Se llama al final de `register_sale`, `cancel_sale`, `registrar_devolucion_blocking`, `registrar_pago_compra_blocking`, `crear_apartado_blocking`, `registrar_pago_apartado_blocking` y `cancelar_apartado_blocking`, y reemplaza a `update_open_cash_expected` y a las restas sueltas.

**Límite**: la migración recalcula el almacenado **solo de sesiones CERRADA**. Una sesión ABIERTA de otra terminal todavía con versión vieja seguiría con su aritmética incremental; si una terminal nueva la recalculara, ambas pelearían el valor en cada sincronización. Las ABIERTA se corrigen solas en la terminal dueña al actualizarse (primer movimiento o cierre).

---

## 4. Migración de datos históricos

### 4.1 Criterios exactos

Movimientos candidatos (todas las condiciones de su fila):

| Categoría | Criterio | Acción |
|---|---|---|
| **A** — devolución en efectivo de venta en efectivo | `tipo = 'EGRESO'` AND `COALESCE(afecta_efectivo,1) = 0` AND `motivo LIKE 'DEVOLUCIÓN EN VENTA #%'` AND la venta referida tiene `metodo_pago = 'EFECTIVO'` | `afecta_efectivo = 1` |
| **B** — devolución en efectivo de venta electrónica (caso B) | igual que A, pero la venta referida tiene `metodo_pago <> 'EFECTIVO'` AND `ventas.fecha_cancelacion >= <fecha de corte>` | `afecta_efectivo = 1` |
| **R** — revisar, no se migra | igual que A, pero la venta no existe localmente, o es `<> 'EFECTIVO'` y se canceló antes de la fecha de corte (por H-2 pudo devolverse por el método original, electrónico) | ninguna; se lista |
| **C** — retención por cancelación sin reembolso | `tipo = 'INGRESO'` AND `COALESCE(afecta_efectivo,1) = 1` AND (`origen = 'CANCELACION_SIN_REEMBOLSO'` OR `motivo LIKE 'RETENCIÓN POR CANCELACIÓN SIN REEMBOLSO%'`) | `afecta_efectivo = 0` |

- Venta referida: `substr(motivo, 22, instr(substr(motivo, 22), ' - ') - 1)` (el prefijo `DEVOLUCIÓN EN VENTA #` mide 21 caracteres; `substr` de SQLite cuenta caracteres, no bytes). Se usa el motivo y no el `id`, porque los movimientos recientes tienen `id` UUID.
- **Fecha de corte**: la fecha en que `43006051` (2026-06-18, introduce `metodo_devolucion` y `DEVOLUCIÓN CONTABLE`) se instaló en **producción** en cada sucursal. La fecha del commit es solo una cota inferior → **P-6**.
- `origen` no se usa como criterio principal porque las filas anteriores a la columna recibieron su `origen` por un backfill basado en el prefijo del `id` (`migrate_caja_movimientos_origen`); se reporta en la consulta de diagnóstico.
- No entran: `DEVOLUCIÓN CONTABLE EN VENTA #…` (electrónica, ya en 0), `DEVOLUCIÓN PARCIAL EN VENTA #…` (ya en 1), movimientos de apartados, manuales y pagos a proveedor.

### 4.2 Consultas de prueba en seco (SOLO LECTURA)

Todas son `SELECT`/`WITH`; no escriben. Se corren con `sqlite3` o DB Browser sobre una **copia** descifrada de la base de producción. Antes de correrlas, editar `corte_metodo_devolucion` en el CTE `params`.

**Q0 — Diagnóstico de motivos** (para validar que no existan variantes sin acento o con otro prefijo):

```sql
SELECT tipo,
       COALESCE(afecta_efectivo, 1) AS afecta_efectivo,
       origen,
       substr(motivo, 1, 30) AS prefijo_motivo,
       COUNT(*) AS filas,
       ROUND(SUM(monto), 2) AS monto_total
FROM caja_movimientos
WHERE motivo LIKE '%DEVOLUCI%' OR motivo LIKE '%RETENCI%' OR origen IN ('CANCELACION_VENTA', 'CANCELACION_SIN_REEMBOLSO', 'DEVOLUCION')
GROUP BY 1, 2, 3, 4
ORDER BY filas DESC;
```

**Q1 — Movimientos que cambiarían, por categoría**:

```sql
WITH params AS (
  SELECT '2026-06-18' AS corte_metodo_devolucion   -- <-- reemplazar por la fecha real de instalación (P-6)
),
mov AS (
  SELECT cm.id, cm.sesion_id, cm.tipo, cm.monto, cm.motivo, cm.origen,
         COALESCE(cm.afecta_efectivo, 1) AS afecta,
         CASE WHEN cm.motivo LIKE 'DEVOLUCIÓN EN VENTA #%'
              THEN substr(cm.motivo, 22, instr(substr(cm.motivo, 22), ' - ') - 1)
         END AS venta_ref
  FROM caja_movimientos cm
),
clasif AS (
  SELECT m.*, v.metodo_pago AS venta_metodo, v.fecha_cancelacion,
         CASE
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL
                AND v.metodo_pago = 'EFECTIVO' THEN 'A'
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL
                AND v.metodo_pago <> 'EFECTIVO'
                AND v.fecha_cancelacion >= p.corte_metodo_devolucion THEN 'B'
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL THEN 'R'
           WHEN m.tipo = 'INGRESO' AND m.afecta = 1
                AND (m.origen = 'CANCELACION_SIN_REEMBOLSO'
                     OR m.motivo LIKE 'RETENCIÓN POR CANCELACIÓN SIN REEMBOLSO%') THEN 'C'
         END AS categoria
  FROM mov m
  CROSS JOIN params p
  LEFT JOIN ventas v ON v.id = m.venta_ref
)
SELECT categoria, venta_metodo, COUNT(*) AS movimientos, ROUND(SUM(monto), 2) AS monto_total
FROM clasif
WHERE categoria IS NOT NULL
GROUP BY categoria, venta_metodo
ORDER BY categoria, venta_metodo;
```

Para ver el detalle de una categoría, cambiar el `SELECT` final por `SELECT * FROM clasif WHERE categoria = 'R';`.

**Q2 — Impacto por sesión CERRADA** (la consulta pedida):

```sql
WITH params AS (
  SELECT '2026-06-18' AS corte_metodo_devolucion   -- <-- mismo valor que en Q1
),
mov AS (
  SELECT cm.id, cm.sesion_id, cm.tipo, cm.monto, cm.motivo, cm.origen,
         COALESCE(cm.afecta_efectivo, 1) AS afecta,
         CASE WHEN cm.motivo LIKE 'DEVOLUCIÓN EN VENTA #%'
              THEN substr(cm.motivo, 22, instr(substr(cm.motivo, 22), ' - ') - 1)
         END AS venta_ref
  FROM caja_movimientos cm
),
clasif AS (
  SELECT m.*,
         CASE
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL
                AND v.metodo_pago = 'EFECTIVO' THEN 'A'
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL
                AND v.metodo_pago <> 'EFECTIVO'
                AND v.fecha_cancelacion >= p.corte_metodo_devolucion THEN 'B'
           WHEN m.tipo = 'EGRESO' AND m.afecta = 0 AND m.venta_ref IS NOT NULL THEN 'R'
           WHEN m.tipo = 'INGRESO' AND m.afecta = 1
                AND (m.origen = 'CANCELACION_SIN_REEMBOLSO'
                     OR m.motivo LIKE 'RETENCIÓN POR CANCELACIÓN SIN REEMBOLSO%') THEN 'C'
         END AS categoria
  FROM mov m
  CROSS JOIN params p
  LEFT JOIN ventas v ON v.id = m.venta_ref
),
ses AS (
  SELECT cs.id, cs.usuario_id, cs.sucursal_id, cs.fecha_apertura, cs.fecha_cierre,
         cs.monto_inicial, cs.monto_esperado, cs.monto_final_real
  FROM cajas_sesiones cs
  WHERE cs.estado = 'CERRADA'
),
ven AS (
  SELECT s.id AS sesion_id,
         COALESCE(SUM(CASE WHEN ve.estado = 'COMPLETADA' THEN ve.total END), 0) AS ventas_actual,
         COALESCE(SUM(CASE WHEN ve.estado IN ('COMPLETADA', 'CANCELADA') THEN ve.total END), 0) AS ventas_nueva,
         COALESCE(SUM(CASE WHEN ve.estado = 'CANCELADA' THEN ve.total END), 0) AS canceladas_efectivo
  FROM ses s
  LEFT JOIN ventas ve
    ON ve.usuario_id = s.usuario_id
   AND ve.sucursal_id = s.sucursal_id
   AND ve.metodo_pago = 'EFECTIVO'
   AND ve.fecha >= s.fecha_apertura
   AND (s.fecha_cierre IS NULL OR ve.fecha <= s.fecha_cierre)
  GROUP BY s.id
),
mv AS (
  SELECT c.sesion_id,
         SUM(CASE WHEN c.tipo = 'INGRESO' AND c.afecta = 1 THEN c.monto ELSE 0 END) AS ingresos_actual,
         SUM(CASE WHEN c.tipo = 'EGRESO'  AND c.afecta = 1 THEN c.monto ELSE 0 END) AS egresos_actual,
         SUM(CASE WHEN c.categoria = 'C' THEN c.monto ELSE 0 END) AS ingresos_que_salen,
         SUM(CASE WHEN c.categoria IN ('A', 'B') THEN c.monto ELSE 0 END) AS egresos_que_entran,
         SUM(CASE WHEN c.categoria IN ('A', 'B', 'C') THEN 1 ELSE 0 END) AS movimientos_que_cambian,
         SUM(CASE WHEN c.categoria = 'R' THEN 1 ELSE 0 END) AS movimientos_a_revisar
  FROM clasif c
  GROUP BY c.sesion_id
),
calc AS (
  SELECT s.*,
         v.ventas_actual, v.ventas_nueva, v.canceladas_efectivo,
         COALESCE(m.ingresos_actual, 0) AS ingresos_actual,
         COALESCE(m.egresos_actual, 0) AS egresos_actual,
         COALESCE(m.ingresos_que_salen, 0) AS ingresos_que_salen,
         COALESCE(m.egresos_que_entran, 0) AS egresos_que_entran,
         COALESCE(m.movimientos_que_cambian, 0) AS movimientos_que_cambian,
         COALESCE(m.movimientos_a_revisar, 0) AS movimientos_a_revisar,
         -- centavos, como expected_cash_amount: cada componente se redondea a centavos y luego se suma
         CAST(ROUND(s.monto_inicial * 100) AS INTEGER)
           + CAST(ROUND(v.ventas_actual * 100) AS INTEGER)
           + CAST(ROUND(COALESCE(m.ingresos_actual, 0) * 100) AS INTEGER)
           - CAST(ROUND(COALESCE(m.egresos_actual, 0) * 100) AS INTEGER) AS esperado_actual_c,
         CAST(ROUND(s.monto_inicial * 100) AS INTEGER)
           + CAST(ROUND(v.ventas_nueva * 100) AS INTEGER)
           + CAST(ROUND((COALESCE(m.ingresos_actual, 0) - COALESCE(m.ingresos_que_salen, 0)) * 100) AS INTEGER)
           - CAST(ROUND((COALESCE(m.egresos_actual, 0) + COALESCE(m.egresos_que_entran, 0)) * 100) AS INTEGER) AS esperado_nuevo_c
  FROM ses s
  JOIN ven v ON v.sesion_id = s.id
  LEFT JOIN mv m ON m.sesion_id = s.id
)
SELECT c.id                                              AS sesion_id,
       c.fecha_apertura,
       c.fecha_cierre,
       COALESCE(u.nombre, c.usuario_id)                  AS usuario,
       COALESCE(su.nombre, c.sucursal_id)                AS sucursal,
       ROUND(c.esperado_actual_c / 100.0, 2)             AS esperado_actual_calculado,
       ROUND(c.esperado_nuevo_c / 100.0, 2)              AS esperado_nuevo_d1,
       ROUND((c.esperado_nuevo_c - c.esperado_actual_c) / 100.0, 2) AS diferencia,
       ROUND(c.monto_esperado, 2)                        AS esperado_guardado,
       ROUND(c.monto_final_real, 2)                      AS contado_al_corte,
       ROUND(c.monto_final_real - c.esperado_actual_c / 100.0, 2) AS diferencia_corte_actual,
       ROUND(c.monto_final_real - c.esperado_nuevo_c / 100.0, 2)  AS diferencia_corte_d1,
       ROUND(c.canceladas_efectivo, 2)                   AS ventas_efectivo_canceladas,
       c.movimientos_que_cambian,
       c.movimientos_a_revisar
FROM calc c
LEFT JOIN usuarios u ON u.id = c.usuario_id
LEFT JOIN sucursales su ON su.id = c.sucursal_id
-- WHERE c.esperado_nuevo_c <> c.esperado_actual_c     -- descomentar para ver solo las sesiones que cambian
ORDER BY ABS(c.esperado_nuevo_c - c.esperado_actual_c) DESC, c.fecha_apertura DESC;
```

Lectura del resultado:
- `diferencia` > 0 es típicamente una venta en efectivo cancelada después en otro turno (caso cruzado) o una retención neutralizada. `diferencia` < 0 es una devolución en efectivo que antes no restaba (caso B).
- `diferencia_corte_d1` cercana a 0 donde `diferencia_corte_actual` no lo era confirma que el bug producía el faltante o sobrante. Estos son los casos para validar con la dueña.
- `movimientos_a_revisar` > 0 indica filas de la categoría R en esa sesión; su efecto no está incluido en `esperado_nuevo_d1`.

**Q3 — Ventas en efectivo canceladas sin ningún movimiento de devolución** (anteriores a 2026-05-22 o con `RETENCION_SIN_SESION`). Con D-1 empiezan a contar en su turno sin un EGRESO que las compense en ningún lado:

```sql
SELECT v.id, v.usuario_id, v.sucursal_id, v.fecha, v.fecha_cancelacion, ROUND(v.total, 2) AS total
FROM ventas v
WHERE v.metodo_pago = 'EFECTIVO'
  AND v.estado = 'CANCELADA'
  AND NOT EXISTS (
    SELECT 1 FROM caja_movimientos cm
    WHERE cm.motivo LIKE '%VENTA #' || v.id || ' %'
  )
ORDER BY v.fecha_cancelacion DESC;
```

Ver **P-7**.

### 4.3 Migración propuesta (Fase B, idempotente)

Función nueva en `lib.rs`, `migrate_ot010_regla_caja_d1`, invocada desde `init_db` **después** de `migrate_caja_movimientos_afecta_efectivo` y de `migrate_caja_movimientos_origen`, protegida por `schema_migrations` (patrón ya usado por `migrate_devolucion_motivo`, clave `'ot010_regla_caja_d1'`). En una sola transacción:

1. Crea las tablas de respaldo (§7) si no existen.
2. Inserta en `caja_movimientos_backup_ot010` los valores previos de las filas A, B y C (`INSERT OR IGNORE`: solo el primer respaldo por fila).
3. Actualiza `afecta_efectivo` y `regla_caja_version = 2` en esas filas, con `sincronizado = 0` explícito (el trigger `trg_caja_movimientos_mark_dirty` también lo haría).
4. Recalcula `monto_esperado` de las sesiones CERRADA cuyo valor cambie: respaldo en `cajas_sesiones_backup_ot010` y luego `UPDATE … sincronizado = 0`. El cálculo se hace en Rust con `calculate_cash_summary`, no en SQL, para que use exactamente la fórmula de producción.
5. Registra un resumen en `bitacora_auditoria` (`entidad_tipo = 'CAJA'`, `accion = 'MIGRACION_OT010'`, conteos por categoría).
6. Inserta la marca en `schema_migrations`.

La fecha de corte de la categoría B se fija como constante en el código, con el valor que apruebe la Arquitecta (P-6).

---

## 5. Compatibilidad entre versiones

### 5.1 Columna `caja_movimientos.regla_caja_version`

- **Local**: `add_column_if_missing(conn, "caja_movimientos", "regla_caja_version", "INTEGER NOT NULL DEFAULT 2")`. La migración (§4.3) deja en `1` solo las filas de la categoría R. Todo lo demás ya es conforme con D-1: manuales, apartados, pagos, parciales y devoluciones contables. Las inserciones nuevas toman `2` por defecto, sin tocar cada `INSERT`.
- **Remoto** (archivo nuevo en `supabase/`): `alter table public.caja_movimientos add column if not exists regla_caja_version smallint not null default 1;`. Las terminales viejas no envían la columna, así que sus filas nuevas llegan con `1`.
- **Sincronización**: agregar `cm.regla_caja_version` al SELECT de subida de `caja_movimientos` en `sync_upload_plans` (`lib.rs:31035-31049`) y a la cobertura de `check:sync-schema`. El pull ya ignora columnas remotas que no existen localmente (`apply_remote_delta_rows`, filtro por `local_columns`), así que las terminales viejas no fallan al recibirla.

Significado: `2` = "`afecta_efectivo` de esta fila es correcto según D-1"; `1` = "grabada con la regla vieja o sin revisar".

### 5.2 Detección de terminales desactualizadas

- Filas con `regla_caja_version = 1` y `updated_at` posterior a la instalación en esa sucursal = una terminal vieja sigue grabando. Se propone una consulta en el reporte de conciliación (OT-004) o una alerta en `notifications.rs`: "Hay movimientos de caja grabados con la regla anterior en {sucursal}; actualiza las terminales".
- La versión **no protege** contra el revertido de H-1: si una terminal vieja ejecuta su `UPDATE` sobre una fila ya corregida, el upsert remoto cambia `afecta_efectivo` a `0` pero conserva `regla_caja_version = 2` (la terminal vieja no envía esa columna). Una fila `v2` con motivo de devolución en efectivo y `afecta_efectivo = 0` es la firma de ese revertido.

### 5.3 Revertido por terminales viejas (riesgo principal) y mitigación

1. Las devoluciones en efectivo **nuevas** usan el motivo `DEVOLUCIÓN EN EFECTIVO EN VENTA #…`, que la migración vieja no reconoce: no se pueden revertir.
2. Las filas **históricas** corregidas conservan su motivo y sí pueden revertirse mientras exista una terminal vieja en la sucursal. Mitigación propuesta: un paso de reparación idempotente y barato (solo filas de las categorías A, B y C, o con la firma de revertido) que corre al arrancar y antes de `close_cash` y que reutiliza la misma función y el mismo respaldo (`INSERT OR IGNORE`). Converge cuando todas las terminales estén actualizadas. Esto convive con el criterio "la migración se ejecuta una sola vez": la migración guardada en `schema_migrations` hace el respaldo y el recálculo de cerradas una vez; la reparación solo vuelve a aplicar la regla de fila → **P-8**.
3. Alternativa más simple: reescribir también el motivo de las filas históricas al prefijo nuevo (guardando el original en el respaldo). Elimina el revertido, pero modifica texto histórico → incluida en **P-8**.
4. Operativa: instalar primero en Centro (como dice la OT) y actualizar las demás terminales en una ventana corta.

### 5.4 Sesión con movimientos de ambas versiones

- **Terminal que se actualiza con la sesión abierta**: la migración al arrancar corrige las filas viejas de esa sesión, y el primer movimiento o el cierre recalcula el almacenado. El corte queda completo con D-1. No hay mezcla efectiva.
- **Fila v1 que llega por pull a una sesión ya en D-1** (raro: el mismo usuario operando en una terminal vieja contra la misma sesión): hasta que corra la reparación, el EGRESO no resta y la venta cancelada sí cuenta → sobrante falso por ese monto. La reparación antes de `close_cash` lo corrige antes del corte.
- **Sesión abierta en una terminal vieja**: su corte lo calcula la versión vieja con su propia fórmula, y sus filas suben como v1. Al cerrarse, su `monto_esperado` viene con la fórmula vieja. La migración de las terminales nuevas no recalcula sesiones ya marcadas en `schema_migrations`, así que esa sesión queda con el valor viejo. Se propone que la reparación también recalcule el almacenado de sesiones CERRADA que tengan filas v1 corregidas en ese paso.

---

## 6. Archivos y funciones de la Fase B

### 6.1 Código

| Archivo | Función | Cambio |
|---|---|---|
| `src-tauri/src/cash.rs` | `calculate_cash_summary` | `estado IN ('COMPLETADA','CANCELADA')` |
| `src-tauri/src/cash.rs` | nueva `refresh_open_session_expected` | recálculo y escritura del almacenado de una sesión ABIERTA |
| `src-tauri/src/cash.rs` | nueva `apply_regla_d1_movimientos` (nombre a definir) | clasificación A/B/C, respaldo y actualización idempotente; la usan la migración y la reparación |
| `src-tauri/src/cash.rs` | `close_cash` | ejecutar la reparación de la sesión antes de calcular (P-8) |
| `src-tauri/src/sales.rs` | `cancel_sale` | `afecta_efectivo` según el método de devolución; motivo nuevo para efectivo; quitar la resta incremental; quitar el INGRESO de retención (P-3); llamar a `refresh_open_session_expected`; resolver P-1 y P-2 |
| `src-tauri/src/sales.rs` | `register_sale` / `update_open_cash_expected` | reemplazar la suma incremental por el recálculo |
| `src-tauri/src/lib.rs` | `migrate_caja_movimientos_afecta_efectivo` | eliminar el `UPDATE` (conservar `add_column_if_missing`) |
| `src-tauri/src/lib.rs` | nueva `migrate_ot010_regla_caja_d1` + llamada en `init_db` | §4.3 y §5.1 |
| `src-tauri/src/lib.rs` | `get_turnos_page_blocking` | `estado IN ('COMPLETADA','CANCELADA')` en la subconsulta de `ventas_efectivo` |
| `src-tauri/src/lib.rs` | `registrar_devolucion_blocking` | recálculo del almacenado; P-4 y P-5 |
| `src-tauri/src/lib.rs` | `registrar_pago_compra_blocking` | reemplazar la resta incremental por el recálculo |
| `src-tauri/src/lib.rs` | `crear_apartado_blocking`, `registrar_pago_apartado_blocking`, `cancelar_apartado_blocking` | llamar al recálculo tras insertar su movimiento |
| `src-tauri/src/lib.rs` | `sync_upload_plans` (plan de `caja_movimientos`) | subir `regla_caja_version` |
| `supabase/` (archivo nuevo, p. ej. `migracion_ot010_regla_caja.sql`) | — | columna `regla_caja_version smallint not null default 1` |
| `scripts/check-sync-schema.mjs` | cobertura de columnas | incluir `regla_caja_version` si el checker la exige |

No se toca el frontend: la pantalla Caja y la vista Turnos solo muestran lo que devuelve el backend.

### 6.2 Pruebas que cambian de aserción

| Prueba | Aserción actual → nueva |
|---|---|
| `sales.rs` `characterization_04_…` | `ventas_efectivo` 0 → 100; `egresos` 0 → 100; esperado 500 y almacenado 500 se mantienen; quitar el comentario de bug |
| `sales.rs` `characterization_05_…` | `afecta_efectivo` 0 → 1; almacenado 500 → 400; `egresos` 0 → 100; esperado 500 → 400 |
| `sales.rs` `characterization_06_…` | `afecta_efectivo` sigue en 0; almacenado 500 → 600; `ventas_efectivo` 0 → 100; esperado 500 → 600 |
| `sales.rs` `characterization_07_…` | S1 calculado 500 → 600 (`ventas_efectivo` 0 → 100); S2 `egresos` 0 → 100 y calculado 500 → 400; almacenados 600 / 400 se mantienen; renombrar a `…_only_affects_refund_session` |
| `sales.rs` `cash_cancellation_restores_stock_and_expected_cash_once` | `COUNT(*) … afecta_efectivo = 0` 1 → 0 (el EGRESO de devolución en efectivo ahora es 1); almacenado 0 se mantiene |
| `cash.rs` `summary_ignores_non_cash_movements_and_cancelled_sales` | la venta EFECTIVO CANCELADA de 200 ahora cuenta: `ventas_efectivo` 50.25 → 250.25, esperado 155.30 → 355.30; renombrar a `summary_counts_cancelled_cash_sales_and_ignores_non_cash_movements` |

Sin cambio esperado: `characterization_01` a `03` y `08` (inventario y kárdex), pruebas de apartados y pruebas de `pago_compra` de `lib.rs` (sus sesiones parten con `monto_esperado = monto_inicial`, así que el recálculo da lo mismo). Se confirmará al correr `cargo test`.

### 6.3 Pruebas nuevas (sobre `crate::init_db`)

1. Cancelación sin reembolso, venta EFECTIVO, misma sesión: esperado 600 y ningún INGRESO de retención.
2. Cancelación sin reembolso, turno cruzado: S1 cerrada sigue en 600 y S2 no cambia.
3. Turno cruzado con devolución TRANSFERENCIA: S1 600 y S2 500 (EGRESO informativo).
4. Devolución parcial en efectivo: el almacenado se recalcula (hoy queda desfasado).
5. Invariante: después de venta, cancelación, devolución parcial, movimiento manual, pago a proveedor y apartado, `cajas_sesiones.monto_esperado == calculate_cash_summary(...).monto_esperado_actual`.
6. `get_turnos_page_blocking` y `calculate_cash_summary` dan el mismo esperado para las mismas sesiones (incluida una con venta cancelada).
7. Migración: con filas A, B, C y R sembradas, aplica solo A, B y C; respalda los valores previos; deja `sincronizado = 0` y `regla_caja_version = 2`; una segunda ejecución no cambia nada (idempotencia).
8. Migración vieja neutralizada: después de `init_db` dos veces, una fila A corregida sigue con `afecta_efectivo = 1`.
9. Reparación: una fila corregida que vuelve a `afecta_efectivo = 0` (simulando una terminal vieja) se corrige antes de `close_cash` (si se aprueba P-8).
10. Reversión: el script de §7 restaura exactamente los valores respaldados.

---

## 7. Riesgos y plan de reversión

### 7.1 Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Clasificar como efectivo una devolución histórica electrónica (H-2) | Esperado histórico más bajo de lo real | Categoría R sin migrar; fecha de corte aprobada (P-6); Q1 y Q2 revisadas antes de liberar |
| Terminales viejas revierten filas históricas (H-1) | Cortes y nube con valores alternando | Motivo nuevo para filas nuevas; reparación idempotente; ventana corta de actualización (§5.3) |
| Vista Turnos y corte con fórmulas distintas | Reportes contradictorios | Cambio simultáneo y prueba 6 |
| Cambio visible en cortes históricos y en el indicador financiero (`get_indicador_financiero_blocking` suma egresos con `afecta_efectivo = 1`) | Preguntas de la dueña sobre turnos pasados | Validar con Q2 en la copia de producción; comunicar el cambio; reportes antes/después |
| Ventas canceladas sin movimiento (Q3) aparecen en su turno | Faltante falso en el turno donde se devolvió el dinero | Pendiente de decisión (P-7) |
| Doble subida: cada terminal migra las mismas filas | Más egress y escrituras repetidas con el mismo valor | Volumen bajo (decenas o cientos de filas); los valores son idénticos |

### 7.2 Respaldo

```sql
CREATE TABLE IF NOT EXISTS caja_movimientos_backup_ot010 (
  id TEXT PRIMARY KEY,                    -- caja_movimientos.id
  sesion_id TEXT NOT NULL,
  categoria TEXT NOT NULL,                -- 'A' | 'B' | 'C'
  afecta_efectivo_anterior INTEGER,
  regla_caja_version_anterior INTEGER,
  motivo_anterior TEXT NOT NULL,
  sincronizado_anterior INTEGER,
  updated_at_anterior TEXT,
  migrado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cajas_sesiones_backup_ot010 (
  id TEXT PRIMARY KEY,                    -- cajas_sesiones.id
  monto_esperado_anterior REAL NOT NULL,
  monto_esperado_nuevo REAL NOT NULL,
  sincronizado_anterior INTEGER,
  updated_at_anterior TEXT,
  migrado_en TEXT NOT NULL DEFAULT (datetime('now'))
);
```

Son tablas locales: **no** se agregan a `SYNC_TABLES`. Cada terminal guarda su propio respaldo.

### 7.3 Reversión

1. Reinstalar la versión anterior en todas las terminales de la sucursal. Si no se hace, la versión nueva vuelve a aplicar la regla al arrancar.
2. En cada terminal, ejecutar (dentro de una transacción):

```sql
UPDATE caja_movimientos
SET afecta_efectivo = (SELECT b.afecta_efectivo_anterior FROM caja_movimientos_backup_ot010 b WHERE b.id = caja_movimientos.id),
    motivo          = (SELECT b.motivo_anterior          FROM caja_movimientos_backup_ot010 b WHERE b.id = caja_movimientos.id),
    sincronizado = 0,
    updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
WHERE id IN (SELECT id FROM caja_movimientos_backup_ot010);

UPDATE cajas_sesiones
SET monto_esperado = (SELECT b.monto_esperado_anterior FROM cajas_sesiones_backup_ot010 b WHERE b.id = cajas_sesiones.id),
    sincronizado = 0,
    updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
WHERE id IN (SELECT id FROM cajas_sesiones_backup_ot010);

DELETE FROM schema_migrations WHERE migration = 'ot010_regla_caja_d1';
```

   Con la versión anterior instalada, su `migrate_caja_movimientos_afecta_efectivo` también deja en 0 los EGRESO `DEVOLUCIÓN EN VENTA #` al arrancar, lo que coincide con el estado previo. `regla_caja_version` puede quedarse (la versión anterior la ignora).
3. Las filas creadas por la versión nueva después de la migración (motivo `DEVOLUCIÓN EN EFECTIVO EN VENTA #…`, `afecta_efectivo = 1`) no están en el respaldo. Con la fórmula vieja contarían doble (la venta cancelada sale del turno y además resta el EGRESO). Hay que listarlas y decidir caso por caso:

```sql
SELECT id, sesion_id, monto, motivo, updated_at
FROM caja_movimientos
WHERE motivo LIKE 'DEVOLUCIÓN EN EFECTIVO EN VENTA #%';
```

4. Verificación: repetir Q2. `esperado_actual_calculado` debe coincidir con el valor obtenido antes de instalar.

---

## 8. Preguntas para la Arquitecta

- **P-1 — Venta a CRÉDITO cancelada con devolución en EFECTIVO.** Hoy `cancel_sale` reduce la deuda del cliente **y**, con D-1.2, además sacaría `total` de la caja. Si el cliente no había abonado, recibiría el beneficio dos veces. ¿Se prohíbe `metodo_devolucion = 'EFECTIVO'` para ventas CREDITO? ¿Se limita a lo abonado? ¿O D-1.2 aplica tal cual?
- **P-2 — Método de devolución `CREDITO`** (lo ofrece la interfaz, `HistorialVentas.tsx:839`). Hoy, en una venta EFECTIVO o TARJETA, solo graba un EGRESO informativo y no genera saldo a favor. ¿Se trata como devolución electrónica (`afecta_efectivo = 0`) o significa "saldo a favor del cliente" y requiere otra lógica?
- **P-3 — Cancelación sin reembolso.** ¿Basta con no insertar movimiento (propuesta) o se quiere un INGRESO informativo `afecta_efectivo = 0` para trazabilidad? ¿La migración neutraliza los INGRESO históricos de retención (categoría C)? D-1 no menciona este camino; sin neutralizarlos, las sesiones con retención quedarían con sobrante falso.
- **P-4 — Devolución parcial electrónica.** D-1.3 dice "EGRESO con `afecta_efectivo = 0`", pero `registrar_devolucion` no graba nada para TARJETA y TRANSFERENCIA y no exige caja abierta. ¿Se agrega el EGRESO informativo (y entonces exigir caja abierta, o grabarlo solo si hay una)?
- **P-5 — Devolución parcial de una venta electrónica en efectivo.** Hoy no es posible (no hay selector de método). ¿Se agrega por simetría con `cancel_sale` o queda fuera de alcance?
- **P-6 — Fecha de corte para la categoría B.** ¿En qué fecha se instaló en producción, en cada sucursal, la versión con `metodo_devolucion` (commit `43006051`, 2026-06-18 o posterior)? Las devoluciones `DEVOLUCIÓN EN VENTA #` de ventas no EFECTIVO canceladas antes de esa fecha se dejan sin migrar (categoría R).
- **P-7 — Ventas en efectivo canceladas sin movimiento de devolución (Q3).** Con D-1 empiezan a contar en su turno y nada las resta. ¿Se aceptan como están (reportando la lista), se crean EGRESO históricos sintéticos, o se excluyen del recálculo de cerradas?
- **P-8 — Reparación continua contra el revertido de terminales viejas.** ¿Se aprueba un paso idempotente al arrancar y antes de `close_cash`, además de la migración única? ¿O se prefiere reescribir el motivo de las filas históricas al prefijo nuevo (sin reparación, pero modificando texto histórico)?
- **P-9 — `monto_esperado` almacenado.** ¿Se aprueba la opción A (coherente por recálculo, incluida la reescritura de sesiones CERRADA con respaldo) frente a la B (foto al corte)? Si alguna consulta o tablero de Supabase lee `monto_esperado` como "lo que se le pidió al cajero al corte", la opción A cambia su significado para las sesiones históricas.
- **P-10 — "Caja de quien devuelve".** Se interpreta como la caja abierta del usuario en sesión que registra la operación (`actor.id`), no la de quien autoriza con clave. ¿Es correcto?

---

## 9. Decisiones de la Arquitecta (2026-12-12) — el plan queda APROBADO con estos cambios

### 9.1 Resultado de Q0-Q3 sobre la copia de producción del 11-oct-2026 (Matriz + Centro)
| Consulta | Resultado |
|---|---|
| Q1 | **Solo categoría A**: 35 movimientos, $32,882.68. **0 en B, 0 en C, 0 en R.** |
| Q2 | 83 sesiones cerradas; **solo 9 cambian** y todas, salvo una de septiembre con diferencia 0, son del arranque de Centro (10 a 14 de julio de 2026). Desde agosto ninguna sesión cambia. En 4 de esas sesiones la fórmula D-1 explica exactamente lo contado (`diferencia_corte_d1 = 0`). |
| Q3 | 1 venta de $18.00 (14-jul-2026). |
| Otros | Ventas canceladas: solo EFECTIVO (36). Devoluciones "CONTABLE": 0. Ventas CREDITO canceladas con devolución: 0. Retenciones sin reembolso: 0. Devoluciones parciales: 2, ambas en efectivo. |
Conclusión: en la práctica solo se cancelan ventas en efectivo devueltas en efectivo; los caminos ambiguos (P-1 a P-5) **no tienen historia**. Antes de liberar 0.4.0, Dev 1 repite Q0-Q3 sobre copias recientes de las 3 sucursales (incluida La Ciénega); si aparecen filas B, C o R, se revisan antes de instalar.

### 9.2 Respuestas
- **P-1 → Prohibir.** `cancel_sale` rechaza `metodo_devolucion = 'EFECTIVO'` cuando la venta es CREDITO: "Las ventas a crédito se cancelan reduciendo la deuda del cliente. Si el cliente ya había pagado, registra la devolución como egreso de caja." (Sin historia; evita el doble beneficio.)
- **P-2 → Rechazar `metodo_devolucion = 'CREDITO'`** en el backend con "La devolución a saldo a favor aún no está disponible." y quitar la opción de `HistorialVentas.tsx` (único archivo de frontend permitido). "Saldo a favor del cliente" pasa al backlog. Nunca se ha usado.
- **P-3 → Sin movimiento.** `devolver_dinero = false` no inserta nada en caja; la trazabilidad queda en la bitácora de la cancelación. Se elimina la entrada `RETENCION_SIN_SESION`. No hay históricos C que neutralizar; la regla de la categoría C se conserva en la migración por si aparecen en otras sucursales.
- **P-4 → EGRESO informativo solo si hay caja abierta.** La devolución parcial electrónica no exige caja; si quien la registra tiene caja abierta, se graba el EGRESO con `afecta_efectivo = 0`.
- **P-5 → Fuera de alcance.** Backlog.
- **P-6 → Corte = 2026-06-18** (fecha del commit). En la copia no hay filas B ni R, así que la fecha no cambia nada. Si en las copias recientes aparecen, se revisan una por una.
- **P-7 → Se acepta y se reporta.** Sin EGRESO sintético. La migración escribe la lista (Q3) en la bitácora `MIGRACION_OT010`.
- **P-8 → Reescribir el motivo, sin reparación continua.** La migración cambia el prefijo de las filas A y B a `DEVOLUCIÓN EN EFECTIVO EN VENTA #` (guardando el motivo original en el respaldo). Así la migración vieja (H-1) no las puede revertir. Regla operativa: **todas las terminales de una sucursal se actualizan el mismo día** (Matriz tiene 2).
- **P-9 → Opción A solo para sesiones ABIERTAS. Las CERRADAS no se reescriben.** Su `monto_esperado` almacenado es lo que se le pidió al cajero al cerrar (dato de auditoría) y se conserva. La vista Turnos y el corte se calculan con la fórmula nueva y lo mostrarán distinto solo en las 9 sesiones de julio; se documenta. Consecuencia: se elimina `cajas_sesiones_backup_ot010` y el recálculo de cerradas de §4.3 paso 4 y §5.4.
- **P-10 → Correcto.** La caja es la del usuario en sesión (`actor.id`).

### 9.3 Simplificaciones derivadas
- **Se elimina `regla_caja_version`** (local y Supabase): con el motivo nuevo, una terminal vieja se detecta por motivo y fecha (`motivo LIKE 'DEVOLUCIÓN EN VENTA #%' AND updated_at > <instalación>`). No hay cambio de esquema remoto en esta OT.
- La migración (§4.3) queda en: respaldo de las filas A, B y C en `caja_movimientos_backup_ot010` → `afecta_efectivo` y motivo nuevo (A/B) o `afecta_efectivo = 0` (C) → bitácora con conteos y lista Q3 → marca en `schema_migrations`.
- §7.3 (reversión) se ajusta: restaurar `afecta_efectivo` y `motivo` desde el respaldo; ya no hay paso de `cajas_sesiones`.
