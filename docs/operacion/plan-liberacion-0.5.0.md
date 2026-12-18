# Plan de liberación 0.5.0: de la versión en producción a "listo al 100"

Fecha: 2026-12-16. Autora: Arquitecta. Aprobación: Dev 1.

## 1. Situación

- **Ninguna sucursal ha recibido cambios desde que empezó este trabajo** (Matriz con 2 PCs, Centro y La Ciénega: 4 PCs en total). Todas siguen con la versión anterior a 0.2.0.
- **Ya no se instalan 0.2.0, 0.3.0 ni 0.4.0 por separado.** Se hace **una sola instalación, la 0.5.0**, que incluye todo lo fusionado desde OT-001.
  - Ventaja: un solo día de instalación.
  - Costo: el salto es grande. Por eso esta liberación exige un **ensayo general** completo antes de instalar (sección 4).
- **Fecha objetivo: domingo 10 de enero de 2027.** El congelamiento del 24 de diciembre al 1 de enero no permite instalar antes con un ensayo serio.
  - La fecha se recorre si la puerta de la sección 2 no está completa. **No se instala con pendientes.**

## 2. Puerta de liberación: todo debe estar en ✓ antes de instalar

### A. Valores de configuración de esta ferretería (D-19, ya no bloquean el desarrollo)

Desde el 2026-12-16 estas reglas son **opciones de Configuración** (ver `docs/arquitectura/04-configurabilidad.md`). Se programan todas las variantes; la dueña elige los valores de su ferretería **el día del ensayo general** y se capturan en la instalación.

| # | Opción | Orden | Valor de esta ferretería |
|---|---|---|---|
| A1 | Captura de costos en compras: con o sin IVA; ¿la empresa acredita IVA? | OT-047 paso 2 | Por definir con la dueña y el contador |
| A2 | De qué caja sale el pago a proveedor en efectivo | OT-009b | Por definir con la dueña |
| A3 | Precio bajo el mínimo, política de contraseñas, días de vencimiento de apartados | OT-050 | Valores por defecto, salvo indicación de la dueña |
| A4 | Pedido CSV de Truper con o sin IVA (se elige al importar) | OT-047 paso 2 | Dev 1 lo confirma con un pedido real y su CFDI |

### B. Órdenes que faltan dentro de 0.5.0

| OT | Qué resuelve | Estado |
|---|---|---|
| OT-049 | Ensayo de actualización y SQL único de Supabase | Fusionada |
| OT-043c | Devoluciones, apartados, compras, Mermas, PIN, mayoreo | Fusionada |
| OT-031 | Doble clic e idempotencia | Fusionada |
| QA-R1 | QA de regresión sobre build release | Aprobado (0 Altos o Medios nuevos) |
| OT-047 paso 2 | Costos configurables con o sin IVA y totales de compra correctos | Fusionada |
| OT-009b | Caja de origen del pago a proveedor configurable | Fusionada |
| OT-050 | Precio bajo mínimo, contraseñas y días de apartado configurables | Fusionada |
| OT-045 | POS desde 1366×768 | Fusionada |
| QA-R2 | Regresión corta de OT-047, OT-009b, OT-050 y OT-045 | Aprobado |
| OT-051 | Rama de liberación: versión 0.5.0, CHANGELOG, Auditoría legible | Aprobada; la etiqueta v0.5.0 se pone sobre el commit que pase el ensayo general |

### C. Pendientes técnicos de Dev 1

| # | Acción | Estado |
|---|---|---|
| C1 | Prueba de la CSP en un build de depuración (condición de OT-013) | Pendiente |
| C2 | Repo privado (Etapa 0, paso 0.2) | Pendiente |
| C3 | La dueña rota la contraseña SMTP; se reingresa en cada PC el día de la instalación (paso 0.3) | Pendiente |
| C4 | Purgar el historial de git con respaldos versionados (paso 0.4) | Pendiente |
| C5 | Copias descifradas **recientes** de las 4 bases (Matriz PC1 y PC2, Centro, La Ciénega) para el ensayo, fuera de la carpeta del proyecto | Pendiente |
| C6 | Un segundo proyecto gratuito de Supabase como ambiente de ensayo, restaurado con el respaldo de la nube | Pendiente |
| C7 | Decidir qué hacer con `catalogo.csv` y `catalogoDun.csv` borrados y los `*Actualizado.csv` sin rastrear (recomendación: no versionar catálogos; guardarlos fuera del repo) | Pendiente |

### D. Riesgos que se aceptan y van a 0.6.0 (con firma de Dev 1)

- **Llave service_role de Supabase en cada terminal:** se corrige en la Etapa 3 con un ADR.
- **Respaldos completos y cifrados (OT-029)** y **recuperación de la llave de SQLCipher (OT-030):** son riesgos preexistentes. Mitigación hasta entonces: el respaldo de la nube fuera de Supabase que ya existe, más una copia del archivo de base el día de la instalación.
- **Montos en REAL (OT-021), división de `lib.rs` (OT-026), CI (OT-023) y Vitest (OT-024):** saneamiento sin efecto para el usuario.
- **Origen estructural `PAGO_PROVEEDOR` en caja:** se hace junto con OT-009b o en 0.6.0.

## 3. Orden de trabajo (actualizado 2026-12-16)

1. Hechas: OT-049, OT-043c, OT-031, QA-R1, OT-047 paso 2, OT-009b, OT-050 y OT-045.
2. **QA-R2:** regresión corta de lo que entró después de QA-R1.
3. **Rama de liberación `release/0.5.0`:** versión 0.5.0 en `package.json`, `Cargo.toml` y `tauri.conf.json`, y notas de versión para la dueña (incluye la lista de opciones de Configuración que debe elegir).
4. **Ensayo general (sección 4),** con los valores de configuración de esta ferretería (sección 2A).
5. **Instalación (sección 5).**

## 4. Ensayo general (criterio de salida para instalar)

En una PC de Dev 1, con las copias de C5, el Supabase de ensayo de C6 y el instalador release 0.5.0:

1. **Actualización.** Abrir cada una de las 4 copias con 0.5.0: las migraciones corren sin error y no se pierden filas (conteo por tabla antes y después, que entrega OT-049).
2. **Sincronización** contra el Supabase de ensayo, ya con el SQL de OT-049 aplicado:
   - Cola vacía en las 4 copias.
   - 0 filas en cuarentena.
   - Sin errores 23505 ni 23503.
   - Egress medido.
3. **Conciliación** kárdex/stock: sin descuadres nuevos respecto de los que ya traía cada base. Los descuadres viejos quedan anotados para corregirlos aparte.
4. **QA de regresión** con el rol `docs/roles/ROL_QA_UIUX.md` sobre el build release:
   - Recorrido A a F.
   - Verificación de los 65 hallazgos de QA marcados como resueltos.
   - Cero hallazgos Altos abiertos.
5. **Rendimiento en release con 50 renglones:** por tecla ≤ 10 ms, agregar renglón ≤ 50 ms, F4 ≤ 300 ms. Límites ajustados en OT-045 al quitar la paginación del carrito; base de OT-045: 5.8 / 45 / 257 ms.
6. **Reversión probada:** reinstalar la versión anterior sobre una copia y restaurar el archivo de base guardado. Debe abrir y operar.

Si cualquiera de los 6 puntos falla, no se instala. Se corrige con una OT y se repite el ensayo de ese punto.

## 5. Día de instalación (resumen; detalle en `protocolo-instalacion.md`, que se actualiza en OT-049 paso 2)

1. **Domingo, sin operación.** Las 4 cajas cerradas con corte.
2. **En cada PC, con la versión vieja:** sincronizar hasta que la cola quede vacía, respaldo local y copia del archivo de base con la app cerrada.
3. **Respaldo de Supabase** y aplicar el SQL único de OT-049.
4. **Instalar 0.5.0 en Matriz PC1** y hacer la prueba de humo:
   - login de cajero;
   - venta pequeña en efectivo y su cancelación;
   - corte;
   - sincronización.
   - Si pasa, seguir con Matriz PC2, Centro y La Ciénega.
5. **Reingresar la contraseña SMTP nueva** (C3) en cada PC.
   - **Energía (OT-054):** si la PC es portátil, que quede con el cargador conectado. En Windows, Configuración > Sistema > Energía, modo de energía "Mejor rendimiento" con corriente. En batería, el POS puede pasar a ratos de 50 ms al agregar un renglón.
6. **Avisar a la dueña y a los cajeros** lo que cambia:
   - precio bajo el mínimo pide autorización;
   - contraseñas mínimas;
   - totales por día corregidos (los días pasados cambian ligeramente);
   - aviso de precio cambiado en F4;
   - "Público general" y etiquetas legibles.
7. **Lunes a la apertura,** Dev 1 en línea con la Matriz.

**Criterio de reversión:** si la prueba de humo falla en Matriz PC1 y no se resuelve en 1 hora, se reinstala la versión anterior con la copia del archivo de base y no se toca ninguna otra PC.
