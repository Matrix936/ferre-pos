import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const schemaPath = resolve(root, 'supabase/schema_ferre_pos_completo.sql');
const libPath = resolve(root, 'src-tauri/src/lib.rs');
const schemaSql = readFileSync(schemaPath, 'utf8');
const libRs = readFileSync(libPath, 'utf8');

const expectedColumns = {
  productos: [
    'id',
    'codigo_barras',
    'codigo_proveedor',
    'proveedor_id',
    'clave_producto',
    'descripcion',
    'precio_costo',
    'precio_costo_centavos',
    'costo_promedio',
    'costo_promedio_centavos',
    'precio_venta',
    'precio_venta_centavos',
    'sat_clave_prod_serv',
    'sat_clave_unidad',
    'mayoreo_apartir',
    'a_granel',
    'no_en_catalogo',
    'ventas_negativas',
    'requiere_trazabilidad',
    'caducidad',
    'descripcion_catalogo',
    'unidad_compra',
    'unidad_venta',
    'factor_conversion',
    'margen_mercado',
    'caja_inner',
    'caja_master',
    'precio_base',
    'precio_base_centavos',
    'precio_minimo_venta',
    'precio_minimo_venta_centavos',
    'es_alta_rotacion',
    'precio_distribuidor_con_iva',
    'precio_distribuidor_con_iva_centavos',
    'precio_mayoreo_con_iva',
    'precio_mayoreo_con_iva_centavos',
    'precio_publico_con_iva',
    'precio_publico_con_iva_centavos',
    'precio_medio_mayoreo_con_iva',
    'precio_medio_mayoreo_con_iva_centavos',
    'precio_distribuidor_sin_iva',
    'precio_distribuidor_sin_iva_centavos',
    'precio_mayoreo_sin_iva',
    'precio_mayoreo_sin_iva_centavos',
    'precio_publico_sin_iva',
    'precio_publico_sin_iva_centavos',
    'precio_medio_mayoreo_sin_iva',
    'precio_medio_mayoreo_sin_iva_centavos',
    'familia_codigo',
    'familia_descripcion',
    'peso_kg',
    'volumen_cm3',
    'marca_id',
    'categoria_id',
    'unidad_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  inventario_sucursal: [
    'producto_id',
    'sucursal_id',
    'stock',
    'stock_minimo',
    'costo_promedio',
    'costo_promedio_centavos',
    'precio_venta',
    'precio_venta_centavos',
    'precio_distribuidor',
    'precio_distribuidor_centavos',
    'precio_mayoreo',
    'precio_mayoreo_centavos',
    'precio_medio_mayoreo',
    'precio_medio_mayoreo_centavos',
    'tiene_caducidad',
    'ultima_fecha_ingreso',
    'fecha_caducidad',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promociones: [
    'id',
    'nombre',
    'tipo_descuento',
    'valor',
    'fecha_inicio',
    'fecha_fin',
    'activo',
    'producto_id',
    'categoria_id',
    'marca',
    'permite_perdida',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promocion_sucursales: [
    'promocion_id',
    'sucursal_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  usuarios_sucursales_autorizadas: [
    'usuario_id',
    'sucursal_id',
    'autorizado_por',
    'creado_en',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  promociones_perdida_permitida: [
    'promocion_id',
    'producto_id',
    'sucursal_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  ventas: [
    'uuid',
    'id',
    'usuario_id',
    'sucursal_id',
    'fecha',
    'total',
    'total_centavos',
    'metodo_pago',
    'efectivo_recibido',
    'efectivo_recibido_centavos',
    'cambio_entregado',
    'cambio_entregado_centavos',
    'cliente_id',
    'cliente_rapido_nombre',
    'cliente_rapido_telefono',
    'cliente_rapido_domicilio',
    'requiere_factura',
    'tipo_origen',
    'usuario_autorizo_cancelacion_id',
    'motivo_cancelacion',
    'fecha_cancelacion',
    'estado',
    'sincronizado',
    'updated_at',
  ],
  detalle_ventas: [
    'uuid',
    'id',
    'venta_id',
    'sucursal_id',
    'producto_id',
    'cantidad',
    'precio_venta_pactado',
    'precio_venta_pactado_centavos',
    'costo_unitario_pactado',
    'costo_unitario_pactado_centavos',
    'tipo_precio_vendido',
    'precio_original',
    'precio_original_centavos',
    'descuento_aplicado',
    'descuento_aplicado_centavos',
    'producto_descripcion',
    'unidad_venta',
    'sincronizado',
    'updated_at',
  ],
  cajas_sesiones: [
    'uuid',
    'id',
    'usuario_id',
    'sucursal_id',
    'fecha_apertura',
    'monto_inicial',
    'monto_inicial_centavos',
    'fecha_cierre',
    'monto_final_real',
    'monto_final_real_centavos',
    'monto_esperado',
    'monto_esperado_centavos',
    'estado',
    'sincronizado',
    'updated_at',
  ],
  caja_movimientos: [
    'uuid',
    'id',
    'sesion_id',
    'sucursal_id',
    'tipo',
    'monto',
    'monto_centavos',
    'motivo',
    'afecta_efectivo',
    'sincronizado',
    'updated_at',
  ],
  compras: ['uuid', 'id', 'proveedor_id', 'sucursal_id', 'fecha', 'total', 'total_centavos', 'sincronizado', 'updated_at'],
  detalle_compras: [
    'uuid',
    'id',
    'compra_id',
    'sucursal_id',
    'producto_id',
    'cantidad',
    'precio_costo_pactado',
    'precio_costo_pactado_centavos',
    'costo_promedio_resultante',
    'sincronizado',
    'updated_at',
  ],
  movimientos_inventario: [
    'uuid',
    'producto_id',
    'sucursal_id',
    'tipo',
    'referencia_tipo',
    'referencia_id',
    'cantidad',
    'costo_unitario',
    'usuario_id',
    'fecha',
    'sincronizado',
    'updated_at',
  ],
  devoluciones: [
    'uuid',
    'id',
    'venta_id',
    'sucursal_id',
    'usuario_solicito_id',
    'usuario_autorizo_id',
    'motivo',
    'fecha',
    'total_devuelto',
    'metodo_pago_original',
    'estado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_devoluciones: [
    'uuid',
    'id',
    'devolucion_id',
    'detalle_venta_id',
    'venta_id',
    'producto_id',
    'sucursal_id',
    'cantidad',
    'precio_venta_pactado',
    'costo_unitario_pactado',
    'reintegrar_stock',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  garantias: [
    'uuid',
    'id',
    'venta_id',
    'detalle_venta_id',
    'producto_id',
    'sucursal_id',
    'cliente_id',
    'usuario_registro_id',
    'usuario_resolvio_id',
    'fecha_registro',
    'fecha_resolucion',
    'motivo',
    'diagnostico',
    'solucion',
    'estado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  apartados: [
    'uuid',
    'id',
    'folio',
    'cliente_id',
    'cliente_nombre_rapido',
    'nombre_referencia',
    'telefono_referencia',
    'observaciones',
    'tipo_precio',
    'sucursal_id',
    'usuario_id',
    'fecha',
    'fecha_vencimiento',
    'total',
    'total_centavos',
    'anticipo_total',
    'anticipo_total_centavos',
    'saldo_pendiente',
    'saldo_pendiente_centavos',
    'estado',
    'motivo_cancelacion',
    'fecha_cancelacion',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_apartados: [
    'uuid',
    'id',
    'apartado_id',
    'producto_id',
    'sucursal_id',
    'cantidad',
    'precio_venta_pactado',
    'precio_venta_pactado_centavos',
    'costo_unitario_pactado',
    'costo_unitario_pactado_centavos',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  apartados_pagos: [
    'uuid',
    'id',
    'apartado_id',
    'sucursal_id',
    'usuario_id',
    'fecha',
    'monto',
    'monto_centavos',
    'metodo_pago',
    'caja_movimiento_id',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  ordenes_compra_sugeridas: [
    'uuid',
    'id',
    'sucursal_id',
    'proveedor_id',
    'usuario_id',
    'fecha',
    'estado',
    'observaciones',
    'total_estimado',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  detalle_ordenes_compra_sugeridas: [
    'uuid',
    'id',
    'orden_id',
    'producto_id',
    'sucursal_id',
    'cantidad_sugerida',
    'cantidad_confirmada',
    'precio_costo_sugerido',
    'costo_promedio_sugerido',
    'ventas_30_dias',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
  producto_trazabilidad: [
    'uuid',
    'id',
    'producto_id',
    'sucursal_id',
    'tipo',
    'identificador',
    'cantidad',
    'estado',
    'referencia_tipo',
    'referencia_id',
    'usuario_id',
    'fecha',
    'observaciones',
    'eliminado',
    'sincronizado',
    'updated_at',
  ],
};

const syncOrderDependencies = {
  usuarios: ['sucursales'],
  productos: ['proveedores', 'marcas', 'categorias', 'unidades'],
  inventario_sucursal: ['productos', 'sucursales'],
  clientes_datos_fiscales: ['clientes'],
  compras: ['proveedores', 'sucursales'],
  detalle_compras: ['compras', 'productos'],
  ventas: ['usuarios', 'sucursales', 'clientes'],
  detalle_ventas: ['ventas', 'productos'],
  creditos_abonos: ['clientes', 'usuarios'],
  cajas_sesiones: ['usuarios', 'sucursales'],
  caja_movimientos: ['cajas_sesiones'],
  traspasos: ['sucursales', 'usuarios'],
  detalle_traspasos: ['traspasos', 'productos'],
  mermas_ajustes: ['productos', 'sucursales', 'usuarios'],
  movimientos_inventario: ['productos', 'sucursales', 'usuarios'],
  facturas_emitidas: ['ventas'],
  promociones: ['productos'],
  promocion_sucursales: ['promociones', 'sucursales'],
  usuarios_sucursales_autorizadas: ['usuarios', 'sucursales'],
  promociones_perdida_permitida: ['promociones', 'productos', 'sucursales'],
  devoluciones: ['ventas', 'usuarios'],
  detalle_devoluciones: ['devoluciones', 'detalle_ventas', 'ventas', 'productos'],
  garantias: ['ventas', 'detalle_ventas', 'productos', 'sucursales', 'clientes', 'usuarios'],
  bitacora_auditoria: ['usuarios', 'sucursales'],
  apartados: ['clientes', 'sucursales', 'usuarios'],
  detalle_apartados: ['apartados', 'productos', 'sucursales'],
  apartados_pagos: ['apartados', 'sucursales', 'usuarios', 'caja_movimientos'],
  ordenes_compra_sugeridas: ['sucursales', 'proveedores', 'usuarios'],
  detalle_ordenes_compra_sugeridas: ['ordenes_compra_sugeridas', 'productos', 'sucursales'],
  producto_trazabilidad: ['productos', 'sucursales', 'usuarios'],
  configuracion_general: ['sucursales'],
  proyectos: ['clientes'],
  presupuestos_obra: ['proyectos'],
  cotizaciones: ['clientes', 'sucursales', 'usuarios', 'ventas'],
  cotizacion_detalles: ['cotizaciones', 'productos'],
};

function parseSchemaTables(sql) {
  const tables = new Map();
  const tableRegex = /create table if not exists public\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi;
  let match;

  while ((match = tableRegex.exec(sql)) !== null) {
    const [, tableName, body] = match;
    const columns = new Set();
    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line || line.startsWith('--')) continue;
      const lower = line.toLowerCase();
      if (
        lower.startsWith('primary key') ||
        lower.startsWith('unique ') ||
        lower.startsWith('constraint ') ||
        lower.startsWith('foreign key') ||
        lower.startsWith('check ')
      ) {
        continue;
      }
      const column = line.match(/^"?([a-zA-Z_][a-zA-Z0-9_]*)"?\s+/)?.[1];
      if (column) columns.add(column);
    }
    tables.set(tableName, columns);
  }

  return tables;
}

function extractSyncUploadOrder(source) {
  const fnStart = source.indexOf('fn sync_upload_plans');
  if (fnStart === -1) {
    throw new Error('No se encontro fn sync_upload_plans en src-tauri/src/lib.rs');
  }

  const nextFn = source.indexOf('\nfn ', fnStart + 1);
  const body = source.slice(fnStart, nextFn === -1 ? undefined : nextFn);
  const tables = [];
  const planRegex = /\(\s*"([a-z0-9_]+)"\s*,\s*"[^"]+"\s*,\s*format!\s*\(/g;
  let match;

  while ((match = planRegex.exec(body)) !== null) {
    tables.push(match[1]);
  }

  if (tables.length === 0) {
    throw new Error('No se pudieron extraer tablas de sync_upload_plans');
  }

  return tables;
}

const schemaTables = parseSchemaTables(schemaSql);
const syncUploadOrder = extractSyncUploadOrder(libRs);
const failures = [];

for (const [table, requiredColumns] of Object.entries(expectedColumns)) {
  const columns = schemaTables.get(table);
  if (!columns) {
    failures.push(`Falta la tabla public.${table} en schema_ferre_pos_completo.sql`);
    continue;
  }

  const missing = requiredColumns.filter((column) => !columns.has(column));
  if (missing.length > 0) {
    failures.push(`public.${table}: faltan columnas requeridas por sync: ${missing.join(', ')}`);
  }
}

const syncIndex = new Map(syncUploadOrder.map((table, index) => [table, index]));

for (const [table, dependencies] of Object.entries(syncOrderDependencies)) {
  if (!syncIndex.has(table)) {
    failures.push(`sync_upload_plans: falta la tabla ${table}`);
    continue;
  }

  for (const dependency of dependencies) {
    if (!syncIndex.has(dependency)) {
      failures.push(`sync_upload_plans: ${table} depende de ${dependency}, pero ${dependency} no esta en el plan`);
      continue;
    }

    if (syncIndex.get(dependency) > syncIndex.get(table)) {
      failures.push(
        `sync_upload_plans: orden peligroso, ${table} se sube antes que su dependencia ${dependency}`
      );
    }
  }
}

if (failures.length > 0) {
  console.error('\n[check:sync-schema] Fallo la validacion de schema Supabase vs sync:\n');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `[check:sync-schema] OK: ${Object.keys(expectedColumns).length} tablas criticas alineadas y ${syncUploadOrder.length} lotes de sync en orden seguro.`
);
