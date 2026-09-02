# 07 — Diseño de UI / Sistema de Diseño Visual

> **Fecha:** 2026-07-15  
> **Objetivo:** Documentar todos los tokens visuales, componentes reutilizables y patrones de UI de ferre-pos para que cualquier IA o desarrollador nuevo pueda replicar el mismo look & feel sin inspeccionar cada componente manualmente.

---

## Índice

1. [Paleta de colores](#1-paleta-de-colores)
2. [Tipografía](#2-tipografía)
3. [Iconografía](#3-iconografía)
4. [Componentes reutilizables (src/shared/components/)](#4-componentes-reutilizables)
5. [Patrones de formularios](#5-patrones-de-formularios)
6. [Patrones de tablas](#6-patrones-de-tablas)
7. [Patrones de diálogos/modales](#7-patrones-de-diálogosmodales)
8. [Botones](#8-botones)
9. [Topbar](#9-topbar)
10. [Sidebar](#10-sidebar)
11. [Animaciones y transiciones](#11-animaciones-y-transiciones)
12. [Espaciado y layout](#12-espaciado-y-layout)
13. [Notificaciones / Feedback](#13-notificaciones--feedback)
14. [Checklist de diseño](#14-checklist-de-diseño)
15. [Inconsistencias conocidas](#15-inconsistencias-conocidas)

---

## 1. Paleta de colores

Todos los colores se definen en `src/theme.ts` mediante `createAppTheme(mode: PaletteMode)`. El contexto `ColorModeContext` (mismo archivo, línea 5) expone `toggleColorMode` y se consume en la Topbar para alternar entre modo claro y oscuro.

### Colores primarios y semánticos

| Token               | Light mode | Dark mode | Uso común |
|---------------------|------------|-----------|-----------|
| `primary.main`      | `#1a73e8`  | `#1a73e8` | Acciones principales, links, badges activos |
| `secondary.main`    | `#ea4335`  | `#ea4335` | (poco usado) |
| `error.main`        | `#d32f2f`  | `#d32f2f` | Estados de error, acciones destructivas |
| `error.light`       | `#ef5350`  | —          | Hover/background de error |
| `error.dark`        | `#c62828`  | —          | Texto de error en modo claro |
| `warning.main`      | `#ed6c02`  | `#ed6c02` | Estados de advertencia, sync parcial |
| `warning.light`     | `#ff9800`  | —          | — |
| `warning.dark`      | `#e65100`  | —          | Texto de advertencia en modo claro |
| `info.main`         | `#0288d1`  | `#0288d1` | Estados informativos |
| `info.light`        | `#03a9f4`  | —          | — |
| `info.dark`         | `#01579b`  | —          | Texto informativo en modo claro |
| `success.main`      | `#2e7d32`  | `#2e7d32` | Éxito, sync completada, caja abierta |
| `success.light`     | `#4caf50`  | —          | — |
| `success.dark`      | `#1b5e20`  | —          | Texto de éxito en modo claro |

### Fondos y superficies

| Token                    | Light mode | Dark mode | Uso |
|--------------------------|------------|-----------|-----|
| `background.default`     | `#f8f9fa`  | `#121212` | Fondo general del layout |
| `background.paper`       | `#ffffff`  | `#1e1e1e` | Cards, dialogs, tablas, sidebar |
| `divider`                | (default)  | (default) | Bordes de Paper, Tabla, Sidebar |
| `action.hover`           | (alpha)    | (alpha)   | Hover de filas, botones ghost |
| `action.selected`        | (alpha)    | (alpha)   | Selección de items |

### Alertas (MuiAlert custom theming)

Las alertas usan colores semánticos con bordes y fondos calculados mediante `alpha()`:

```ts
// Ejemplo para success (theme.ts línea 111-116)
'&.MuiAlert-standardSuccess, &.MuiAlert-filledSuccess': {
  color: theme.palette.success.dark,
  backgroundColor: alpha(theme.palette.success.main, mode === 'dark' ? 0.18 : 0.1),
  border: `1px solid ${alpha(theme.palette.success.main, 0.26)}`,
  '& .MuiAlert-icon': { color: theme.palette.success.main },
},
```

---

## 2. Tipografía

### Fuente

```ts
// theme.ts línea 43-49
fontFamily: [
  'Roboto',
  '"Helvetica Neue"',
  'Arial',
  'sans-serif',
].join(','),
```

### Jerarquía de variantes

| Variant      | Weight | Size      | Uso típico |
|-------------|--------|-----------|------------|
| `h1`        | 900    | `3.75rem` | (disponible, sin uso frecuente) |
| `h2`        | 800    | `2.5rem`  | (disponible, sin uso frecuente) |
| `h3`        | 800    | —         | (disponible, sin uso frecuente) |
| `h4`        | 900    | —         | (disponible, sin uso frecuente) |
| `h5`        | 700    | `1.5rem`  | (disponible) |
| `h6`        | 600    | `1.25rem` | Títulos de Dialog, encabezados de sección |
| `subtitle1` | 700    | —         | Títulos de tarjetas de dashboard, encabezados de menú |
| `subtitle2` | 600    | —         | Subtítulos de sección |
| `body1`     | 400    | `1rem`    | Párrafos, textos generales |
| `body2`     | 400    | `0.875rem` | Celdas de tabla, textos secundarios, labels |
| `caption`   | 500    | —         | Timestamps, etiquetas auxiliares, badges pequeños |
| `button`    | 500    | `0.875rem` | Botones (ver sección 8) |

### Pesos comunes en la práctica

Aunque las variantes tienen pesos por defecto, es muy común ver `sx={{ fontWeight: 700 }}`, `sx={{ fontWeight: 800 }}` o `sx={{ fontWeight: 900 }}` aplicados directamente, especialmente en títulos, totales y cifras monetarias.

---

## 3. Iconografía

### Dos librerías

1. **`@mui/icons-material`** — Para iconos de acciones comunes: editar, eliminar, ver, guardar, cerrar, navegación de paginación.
2. **`@iconify/react` (Solar icon set)** — Para iconos del sidebar y navegación. Se usa mediante el wrapper `IconifyIcon`.

### Componente wrapper

```tsx
// src/shared/components/IconifyIcon.tsx
import { SvgIcon, SvgIconProps } from '@mui/material';
import { Icon } from '@iconify/react';

export function IconifyIcon({ icon, ...props }: { icon: string } & SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <Icon icon={icon} width="100%" height="100%" />
    </SvgIcon>
  );
}
```

### Convenciones de tamaño

| Prop          | px (approx) | Contexto |
|---------------|-------------|----------|
| `fontSize="small"` | 20px   | Iconos en botones, celdas de tabla |
| `fontSize="medium"` (default) | 24px | Iconos en toolbar, navegación |
| `sx={{ fontSize: 72 }}` | 72px | Icono decorativo en EmptyState |

### Colores por contexto

| Color          | Contexto |
|----------------|----------|
| `color="primary"` | Iconos activos, seleccionados |
| `color="action"`  | Iconos de acción secundaria |
| `color="inherit"` | Iconos en Topbar, botones |
| `color="error"`   | Acciones destructivas, errores |
| `color="success"` | Estados de éxito |

### Iconos del sidebar (Solar set)

```tsx
// Sidebar.tsx líneas 65-67
<IconifyIcon icon="solar:widget-3-line-duotone" />     // Inicio
<IconifyIcon icon="solar:cart-5-line-duotone" />       // Ventas
<IconifyIcon icon="solar:history-2-line-duotone" />    // Historial Ventas
<IconifyIcon icon="solar:calendar-mark-line-duotone" /> // Turnos
<IconifyIcon icon="solar:users-group-two-rounded-line-duotone" /> // Clientes
<IconifyIcon icon="solar:cart-4-line-duotone" />       // Compras
<IconifyIcon icon="solar:clipboard-list-line-duotone" /> // Reabasto
<IconifyIcon icon="solar:tag-line-duotone" />          // Promociones
<IconifyIcon icon="solar:box-minimalistic-line-duotone" /> // Productos
<IconifyIcon icon="solar:box-line-duotone" />           // Inventario
<IconifyIcon icon="solar:round-transfer-horizontal-line-duotone" /> // Traspasos
<IconifyIcon icon="solar:danger-triangle-line-duotone" /> // Mermas y Ajustes
<IconifyIcon icon="solar:layers-line-duotone" />        // Consolidado
<IconifyIcon icon="solar:graph-up-line-duotone" />      // Rentabilidad
<IconifyIcon icon="solar:chart-square-line-duotone" />  // Indicador ventas
<IconifyIcon icon="solar:archive-down-line-duotone" />  // Indicador inventario
<IconifyIcon icon="solar:pie-chart-line-duotone" />     // Indicador financiero
<IconifyIcon icon="solar:shield-user-line-duotone" />   // Usuarios
<IconifyIcon icon="solar:buildings-2-line-duotone" />   // Sucursales
<IconifyIcon icon="solar:clipboard-check-line-duotone" /> // Auditoría
<IconifyIcon icon="solar:delivery-line-duotone" />      // Proveedores
<IconifyIcon icon="solar:crown-line-duotone" />         // Marcas
<IconifyIcon icon="solar:widget-5-line-duotone" />      // Categorías
<IconifyIcon icon="solar:ruler-angular-line-duotone" /> // Unidades
```

---

## 4. Componentes reutilizables

Todos los componentes compartidos viven en `src/shared/components/`. Actualmente hay **19 componentes**. A continuación se documenta cada uno con su propósito, props principales, y un ejemplo de uso real extraído del proyecto.

---

### 4.1 BusinessTable

Tabla base del sistema con scroll horizontal, densidad configurable, scroll hints (sombras laterales cuando hay overflow) y soporte para sticky header.

**Props principales:**
- `headers: BusinessTableHeader[]` — `{ label, align?, width?, sx? }`
- `showRowNumber?: boolean` — muestra columna `#` con números correlativos
- `rowNumberPage?: number`, `rowNumberPageSize?: number` — base de numeración
- `density?: 'compact' | 'comfortable' | 'roomy'` — controla padding vertical
- `stickyHeader?: boolean`, `maxHeight?: number | string`
- `resetScrollKey?: string | number` — fuerza scroll a inicio

**Ejemplo real (src/clientes/components/Clientes.tsx líneas 497-547):**

```tsx
<BusinessTable
  showRowNumber
  rowNumberPage={clientesPager.page}
  rowNumberPageSize={clientesPager.pageSize}
  headers={[
    { label: 'Cliente' },
    { label: 'Tipo' },
    { label: 'Teléfono' },
    { label: 'Límite Crédito' },
    { label: 'Disponible' },
    { label: 'Saldo Deudor' },
    { label: 'Estado', align: 'center' },
    { label: 'Acciones', align: 'center' },
  ]}
>
  <TableBody>
    {clientesPager.paginatedRows.map((cliente, index) => (
      <TableRow key={cliente.id} hover>
        <RowNumberCell index={index} />
        <TableCell>{cliente.nombre}</TableCell>
        <TableCell>{cliente.tipoCliente}</TableCell>
        <TableCell>{cliente.telefono || '—'}</TableCell>
        <TableCell>{fmtMoney(cliente.limiteCredito)}</TableCell>
        <TableCell>{fmtMoney(cliente.disponible)}</TableCell>
        <TableCell>{fmtMoney(cliente.saldoDeudor)}</TableCell>
        <TableCell>{estadoChip(cliente.estado)}</TableCell>
        <TableCell>{acciones(cliente)}</TableCell>
      </TableRow>
    ))}
  </TableBody>
</BusinessTable>
```

**Comportamiento de scroll hints:** Cuando la tabla tiene overflow horizontal, aparecen sombras en los bordes izquierdo/derecho usando pseudo-elementos `::before` y `::after` con `linear-gradient` del color `background.paper` hacia transparente, y un `box-shadow` interior.

---

### 4.2 AppDialog

**NOTA: Este componente está definido pero no se usa actualmente en el proyecto.**

Wrapper de `Dialog` con título, botón de cerrar (X), y slots para contenido y acciones.

**Props principales:**
- `open: boolean`, `onClose: () => void`
- `title: string`
- `actions?: ReactNode` — se renderiza en `DialogActions`
- `maxWidth?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'` (default `'sm'`)
- `dividers?: boolean` — muestra `Divider` entre título y contenido
- `loading?: boolean` — deshabilita cierre al hacer clic fuera

```tsx
// src/shared/components/AppDialog.tsx
export function AppDialog({
  open, onClose, title, children, actions,
  maxWidth = 'sm', dividers = false, loading,
}: AppDialogProps) {
  return (
    <Dialog open={open} onClose={loading ? undefined : onClose} fullWidth maxWidth={maxWidth}>
      <DialogTitle>
        {title}
        {!loading && (
          <IconButton onClick={onClose} size="small" sx={{ position: 'absolute', right: 8, top: 8 }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </DialogTitle>
      {dividers && <Divider />}
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {children}
      </DialogContent>
      {actions && <DialogActions>{actions}</DialogActions>}
    </Dialog>
  );
}
```

---

### 4.3 ConfirmActionDialog

Diálogo modal de confirmación con título, mensaje, y botones Confirmar/Cancelar. El botón de confirmar usa `AsyncButton`.

**Props principales:**
- `open: boolean`
- `title: string`, `message: string`
- `confirmText?: string` (default `'Confirmar'`)
- `confirmColor?: 'primary' | 'error' | 'warning'` (default `'primary'`)
- `loading?: boolean`
- `onCancel: () => void`, `onConfirm: () => void | Promise<void>`

**Ejemplo real (src/caja/components/Caja.tsx líneas 486-503):**

```tsx
<ConfirmActionDialog
  open={pendingCloseAmount !== null}
  title="Confirmar corte con diferencia"
  message={
    diferencia < 0
      ? `La caja cerrará con un faltante de ${formatMoney(Math.abs(diferencia))}. ¿Confirmas el corte?`
      : `La caja cerrará con un sobrante de ${formatMoney(diferencia)}. ¿Confirmas el corte?`
  }
  confirmText="Confirmar corte"
  confirmColor={diferencia < 0 ? 'error' : 'warning'}
  loading={loading}
  onCancel={() => setPendingCloseAmount(null)}
  onConfirm={() => cerrarCajaConMonto(pendingCloseAmount!)}
/>
```

---

### 4.4 ConfirmCancelActions

**NOTA: Este componente está definido pero no se usa actualmente en el proyecto.**

Renderiza solo los botones de acción (Cancelar + Confirmar/Guardar) para usar dentro de `DialogActions`.

**Props principales:**
- `onCancel`, `onConfirm: () => void`
- `loading?: boolean`
- `confirmText?: string` (default `'Guardar'`), `cancelText?: string` (default `'Cancelar'`)
- `confirmColor?` (default `'primary'`)
- `disabled?: boolean`

```tsx
// src/shared/components/ConfirmCancelActions.tsx
export function ConfirmCancelActions({ onCancel, onConfirm, loading, confirmText = 'Guardar', cancelText = 'Cancelar', confirmColor = 'primary', disabled }: ConfirmCancelActionsProps) {
  return (
    <DialogActions sx={{ p: 2 }}>
      <Button onClick={onCancel} disabled={loading || disabled} color="inherit">{cancelText}</Button>
      <AsyncButton onClick={onConfirm} loading={loading} variant="contained" color={confirmColor}>{confirmText}</AsyncButton>
    </DialogActions>
  );
}
```

---

### 4.5 AsyncButton

Extiende `Button` de MUI agregando estado `loading`. Muestra un `CircularProgress` de 18px como `startIcon` cuando está cargando, y opcionalmente cambia el texto.

**Props principales:**
- `loading?: boolean`
- `loadingText?: ReactNode` — texto alternativo durante carga

**Ejemplo real (src/compras/components/PagoCompraModal.tsx líneas 120-128):**

```tsx
<AsyncButton
  variant="contained"
  onClick={handleSubmit}
  disabled={!montoValido}
  loading={loading}
  loadingText="Registrando..."
>
  Registrar pago
</AsyncButton>
```

---

### 4.6 SearchInput

Wrapper directo de `TextField`. No agrega funcionalidad extra (ver inconsistencia).

**Ejemplo real (src/auditoria/components/AuditoriaView.tsx línea 190):**

```tsx
<SearchInput
  label="Buscar"
  value={busqueda}
  onChange={(e) => { setBusqueda(e.target.value); resetPage(); }}
  sx={{ gridColumn: { xs: 'auto', md: 'span 2' } }}
/>
```

---

### 4.7 FeedbackSnackbar

Snackbar de notificaciones con Alert custom. Se renderiza una sola vez desde `FeedbackContext` y se controla mediante el hook `useFeedback`.

**Comportamiento:**
- Posición: `bottom`, `center`
- AutoHideDuration: `error` 5000ms, `warning` 4000ms, `success`/`info` 3500ms
- Estilo: `backdropFilter: 'blur(12px)'`, borde izquierdo de 4px del color de severidad, sombra flotante

```tsx
// src/shared/context/FeedbackContext.tsx (renderizado, líneas 61-69)
<FeedbackContext.Provider value={value}>
  {children}
  <FeedbackSnackbar
    message={feedback.message}
    severity={feedback.severity}
    onClose={closeFeedback}
  />
</FeedbackContext.Provider>
```

**Uso desde cualquier componente (ej. src/catalogos/components/CategoriasView.tsx):**

```tsx
import { useFeedback } from '../../shared/hooks/useFeedback';

export function CategoriasView() {
  const { showFeedback } = useFeedback();
  // ...
  showFeedback('Categoría guardada correctamente.', 'success');
  showFeedback('Error al guardar.', 'error');
}
```

---

### 4.8 EmptyState

Estado vacío con icono grande semitransparente, título y mensaje opcional.

**Props principales:**
- `icon: ReactElement` — icono (se clona con `fontSize: 72`)
- `title: string`
- `message?: string`

**Ejemplo real (src/catalogos/components/CategoriasView.tsx línea 166):**

```tsx
<TableRow>
  <TableCell colSpan={3} align="center">
    <EmptyState icon={<CategoryOutlined />} title="No hay categorías registradas." />
  </TableCell>
</TableRow>
```

---

### 4.9 TablePager

Paginador para tablas. Muestra resumen "Mostrando X-Y de Z registros", selector de page size, y botones anterior/siguiente.

**Props principales:**
- `page`, `pageSize`, `totalPages`, `totalRows`
- `fromRow`, `toRow`
- `canPreviousPage`, `canNextPage`
- `onPreviousPage`, `onNextPage`, `onPageSizeChange`
- `rowLabel?: string` (default `'registros'`)

**Ejemplo real (src/catalogos/components/CategoriasView.tsx líneas 172-185):**

```tsx
<TablePager
  page={categoriasPager.page}
  pageSize={categoriasPager.pageSize}
  totalPages={categoriasPager.totalPages}
  totalRows={categoriasPager.totalRows}
  fromRow={categoriasPager.fromRow}
  toRow={categoriasPager.toRow}
  canPreviousPage={categoriasPager.canPreviousPage}
  canNextPage={categoriasPager.canNextPage}
  onPreviousPage={categoriasPager.previousPage}
  onNextPage={categoriasPager.nextPage}
  onPageSizeChange={categoriasPager.setPageSize}
  rowLabel="categorías"
/>
```

---

### 4.10 TableActions

Botones para exportar datos de tabla: Copiar al portapapeles, Exportar Excel (xlsx) y Exportar PDF. Usa `showSaveFilePicker` cuando está disponible, con fallback a descarga directa.

**Props principales:**
- `filename: string` — nombre base del archivo
- `rows: T[]` — datos a exportar
- `columns: ExportColumn<T>[]` — `{ key, label }`

**Ejemplo real (src/inventario/components/InventarioView.tsx líneas 430-442):**

```tsx
<TableActions
  filename="inventario"
  rows={exportRows}
  columns={[
    { key: 'codigoProveedor', label: 'Código Proveedor' },
    { key: 'descripcion', label: 'Descripción' },
    { key: 'marca', label: 'Marca' },
    { key: 'precioVenta', label: 'Precio Venta (con IVA)' },
    { key: 'costoPromedio', label: 'Costo Promedio (con IVA)' },
    { key: 'stock', label: 'Stock Actual' },
    { key: 'stockMinimo', label: 'Stock Mínimo' },
  ]}
/>
```

---

### 4.11 InlineAlert

**NOTA: Este componente está definido pero no se usa actualmente en el proyecto.**

Wrapper simple de `Alert` con `mb: 2`.

```tsx
// src/shared/components/InlineAlert.tsx
export function InlineAlert({ sx, ...rest }: InlineAlertProps) {
  return (
    <Box sx={{ mb: 2, ...sx }}>
      <Alert {...rest} />
    </Box>
  );
}
```

---

### 4.12 IconifyIcon

Wrapper que renderiza un icono de Iconify dentro de `SvgIcon` de MUI, permitiendo usar cualquier icono del set Solar (o cualquier otro set de Iconify) como un componente MUI estándar.

```tsx
// src/layout/components/Sidebar.tsx (usado en 24 items de navegación)
<IconifyIcon icon="solar:widget-3-line-duotone" />
```

---

### 4.13 OtpInput

Campo de entrada OTP de 6 dígitos con celdas individuales, soporte para pegado, navegación por teclado (flechas, backspace), y auto-foco.

**Props principales:**
- `value: string`, `onChange: (value: string) => void`
- `length?: number` (default `6`)
- `autoFocus?: boolean`, `disabled?: boolean`

**Ejemplo real (src/usuarios/components/UsuariosView.tsx línea 638):**

```tsx
<OtpInput
  value={codigoVerificacion}
  onChange={setCodigoVerificacion}
  autoFocus
  disabled={verificandoEmail}
/>
```

---

### 4.14 PresentacionSelector

Select para elegir presentación de producto (Unidad / Caja Inner / Caja Master). Muestra solo las opciones relevantes según `cajaInner` y `cajaMaster`.

**Props principales:**
- `cajaInner: number`, `cajaMaster: number`
- `value: 'unidad' | 'inner' | 'master'`
- `onChange: (value: Presentacion) => void`

**Ejemplo real (src/ventas/components/NuevaVenta.tsx líneas 3171-3177):**

```tsx
<PresentacionSelector
  cajaInner={row.cajaInner}
  cajaMaster={row.cajaMaster}
  value={row.presentacion}
  onChange={(v) => updatePresentacion(row.lineId, v)}
  size="small"
/>
```

---

### 4.15 AvatarProductoTruper

Avatar para productos que carga la foto desde el sistema de archivos vía Tauri (`obtener_foto_producto` + `convertFileSrc`). Muestra `Skeleton` mientras carga, un icono `BuildIcon` como fallback si no hay foto, y soporta hover zoom con preview en portal.

**Props principales:**
- `codigo: string` — código del producto para buscar su foto
- `descripcion?: string` — texto alternativo
- `hoverZoom?: boolean` — muestra preview ampliada al hover
- Además acepta todas las props de `Avatar` de MUI

**Ejemplo real (src/productos/components/ProductosView.tsx línea 507):**

```tsx
<AvatarProductoTruper
  codigo={item.codigoProveedor}
  descripcion={item.descripcion}
  hoverZoom
/>
```

---

### 4.16 SimpleCharts (SimpleBarChart / SimpleDonutChart)

Gráficos basados en Recharts. Ambos reciben los mismos props y se renderizan dentro de `ChartCard` (Paper con borde).

**Props principales:**
- `title: string`, `subtitle?: string`
- `data: ChartDatum[]` — `{ label, value, color? }`
- `formatValue?: (value: number) => string`
- `height?: number` (default `260`)

**Colores cíclicos:** `['#2563EB', '#16A34A', '#F59E0B', '#7C3AED', '#EF4444', '#0891B2']`

**Ejemplo real (src/dashboard/components/DashboardView.tsx líneas 487-507):**

```tsx
<SimpleBarChart
  title="Productos que más se mueven"
  subtitle="Unidades vendidas en el periodo"
  data={topVendidos.map((item) => ({
    label: item.descripcion,
    value: item.unidadesVendidas,
  }))}
  formatValue={numberText}
/>
<SimpleDonutChart
  title="Ingresos por forma de pago"
  subtitle="Composición del periodo"
  data={[
    { label: 'Efectivo', value: financiero?.ventasEfectivo ?? 0, color: '#2E7D32' },
    { label: 'Tarjeta', value: financiero?.ventasTarjeta ?? 0, color: '#1976D2' },
    { label: 'Transferencia', value: financiero?.ventasTransferencia ?? 0, color: '#00897B' },
    { label: 'Crédito', value: financiero?.ventasCredito ?? 0, color: '#ED6C02' },
    { label: 'Apartado', value: financiero?.ventasApartado ?? 0, color: '#7B1FA2' },
  ]}
  formatValue={money}
/>
```

---

### 4.17 LazySimpleCharts

Wrapper `React.lazy` de `SimpleCharts` para carga diferida. Se usa en el dashboard con `Suspense`.

```tsx
// src/shared/components/LazySimpleCharts.tsx
import { lazy } from 'react';
export const LazySimpleBarChart = lazy(() => import('./SimpleCharts').then(m => ({ default: m.SimpleBarChart })));
export const LazySimpleDonutChart = lazy(() => import('./SimpleCharts').then(m => ({ default: m.SimpleDonutChart })));
```

---

### 4.18 ModuleHelpButton

Botón de ayuda con icono `?` que abre un Dialog con instrucciones del módulo. El contenido se define en `src/shared/moduleHelp/moduleHelpContent.ts`.

**Props principales:**
- `moduleId: string` — clave para buscar el contenido de ayuda
- `size?: 'small' | 'medium'` (default `'small'`)

**Ejemplo real (src/catalogos/components/CategoriasView.tsx línea 121):**

```tsx
<ModuleHelpButton moduleId="categorias" />
```

---

### 4.19 AppErrorBoundary

Error boundary que captura errores de renderizado y muestra un mensaje amigable con botones "Reintentar" y "Recargar". Soporta `resetKey` para reiniciar el estado al cambiar de ruta.

**Props principales:**
- `children: ReactNode`
- `resetKey?: string` — si cambia, resetea el error

**Ejemplo real (src/App.tsx líneas 71-73, 196, 198):**

```tsx
<AppErrorBoundary resetKey={location.pathname}>
  <DashboardLayout>
    <AppErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          {/* ... */}
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  </DashboardLayout>
</AppErrorBoundary>
```

---

## 5. Patrones de formularios

### Estructura general

Los formularios siguen este patrón consistente:

```
Paper (elevation=0, border, borderRadius=2)
  └─ sectionHeader (icon badge + título + subtítulo + actions)
  └─ Divider
  └─ grid de campos (2 columnas en md, 1 columna en xs)
  └─ botón de guardar (AsyncButton, alineado a la derecha)
```

### Ejemplo: ConfiguracionFiscalView

```tsx
// src/config/views/ConfiguracionFiscalView.tsx
<Paper elevation={0} sx={configPanelSx}>
  <Box sx={configSectionHeaderSx}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
      <Box sx={configIconBadgeSx}>
        <BusinessIcon fontSize="small" />
      </Box>
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>
          Configuración fiscal del emisor
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Datos fiscales globales usados para pre-facturación CFDI.
        </Typography>
      </Box>
    </Box>
  </Box>
  <Divider sx={{ mb: 3 }} />

  <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
    <TextField label="RFC" value={rfc} onChange={(e) => setRfc(e.target.value.toUpperCase())}
      required slotProps={{ htmlInput: { maxLength: 13 } }} />
    <TextField label="Régimen fiscal" value={regimenFiscal}
      onChange={(e) => setRegimenFiscal(e.target.value.replace(/\D/g, '').slice(0, 3))}
      required slotProps={{ htmlInput: { maxLength: 3 } }} />
    <TextField label="Razón social" value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)}
      required sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }} />
    <TextField label="Registro patronal" value={registroPatronal} onChange={(e) => setRegistroPatronal(e.target.value)}
      sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }} />
  </Box>

  <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 3 }}>
    <AsyncButton variant="contained" onClick={handleSave} loading={loading}>
      Guardar cambios
    </AsyncButton>
  </Box>
</Paper>
```

### Estilos de sección reutilizables (src/config/components/configSectionStyles.ts)

```ts
export const configPanelSx = {
  p: { xs: 2.5, md: 3 },
  borderRadius: 2,
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
  overflow: 'hidden',
};

export const configSectionHeaderSx = {
  display: 'flex',
  alignItems: { xs: 'flex-start', sm: 'center' },
  justifyContent: 'space-between',
  gap: 2,
  flexWrap: 'wrap',
  mb: 3,
};

export const configIconBadgeSx = {
  width: 44,
  height: 44,
  borderRadius: '12px',
  display: 'grid',
  placeItems: 'center',
  bgcolor: 'action.hover',
  color: 'primary.main',
  flex: '0 0 auto',
};

export const configActionButtonSx = {
  borderRadius: '10px',
  minHeight: 42,
  px: 2.5,
  fontWeight: 700,
};
```

### Validación

- **Validación HTML5:** `required`, `maxLength`, `inputMode` en los TextField
- **Transformación en onChange:** mayúsculas, regex, `replace(/\D/g, '')`
- **Antes de guardar:** `confirmAction()` con `ConfirmActionDialog` para operaciones destructivas
- **Después de guardar:** `showFeedback()` con mensaje success/error
- **No se usa** librería de validación de formularios (Formik, React Hook Form). La validación es manual.

### Layout de campos en grid

```tsx
<Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
  {/* campos */}
</Box>
```

Campos que deben ocupar todo el ancho: `sx={{ gridColumn: { xs: 'auto', md: '1 / -1' } }}`.

---

## 6. Patrones de tablas

### Estructura estándar

```
BusinessTable (showRowNumber, density, stickyHeader)
  └─ TableHead (headers con fontWeight 600)
  └─ TableBody
       └─ TableRow (hover)
            └─ RowNumberCell (índice correlativo)
            └─ TableCell (datos)
            └─ TableCell (acciones con IconButton)
TablePager (pagina, pageSize, totalRows, navegación)
```

### Moneda

Todas las cantidades monetarias se formatean con `formatMoney()` de `src/utils/money`:

```tsx
<TableCell>{formatMoney(item.total ?? 0)}</TableCell>
```

### Acciones por fila

Las acciones se renderizan como `IconButton` con iconos de Material:

```tsx
<IconButton size="small" onClick={() => abrirDetalle(item.id)}>
  <Visibility fontSize="small" />
</IconButton>
<IconButton size="small" onClick={() => editar(item)} color="primary">
  <EditIcon fontSize="small" />
</IconButton>
<IconButton size="small" onClick={() => eliminar(item)} color="error">
  <DeleteIcon fontSize="small" />
</IconButton>
```

### Estados vacíos

```tsx
{filtered.length === 0 && (
  <TableRow>
    <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
      <EmptyState icon={<SomeIcon />} title="No hay registros." />
    </TableCell>
  </TableRow>
)}
```

---

## 7. Patrones de diálogos/modales

### Diálogo simple (estructura manual)

```tsx
<Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
  <DialogTitle sx={{ fontWeight: 700, fontSize: '1.25rem' }}>
    Título del diálogo
  </DialogTitle>
  <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
    {/* contenido */}
  </DialogContent>
  <DialogActions sx={{ p: 2 }}>
    <Button onClick={onClose} color="inherit">Cancelar</Button>
    <AsyncButton variant="contained" onClick={handleSave} loading={saving}>
      Guardar
    </AsyncButton>
  </DialogActions>
</Dialog>
```

### Diálogo de confirmación

Se usa `ConfirmActionDialog` para acciones que requieren confirmación del usuario:
- Cancelar una cotización
- Cerrar caja con diferencia
- Eliminar un registro

### maxWidth por tipo

| Tipo de diálogo | maxWidth | Ejemplo |
|----------------|----------|---------|
| Confirmación simple | `xs` | ConfirmActionDialog |
| Formulario mediano | `sm` | Editar producto, crear categoría |
| Formulario grande | `md` | Configuración, datos fiscales |
| Contenido denso | `lg` / `xl` | Detalle de cotización, Nueva venta |

---

## 8. Botones

### Configuración global (theme.ts)

```ts
MuiButton: {
  defaultProps: { disableElevation: true },
  styleOverrides: {
    root: {
      textTransform: 'none',
      borderRadius: '8px',
      fontWeight: 500,
    },
  },
},
```

### Variantes por contexto

| Contexto | Variante | Color | Ejemplo |
|----------|----------|-------|---------|
| Acción principal | `contained` | `primary` | Guardar, Registrar, Aceptar |
| Acción secundaria | `outlined` | `primary` o `inherit` | Cancelar, Exportar, Copiar |
| Acción destructiva | `contained` o `outlined` | `error` | Eliminar, Cancelar venta |
| Cerrar / Volver | `text` | `inherit` | Cerrar diálogo |

### AsyncButton

Para cualquier operación asíncrona, usar `AsyncButton` en lugar de `Button`:

```tsx
<AsyncButton
  variant="contained"
  onClick={handleSubmit}
  loading={saving}
  loadingText="Guardando..."
>
  Guardar
</AsyncButton>
```

### Botón de solo icono

```tsx
<IconButton size="small" onClick={accion} color="primary">
  <EditIcon fontSize="small" />
</IconButton>
```

---

## 9. Topbar

**Archivo:** `src/layout/components/Topbar.tsx` (614 líneas)

### Librerías y dependencias

```tsx
import {
  AppBar, Toolbar, Typography, IconButton, Box, Avatar,
  Menu, MenuItem, Tooltip, Divider, Chip, Badge, Button, useTheme,
} from '@mui/material';
import {
  Logout, Settings, Person, Menu as MenuIcon,
  Brightness4 as Brightness4Icon, Brightness7 as Brightness7Icon,
  DoneAll as DoneAllIcon, FiberManualRecord as FiberManualRecordIcon,
  Notifications as NotificationsIcon, NotificationsNoneOutlined,
  Wifi as WifiIcon, WifiOff as WifiOffIcon,
} from '@mui/icons-material';
import { ColorModeContext } from '../../theme';
import { useSerialPolling } from '../../shared/hooks/useSerialPolling';
import { useFeedback } from '../../shared/hooks/useFeedback';
```

### Estructura del AppBar

```tsx
<AppBar
  position="sticky"
  elevation={0}
  sx={{
    bgcolor: 'background.paper',
    borderBottom: '1px solid',
    borderColor: 'divider',
    color: 'text.primary',
  }}
>
  <Toolbar sx={{ justifyContent: 'space-between' }}>
    {/* LEFT: Hamburger + Sucursal + Sync */}
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      ...
    </Box>
    {/* RIGHT: Reloj + Toggle + WiFi + Notificaciones + Avatar */}
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      ...
    </Box>
  </Toolbar>
</AppBar>
```

### Sección izquierda — Sucursal activa

Badge que muestra la sucursal actual con un indicador circular azul. Oculto en `xs`. Efecto hover: borde cambia a `primary.main` y fondo se ilumina con alpha.

```tsx
<Tooltip title={`Sucursal activa: ${sucursalNombre}`} enterDelay={200}>
  <Box
    sx={{
      display: { xs: 'none', sm: 'flex' },
      alignItems: 'center', gap: 1, minHeight: 36, minWidth: 0,
      px: 1.25,
      border: '1px solid', borderColor: 'divider', borderRadius: '10px',
      bgcolor: 'background.paper', color: 'text.primary', overflow: 'hidden',
      transition: (theme) => theme.transitions.create(
        ['background-color', 'border-color'],
        { duration: 240, easing: theme.transitions.easing.easeInOut },
      ),
      '&:hover': {
        borderColor: 'primary.main',
        bgcolor: theme.palette.mode === 'dark'
          ? 'rgba(25, 118, 210, 0.12)'
          : 'rgba(25, 118, 210, 0.06)',
      },
    }}
  >
    {/* Indicador circular */}
    <Box sx={{
      width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main',
      boxShadow: theme.palette.mode === 'dark'
        ? '0 0 0 3px rgba(25, 118, 210, 0.18)'
        : '0 0 0 3px rgba(25, 118, 210, 0.12)',
      flex: '0 0 auto',
    }} />
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
      <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
        Sucursal
      </Typography>
      <Box component="span" sx={{
        px: 0.75, py: 0.25, borderRadius: '6px',
        bgcolor: theme.palette.mode === 'dark'
          ? 'rgba(25, 118, 210, 0.18)' : 'rgba(25, 118, 210, 0.1)',
        color: 'primary.main', fontSize: '0.65rem', fontWeight: 800,
        lineHeight: 1, maxWidth: 150, overflow: 'hidden',
        textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>
        {sucursalNombre}
      </Box>
    </Box>
  </Box>
</Tooltip>
```

### Sección izquierda — Estado de Sync

Indicador que cambia de color según el estado. Se obtiene mediante polling cada 15s.

```tsx
// Polling (Topbar.tsx líneas 137-147)
const loadSyncStatus = useCallback(async (signal?: AbortSignal) => {
  try {
    const status = await withRetryOnLock(() => invoke<SyncStatus>('get_sync_status'));
    if (signal?.aborted) return;
    setSyncStatus(status);
  } catch (error) {
    console.error('Error al consultar sincronización:', error);
  }
}, []);
useSerialPolling(loadSyncStatus, 15000);
```

**Cálculo de color y label:**

```tsx
const syncTone = hasSyncError ? 'error' : syncStatus.pendientes <= 0 ? 'success' : 'warning';

const syncLabel = useMemo(() => {
  if (syncStatus.ultimoError) return 'Error de sync';
  if (syncStatus.pendientes <= 0) return 'Sincronizado';
  if (syncStatus.ventasPendientes && syncStatus.ventasPendientes > 0)
    return `${syncStatus.ventasPendientes} ${syncStatus.ventasPendientes === 1 ? 'venta' : 'ventas'}`;
  return `${syncStatus.pendientes} ${syncStatus.pendientes === 1 ? 'pendiente' : 'pendientes'}`;
}, [syncStatus]);
```

**Renderizado del badge de sync (oculto en xs, visible en md+):**

```tsx
<Tooltip title={syncTooltip} enterDelay={200}>
  <Box
    sx={{
      display: { xs: 'none', md: 'flex' },
      alignItems: 'center', gap: 1, minHeight: 36,
      px: 1.25, border: '1px solid', borderColor: 'divider',
      borderRadius: '10px', bgcolor: 'background.paper',
      color: 'text.primary', overflow: 'hidden',
      transition: (theme) => theme.transitions.create(
        ['background-color', 'border-color'],
        { duration: 240, easing: theme.transitions.easing.easeInOut },
      ),
      '&:hover': {
        borderColor: `${syncTone}.main`,
        bgcolor: syncTone === 'success'
          ? (theme.palette.mode === 'dark' ? 'rgba(46, 125, 50, 0.12)' : 'rgba(46, 125, 50, 0.06)')
          : syncTone === 'warning'
            ? (theme.palette.mode === 'dark' ? 'rgba(237, 108, 2, 0.14)' : 'rgba(237, 108, 2, 0.08)')
            : (theme.palette.mode === 'dark' ? 'rgba(211, 47, 47, 0.14)' : 'rgba(211, 47, 47, 0.08)'),
      },
    }}
  >
    <Box sx={{
      width: 8, height: 8, borderRadius: '50%',
      bgcolor: `${syncTone}.main`,
      boxShadow: syncTone === 'success'
        ? '0 0 0 3px rgba(46, 125, 50, 0.12)'
        : syncTone === 'warning'
          ? '0 0 0 3px rgba(237, 108, 2, 0.14)'
          : '0 0 0 3px rgba(211, 47, 47, 0.14)',
      flex: '0 0 auto',
    }} />
    <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
      Sync
    </Typography>
    <Box component="span" sx={{
      px: 0.75, py: 0.25, borderRadius: '6px',
      bgcolor: /* dinámico según syncTone */,
      color: `${syncTone}.main`, fontSize: '0.65rem', fontWeight: 800,
      lineHeight: 1, maxWidth: 100, overflow: 'hidden',
      textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    }}>
      {syncLabel}
    </Box>
  </Box>
</Tooltip>
```

El `syncTooltip` es un memo que construye un texto multilinea con:
- Estado actual (pendientes/error/sincronizado)
- Última sync exitosa (`syncStatus.ultimoExitoAt`)
- Último error (`syncStatus.ultimoErrorAt` + mensaje)
- Detalle de tablas pendientes (top 5, con formato `tabla: cantidad`)

### Sección derecha — Reloj en tiempo real

```tsx
// Formateo (Topbar.tsx líneas 88-103)
const formatCurrentDateTime = (date: Date) => {
  const formattedDate = new Intl.DateTimeFormat('es-MX', {
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(date);
  const formattedTime = new Intl.DateTimeFormat('es-MX', {
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
  }).format(date);
  return `${formattedDate.charAt(0).toUpperCase()}${formattedDate.slice(1)} - ${formattedTime.toUpperCase()}`;
};

// Actualización cada 1s (Topbar.tsx líneas 129-135)
useEffect(() => {
  const intervalId = window.setInterval(() => {
    setCurrentDateTime(formatCurrentDateTime(new Date()));
  }, 1000);
  return () => window.clearInterval(intervalId);
}, []);
```

Renderizado (oculto en xs y sm, visible en md+):

```tsx
<Box sx={{ display: { xs: 'none', md: 'flex' }, flexDirection: 'column', alignItems: 'center', mr: 2 }}>
  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.1 }}>
    {currentDateTime.split(' - ')[0]}
  </Typography>
  <Typography variant="body2" color="text.primary" sx={{ fontWeight: 'bold', lineHeight: 1.1 }}>
    {currentDateTime.split(' - ')[1]}
  </Typography>
</Box>
```

### Sección derecha — Toggle dark/light mode

```tsx
const colorMode = useContext(ColorModeContext);
// ...
<Tooltip title={theme.palette.mode === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} enterDelay={200}>
  <IconButton onClick={colorMode.toggleColorMode} color="inherit">
    {theme.palette.mode === 'dark' ? <Brightness7Icon /> : <Brightness4Icon />}
  </IconButton>
</Tooltip>
```

### Sección derecha — WiFi status

Se consulta cada 10s mediante `useSerialPolling(loadConexionInternet, 10000)`:

```tsx
const loadConexionInternet = useCallback(async (signal?: AbortSignal) => {
  try {
    const online = await invoke<boolean>('verificar_conexion_internet');
    if (signal?.aborted) return;
    setIsOnline(online);
  } catch { if (!signal?.aborted) setIsOnline(false); }
}, []);
```

```tsx
<Tooltip title={isOnline ? 'Conectado a internet' : 'Sin conexión a internet'} enterDelay={200}>
  <IconButton color="inherit" sx={{ cursor: 'default' }}>
    {isOnline ? <WifiIcon sx={{ color: 'success.main' }} /> : <WifiOffIcon color="error" />}
  </IconButton>
</Tooltip>
```

### Sección derecha — Notificaciones

Polling cada 15s. El menú usa `transformOrigin` y `anchorOrigin` para alinearse a la derecha, con `Paper` elevado y bordes redondeados.

```tsx
<Badge color="error" badgeContent={unreadNotifications} max={99}>
  <NotificationsIcon />
</Badge>
```

Menú desplegable completo:

```tsx
<Menu
  anchorEl={notificationsAnchorEl}
  open={Boolean(notificationsAnchorEl)}
  onClose={handleCloseNotifications}
  transformOrigin={{ horizontal: 'right', vertical: 'top' }}
  anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
  slotProps={{
    paper: {
      elevation: 3,
      sx: { width: 390, maxWidth: 'calc(100vw - 24px)', mt: 1.5, borderRadius: 2 }
    }
  }}
>
  {/* Header */}
  <Box sx={{ px: 2, py: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
    <Box>
      <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.2 }}>Notificaciones</Typography>
      <Typography variant="caption" color="text.secondary">{unreadNotifications} pendientes por atender</Typography>
    </Box>
    <Button size="small" startIcon={<DoneAllIcon fontSize="small" />}
      onClick={handleMarkAllNotificationsRead} disabled={unreadNotifications === 0}>
      Leer todas
    </Button>
  </Box>
  <Divider />

  {/* Lista (máximo 8 items) */}
  {notificaciones.slice(0, 8).map((notificacion) => (
    <MenuItem key={notificacion.id} onClick={() => handleMarkNotificationRead(notificacion.id)}
      sx={{ alignItems: 'flex-start', gap: 1.25, py: 1.4, whiteSpace: 'normal',
        bgcolor: notificacion.leida ? 'transparent' : 'action.hover' }}
    >
      <FiberManualRecordIcon sx={{ mt: 0.55, fontSize: 12,
        color: severityColor(notificacion.severidad), flex: '0 0 auto' }} />
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.25, flexWrap: 'wrap' }}>
          <Typography variant="body2" sx={{ fontWeight: 800 }}>{notificacion.titulo}</Typography>
          <Typography variant="caption" color="text.secondary"
            sx={{ textTransform: 'capitalize' }}>{notificacion.categoria.toLowerCase()}</Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">{notificacion.mensaje}</Typography>
      </Box>
    </MenuItem>
  ))}

  {/* Empty state */}
  {notificaciones.length === 0 && (
    <Box sx={{ px: 2, py: 2 }}>
      <EmptyState icon={<NotificationsNoneOutlined />} title="Todo tranquilo por ahora." />
    </Box>
  )}
</Menu>
```

Las notificaciones tienen 3 severidades con colores:
- `CRITICAL` → `error.main`
- `WARNING` → `warning.main`
- `INFO` → `info.main`

### Sección derecha — Avatar + menú de usuario

```tsx
<IconButton onClick={handleOpenMenu} sx={{ p: 0.5 }}>
  <Avatar sx={{
    width: 35, height: 35, bgcolor: 'primary.main',
    fontSize: '0.9rem', fontWeight: 600
  }}>
    {user?.nombre?.charAt(0).toUpperCase() || 'U'}
  </Avatar>
</IconButton>
```

Menú desplegable con papel de `minWidth: 180`, `mt: 1.5`, `borderRadius: 2`:

```tsx
<Menu anchorEl={anchorEl} open={Boolean(anchorEl)} onClose={handleCloseMenu}
  transformOrigin={{ horizontal: 'right', vertical: 'top' }}
  anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
  slotProps={{ paper: { elevation: 2, sx: { minWidth: 180, mt: 1.5, borderRadius: 2 } } }}
>
  <Box sx={{ px: 2, py: 1.5 }}>
    <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
      {user?.nombre || 'Usuario'}
    </Typography>
    <Chip label={user?.role || 'Sin rol'} size="small" color="primary" variant="outlined"
      sx={{ mt: 0.75, height: 22, borderRadius: '6px', fontSize: '0.72rem' }} />
  </Box>
  <Divider />
  <MenuItem onClick={() => safeNavigate('/mi-perfil')} sx={{ gap: 1.5, py: 1.5 }}>
    <Person fontSize="small" color="action" /> Mi Perfil
  </MenuItem>
  {isSuperAdmin && (
    <MenuItem onClick={() => safeNavigate('/configuracion')} sx={{ gap: 1.5, py: 1.5 }}>
      <Settings fontSize="small" color="action" /> Configuración
    </MenuItem>
  )}
  <Divider />
  <MenuItem onClick={handleLogout} sx={{ gap: 1.5, py: 1.5, color: 'error.main' }}>
    <Logout fontSize="small" /> Cerrar Sesión
  </MenuItem>
</Menu>
```

### Hook useSerialPolling

Usado tanto en Topbar como en Sidebar para polling de datos del backend.

```tsx
// src/shared/hooks/useSerialPolling.ts
// Firma: useSerialPolling(callback: (signal: AbortSignal) => Promise<void>, intervalMs: number, options?: { enabled?: boolean })
// Garantiza que nunca haya dos llamadas concurrentes: espera a que la anterior termine antes del próximo intervalo.
// Provee AbortSignal para cancelar la operación si el componente se desmonta.
```

---

## 10. Sidebar

**Archivo:** `src/layout/components/Sidebar.tsx` (547 líneas)

### Librerías y dependencias

```tsx
import {
  alpha, Box, Collapse, Divider, List, ListItem, ListItemButton,
  ListItemIcon, ListItemText, keyframes, Tooltip, Typography,
} from "@mui/material";
import { ChevronRight } from "@mui/icons-material";
import { useLocation, useNavigate } from "react-router-dom";
import { RoleGuard } from "../../auth/components/RoleGuard";
import { IconifyIcon } from "../../shared/components/IconifyIcon";
import { useSerialPolling } from "../../shared/hooks/useSerialPolling";
```

### Animación del logo (keyframe CSS personalizado)

```tsx
const spin = keyframes`
  from { transform: perspective(600px) rotateY(0deg); }
  to   { transform: perspective(600px) rotateY(360deg); }
`;
```

Esta animación se aplica al logo del sidebar. Está controlada por la config `logoAnimationEnabled` (booleano). Dura 15s, linear, infinite. Si está deshabilitada, se aplica `"none"`.

### Contenedor principal

```tsx
<Box
  component="aside"
  sx={{
    width: isOpen ? 260 : 72,
    flexShrink: 0,
    bgcolor: "background.paper",
    borderRight: "1px solid",
    borderColor: "divider",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    height: "100%",
    zIndex: 10,
    overflow: "hidden",
    transition: (theme) => theme.transitions.create("width", {
      duration: 280,
      easing: theme.transitions.easing.easeInOut,
    }),
    willChange: "width",
  }}
>
```

### Header — Logo

```tsx
<Box sx={{
  height: 64, display: "flex", alignItems: "center", justifyContent: "center",
  borderBottom: "1px solid", borderColor: "divider",
  px: isOpen ? 2 : 1, py: 1,
  transition: (theme) => theme.transitions.create("padding", {
    duration: 260, easing: theme.transitions.easing.easeInOut,
  }),
}}>
  <Box component="button" type="button" onClick={() => handleNavigate("/")}
    sx={{ display: "flex", alignItems: "center", justifyContent: "center",
      textDecoration: "none", background: "transparent", border: 0, p: 0, m: 0, cursor: "pointer" }}
  >
    <Box component="img" src={displayLogo} alt={systemName || "Ferre-POS"}
      sx={{
        width: "auto", height: "auto",
        maxWidth: isOpen ? 180 : 44, maxHeight: 44,
        objectFit: "contain",
        opacity: isOpen ? 1 : 0.85,
        animation: logoAnimationEnabled ? `${spin} 15s linear infinite` : "none",
        transformStyle: "preserve-3d",
        backfaceVisibility: "visible",
        transition: (theme) => theme.transitions.create(["opacity", "transform"], {
          duration: 260, easing: theme.transitions.easing.easeInOut,
        }),
        cursor: "pointer",
      }}
    />
  </Box>
</Box>
```

### Navegación — Definición de grupos e items (navGroups)

Array completo con todos los módulos y sus iconos Solar:

```tsx
interface NavItem {
  label: string;
  tooltip?: string;
  to: string;
  icon: ReactNode;
  allowedRoles?: Role[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    label: "Operación",
    items: [
      { label: "Inicio", tooltip: "Inicio", to: "/", icon: <IconifyIcon icon="solar:widget-3-line-duotone" /> },
      { label: "Ventas", tooltip: "Punto de venta", to: "/ventas", icon: <IconifyIcon icon="solar:cart-5-line-duotone" /> },
      { label: "Historial Ventas", tooltip: "Historial de ventas", to: "/ventas/historial", icon: <IconifyIcon icon="solar:history-2-line-duotone" /> },
      { label: "Turnos", tooltip: "Historial de turnos", to: "/turnos", icon: <IconifyIcon icon="solar:calendar-mark-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Comercial",
    items: [
      { label: "Clientes", tooltip: "Clientes y crédito", to: "/clientes", icon: <IconifyIcon icon="solar:users-group-two-rounded-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Compras", tooltip: "Compras y entradas", to: "/compras", icon: <IconifyIcon icon="solar:cart-4-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Reabasto", tooltip: "Sugerencias y órdenes de compra", to: "/reabasto", icon: <IconifyIcon icon="solar:clipboard-list-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Promociones", tooltip: "Promociones y descuentos", to: "/promociones", icon: <IconifyIcon icon="solar:tag-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Inventario",
    items: [
      { label: "Productos", tooltip: "Catálogo maestro de productos", to: "/productos", icon: <IconifyIcon icon="solar:box-minimalistic-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Inventario", tooltip: "Inventario por sucursal", to: "/inventario", icon: <IconifyIcon icon="solar:box-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Traspasos", tooltip: "Traspasos entre sucursales", to: "/traspasos", icon: <IconifyIcon icon="solar:round-transfer-horizontal-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Mermas y Ajustes", tooltip: "Mermas y ajustes de inventario", to: "/inventario/mermas", icon: <IconifyIcon icon="solar:danger-triangle-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Consolidado", tooltip: "Inventario consolidado multi-sucursal", to: "/inventario/consolidado", icon: <IconifyIcon icon="solar:layers-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Indicadores",
    items: [
      { label: "Rentabilidad", tooltip: "Rentabilidad por producto", to: "/indicadores/rentabilidad", icon: <IconifyIcon icon="solar:graph-up-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Ventas", tooltip: "Indicador de ventas", to: "/indicadores/ventas", icon: <IconifyIcon icon="solar:chart-square-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Inventario", tooltip: "Indicador de inventario", to: "/indicadores/inventario", icon: <IconifyIcon icon="solar:archive-down-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Financiero", tooltip: "Indicador financiero", to: "/indicadores/financiero", icon: <IconifyIcon icon="solar:pie-chart-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
  {
    label: "Administración",
    items: [
      { label: "Usuarios", tooltip: "Gestión de usuarios", to: "/usuarios", icon: <IconifyIcon icon="solar:shield-user-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Sucursales", tooltip: "Gestión de sucursales", to: "/sucursales", icon: <IconifyIcon icon="solar:buildings-2-line-duotone" />, allowedRoles: ["SUPERADMIN"] },
      { label: "Auditoría", tooltip: "Bitácora operativa", to: "/auditoria", icon: <IconifyIcon icon="solar:clipboard-check-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Proveedores", tooltip: "Catálogo de proveedores", to: "/proveedores", icon: <IconifyIcon icon="solar:delivery-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Marcas", tooltip: "Catálogo de marcas", to: "/marcas", icon: <IconifyIcon icon="solar:crown-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Categorías", tooltip: "Catálogo de categorías", to: "/categorias", icon: <IconifyIcon icon="solar:widget-5-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
      { label: "Unidades", tooltip: "Unidades de medida", to: "/unidades", icon: <IconifyIcon icon="solar:ruler-angular-line-duotone" />, allowedRoles: ["SUPERADMIN", "ADMIN"] },
    ],
  },
];
```

### Filtrado por rol

```tsx
const currentRole = String(user?.role ?? "").trim().toUpperCase() as Role;
const canSeeNavItem = (item: NavItem) => !item.allowedRoles || item.allowedRoles.includes(currentRole);
const visibleNavGroups = navGroups
  .map((group) => ({ ...group, items: group.items.filter(canSeeNavItem) }))
  .filter((group) => group.items.length > 0);
```

Los items con `allowedRoles` se envuelven en `<RoleGuard>`:

```tsx
const renderNavItem = (item: NavItem) => {
  const content = (
    <ListItem disablePadding key={item.to}>
      <Tooltip title={!isOpen ? item.tooltip || item.label : ""} placement="right" arrow>
        <ListItemButton selected={isItemActive(item.to)}
          onClick={() => handleNavigate(item.to)} sx={navItemSx}>
          <ListItemIcon>{item.icon}</ListItemIcon>
          <ListItemText primary={
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.label}</Typography>
          } />
        </ListItemButton>
      </Tooltip>
    </ListItem>
  );
  return item.allowedRoles ? (
    <RoleGuard key={item.to} allowedRoles={item.allowedRoles}>{content}</RoleGuard>
  ) : content;
};
```

### Estilos del item de navegación (navItemSx)

Este es el corazón visual del sidebar. Incluye el pseudo-elemento `::before` que crea la barra indicadora lateral del item activo:

```tsx
const navItemSx = {
  position: "relative",
  borderRadius: "10px",
  mb: 0.25,
  minHeight: 42,
  overflow: "hidden",
  "&::before": {
    content: '""',
    position: "absolute",
    left: 5,
    top: 10,
    bottom: 10,
    width: 3,
    borderRadius: 999,
    bgcolor: "primary.main",
    opacity: 0,
    transform: "scaleY(0.4)",
    transition: (theme: Theme) => theme.transitions.create(
      ["opacity", "transform"],
      { duration: 180, easing: theme.transitions.easing.easeInOut },
    ),
  },
  "&.Mui-selected": {
    bgcolor: (theme: Theme) => alpha(
      theme.palette.primary.main,
      theme.palette.mode === "dark" ? 0.22 : 0.1,
    ),
    color: "primary.main",
    "&::before": { opacity: 1, transform: "scaleY(1)" },
    "& .MuiListItemIcon-root": { color: "primary.main" },
    "&:hover": {
      bgcolor: (theme: Theme) => alpha(
        theme.palette.primary.main,
        theme.palette.mode === "dark" ? 0.28 : 0.16,
      ),
    },
  },
  "&:not(.Mui-selected)": {
    color: "text.secondary",
    "& .MuiListItemIcon-root": { color: "text.secondary" },
    "&:hover": {
      bgcolor: "action.hover",
      color: "text.primary",
      "& .MuiListItemIcon-root": { color: "text.primary" },
    },
  },
};
```

### Grupos colapsables con persistencia en localStorage

Cada grupo tiene un label que al hacer click (solo cuando el sidebar está abierto) colapsa/expande los items. El estado se guarda en `localStorage` con clave `sidebar-collapsed-groups`:

```tsx
const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
  try {
    const saved = localStorage.getItem("sidebar-collapsed-groups");
    return saved ? new Set(JSON.parse(saved)) : new Set();
  } catch { return new Set(); }
});

const toggleGroup = useCallback((label: string) => {
  setCollapsedGroups((prev) => {
    const next = new Set(prev);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    localStorage.setItem("sidebar-collapsed-groups", JSON.stringify([...next]));
    return next;
  });
}, []);
```

Renderizado del grupo con transiciones de altura y opacidad:

```tsx
{visibleNavGroups.map((group, groupIndex) => {
  const isCollapsed = collapsedGroups.has(group.label);
  return (
    <Box key={group.label} sx={{ mb: 1 }}>
      {groupIndex > 0 && <Divider sx={{ my: 1, mx: isOpen ? 1 : 1.5 }} />}
      <Typography variant="caption"
        onClick={() => isOpen && toggleGroup(group.label)}
        sx={{
          cursor: isOpen ? "pointer" : "default", userSelect: "none",
          display: "block", height: isOpen ? 24 : 8,
          px: isOpen ? 1.5 : 0, mb: isOpen ? 0.25 : 0,
          opacity: isOpen ? 1 : 0,
          color: "text.disabled", fontWeight: 800, textTransform: "uppercase",
          overflow: "hidden", whiteSpace: "nowrap",
          transition: (theme) => theme.transitions.create(
            ["height", "opacity", "margin", "padding"],
            { duration: 220, easing: theme.transitions.easing.easeInOut },
          ),
          "&:hover": isOpen ? { color: "text.primary" } : {},
        }}
      >
        {group.label}
        {isOpen && (
          <ChevronRight sx={{
            ml: 0.5, fontSize: "0.85rem", verticalAlign: "middle",
            transition: (theme) => theme.transitions.create("transform", { duration: 200 }),
            transform: isCollapsed ? "rotate(0deg)" : "rotate(90deg)",
          }} />
        )}
      </Typography>
      <Collapse in={isOpen ? !isCollapsed : true} timeout={250}
        easing="cubic-bezier(0.4, 0, 0.2, 1)">
        {group.items.map(renderNavItem)}
      </Collapse>
    </Box>
  );
})}
```

### Footer — Estado de caja

Sección inferior del sidebar que muestra el estado de la caja (abierta/cerrada) con indicador verde/rojo. Se consulta cada 5s mediante polling.

```tsx
const fetchCajaActual = useCallback(async (signal: AbortSignal) => {
  if (!user?.id || !user?.sucursalId) { setIsCajaAbierta(false); return; }
  try {
    const data = await invoke<CajaEstado | null>("get_caja_actual", {
      usuarioId: user.id, sucursalId: user.sucursalId,
    });
    if (signal.aborted) return;
    setIsCajaAbierta(data?.sesion.estado === "ABIERTA");
  } catch (error) {
    if (signal.aborted) return;
    console.error("Error al consultar estado de caja en el sidebar:", error);
    setIsCajaAbierta(false);
  }
}, [user?.id, user?.sucursalId]);

useSerialPolling(fetchCajaActual, 5000, {
  enabled: Boolean(user?.id && user?.sucursalId),
});
```

```tsx
<Box component="div" sx={{ mt: "auto", p: 1.5 }}>
  <Tooltip title={!isOpen ? (isCajaAbierta ? "Caja abierta - Ir a caja" : "Caja cerrada - Abrir caja") : ""}
    placement="right" arrow>
    <ListItem disablePadding>
      <ListItemButton selected={isItemActive("/caja")}
        onClick={() => handleNavigate("/caja")}
        sx={{
          minHeight: 44, borderRadius: "10px",
          border: "1px solid", borderColor: "divider",
          color: "text.primary",
          justifyContent: isOpen ? "flex-start" : "center",
          px: isOpen ? 1.5 : 1, overflow: "hidden",
          transition: (theme: Theme) => theme.transitions.create(
            ["padding", "background-color", "border-color"],
            { duration: 240, easing: theme.transitions.easing.easeInOut },
          ),
          "&:hover": {
            borderColor: isCajaAbierta ? "success.main" : "error.main",
            bgcolor: (theme: Theme) => alpha(
              isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.08,
            ),
          },
        }}
      >
        <ListItemIcon sx={{
          minWidth: isOpen ? 34 : 0, justifyContent: "center",
          transition: (theme) => theme.transitions.create("min-width", {
            duration: 240, easing: theme.transitions.easing.easeInOut,
          }),
        }}>
          <Box sx={{
            width: 8, height: 8, borderRadius: "50%",
            bgcolor: isCajaAbierta ? "success.main" : "error.main",
            boxShadow: (theme) => `0 0 0 3px ${alpha(
              isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.12,
            )}`,
          }} />
        </ListItemIcon>
        <ListItemText primary={
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>Caja</Typography>
            <Box component="span" sx={{
              px: 0.75, py: 0.25, borderRadius: "6px",
              bgcolor: (theme) => alpha(
                isCajaAbierta ? theme.palette.success.main : theme.palette.error.main, 0.12,
              ),
              color: isCajaAbierta ? "success.main" : "error.main",
              fontSize: "0.65rem", fontWeight: 800, lineHeight: 1,
              opacity: isOpen ? 1 : 0, maxWidth: isOpen ? 72 : 0,
              overflow: "hidden", whiteSpace: "nowrap",
              transition: (theme) => theme.transitions.create(
                ["opacity", "max-width"],
                { duration: isOpen ? 240 : 160, easing: theme.transitions.easing.easeInOut },
              ),
            }}>
              {isCajaAbierta ? "ABIERTA" : "CERRADA"}
            </Box>
          </Box>
        } sx={{
          m: 0, opacity: isOpen ? 1 : 0, maxWidth: isOpen ? 176 : 0,
          overflow: "hidden", whiteSpace: "nowrap",
          transition: (theme) => theme.transitions.create(
            ["opacity", "max-width"],
            { duration: isOpen ? 240 : 160, easing: theme.transitions.easing.easeInOut },
          ),
        }} />
      </ListItemButton>
    </ListItem>
  </Tooltip>
</Box>
```

### Comportamiento responsive / colapsado

| Estado | Ancho | Labels | Iconos | Tooltips |
|--------|-------|--------|--------|----------|
| Abierto | 260px | Visible (opacity 1, max-width 176px) | Alineados a la izquierda con 38px de min-width | No |
| Colapsado | 72px | Oculto (opacity 0, max-width 0, pointer-events none) | Centrados (min-width 0) | Sí (placement="right") |

Todas las transiciones entre estados usan `theme.transitions.create()` con duraciones entre 160ms y 280ms, easing `theme.transitions.easing.easeInOut`.

---

## 11. Animaciones y transiciones

| Elemento | Animación | Archivo |
|----------|-----------|---------|
| **Sidebar width** | `transition: width 280ms ease-in-out` | Sidebar.tsx |
| **Sidebar logo padding** | `transition: padding 260ms ease-in-out` | Sidebar.tsx |
| **Sidebar items (padding, bg, color)** | `transition: 240ms` | Sidebar.tsx |
| **Sidebar labels (opacity, max-width, transform)** | `transition: 260ms` (open) / 180ms (close) | Sidebar.tsx |
| **Sidebar logo spin** | `animation: spin 15s linear infinite` (3D rotateY) | Sidebar.tsx |
| **Sidebar group chevron** | `transition: transform 200ms` (rota 90°) | Sidebar.tsx |
| **Sidebar caja status (opacity, max-width)** | `transition: 240ms` (open) / 160ms (close) | Sidebar.tsx |
| **Sidebar nav item active bar (`::before`)** | `transition: opacity, transform 180ms` | Sidebar.tsx |
| **Sidebar group label (height, opacity, padding)** | `transition: 220ms` | Sidebar.tsx |
| **Topbar sucursal badge hover** | `transition: background-color, border-color 240ms` `easeInOut` | Topbar.tsx |
| **Topbar sync badge hover** | `transition: background-color, border-color 240ms` `easeInOut` | Topbar.tsx |
| **BusinessTable scroll hints** | `transition: opacity 180ms ease` | BusinessTable.tsx |
| **FeedbackSnackbar** | `backdropFilter: blur(12px)` + sombra flotante | FeedbackSnackbar.tsx |
| **MuiDialog** | `borderRadius: 16` (papel) | theme.ts |
| **MuiAlert** | `borderRadius: 12`, bordes coloreados por severidad | theme.ts |
| **MuiCard** | `borderRadius: 12`, `boxShadow: 0 1px 3px rgba(0,0,0,0.12)` | theme.ts |
| **AvatarProductoTruper** | `Skeleton` mientras carga imagen | AvatarProductoTruper.tsx |
| **Collapse de grupos** | `Collapse` timeout 250ms, easing `cubic-bezier(0.4, 0, 0.2, 1)` | Sidebar.tsx |

**No se detectaron** skeleton loaders para páginas enteras, shimmer effects, o animaciones de carga de rutas (salvo el spinner de AsyncButton y Skeleton de AvatarProductoTruper).

---

## 12. Espaciado y layout

### Sistema de espaciado

MUI usa una cuadrícula de 8px. Valores comunes:

| Token | px | Uso |
|-------|----|-----|
| `gap={1}` | 8px | Espaciado entre elementos |
| `gap={1.25}` | 10px | Espaciado entre iconos y texto |
| `gap={2}` | 16px | Espaciado entre secciones |
| `gap={2.5}` | 20px | Espaciado entre campos de formulario |
| `p={2}` | 16px | Padding de contenedores |
| `p={3}` | 24px | Padding de layout principal |
| `py={1.5}` | 12px | Padding vertical |
| `mb={2}` | 16px | Margen inferior entre secciones |
| `mb={3}` | 24px | Margen inferior de títulos de página |

### Layout principal

```tsx
// DashboardLayout.tsx
<Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default' }}>
  <Sidebar />
  <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
    <Topbar />
    <Box component="main" sx={{ flex: 1, overflowX: 'hidden', overflowY: 'auto' }}>
      <Box sx={{ width: '100%', minHeight: '100%', p: { xs: 2, md: 3 } }}>
        {children}
      </Box>
    </Box>
  </Box>
</Box>
```

### Patrones de padding comunes

```ts
// src/shared/styles.ts
export const paperCardSx = {
  borderRadius: 2,
  border: '1px solid',
  borderColor: 'divider',
};

export const pageTitleSx = {
  fontWeight: 700,
  mb: 3,
};
```

```ts
// src/shared/ui/patterns.ts
export const panelSx = {
  p: 2,
  borderRadius: 2,
  border: '1px solid',
  borderColor: 'divider',
};

export const tablePanelSx = {
  borderRadius: 2,
  border: '1px solid',
  borderColor: 'divider',
  overflow: 'hidden',
};

export const chipCompactSx = {
  height: 22,
  borderRadius: '6px',
  fontWeight: 700,
};
```

### Breakpoints

El proyecto usa los breakpoints por defecto de MUI: `xs` (0), `sm` (600), `md` (900), `lg` (1200), `xl` (1536).

Uso típico:
- `{ xs: 2, md: 3 }` — padding responsive
- `{ xs: '1fr', md: '1fr 1fr' }` — grid responsive
- `{ xs: 'none', sm: 'flex' }` — visibilidad responsive
- `{ xs: 'auto', md: '1 / -1' }` — campos que ocupan todo el ancho en desktop

---

## 13. Notificaciones / Feedback

### Arquitectura

```
FeedbackProvider (src/shared/context/FeedbackContext.tsx)
  ├─ showFeedback(message, severity) — función estable (useCallback con deps vacías)
  ├─ showSuccess / showError / showWarning / showInfo — wrappers
  └─ FeedbackSnackbar (renderizado una vez, controlado por estado)
```

### Tipos de severidad

| Severidad | AutoHide | Color visual |
|-----------|----------|-------------|
| `success` | 3500ms | Verde |
| `info` | 3500ms | Azul |
| `warning` | 4000ms | Naranja |
| `error` | 5000ms | Rojo |

### Posición

`anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}`

### Estilo del Snackbar

```tsx
// FeedbackSnackbar.tsx
border: '1px solid',
borderColor: alpha(paletteColor, isDark ? 0.24 : 0.18),
borderLeft: '4px solid',
borderLeftColor: alpha(paletteColor, isDark ? 0.82 : 0.72),
borderRadius: 2,
boxShadow: isDark
  ? '0 16px 40px rgba(0,0,0,0.38)'
  : '0 16px 36px rgba(15,23,42,0.12)',
backdropFilter: 'blur(12px)',
```

---

## 14. Checklist de diseño

Antes de construir cualquier componente nuevo, responder estas preguntas:

1. **¿Reutilicé `BusinessTable` en vez de crear una tabla desde cero con MUI Table?**
   - Si necesitas tabla con paginación, scroll horizontal y estado vacío, usa `BusinessTable`.

2. **¿Usé los colores del tema (`theme.palette.primary.main`, `background.paper`, etc.) o hardcodeé un hex?**
   - Nunca uses hex literales. Siempre tokens del tema para soportar modo oscuro.

3. **¿Usé `AsyncButton` para operaciones asíncronas (guardar, enviar, eliminar)?**
   - `Button` normal solo para acciones instantáneas (cerrar, cancelar, navegar).

4. **¿Usé `showFeedback()` del hook `useFeedback` para notificaciones al usuario?**
   - No uses `alert()`, `snackbar` local, ni `console.log` como feedback.

5. **¿Toda fecha que renderizo con `new Date(...)` tiene guard contra null/undefined/valores falsy antes de formatearse?**
   - Revisar: `if (!str) return '-'` similar a `fmtDate` en HistorialDevolucionesModal.

6. **¿Usé `formatMoney()` de `src/utils/money` para cantidades monetarias?**
   - No formatees montos manualmente con `toFixed()`, `toLocaleString()` suelto, etc.

7. **¿El diálogo que estoy creando sigue la estructura estándar (DialogTitle + DialogContent + DialogActions)?**
   - Confirmaciones: `ConfirmActionDialog`. Formularios: estructura manual con `AppDialog` o directa.

8. **¿Los iconos nuevos son de `@mui/icons-material` o de Iconify (Solar set) vía `IconifyIcon`?**
   - Acciones comunes: Material. Navegación/sidebar: Solar via IconifyIcon.

9. **¿El layout del formulario usa `gridTemplateColumns: { xs: '1fr', md: '1fr 2fr' }` con `gap: 2.5`?**
   - Los campos deben adaptarse a mobile (1 columna) y desktop (2 columnas).

10. **¿Probé el componente en modo oscuro?**
    - Verifica que todos los colores usen tokens del tema, no colores fijos.

---

## 15. Inconsistencias conocidas

### 15.1 Componentes legacy con Tailwind CSS

Los archivos `src/layout/components/Button.tsx` y `src/layout/components/Card.tsx` son componentes construidos con **Tailwind CSS** (clases como `bg-blue-600`, `rounded-lg`, `border-slate-200`). **No se usan actualmente** en el proyecto; el sistema migró completamente a MUI. Estos archivos deberían eliminarse o marcarse como deprecados.

### 15.2 SearchInput como wrapper vacío

`SearchInput` (`src/shared/components/SearchInput.tsx`) es un wrapper directo de MUI `TextField` que no agrega ninguna prop por defecto, estilo o comportamiento. No tiene razón de existir como componente separado; podría reemplazarse directamente por `<TextField>`.

### 15.3 InlineAlert como wrapper trivial

`InlineAlert` (`src/shared/components/InlineAlert.tsx`) solo agrega `mb: 2` al Alert. Dado que el theme global ya estiliza MuiAlert, este componente no aporta valor y no se usa en ningún lugar del proyecto.

### 15.4 AppDialog y ConfirmCancelActions sin uso

`AppDialog` y `ConfirmCancelActions` están definidos pero **no son importados ni usados** en ningún archivo del proyecto. Los diálogos reales usan la estructura manual de MUI `Dialog > DialogTitle + DialogContent + DialogActions`.

### 15.5 Renderizado inconsistente de fechas entre módulos (BUG CONOCIDO)

**Problema:** Múltiples módulos renderizan fechas con `new Date(fecha).toLocaleDateString()` sin protección contra valores null/undefined/falsy, mientras que otros módulos sí la tienen.

**Con protección (`HistorialDevolucionesModal.tsx` líneas 45-48):**
```tsx
const fmtDate = (str: string) => {
  if (!str) return '-';
  return new Date(str).toLocaleString('es-MX');
};
// Uso: <TableCell>{fmtDate(item.fecha)}</TableCell>
```

**Sin protección (21 ocurrencias en el proyecto), ejemplos:**

`HistorialApartadosModal.tsx` líneas 550, 554, 681:
```tsx
<Typography variant="body2">Fecha: {new Date(detailTarget.fecha).toLocaleDateString()}</Typography>
<Typography variant="body2">Vence: {new Date(detailTarget.fechaVencimiento).toLocaleDateString()}</Typography>
<TableCell>{new Date(pago.fecha).toLocaleDateString()}</TableCell>
```

`HistorialCotizacionesModal.tsx` línea 609:
```tsx
<TableCell>{new Date(c.fecha).toLocaleDateString()}</TableCell>
```

Si `fecha` es `null`, `undefined` o `""`, `new Date(null)` retorna epoch (01/01/1970) y `toLocaleDateString()` muestra "31/12/1969" en zonas horarias negativas. Si es `undefined`, retorna "Invalid Date".

**Archivos afectados (21 ocurrencias):**
- `src/ventas/components/HistorialCotizacionesModal.tsx` (5 ocurrencias)
- `src/ventas/components/HistorialApartadosModal.tsx` (3 ocurrencias)
- `src/ventas/components/HistorialVentas.tsx` (2 ocurrencias)
- `src/ventas/components/NuevaVenta.tsx` (2 ocurrencias)
- `src/ventas/components/TicketPreview.tsx` (2 ocurrencias)
- `src/promociones/components/PromocionesView.tsx` (2 ocurrencias)
- `src/requisiciones/components/RequisicionesView.tsx` (1 ocurrencia)
- `src/traspasos/components/NuevoTraspaso.tsx` (1 ocurrencia)
- `src/caja/components/Caja.tsx` (1 ocurrencia)
- `src/compras/components/NuevaCompra.tsx` (1 ocurrencia)
- `src/reabasto/components/ReabastoView.tsx` (1 ocurrencia)

**Recomendación:** Crear un helper compartido `fmtDate(str: string | null | undefined, fallback = '-')` en `src/shared/utils/` y reemplazar todos los `new Date(fecha).toLocale...()` sin protección.
