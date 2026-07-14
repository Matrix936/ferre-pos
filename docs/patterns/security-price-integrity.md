# Patrón: El servidor decide el valor, el cliente decide la intención

## Contexto

Aplicaciones de comercio, facturación o cualquier sistema donde los montos económicos (precios, totales, impuestos, descuentos) deben ser exactos e inalterables. Un error en un monto puede significar pérdida financiera directa o responsabilidad fiscal.

## Principio fundamental

El frontend (cliente) envía **intención**: qué producto, qué cantidad, qué nivel de precio eligió. El backend (servidor) calcula **valor**: el precio unitario, el subtotal, los impuestos, el total final.

```
// Incorrecto:
cliente.envia({ producto: "X", cantidad: 5, precio: 99.99, total: 499.95 })

// Correcto:
cliente.envia({ producto: "X", cantidad: 5, tier_precio: "MAYOREO" })
servidor.calcula({ precio: buscarPrecio("X", "MAYOREO"), total: 5 * precio })
```

## Catálogo de opciones fijas vs. campos libres

### Opciones fijas (correcto)

Cuando hay niveles de precio predefinidos (Distribuidor, Mayoreo, Menudeo), el frontend las presenta como opciones. El usuario elige un nivel. Lo que se envía al servidor es el **identificador del nivel**, no el monto.

```
request:  { producto: "X", cantidad: 5, tier: "MAYOREO" }
servidor: precio = catalogo_precios[producto][tier]
           if not precio: rechazar("tier inválido")
           total = cantidad * precio
```

El servidor valida que el `tier` exista en el catálogo. Si el frontend envía un tier que no existe (por manipulación o bug), el servidor lo rechaza.

### Campos libres (nunca)

La edición manual de un precio ("override") es un caso especial que requiere:

1. **Autorización server-side:** No basta con que el frontend oculte el campo. El backend debe verificar que el usuario tiene un permiso explícito para hacer overrides de precio.
2. **Registro de auditoría:** Quién, cuándo, valor anterior, valor nuevo, motivo.
3. **Límite superior e inferior validado:** El override no puede ser menor al costo ni mayor a un tope (ej. 2x el precio de catálogo), **incluso para usuarios autorizados**, a menos que haya un flujo de "autorización extraordinaria" con otro nivel de aprobación.

```
if es_override:
    verificar_permiso(usuario, "override_precio")
    if precio_nuevo < costo_producto:
        if not verificar_permiso(usuario, "vender_bajo_costo"):
            rechazar("El precio no puede ser menor al costo")
    registrar_auditoria(usuario, producto, precio_anterior, precio_nuevo, motivo)
```

## Piso de validación universal

Ciertas reglas se aplican **siempre**, sin importar el rol:

- **Precio ≥ costo:** Ningún producto se vende por debajo de su costo, a menos que exista un permiso explícito y separado ("vender con pérdida").
- **Descuento ≤ tope máximo:** Ninguna línea puede tener un descuento mayor a X% (ej. 100%). Incluso un superadmin no debería poder aplicar un descuento del 200% sin un flujo separado.
- **Cantidad > 0:** No se permiten cantidades negativas ni cero en transacciones de venta.

Estas validaciones existen en el backend y no dependen de que el frontend las aplique. El frontend puede duplicarlas para UX, pero la seguridad real está en el servidor.

## Por qué el frontend no es suficiente

Tres escenarios donde confiar en el frontend causa pérdidas:

1. **Manipulación con DevTools:** Un usuario modifica el valor de un campo `disabled` en el DOM y envía un precio arbitrario.
2. **Request forjada:** Alguien llama directamente a la API (curl, Postman, script) con valores inventados. El frontend nunca interviene.
3. **Bug en el frontend:** Una actualización introduce un error de redondeo o unidad. El backend detecta y rechaza la transacción en vez de procesar un monto incorrecto.

## Auditoría de toda alteración de precio

Cada vez que un precio se desvía del catálogo (override, descuento manual, promoción aplicada por usuario), se registra:

| Quién | Cuándo | Qué | Valor anterior | Valor nuevo | Motivo |
|-------|--------|-----|----------------|-------------|--------|
| usuario_123 | 2026-07-11 14:30 | producto_X | 150.00 | 120.00 | "Descuento por volumen" |

Esta auditoría permite:
- Detectar patrones de abuso (un usuario que sistemáticamente vende por debajo del costo).
- Revertir transacciones incorrectas.
- Cumplir requisitos fiscales y de compliance.

---

## Checklist rápido

1. ¿El precio lo calcula el servidor desde su propia fuente de datos (catálogo), o confía en el monto que envía el cliente?
2. Si hay "niveles de precio" o "tiers", ¿el frontend envía el identificador del nivel (no el monto) y el servidor lo resuelve?
3. ¿La edición manual de precio requiere autorización server-side real (verificación de rol/permiso en backend), o solo un flag que el frontend afirma?
4. ¿Existe un piso de precio (ej. costo) que ni el administrador puede violar sin un permiso separado?
5. ¿Toda alteración de precio (override, descuento manual, promoción intervenida) se registra en una pista de auditoría con quién, cuándo, valor anterior y nuevo?
6. ¿Los descuentos y recargos tienen un tope máximo verificable en backend, independiente del frontend?

---

> **Origen real:** El precio de venta se enviaba desde el frontend como monto calculado, y el backend lo aceptaba sin validación contra el catálogo ni contra el costo. Un bug de redondeo en el frontend permitió transacciones con precios ligeramente incorrectos durante semanas antes de ser detectado. La corrección implicó migrar a cálculo server-side, agregar validación de piso de costo, y auditar cada override. No es teoría — es una política escrita después de que un error de frontend costara dinero real.
