import { ProductoInventario } from '../types';

const normalizeSearch = (value: string | null | undefined) => value?.trim().toLowerCase() ?? '';

export function findProductoBySearchText(productos: ProductoInventario[], rawValue: string) {
  const query = normalizeSearch(rawValue);
  if (!query) return null;

  const exactCodeMatch = productos.find((item) =>
    [item.codigoBarras, item.codigoProveedor, item.claveProducto]
      .map(normalizeSearch)
      .some((value) => value === query),
  );
  if (exactCodeMatch) return exactCodeMatch;

  const exactDescriptionMatch = productos.find((item) => normalizeSearch(item.descripcion) === query);
  if (exactDescriptionMatch) return exactDescriptionMatch;

  return (
    productos.find((item) =>
      [item.descripcion, item.codigoBarras, item.codigoProveedor, item.claveProducto]
        .map(normalizeSearch)
        .some((value) => value.includes(query)),
    ) ?? null
  );
}
