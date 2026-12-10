# Configuración de Impresoras y Periféricos

## Visión General

La configuración de periféricos permite seleccionar las impresoras predeterminadas para tickets térmicos y etiquetas de precio, así como ajustar perfiles de impresión por equipo. Se guarda en la tabla local `perifericos_config` de SQLite, con el patrón **singleton** (`id = 1` con `CHECK` constraint).

## Arquitectura

```
[PerifericosConfigView.tsx]  ← Frontend React (MUI)
        ↓ invoke('get_system_printers')
        ↓ invoke('get_perifericos_config')
        ↓ invoke('guardar_perifericos_config')
        ↓ invoke('imprimir_ticket_prueba')
        ↓ invoke('imprimir_etiqueta_prueba')
[lib.rs]                     ← Backend Tauri (Rust)
        ↓
[printing.rs]                ← Módulo de construcción ESC/POS y TSPL
        ↓
[WinSpool API / lpstat]      ← Sistema operativo
```

## Tabla: `perifericos_config`

| Columna | Tipo | Default | Descripción |
|---|---|---|---|
| `id` | INTEGER PK | `1` | Forzado a 1 (singleton) |
| `impresora_tickets` | TEXT | `''` | Nombre exacto del driver en el OS |
| `impresora_etiquetas` | TEXT | `''` | Nombre exacto del driver en el OS |
| `etiqueta_modo` | TEXT | `'TEXTO'` | `'TSPL'` o `'TEXTO'` |
| `etiqueta_ancho_mm` | INTEGER | `50` | 20-120 mm |
| `etiqueta_alto_mm` | INTEGER | `30` | 20-120 mm |
| `etiqueta_gap_mm` | INTEGER | `2` | 0-10 mm |
| `ticket_paper_width` | INTEGER | `42` | 32, 42, o 48 caracteres |
| `ticket_density` | INTEGER | `2` | 0-3 (Baja a Máxima) |
| `ticket_logo_width_dots` | INTEGER | `384` | 160-576 dots |
| `mostrar_subtotal_iva` | INTEGER | `1` | Booleano (0/1) |
| `updated_at` | TEXT | `datetime('now')` | Timestamp ISO |

## Tipos Rust

### `PerifericosConfig` (salida)
- `lib.rs:1372` — Struct completo con todos los campos, usado para devolver al frontend.

### `PerifericosConfigInput` (entrada)
- `lib.rs:1388` — Mismos campos pero `Option<T>`, usado para recibir del frontend. El backend aplica defaults si el valor es `None`.

## Comandos Tauri

### `get_system_printers`
- `lib.rs:14790` — Requiere `superadmin`. Ejecuta `Get-Printer | Select-Object -ExpandProperty Name` (Windows) o `lpstat -a` (Linux/Mac). Retorna `Vec<String>` ordenado y sin duplicados.

### `get_perifericos_config`
- `lib.rs:14848` — Requiere sesión activa. Lee la fila `id=1` de `perifericos_config`; si no existe retorna valores default.

### `guardar_perifericos_config`
- `lib.rs:14865` — Requiere `superadmin`. Valida que los nombres de impresora existan en el sistema (vuelve a consultar `system_printers()`). Usa `INSERT ... ON CONFLICT(id) DO UPDATE` (UPSERT). Retorna el config actualizado.

### `imprimir_ticket_prueba`
- `lib.rs:15666` — Requiere `superadmin`. Construye un `TicketPayloadInput` con datos dummy y lo imprime usando la impresora de tickets configurada, el paper width y density guardados, y pasa `mostrar_subtotal_iva` al ticket.

### `imprimir_etiqueta_prueba`
- `lib.rs:15739` — Requiere `superadmin`. Construye un `LabelPrintPayloadInput` con datos dummy y lo imprime en TSPL o texto plano según `etiqueta_modo`.

### `imprimir_ticket_y_abrir_caja`
- `lib.rs:15604` — El comando real de producción. Recibe `printer_name` (debe coincidir con el configurado), parámetros de ancho/densidad, y el payload del ticket. Verifica que el usuario tenga caja abierta si se solicita abrir el cajón.

### `imprimir_etiquetas`
- `lib.rs:15563` — Comando real de producción. Lee el perfil de etiqueta del config y construye en TSPL o texto plano.

### `imprimir_silencioso`
- `lib.rs:15520` — Imprime texto plano sin formato. Verifica que el nombre de impresora coincida con la impresora de etiquetas configurada.

## Frontend: `PerifericosConfigView.tsx`

### Estados
- `printers: string[]` — Lista de impresoras instaladas (cargada al montar y al presionar "Actualizar")
- `config: PerifericosConfig` — Config actual (cargada al montar)
- `loading, saving, testingTicket, testingLabel` — Banderas de UI

### Secciones de UI
1. **Selector de impresora de tickets** — `<TextField select>` con opción "Sin configurar"
2. **Selector de impresora de etiquetas** — `<TextField select>` con opción "Sin configurar"
3. **Perfil de etiqueta** — Modo (TSPL/Texto), Tamaño (presets 50x30, 60x40, 80x50 mm), Gap (0-5 mm)
4. **Perfil de ticket térmico** — Ancho papel (32/42/48 chars), Densidad (0-3), Tamaño logo (240-576 dots)
5. **Visualización del ticket** — Switch `mostrarSubtotalIva`
6. **Botones** — Probar ticket, Probar etiqueta, Guardar periféricos

### Constantes
```typescript
LABEL_SIZE_PRESETS = [
  { key: '50x30', label: '50 x 30 mm', width: 50, height: 30 },
  { key: '60x40', label: '60 x 40 mm', width: 60, height: 40 },
  { key: '80x50', label: '80 x 50 mm', width: 80, height: 50 },
];
```

## Funciones de Normalización (`printing.rs`)

| Función | Rango | Default |
|---|---|---|
| `normalize_ticket_paper_width` | 32, 42, 48 | 42 |
| `normalize_ticket_density` | 0-3 | 2 |
| `normalize_logo_width_dots` | 160-576 | 384 |
| `normalize_label_mode` | "TSPL" o "TEXTO" | "TEXTO" |
| `normalize_label_dimension_mm` | 20-120 | dependiente |
| `normalize_label_gap_mm` | 0-10 | 2 |

## Flujo de Impresión de Ticket

1. Frontend prepara `TicketPayloadInput` con productos, subtotal, descuento, total, etc.
2. Llama a `imprimir_ticket_y_abrir_caja` con el nombre exacto de la impresora.
3. Backend verifica que `printer_name` coincida con `config.impresora_tickets`.
4. Si `abrir_cajon=true`, verifica que el usuario tenga caja abierta.
5. Llama a `build_ticket_escpos()` que construye los bytes ESC/POS.
6. Dentro de `build_ticket_escpos`, se lee `mostrar_subtotal_iva`:
   - `true`: imprime línea IVA + Subtotal antes del descuento
   - `false`: omite esas líneas
7. Envía los bytes raw via `send_raw_to_printer()` (WinSpool `OpenPrinterW` → `StartDocPrinterW` → `WritePrinter`).

## Flujo de Impresión de Etiquetas

1. Frontend prepara `LabelPrintPayloadInput` con productos y opciones de visualización.
2. Llama a `imprimir_etiquetas`.
3. Backend lee `config.etiqueta_modo`:
   - `"TSPL"`: llama a `build_label_tspl()` con dimensiones y gap, envía raw
   - `"TEXTO"`: llama a `build_label_plain_text()`, envía como texto al spooler

## Migraciones

`migrate_perifericos_config()` en `lib.rs:5292` se ejecuta en el bloque de migraciones al arrancar la app. Usa `add_column_if_missing()` para cada columna agregada posteriormente, lo que permite agregar campos sin romper instalaciones existentes.

## Notas Operativas

- La configuración es **por equipo** (se guarda en SQLite local), no se sincroniza a Supabase.
- El nombre de la impresora debe coincidir **exactamente** con el nombre del driver en el Panel de Control de Windows (o `lpstat -a` en Linux).
- El switch `mostrarSubtotalIva` está siendo reemplazado gradualmente por lógica que siempre muestra IVA y Subtotal, pero se mantiene por compatibilidad.
- Los métodos de impresión usan `run_blocking_task` con timeout de 8 segundos para la detección de impresoras.
