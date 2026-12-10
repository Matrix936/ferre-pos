# Patrón: Permisos configurables en base de datos

## Contexto

Aplicaciones con múltiples roles de usuario (admin, superadmin, cajero, gerente, etc.) donde las capacidades de cada rol pueden cambiar con el tiempo — ya sea porque el negocio evoluciona, porque se agregan nuevas funcionalidades, o porque ciertos usuarios necesitan excepciones temporales.

## El antipatrón: permisos hardcodeados

```python
def anular_venta(usuario, venta_id):
    if usuario.rol not in ['admin', 'gerente']:
        return rechazar("No autorizado")
    ...
```

**Problemas:**
- Cambiar quién puede anular ventas requiere modificar código, compilar y desplegar.
- No hay forma de dar un permiso temporal a un cajero sin cambiarle el rol (y con él, todas las demás capacidades del rol).
- Cada nuevo feature requiere decidir qué roles pueden usarlo, y esa decisión queda enterrada en código.

## El patrón: tabla de permisos

Una tabla (o varias) que asocian acciones a roles:

```
permisos_rol:
    id          UUID PRIMARY KEY
    rol         TEXT NOT NULL          -- 'cajero', 'gerente', 'admin'
    accion      TEXT NOT NULL          -- 'anular_venta', 'override_precio', 'ver_reportes'
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    UNIQUE(rol, accion)
```

El backend verifica en cada operación sensible:

```
def anular_venta(usuario, venta_id):
    if not permiso_activo(usuario.rol, 'anular_venta'):
        return rechazar("No autorizado")
    ...
```

Donde `permiso_activo` es una función que consulta la tabla:

```
SELECT COUNT(*) FROM permisos_rol
WHERE rol = :rol AND accion = :accion
```

**Ventajas:**
- Un admin puede otorgar o revocar permisos sin desplegar código.
- Se pueden crear roles nuevos sin modificar el backend.
- La configuración de permisos es auditable por separado.

## El frontend como espejo, no como guardia

### Responsabilidad del frontend

Cargar la configuración de permisos al iniciar sesión y:

- Ocultar o deshabilitar visualmente acciones que el usuario no puede realizar.
- Mostrar mensajes claros cuando una acción no está disponible ("Consulta con tu administrador").

### Regla fundamental

El frontend **refleja** los permisos para UX, pero el backend **verifica** los permisos para seguridad.

```python
# En el frontend (solo UX):
if not permisos.cargados.contiene("anular_venta"):
    boton_anular.deshabilitar()

# En el backend (seguridad real):
def anular_venta(usuario, venta_id):
    if not permiso_activo(usuario.rol, 'anular_venta'):
        return rechazar("No autorizado")  # blindaje, incluso si el frontend no envió el botón
```

**Por qué ambos:**

1. **Frontend manipulado:** Usuario abre DevTools, habilita el botón, hace clic. La request llega al backend con `action: "anular_venta"`. El backend rechaza porque el rol no tiene ese permiso — la manipulación del frontend no tuvo efecto.
2. **Request directa:** Alguien envía un POST directo a la API con datos inventados. El backend verifica el permiso antes de procesar.
3. **Permiso revocado entre la carga de UI y la acción:** El admin revocó "anular_venta" para cajeros hace 2 minutos. El frontend aún muestra el botón (caché de 5 minutos). El cajero hace clic. El backend ve que el permiso ya no existe y rechaza — el caché del frontend no compromete la seguridad.

## No confundir visibilidad con autorización

Un antipatrón común:

```javascript
// MAL: El frontend determina si algo es posible
if (!usuario.es_admin) {
    delete request.precio_personalizado;
}
enviar(request);
```

Si el frontend no elimina el campo (por un bug o manipulación), el backend lo procesa. La visibilidad en el frontend no es un mecanismo de seguridad — es solo UX.

**Regla:** El backend nunca debe asumir "si el frontend no lo muestra, el usuario no puede enviarlo". Cada campo sensible se valida en el servidor.

## La configuración de permisos también necesita auditoría

Quién otorgó o revocó un permiso, cuándo y por qué:

```
bitacora_permisos:
    id           UUID PRIMARY KEY
    admin_id     TEXT NOT NULL
    accion       TEXT NOT NULL  -- 'otorgar' | 'revocar'
    rol          TEXT NOT NULL
    permiso      TEXT NOT NULL
    motivo       TEXT NOT NULL
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

Sin auditoría, un admin puede otorgarse permisos extraordinarios sin dejar rastro.

---

## Checklist rápido

1. ¿Los permisos están en una tabla/configuración editable o hardcodeados en el código del backend?
2. ¿El frontend solo refleja los permisos para UX, o el backend también los verifica en cada request?
3. Si se revoca un permiso mientras un usuario está activo, ¿la próxima request del usuario queda bloqueada (backend), o solo se oculta el botón tras recargar la UI?
4. ¿Hay algún endpoint que confíe en que "si el frontend no muestra el campo, el usuario no puede enviarlo"?
5. ¿La asignación de permisos tiene su propia auditoría (quién otorgó/revocó qué, cuándo y por qué)?
6. Si un rol no tiene un permiso, ¿el backend rechaza explícitamente o solo "no procesa" silenciosamente?

---

> **Origen real:** En una versión temprana, los permisos eran validados exclusivamente en el frontend. El backend solo verificaba si el usuario era "admin o no", sin granularidad. Un cajero descubrió que podía forjar requests directamente a la API y anular ventas — el frontend no mostraba el botón, pero el endpoint no validaba el permiso. La tabla `permisos_rol` se agregó después de ese incidente. No es teoría — es una política escrita después de descubrir que el frontend no es un mecanismo de seguridad.
