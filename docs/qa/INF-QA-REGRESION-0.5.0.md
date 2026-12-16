# Informe QA Regresión 0.5.0 — Ferre-POS — 2026-12-16

Probador: Antigravity (rol QA UI/UX, `docs/roles/ROL_QA_UIUX.md`).
Binario probado: build **RELEASE** (`src-tauri/target/release/ferre-pos.exe`), base local en limpio, depuración remota WebView2 en `http://127.0.0.1:9222`.
Arnés: `qa-e2e/run-r1.mjs` y `qa-e2e/pasos/R1-*.mjs` (Playwright por CDP). Capturas y métricas: `qa-e2e/capturas/2026-12-16/`.

> Pasada de regresión completa (secciones A a F del guion + verificación uno por uno de los 65 hallazgos de `docs/qa/INF-QA-UIUX-2026-12-12.md` + validación de funcionalidades nuevas de 0.5.0 y mediciones en release). No se modificó código del producto ni se hicieron commits.

## 1. Resumen ejecutivo

Se ejecutó el recorrido completo A–F desde una base limpia con el catálogo real Truper (`catalogoActualizado.csv` y `catalogoDunActualizado.csv`, 16,034 filas) y pedidos iniciales (60 productos en Sucursal Norte, 20 en Sucursal Sur).

- **Estado de los 65 hallazgos anteriores (`INF-QA-UIUX-2026-12-12.md`):**
  - **RESUELTOS:** **49** (incluido el único Bloqueante `QA-25` y los 9 hallazgos Altos dentro de alcance: `QA-01`, `QA-07`, `QA-22`, `QA-26`, `QA-41`, `QA-42`, `QA-51`, `QA-52`, `QA-53`).
  - **PARCIALES:** **3** (`QA-40`, `QA-49`, `QA-64`).
  - **NO RESUELTOS:** **0**.
  - **FUERA DE ALCANCE (0.5.0):** **13** (`QA-19`, `QA-23`, `QA-33`, `QA-34`, `QA-37`, `QA-38`, `QA-39`, `QA-45`, `QA-47`, `QA-48`, `QA-54`, `QA-58`, `QA-62`).
- **Hallazgos nuevos en 0.5.0:** **3 Bajas** (0 Bloqueantes, 0 Altas, 0 Medias).
- **Funcionalidades nuevas 0.5.0 verificadas en verde:**
  - **OT-037:** Precio manual bajo mínimo (`$450` vs mínimo `$495` en `101684`) exige autorización de ADMIN de la sucursal o SUPERADMIN; PIN incorrecto conserva autorizador y motivo y limpia solo la contraseña (`QA-31`).
  - **OT-046:** Al cambiar el precio de un producto en carrito y pulsar F4 aparece `"El precio de 1 producto cambió desde que se agregó"` con el total actualizado (`$25.00`); F4 con 50 renglones abre en **133 ms**.
  - **OT-039:** Pie `Subtotal (sin IVA) + IVA 16% = TOTAL` exacto en vista previa de ticket (`$387.93 + $62.07 = $450.00`) y PDF de cotización (`$43.10 + $6.90 = $50.00`), con código de barras en una línea y encabezado `Cant.` íntegro.
  - **OT-043c:** Devolución parcial inicia en cantidad `0`, exige motivo >= 5 caracteres, abre confirmación en **76 ms** y muestra comprobante interno no fiscal; apartados exigen cliente identificado y fecha límite (+30 días por defecto, bloquea pasadas), bloquean sobrepago con tarjeta y calculan cambio en efectivo (`$2,000` sobre `$1,755` → cambio `$245.00`, caja recibe solo `$1,755.00`).
  - **OT-031:** Doble clic y Enter doble probados en cobro de venta, egreso de caja, devolución parcial, pago de apartado, pago a proveedor y abono a crédito: **0 duplicados** en los 6 flujos.
  - **OT-048:** Filtros `"Hoy"` en Indicador Financiero, Rentabilidad, Ventas, Historial de Ventas y Turnos muestran exactamente los movimientos del día local; conciliación con Rentabilidad cuadra al centavo (`$5,359.00`).
  - **OT-042:** Primera importación crea 16,034 productos y 16,034 DUN con 0 ambigüedades; reimportación idéntica reporta **0 creados, 0 actualizados, 0 DUN actualizados** (16,034 omitidos por cambio local pendiente D-7 sin modificar costos).

*Nota informativa:* la barra superior muestra `v0.2.0` (el incremento de versión a `0.5.0` se realiza en la rama de liberación; no se clasifica como defecto).

## 2. Hallazgos nuevos (0.5.0)

| ID | Severidad | Módulo | Pasos para reproducir | Esperado | Obtenido | Evidencia | Sugerencia |
|---|---|---|---|---|---|---|---|
| QA-R1-01 | Baja | Catálogos / Unidades | 1) Inicializar base limpia (semilla incluye `Pieza` / `H87`). 2) Importar `catalogoActualizado.csv` desde Productos. 3) Abrir Administración → Unidades. | Una sola unidad para pieza (`PIEZA` / `H87`), reutilizando la existente sin distinguir mayúsculas. | Coexisten dos filas: `PIEZA` (`H87`) y `Pieza` (`H87`). | `R1-F01-qa14-unidades-sat.png` | Reutilizar la unidad existente comparando nombre en minúsculas/mayúsculas al importar. |
| QA-R1-02 | Baja | Clientes / Etiquetas | Abrir Comercial → Clientes tras crear un cliente tipo Consumidor. | Etiqueta legible (`Consumidor`), consistente con el diálogo de edición (`Consumidor (mostrador)`). | La tabla muestra el código interno en mayúsculas `CONSUMIDOR`. | `R1-E05b-ot031-abono-hecho.png` | Formatear el tipo de cliente con `src/shared/utils/etiquetas.ts` en la tabla de Clientes. |
| QA-R1-03 | Baja | Productos / Importación Truper | Importar `catalogoActualizado.csv` + `catalogoDunActualizado.csv` (16,034 filas) y luego reimportar el mismo archivo. | Indicación de progreso o duración esperada mientras corre la escritura masiva. | La primera importación tarda ~5 min 38 s (`338,173 ms`) y la reimportación idéntica ~1 min 02 s (`62,396 ms`) mostrando solo el texto `"Actualizando..."` sin porcentaje ni aviso de espera. | `R1-B04-aplicar-1-completo.png`, `R1-B07b-reimport-aplicar.png` | Documentar el tiempo aproximado en el diálogo o mostrar progreso por fases. |

## 3. Verificación de los 65 hallazgos anteriores (`INF-QA-UIUX-2026-12-12.md`)

| ID | Severidad orig. | Estado 0.5.0 | Evidencia y verificación |
|---|---|---|---|
| QA-01 | Alta | **RESUELTO** | `R1-A00-pantalla-inicial.png`: primer arranque limpio (`"Configura tu empresa para empezar"`), `localStorage` limpio sin usuario ni marca previos. |
| QA-02 | Baja | **RESUELTO** | `R1-A02-asistente-paso2.png`: texto corregido a `"Ingresa la primera sucursal"`. |
| QA-03 | Media | **RESUELTO** | `R1-A03-cp-validacion.png`: CP de 5 dígitos numéricos validado en asistente y Nueva sucursal (`"680"` deshabilita Continuar/Guardar). |
| QA-04 | Mejora UX | **RESUELTO** | `R1-A04b-admin-validacion.png`: validación en línea de correo y política de contraseña en paso 3 del asistente; botón deshabilitado con datos inválidos. |
| QA-05 | Baja | **RESUELTO** | `R1-A09-fiscal-validacion.png`: RFC `"ABC"` muestra aviso SAT en línea y deshabilita Guardar antes de confirmar. |
| QA-06 | Mejora UX | **RESUELTO** | `R1-A09-fiscal-validacion.png`: campo Régimen fiscal reemplazado por selector `c_RegimenFiscal` con 19 opciones válidas. |
| QA-07 | Alta | **RESUELTO** | `R1-A13-qa07-clave-debil.png`: contraseña `"123"` para ADMIN rechazada en línea (mínimo 8 caracteres con letra y número) y botón Guardar deshabilitado. |
| QA-08 | Media | **RESUELTO** | `R1-A08-sidebar-sucursales.png`: `sidebar-collapsed` se mantiene en `"false"` al navegar entre pantallas. |
| QA-09 | Baja | **RESUELTO** | `R1-A12-usuarios.png`: textos corregidos a `"Gestión de usuarios"` y `"Contraseña"`. |
| QA-10 | Media | **RESUELTO** | `R1-A16-qa10-unidad-sat.png`: selector curado de claves SAT; `"zz9"` arroja 0 opciones, `"H87"` arroja 1 opción válida. |
| QA-11 | Baja | **RESUELTO** | `R1-A15-qa11-categoria-dup.png`: duplicado responde `"Error al guardar: Ya existe una categoría activa con ese nombre."`. |
| QA-12 | Mejora UX | **RESUELTO** | `R1-B01-productos-vacio.png`, `R1-B02-importador-truper.png`: botón `"Importar catálogo Truper"` visible en Productos; botones `"Elegir catálogo (CSV)"` y `"Elegir DUN (CSV, opcional)"`. |
| QA-13 | Media | **RESUELTO** | `R1-B04-aplicar-1-completo.png`: 16,034 productos creados, **0 ambigüedades omitidas** (antes 8 filas omitidas). |
| QA-14 | Media | **RESUELTO** | `R1-F01-qa14-unidades-sat.png`: unidades importadas con clave SAT mapeada (`BOLSA XBG`, `CAJA XBX`, `JUEGO SET`, `KG KGM`, `METRO MTR`, `PAR PR`, `PIEZA H87`, `ROLLO XRO`, `SET SET`). |
| QA-15 | Media | **RESUELTO** | `R1-F03-qa15-m23s-comercial.png`: `M23S` (unidad METRO) tiene `Producto a granel` marcado (`true`) tras importar. |
| QA-16 | Baja | **RESUELTO** | `R1-B08-productos-cargado.png`, `R1-B12-inventario-con-stock.png`: columna `Margen` muestra `MM00` sin `%`, columna `Clave` visible en Productos; sin `NaN%` ni `—%`. |
| QA-17 | Media | **RESUELTO** | `R1-B03b-paso4.png`, `R1-B07-reimport-preview.png`, `R1-B07b-reimport-aplicar.png`: sin casilla "forzar costos protegidos"; reimportación idéntica → 0 creados, 0 actualizados, 16,034 omitidos por cambio local pendiente, 0 DUN actualizados. |
| QA-18 | Baja | **RESUELTO** | `R1-F02a-qa18-productos-dun.png`, `R1-F02b-qa18-productos-sin-resultados.png`: búsqueda por DUN `17506240674549` encuentra `100048 PET-15X`; texto inexistente muestra `"Sin resultados para \"zzznada999\"..."`. |
| QA-19 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (IVA en compras). |
| QA-20 | Mejora UX | **RESUELTO** | `R1-B10d-tras-compra-norte-qa20.png`, `R1-B11b-tras-compra-sur-qa20.png`: tras registrar compra se limpian proveedor y detalle, condición vuelve a `Contado`, sucursal vuelve a la de sesión (`Sucursal Norte`) y se oculta la alerta de unidad base. |
| QA-21 | Media | **RESUELTO** | `R1-C15-benchmark-50-renglones.png`: agregar renglón #1 por código/escaneo toma **43 ms** (mediana de 3 reps: 56, 15, 43 ms), vs 4,460 ms antes. |
| QA-22 | Alta | **RESUELTO** | `R1-C05-qa22-dun.png`: DUN inner `17506240674549` agrega `Caja Inner (2)` (`$1,170.00`); DUN master `27506240674546` agrega `Caja Master (12)` (`$7,020.00`). |
| QA-23 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (decisión D-6: cajero conserva alta rápida en mostrador). |
| QA-24 | Media | **RESUELTO** | `R1-C04-qa24-multipalabra.png`: búsqueda `"ajustable 15"` encuentra 2 llaves ajustables 15'. |
| QA-25 | Bloqueante | **RESUELTO** | `R1-C15-benchmark-50-renglones.png`: carrito de 50 renglones en release — renglón #50 agregado en **27 ms**, tecla en buscador @50 en **3.9 ms** mediana (**6.1 ms** máx), F4 @50 en **133 ms**. |
| QA-26 | Alta | **RESUELTO** | `R1-C12-ot037-afilador-bajo-minimo.png`, `R1-C12b-ot037-dialogo-autorizacion.png`: precio manual `$450 < mínimo $495` en `101684` muestra `"Requiere autorización"` y exige autorizador ADMIN/SUPERADMIN + PIN + motivo. |
| QA-27 | Media | **RESUELTO** | `R1-C06f-qa27-bajo-costo.png`: precio manual `$5 < costo $11.05` muestra `"Bajo el costo"` + `Manual` en el renglón y bloquea F4 con aviso claro. |
| QA-28 | Media | **RESUELTO** | `R1-C06d-qa28-nivel-conservado.png`: nivel `Med` (`$20.00`) en `44039` se conserva al cambiar cantidad de 2 a 3 (`$40.00` → `$60.00`), etiqueta y precio sincronizados. |
| QA-29 | Baja | **RESUELTO** | `R1-C06b-qa29-decimal-no-granel.png`: escribir `1.5` en producto por `PIEZA` conserva `1` y muestra `"Este producto no admite fracciones"`. |
| QA-30 | Media | **RESUELTO** | `R1-A10-config-general.png`, `R1-B08d-editar-producto-precios.png`, `R1-C06-qa30-qa65-filas.png`: leyenda `"0 = mayoreo automático desactivado"` en Configuración y Productos; en el POS muestra `"Mayoreo desde 5"` cuando está configurado. |
| QA-31 | Mejora UX | **RESUELTO** | `R1-C12c-qa31-pin-incorrecto.png`: tras PIN incorrecto el diálogo permanece abierto, limpia solo la contraseña, conserva autorizador (`Admin Norte`) y motivo, y muestra el error. |
| QA-32 | Media | **RESUELTO** | `R1-C14-qa32-ot039-ticket-preview.png`: pie de ticket muestra `Subtotal (sin IVA) $387.93`, `IVA 16% $62.07`, `TOTAL $450.00` (orden y suma exactos). |
| QA-33 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (vista previa térmica 58/80 mm sin impresora). |
| QA-34 | Baja | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (folio consecutivo por sucursal). |
| QA-35 | Media | **RESUELTO** | `R1-C06c-qa35-disponible-rojo.png`: cantidad 999 sobre existencia 10 muestra aviso rojo `"Disponible: 10"` en el renglón. |
| QA-36 | Mejora UX | **RESUELTO** | `R1-C08-qa36-f8-confirmacion.png`, `R1-C08b-qa36-en-espera.png`: F8 con renglones muestra `"¿Descartar el carrito de 4 artículos? También puedes ponerlo en espera."` con botones `Cancelar`, `Poner en espera` y `Descartar`. |
| QA-37 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (referencias de pago tarjeta/transferencia y pago mixto). |
| QA-38 | Mejora UX | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (cambio de usuario sin corte de caja). |
| QA-39 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (arqueo por denominación y resumen por forma de pago en corte). |
| QA-40 | Media | **PARCIAL** | `R1-D02-qa40-cancelar-sin-caja.png`, `R1-D04-qa46-cancelar-paso1.png`: la latencia de `Continuar` bajó de 10 s a **152 ms**, pero el paso 0 de `Cancelar Venta` aún abre `"Motivo de cancelación"` sin avisar de antemano que el usuario no tiene caja abierta para devolver efectivo. |
| QA-41 | Alta | **RESUELTO** | `R1-D04c-qa41-cancelada.png`, `R1-D08d-ot043c-comprobante-devolucion.png`: tanto la cancelación (`$648`) como la devolución parcial (`$22`) funcionaron al **primer intento** sin `"Error interno al guardar"`. |
| QA-42 | Alta | **RESUELTO** | `R1-D07-qa42-reembolso-mayor-efectivo.png`: cancelar venta de `$2,925` devolviendo efectivo con `$2,066` en caja bloquea con `"La caja solo tiene $2,066.00 en efectivo. Devuelve por transferencia o tarjeta, o registra un ingreso a caja primero."`. |
| QA-43 | Media | **RESUELTO** | `R1-D14-qa43-conciliacion-post-diverso.png`, `R1-E13-conciliacion-final-norte.png`: tras vender Artículo diverso (`$100`), cancelar, devolver y liquidar apartado, Conciliación muestra **0 filas descuadradas**. |
| QA-44 | Media | **RESUELTO** | `R1-D08b-ot043c-producto-agregado.png`, `R1-D08c-ot043c-confirmacion-devolucion.png`, `R1-D08d-ot043c-comprobante-devolucion.png`: cantidad inicial `0`, motivo < 5 caracteres bloqueado, confirmación abre en **76 ms**, muestra `"Comprobante de devolución"` no fiscal con botón `"Imprimir comprobante"`. |
| QA-45 | Alta | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (interfaz de cambio físico / garantía). |
| QA-46 | Media | **RESUELTO** | `R1-D04-qa46-cancelar-paso1.png`: `Continuar` en cancelación pasó a autorización en **152 ms** (antes 10.0–10.7 s). |
| QA-47 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (selector de método de reembolso en devolución parcial). |
| QA-48 | Alta | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (venta con factura y datos fiscales de cliente). |
| QA-49 | Mejora UX | **PARCIAL** | `R1-C11b-qa49-con-cliente-credito.png`, `R1-D06-qa49-venta-credito.png`: para ADMIN la opción `CRÉDITO` aparece en F4 y opera con límite; para cajera (`USUARIO`) no aparece ni deshabilitada con pista de por qué no está disponible, y no hay pago mixto. |
| QA-50 | Media | **RESUELTO** | `R1-D10-ot043c-apartar-inicial.png`, `R1-D10b-ot043c-apartar-fecha-pasada.png`, `R1-D11b-ot043c-apartado-tarjeta-excedido.png`, `R1-D11c-ot043c-apartado-efectivo-cambio.png`, `R1-D12-caja-tras-apartado-3799.png`: exige cliente identificado, vencimiento `+30d` por defecto y bloquea fechas pasadas; tarjeta bloquea `$2,000 > $1,755`; efectivo `$2,000` muestra cambio `$245.00`, liquida el apartado e ingresa solo `$1,755.00` a caja. |
| QA-51 | Alta | **RESUELTO** | `R1-C07-qa51-carrito-recuperado.png`, `R1-D01-sesion-admin-norte.png`: carrito y cotización precargada sobreviven al navegar fuera de Ventas con aviso `"Se recuperó tu carrito sin cobrar (4 artículos)"` y se limpian al cerrar sesión / cambiar usuario. |
| QA-52 | Alta | **RESUELTO** | `R1-D13b-qa52-cotizacion-aceptada.png`, `R1-D13c-qa52-detalle-aceptada.png`: tras cobrar `COT-001-968` pasa a `Aceptada` y el botón de precarga cambia a `"Ya convertida en la venta 0DF770EF"`, impidiendo doble cobro. |
| QA-53 | Alta | **RESUELTO** | `R1-E04b-qa53-monto-vacio.png`, `R1-E04c-qa53-bloqueo-efectivo-insuficiente.png`, `R1-E04d-pago-proveedor-500.png`: monto inicial vacío, pago `$5,000` > efectivo en caja (`$3,849`) bloqueado con mensaje claro, pago `$500` aplicado una sola vez. |
| QA-54 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (cambio de sucursal desde login para recepción de traspaso). |
| QA-55 | Media | **RESUELTO** | `R1-E06-qa55-qa56-mermas.png`: 4 búsquedas seguidas en Mermas y Ajustes devolvieron resultados en las 4 ocasiones (`[1, 1, 1, 1]`). |
| QA-56 | Baja | **RESUELTO** | `R1-E06-qa55-qa56-mermas.png`, `R1-F04-qa56-motivos-entrada.png`: Ajuste de entrada muestra motivos propios (`Sobrante en conteo físico`, `Mercancía encontrada`, `Corrección de captura`, `Otro (especificar)`) sin códigos internos. |
| QA-57 | Media | **RESUELTO** | `R1-E08-qa57-ot048-financiero.png`, `R1-E08b-ot048-financiero-hoy-conciliacion.png`: `APARTADOS LIQUIDADOS $1,755.00`, `PAGOS A PROVEEDORES $500.00` contado una sola vez, `FLUJO NETO $4,909.00` exacto y bloque de conciliación con Rentabilidad cuadrando al centavo (`$5,359.00`). |
| QA-58 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (exportación de reportes a PDF/Excel). |
| QA-59 | Baja | **RESUELTO** | `R1-E09-qa59-ot040-rentabilidad.png`: etiquetas en gráfica conservan espacios y cortan con `"…"` al final; Artículo diverso excluido del ranking y reportado aparte (`"Artículo diverso: $100.00 vendidos (sin costo registrado)"`). |
| QA-60 | Baja | **RESUELTO** | `C:\Users\freea\Downloads\cotizacion-COT-001-968.pdf`: código de barras `7501206694510` en una sola línea, columna `"Cant."` íntegra, montos `$25.00` / `$50.00`, pie `Subtotal (sin IVA) $43.10 + IVA 16% $6.90 = TOTAL $50.00`. |
| QA-61 | Baja | **RESUELTO** | `R1-C01b-qa61-ruta-restringida.png`: navegar como cajera a `/usuarios` redirige al Panel principal mostrando `"No tienes permiso para abrir esa sección."`. |
| QA-62 | Media | **FUERA DE ALCANCE** | Excluido intencionalmente de 0.5.0 (diseño compacto en 1366×768). |
| QA-63 | Baja | **RESUELTO** | `R1-C09b-qa63-f4-abierto.png`: al abrir F4, `Efectivo recibido` inicia con `aria-invalid="false"` (sin error rojo prematuro). |
| QA-64 | Baja | **PARCIAL** | `R1-E10-qa64-indicador-ventas.png`, `R1-E05b-ot031-abono-hecho.png`: `"Método de pago"`, `"Público general"`, Cuentas por pagar y Mermas corregidos; resta en la tabla de **Clientes** el valor `CONSUMIDOR` en mayúsculas (ver `QA-R1-02`). |
| QA-65 | Baja | **RESUELTO** | `R1-C06e-qa65-promo-dis.png`: en `101684` con `"Promo QA 10%"`, al cambiar a `Dis` muestra solo `"Distribuidor"` (`-$225.00 c/u Antes: $720.00`, `$495.00`) sin arrastrar la etiqueta de la promoción. |

## 4. Mediciones en release

### Rendimiento del POS (50 renglones en carrito, `R1-C5b-medir-50-release.mjs`)

| Medición | 0.5.0 Release (2026-12-16) | Referencia previa (2026-12-12 / OT-037) | Resultado |
|---|---:|---:|---|
| Tecla en el buscador con 50 renglones | **3.9 ms** mediana (**6.1 ms** máx) | 3.2 ms (OT-032) | En rango (< 10 ms) |
| Agregar renglón #1 (código + Enter) | **43 ms** mediana (56, 15, 43 ms) | 4,460 ms (QA-21) | Mejora > 100× |
| Agregar renglón #50 (con 50 en carrito) | **27 ms** | 58,300–99,600 ms (QA-25) | Mejora > 2,000× |
| Abrir F4 (`Cobrar venta`) con 10 renglones | **115 ms** | 82 ms (OT-037) | OK |
| Abrir F4 (`Cobrar venta`) con 30 renglones | **121 ms** | 117 ms (OT-037) | Escala plano |
| Abrir F4 (`Cobrar venta`) con 50 renglones | **133 ms** | 192 ms (OT-037) | Mejora 31 % (OT-046) |

### Otras mediciones en release

| Operación | Tiempo | Notas |
|---|---:|---|
| Abrir asistente inicial / crear configuración inicial | 141 ms / 907 ms | Fase A |
| Login SUPERADMIN / Cajera Norte / Admin Norte | 47 ms / 553 ms / 508 ms | |
| Guardar configuración fiscal / crear Sucursal Sur | 922 ms / 355 ms | |
| Crear usuarios (ADMIN / USUARIO) | 1,005–1,030 ms | Antes ~3,000 ms |
| Vista previa catálogo Truper + DUN (16,034 filas) | 359 ms | Reimportación idéntica: 451 ms |
| Aplicar catálogo Truper + DUN (16,034 nuevos) | 338,173 ms | Reimportación idéntica (0 escritos): 62,396 ms |
| Registrar compra Norte (60 prod.) / Sur (20 prod.) | 1,342 ms / 1,131 ms | |
| Cancelación: paso 0 → paso 1 (`QA-46`) | **152 ms** | Antes 10,011–10,717 ms |
| Cancelación: confirmar al 1er intento (`QA-41`) | 1,294 ms | Sin error intermitente |
| Devolución parcial: abrir confirmación (`OT-043c`) | **76 ms** | Antes 14,000 ms |

### Pruebas de doble clic / Enter doble (`OT-031`)

| Operación | Acción disparada | Resultado verificado |
|---|---|---|
| Cobro de venta (`$22.00`) | Doble clic simultáneo + Enter en `Confirmar cobro` | 1 sola venta (`33b4086a`) en Historial Ventas |
| Egreso de caja (`$50.00`) | Doble clic en `Registrar` y confirmación | `Egresos: $50.00`, esperado `$1,635.00` (1 solo movimiento) |
| Devolución parcial (`$22.00`) | Doble clic en `Confirmar devolución` | `Egresos: $22.00`, esperado `$2,044.00` (1 sola devolución) |
| Pago de apartado (`$2,000` / saldo `$1,755`) | Doble clic en `Registrar pago` | Apartado `LIQUIDADO`, caja `Ingresos: $1,755.00`, esperado `$3,799.00` |
| Pago a proveedor (`$500.00`) | Doble clic en `Registrar pago` | Caja `Egresos: $522.00` (`$22 + $500`), esperado `$3,349.00` |
| Abono a crédito (`$20.00`) | Doble clic + Enter en `Registrar` | Saldo cliente `$50.00 → $30.00`, caja `Ingresos: $1,775.00`, esperado `$3,369.00` |

## 5. Cobertura y datos ficticios creados

- **Empresa:** `Ferretería Prueba QA` / `Ferreteria Prueba QA SA de CV`, RFC `FQA010101AB1`, Régimen `601`.
- **Sucursales:** `Sucursal Norte` (CP `68000`) y `Sucursal Sur` (CP `68010`).
- **Usuarios:** `admin@ferreqa.local` (SUPERADMIN), `admin.norte@ferreqa.local` (ADMIN Norte), `cajera.norte@ferreqa.local` (USUARIO Norte), `admin.sur@ferreqa.local` (ADMIN Sur), `cajero.sur@ferreqa.local` (USUARIO Sur).
- **Catálogos y operaciones:** categoría `Herramienta Manual`, 16,034 productos Truper + 16,034 DUN, compra Norte a crédito 30 días (60 productos, `$230,337.25`, abono `$500`), compra Sur contado (20 productos), cliente `Juan Crédito QA` (límite `$5,000`, venta crédito `$50`, abono `$20`, saldo `$30`), promoción `Promo QA 10%` en `101684`, apartado `APA-0001-968` liquidado (`$1,755`), cotización `COT-001-968` aceptada (`$50`, PDF `cotizacion-COT-001-968.pdf`), 8 ventas (1 cancelada, 1 con devolución parcial, 1 con autorización bajo mínimo, 1 con artículo diverso), 2 turnos de caja (1 cerrado con diferencia `-$5.00`, 1 abierto). Conciliación final de inventario: **0 filas descuadradas**.
