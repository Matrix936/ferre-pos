# Ferre-POS 0.5.0: notas de versión para la dueña

Fecha de instalación prevista: domingo 10 de enero de 2027, con las cajas cerradas.

## 1. Lo que cambia en el mostrador

- **El POS es más rápido:** buscar y agregar productos responde al instante, aun con 50 artículos en el carrito.
- **El carrito no se pierde** si el cajero se va a otra pantalla. F8 pide confirmación antes de vaciarlo o ponerlo en espera.
- **Se ven varios artículos a la vez,** también en pantallas chicas (1366×768). El carrito ya no se divide en páginas.
- **Precio por debajo del mínimo:** por defecto, pide la autorización de un administrador, con su clave y un motivo. Se puede configurar (sección 3).
- **El renglón avisa antes de cobrar:**
  - precio bajo el mínimo;
  - precio bajo el costo (no deja cobrar);
  - "Disponible: N" cuando se pide más de lo que hay.
  - Si un producto no se vende en fracciones, el sistema lo dice en lugar de redondear.
- **Al cobrar (F4), los precios y promociones se actualizan.** Si alguno cambió desde que se agregó, aparece un aviso.
- **Un doble clic o un Enter repetido ya no duplica** cobros, pagos, abonos, devoluciones ni movimientos de caja.
- **La caja nunca queda en negativo.** Si una devolución o un pago en efectivo no alcanza, el sistema sugiere otro método.
- **Una cotización solo se puede cobrar una vez.**

## 2. Lo que cambia en la administración

- **Tickets y PDF de cotización:** Subtotal (sin IVA) + IVA = Total, siempre cuadra.
- El ahorro del ticket ahora muestra solo descuentos por promoción; el precio de mayoreo y los precios capturados a mano se ven como precio, no como descuento.
- **Devoluciones:** la cantidad empieza en 0, el motivo es obligatorio y se imprime un comprobante.
- **Apartados:** piden cliente identificado y fecha de vencimiento. Si pagan en efectivo de más, el sistema da el cambio y a la caja solo entra el saldo.
- **Compras:** se corrigió el **IVA doble** de las compras capturadas a mano. Cuentas por pagar muestra el monto correcto.
- **Indicadores:**
  - el flujo neto ya no cuenta dos veces el pago a proveedores;
  - "Apartados liquidados" ya funciona;
  - cada cifra dice qué incluye.
  - **Los totales por día ahora usan la hora de México.** Antes, las ventas de 6 a 7 de la tarde se contaban en el día siguiente, así que **los totales de días pasados pueden cambiar un poco: los nuevos son los correctos.**
- **Inicio de sesión:** ya no aparecen usuarios de instalaciones anteriores. Las contraseñas nuevas deben cumplir un mínimo; las actuales siguen funcionando.
- **Datos fiscales:** el sistema valida el código postal, el RFC, el régimen fiscal y la clave de unidad del SAT antes de guardar.
- **Catálogo Truper:** reimportarlo ya no cambia los costos de productos que ya existen. **La primera reimportación después de instalar actualizará unos 16,000 productos una sola vez** (recupera los códigos de margen); conviene hacerla un día de poca venta.

## 3. Opciones que usted elige (Configuración, solo SUPERADMIN)

El sistema ya no decide por usted. Estas opciones se eligen en el ensayo general y se dejan capturadas el día de la instalación. **Si no elige, se queda el valor por defecto**, que es el comportamiento actual.

| Opción | Dónde | Valores | Por defecto | Su elección |
|---|---|---|---|---|
| Captura de costos en compras | Configuración > Fiscal | Con IVA / Sin IVA | Con IVA | |
| La empresa acredita el IVA de sus compras | Configuración > Fiscal | Sí / No (preguntar al contador) | Sí | |
| Pago a proveedor en efectivo sale de | Configuración > General (por sucursal) | Caja de quien registra / Caja que elige el administrador / Siempre externo | Caja de quien registra | |
| Precio manual por debajo del mínimo | Configuración > General (por sucursal) | Pedir autorización / Bloquear / Permitir con aviso | Pedir autorización | |
| Contraseñas: mínimo para administradores | Configuración > Fiscal | 8 o más, con letra y número | 8 | |
| Contraseñas: mínimo para cajeros | Configuración > Fiscal | 6 o más | 6 | |
| Días de vencimiento de un apartado | Configuración > General (por sucursal) | 1 a 365 | 30 | |
| Nivel de precio por rol (mayoreo, distribuidor) | Configuración > General (por sucursal) | Qué roles pueden darlos | Todos | |
| Vender por debajo del costo | Configuración > General (por sucursal) | Sí / No | No | |
| Pedido CSV de Truper con o sin IVA | Al importar el pedido | Sin IVA / Con IVA | Sin IVA | Se confirma con un pedido real y su factura |

## 4. El día de la instalación

- **Domingo con las cajas cerradas.** Las 4 computadoras se actualizan el mismo día.
- **La contraseña del correo del sistema** (la que se usa para recuperar contraseñas) se vuelve a capturar en cada computadora.
- **El lunes a la apertura** habrá soporte en línea.
