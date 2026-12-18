# 04 · Configurabilidad: una sola base de código para cualquier ferretería

Fecha: 2026-12-16. Decisión **D-19** (Dev 1 y Arquitecta).

## 1. Principio

Ferre-POS se vende a ferreterías distintas. Por eso:

1. **Toda regla de negocio que una ferretería pueda hacer distinto a otra es configurable** desde Configuración, por el SUPERADMIN.
   - Cada opción tiene un **valor por defecto seguro** (el que menos riesgo de dinero tiene).
   - Cada opción tiene un texto de ayuda que dice qué cambia.
2. **Las invariantes de integridad NO son configurables.** Son las que garantizan que los datos cuadren:
   - el dinero cuadra;
   - una operación no se duplica (OT-031);
   - la caja nunca queda negativa (D-8);
   - el stock y el kárdex coinciden;
   - el sync no pierde cambios (D-7);
   - las validaciones del SAT (D-16).
3. **Las decisiones "de la dueña" pasan a ser valores de configuración.** No bloquean el desarrollo: se implementan las variantes y, en la instalación, cada ferretería elige la suya. La ferretería actual elige sus valores el día del ensayo general.
4. **Alcance de cada opción:**
   - **Empresa** (`empresa_config_fiscal`): lo fiscal y contable, igual en todas las sucursales.
   - **Sucursal** (`configuracion_general`): lo operativo.
   - Una opción nueva requiere su columna local con valor por defecto y su `ADD COLUMN IF NOT EXISTS` en `supabase/migracion_0.5.0.sql` (patrón de OT-015).
5. **Lo específico de un proveedor** (por ejemplo, si el pedido CSV de Truper trae precios con o sin IVA) se elige **al importar**, con un valor por defecto recordado por proveedor. No es una regla de la ferretería.

## 2. Inventario de reglas

| Regla | Estado | Alcance | Valor por defecto | Dónde |
|---|---|---|---|---|
| Precio manual permitido para todos | Configurable | Sucursal | Sí | `permitir_precio_manual_todos` |
| Vender bajo costo | Configurable | Sucursal | No | `permitir_venta_bajo_costo_general` |
| Nivel de precio por rol (D-4) | Configurable | Sucursal | Todos los roles | `precio_nivel_roles` (OT-015) |
| Cancelación y devolución por cajero, con tope | Configurable | Sucursal | No | `permitir_*_usuario`, `monto_max_*` |
| Tope de artículo diverso | Configurable | Sucursal | 0 (sin tope) | `articulo_diverso_tope_*` |
| Promociones acumulables | Configurable | Sucursal | No | `promociones_acumulables` |
| Mayoreo automático por cantidad | Configurable | Sucursal y producto | 0 = desactivado | `mayoreo_global`, `mayoreo_apartir` |
| Mostrar subtotal e IVA en el ticket | Configurable | Sucursal | Sí | Periféricos |
| Stock negativo controlado (D-3) | Configurable por producto | Producto | No | `ventas_negativas` |
| **Captura de costos en compras (D-19 / OT-047)** | **Configurable** | Empresa | `CON_IVA` (base interna siempre con IVA) | `empresa_config_fiscal.captura_costo_base` (Configuración → Fiscal, SUPERADMIN) |
| **Acreditamiento de IVA en compras (D-19 / OT-047)** | **Configurable** | Empresa | Sí (`acredita_iva = true`) | `empresa_config_fiscal.acredita_iva` (Configuración → Fiscal, SUPERADMIN) |
| **Base de IVA en pedidos CSV por proveedor (D-19 / OT-047)** | **Configurable al importar** | Proveedor | `SIN_IVA` (`precios_csv_con_iva = false`; Truper) | `proveedores.precios_csv_con_iva` (recordado al importar CSV) |
| **De qué caja sale el pago a proveedor en efectivo (D-19 / OT-009b)** | **Configurable** | Sucursal | `CAJA_PROPIA` (la caja abierta de quien registra) | `configuracion_general.pago_proveedor_caja_modo` (Configuración → General, SUPERADMIN) |
| **Precio bajo el mínimo (D-12 / OT-050)** | **Configurable** | Sucursal | `AUTORIZACION` (pedir autorización con motivo) | `configuracion_general.precio_bajo_minimo_modo` (Configuración → General, SUPERADMIN) |
| **Política de contraseñas (D-11 / OT-050)** | **Configurable** | Empresa | `8` con letra y número para ADMIN/SUPERADMIN, `6` para USUARIO; pisos inviolables: 6 general, 8 con letra y número | `empresa_config_fiscal.password_min_admin`, `password_requiere_letra_numero_admin`, `password_min_usuario` (Configuración → Fiscal, SUPERADMIN) |
| **Días de vencimiento de un apartado (D-18 / OT-050)** | **Configurable** | Sucursal | `30` (rango 1–365) | `configuracion_general.apartado_dias_vencimiento` (Configuración → General, SUPERADMIN) |
| **Color de acento de la empresa (D-19 / OT-052)** | **Configurable** | Empresa | `#0097B2` (hex 6 dígitos, contraste ≥ 3:1 sobre blanco) | `empresa_config_fiscal.color_acento` (Configuración → Apariencia, SUPERADMIN) |
| Apartado exige cliente identificado (D-18) | Invariante | — | — | Sin cliente no se puede cobrar el saldo ni avisar |
| Caja nunca negativa (D-8) | Invariante | — | — | — |
| Una sola autorización por ticket (D-12) | Invariante | — | — | — |
| Validaciones del SAT (D-16) | Invariante | — | — | Lo exige el SAT |
| Importador de catálogo solo para Truper | **Pendiente 0.6.0** | Proveedor | — | Importador genérico con mapeo de columnas |
| D-7 cuando no hay nube configurada | **Pendiente 0.6.0** | Empresa | — | Ver backlog de QA-R1 |

## 3. Regla para las órdenes nuevas

Cada orden que introduzca una regla de negocio debe:
- decir si es configurable o invariante, y por qué;
- si es configurable, indicar el alcance, el valor por defecto y el texto de ayuda;
- agregar la fila a la tabla de la sección 2.
