import { readFileSync } from 'node:fs';

const commandsSource = readFileSync('src-tauri/src/lib.rs', 'utf8');
const productsSource = readFileSync('src-tauri/src/products.rs', 'utf8');
const salesSource = readFileSync('src-tauri/src/sales.rs', 'utf8');

const mapperMatch = productsSource.match(
  /fn map_producto_con_stock\([^)]*\)[^{]*\{([\s\S]*?)\n\}/,
);

if (!mapperMatch) {
  console.error(
    '[check:rust-sql-mappers] ERROR: falta el mapper central map_producto_con_stock.',
  );
  process.exit(1);
}

const mapper = mapperMatch[1];
const expectedColumns = [
  ['id', 0],
  ['codigo_barras', 1],
  ['codigo_proveedor', 2],
  ['proveedor_id', 3],
  ['clave_producto', 4],
  ['descripcion', 5],
  ['marca', 6],
  ['categoria', 7],
  ['unidad', 8],
  ['precio_costo', 9],
  ['costo_promedio', 10],
  ['precio_venta', 11],
  ['sat_clave_prod_serv', 12],
  ['sat_clave_unidad', 13],
  ['sucursal_id', 14],
  ['stock', 15],
  ['stock_minimo', 16],
  ['mayoreo_apartir', 17],
  ['a_granel', 18],
  ['no_en_catalogo', 19],
  ['ventas_negativas', 20],
  ['requiere_trazabilidad', 21],
  ['caducidad', 22],
  ['descripcion_catalogo', 23],
  ['unidad_compra', 24],
  ['unidad_venta', 25],
  ['factor_conversion', 26],
  ['margen_mercado', 27],
  ['caja_inner', 28],
  ['caja_master', 29],
  ['precio_base', 30],
  ['precio_minimo_venta', 31],
  ['es_alta_rotacion', 32],
  ['precio_distribuidor_con_iva', 33],
  ['precio_mayoreo_con_iva', 34],
  ['precio_publico_con_iva', 35],
  ['precio_medio_mayoreo_con_iva', 36],
  ['precio_distribuidor_sin_iva', 37],
  ['precio_mayoreo_sin_iva', 38],
  ['precio_publico_sin_iva', 39],
  ['precio_medio_mayoreo_sin_iva', 40],
  ['familia_codigo', 41],
  ['familia_descripcion', 42],
  ['peso_kg', 43],
  ['volumen_cm3', 44],
  ['marca_id', 45],
  ['categoria_id', 46],
  ['unidad_id', 47],
  ['tiene_caducidad', 48],
  ['ultima_fecha_ingreso', 49],
  ['fecha_caducidad', 50],
  ['precio_distribuidor', 51],
  ['precio_mayoreo', 52],
  ['precio_medio_mayoreo', 53],
];

const missingMappings = expectedColumns.filter(([field, index]) => {
  const pattern = new RegExp(
    `${field}:\\s*row\\.get(?:::<[^>]+>)?\\(${index}\\)\\?`,
  );
  return !pattern.test(mapper);
});

if (missingMappings.length > 0) {
  console.error(
    `[check:rust-sql-mappers] ERROR: mapeos faltantes o desalineados: ${missingMappings
      .map(([field, index]) => `${field}->${index}`)
      .join(', ')}.`,
  );
  process.exit(1);
}

function extractFunctionBody(source, functionName) {
  const start = source.indexOf(`fn ${functionName}`);
  if (start < 0) return null;
  const delimiters = [
    '\nfn ',
    '\npub fn ',
    '\npub(crate) fn ',
    '\n#[tauri::command]',
    '\n#[cfg(test)]',
  ];
  const candidates = delimiters
    .map((delimiter) => source.indexOf(delimiter, start + 3))
    .filter((index) => index > start);
  const end = candidates.length > 0 ? Math.min(...candidates) : source.length;
  return source.slice(start, end);
}

const queryHelperBody = extractFunctionBody(
  productsSource,
  'query_producto_con_stock',
);
const queryHelperUsesCentralMapper =
  queryHelperBody !== null &&
  queryHelperBody.includes('map_producto_con_stock');

const queriesUsingMapper = [
  [commandsSource, 'buscar_productos_para_compra_blocking', false],
  [commandsSource, 'buscar_productos_por_sucursal_blocking', false],
  [commandsSource, 'get_productos_por_sucursal_page_blocking', false],
  [salesSource, 'register_sale', true],
];

const missingUsages = queriesUsingMapper.filter(
  ([source, functionName, allowQueryHelper]) => {
    const body = extractFunctionBody(source, functionName);
    if (body === null) return true;
    if (body.includes('map_producto_con_stock')) return false;
    if (
      allowQueryHelper &&
      queryHelperUsesCentralMapper &&
      body.includes('query_producto_con_stock')
    ) {
      return false;
    }
    return true;
  },
);

if (missingUsages.length > 0) {
  console.error(
    `[check:rust-sql-mappers] ERROR: consultas sin mapper central: ${missingUsages
      .map(([, functionName]) => functionName)
      .join(', ')}.`,
  );
  process.exit(1);
}

console.log(
  `[check:rust-sql-mappers] OK: mapper ProductoConStock centralizado y ${expectedColumns.length} columnas alineadas.`,
);
