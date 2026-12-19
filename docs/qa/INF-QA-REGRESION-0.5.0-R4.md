# Informe QA — Regresión 4 (versión 0.5.0, cierre de código tras OT-054 y OT-055)

- **Fecha:** 2026-12-18
- **Build probado:** release (`npm run tauri build -- --no-bundle`), rama `main` en `d1fe7549`, depuración remota de WebView2 en `127.0.0.1:9333`
- **Base de datos:** base de QA (`Ferretería Prueba QA`), copiada al inicio y restaurada al final con hash idéntico
- **Alcance:** regresión corta de 11 puntos, sin modificar código del producto
- **Capturas:** `qa-e2e/capturas/QA-R4/`
- **Scripts:** `qa-e2e/run-r4.mjs` y `qa-e2e/pasos/R4-*.mjs`

---

## 1. Resumen ejecutivo

- **Veredicto: APROBADO CON OBSERVACIONES.** Nueve puntos pasan completos. Los puntos 1 y 3 fallan solo en la comparación del ahorro (`QA-R4-01`).
- **Hallazgos: 0 Altos, 1 Medio, 2 Bajos.**
  - **Medio (`QA-R4-01`):** el descuento manual y el de nivel de precio se ven como ahorro en el carrito, pero se guardan en $0. Historial muestra menos ahorro que el pie: $144 contra $244 y $72 contra $262. El total cobrado, el IVA, la caja y el inventario son correctos.
  - **Bajo (`QA-R4-02`):** sin impresora configurada, cada venta correcta termina con un aviso rojo de error.
  - **Bajo (`QA-R4-03`):** cancelar una venta no muestra aviso de éxito.
- **Decisión pendiente antes de cerrar 0.5.0:** corregir `QA-R4-01` o aceptarlo como limitación conocida. El origen está en Rust y es anterior a OT-055.
- **`npm run qa` al inicio:** OK (código de salida 0), 344 pruebas de Rust, 0 fallos.
- **Rendimiento:** cumple los tres límites, con medianas de 5.2 ms por tecla, 39 ms al agregar y 90 ms en F4.

---

## 2. Resultado por punto

| # | Punto | Resultado | Evidencia |
|---|---|---|---|
| 1 | Venta en efectivo con teclado, ticket, Historial y turno | **OK, salvo el ahorro del ticket** (`QA-R4-01`) | `01-*` |
| 2 | Tarjeta, transferencia, crédito y cliente rápido | **OK** | `02-*` |
| 3 | Ahorro en el renglón | **Carrito OK; lo guardado no coincide** (`QA-R4-01`) | `03-*` |
| 4 | Columnas fijas | **OK**, 0 px | `04-*` |
| 5 | Caja cerrada | **OK** | `05-*` |
| 6 | Avisos flotantes | **OK**, con una parte sin probar (ver detalle) | `06-*` |
| 7 | Botones de Compras | **OK** | `07-*` |
| 8 | Alcance en Promociones | **OK** | `08-*` |
| 9 | Cancelación y devolución parcial | **OK** | `09-*` |
| 10 | Corte de caja | **OK**, diferencia $0.00 | `10-*` |
| 11 | Mediciones | **OK** | Sección 3 |

### Punto 1. Venta en efectivo

Carrito: 101684 × 2 con promoción, 103267 en Caja Inner (4) y 100048 en nivel Mayoreo. Se cobró con F4, $2,400 recibidos y F10.

| Dato | Valor | Resultado |
|---|---|---|
| Subtotal + IVA = Total | $1,973.28 + $315.72 = $2,289.00 | OK (D-13) |
| Cambio | $111.00 | OK |
| Historial | Primera fila, Efectivo, COMPLETADA, $2,289.00 | OK |
| Efectivo esperado del turno | $1,000 → $3,289 | OK |
| Inventario | 101684 −2, 103267 −4, 100048 −1 | OK |
| Ahorro del pie / Descuento del ticket | $244.00 / $144.00 | **No coincide** |

Los $100 que faltan son los del nivel Mayoreo. El ticket se revisó en la vista previa de Historial; no se imprimió.

### Punto 2. Otras formas de pago

| Forma | Total | Caja | Inventario | Otro dato |
|---|---|---|---|---|
| Tarjeta | $585 | Sin cambio | −1 | |
| Transferencia | $585 | Sin cambio | −1 | |
| Crédito | $65 | Sin cambio | −1 | Saldo del cliente: $95 → $160 |
| Cliente rápido (efectivo) | $65 | +$65 | −1 | Cambio $35; el nombre queda en la venta |

### Punto 3. Ahorro en el renglón

| Renglón | Segunda línea | Color | Descuento guardado |
|---|---|---|---|
| 101684 con promoción | −$72.00 · Promo QA 10% | verde | $72.00 |
| 29856, de $1,030 a $840, con motivo y autorización | −$190.00 · Manual | verde | **$0.00** |
| 100048, tecleado a $560 | Precio manual · lista $585.00 | gris | $0.00 (correcto) |

- Líneas verdes: $262.00. Ahorro del pie: $262.00. Coinciden.
- Descuento guardado y mostrado en Historial: **$72.00**. No coincide.
- Subtotal + IVA = Total: $1,765.52 + $282.48 = $2,048.00.

### Punto 4. Columnas

Se cambiaron presentación (Unidad, Caja Inner, Caja Master) y nivel (Púb, Med, May, Dis) en renglones con PIEZA, METRO, KG y SET. El `left` de los encabezados varió 0 px a 1920×1080 y a 1366×768. El producto en METRO (103565) no tiene Caja Master.

### Punto 5. Caja cerrada

En las cuatro combinaciones de tema y tamaño aparece la franja ámbar, Cobrar está deshabilitado y F4 no abre el cobro. "Abrir caja" lleva a Caja. Al abrirla y volver, la franja ya no está.

### Punto 6. Avisos flotantes

Advertencia, error durante el cobro, aviso después del cobro y éxito, en las cuatro combinaciones:

- Sin barra lateral: los bordes izquierdo y derecho miden 1 px y son iguales.
- A 72 px del borde superior y 20 px del derecho.
- El error no tapa el título del cobro ni "Confirmar cobro".

**Sin probar:** el aviso verde "Venta registrada. Ticket enviado a…" solo aparece si hay impresora. El estilo de éxito se revisó con "Ticket puesto en espera.", que usa el mismo componente.

### Punto 7. Compras

| Caso a 1366×768 | Líneas de texto | Corte | Separación |
|---|---|---|---|
| Sin orden: "Importar pedido Truper" | 1 | No | — |
| Con orden: "Importar pedido Truper" y "Liberar orden" | 1 y 1 | No | 16 px, misma fila |

Resultado igual en claro, oscuro y 1920×1080. La orden se generó desde Reabasto. Con una orden cargada, "Importar pedido Truper" queda deshabilitado; "Liberar orden" la quita y vuelve a quedar un botón.

### Punto 8. Promociones

A 1366×768 el Alcance termina en elipsis, el `title` tiene el texto completo y hay 45 px hasta el chip de descuento. A 1920×1080 el texto cabe completo. Igual en claro y oscuro.

### Punto 9. Cancelación y devolución

| Operación | Efectivo esperado | Inventario |
|---|---|---|
| Devolución parcial: 1 de 2 piezas de 101684 ($648) | $7,742 → $7,094 | 101684 +1 |
| Cancelación de la venta de $2,048, en efectivo | $7,094 → $5,046 | 101684, 29856 y 100048, +1 cada uno |
| Cancelación de $8,775 en efectivo, con $5,046 en caja | Rechazada, sin cambio | Sin cambio |
| La misma cancelación, por tarjeta | Sin cambio | 100048 +15 |

- **D-1:** el egreso sale de la caja de quien devuelve. La otra caja abierta (Admin Norte) siguió en $3,269. La venta y la devolución fueron del mismo turno; no se probó entre turnos distintos.
- **D-8:** mensaje del rechazo: "La caja solo tiene $5,046.00 en efectivo. Devuelve por transferencia o tarjeta, o registra un ingreso a caja primero."

### Punto 10. Corte

| Fondo | Ventas en efectivo | Ingresos | Egresos | Esperado | Contado | Diferencia |
|---|---|---|---|---|---|---|
| $1,000.00 | $6,742.00 | $0.00 | $2,696.00 | $5,046.00 | $5,046.00 | **$0.00** |

El monto esperado se calculó aparte, sumando las operaciones de la prueba, y coincide.

---

## 3. Mediciones (release, 50 renglones, `QA_REPS=3`)

| Métrica | Rep. 1 | Rep. 2 | Rep. 3 | Mediana R4 | Mediana R3 | Límite | Estado |
|---|---|---|---|---|---|---|---|
| Tecla (mediana por repetición) | 5.4 ms | 5.2 ms | 5.2 ms | **5.2 ms** (máx. 7.7) | 10.1 ms | ≤ 8 ms | **OK** |
| Agregar por escaneo | 39 ms | 36 ms | 44 ms | **39 ms** | 70 ms | ≤ 45 ms | **OK** |
| Agregar por texto | 36 ms | 39 ms | 35 ms | **36 ms** | 64 ms | ≤ 45 ms | **OK** |
| Abrir cobro con F4 | 90 ms | 90 ms | 91 ms | **90 ms** | 164 ms | ≤ 250 ms | **OK** |

**Condiciones:**

- Cargador conectado antes y durante la medición; batería de 90 a 92 %. Premiere cerrado.
- Última revisión previa con `Get-Process` (23:47:11, 15 s): proceso más alto, `claude`, 8.4 % de un núcleo. Ninguno pasó del 10 %.
- Durante la corrida (253 s), el proceso ajeno más alto promedió 2 % de un núcleo.
- Al arrancar la corrida, `pwsh` marcó 54 % de un núcleo: es el propio script que toma la muestra.
- Un primer intento, a las 23:32, se detuvo sin medir porque `BackgroundDownload` usaba entre 27 y 109 % de un núcleo. Se repitió cuando ese proceso terminó solo.

---

## 4. Hallazgos nuevos

| ID | Severidad | Módulo | Pasos | Esperado | Obtenido | Evidencia | Sugerencia |
|---|---|---|---|---|---|---|---|
| **QA-R4-01** | **Medio** | Ventas / Historial | Vender un producto en nivel Mayoreo, o con descuento manual autorizado, y abrir "Ver ticket" en Historial. | Líneas verdes = Ahorro del pie = descuento guardado. | Solo se guarda el descuento de promoción: $144 de $244 y $72 de $262. | `01-carrito-*`, `01-ticket.png`, `03-carrito-*`, `03-ticket.png`; `src-tauri/src/sales.rs:463` y `:507-512` | Guardar el precio original y el descuento de esos renglones, calculados en Rust contra el precio público, con pruebas. |
| **QA-R4-02** | **Bajo** | Punto de venta | Cobrar sin impresora configurada. | Que quede claro que la venta se registró. | Aviso rojo de error: "Venta registrada, pero la impresora de tickets no está disponible…". | `06-cobro-hecho-*.png`; `src/ventas/components/NuevaVenta.tsx:3223` | Usar severidad de advertencia. |
| **QA-R4-03** | **Bajo** | Historial | Cancelar una venta hasta "Confirmar cancelación". | Aviso de éxito, como en la devolución. | El diálogo se cierra y el estado cambia a CANCELADA, sin aviso. | `09-cancelacion-resultado.png`; `handleCancelarVenta` en `src/ventas/components/HistorialVentas.tsx` | Mostrar "Venta cancelada correctamente." |

### Detalle de QA-R4-01

- **Causa:** la pantalla envía `precioOriginal` y `descuentoAplicado`, pero `registrar_venta` los recalcula. Con precio manual guarda el precio tecleado como original y descuento 0 (línea 463). Con nivel de precio toma como original el precio del nivel, así que solo cuenta la promoción (líneas 507-512).
- **Efecto en el ticket (por lectura de código, no impreso):** el ticket que se imprime al cobrar usa el ahorro del carrito (`NuevaVenta.tsx:2786`) y la reimpresión usa lo guardado (`HistorialVentas.tsx:344`). El mismo folio tendría dos descuentos distintos.
- **Efecto en la nube (por lectura de código):** la sincronización sube el mismo valor guardado.
- **Por qué Medio:** no cambia el dinero cobrado, el IVA, la caja ni el inventario, pero oculta descuentos autorizados en el historial.
- **Antigüedad:** no lo introdujo OT-055, que no tocó Rust ni los datos enviados.
- **Ventas ya registradas:** una corrección no recupera su descuento por sí sola.
