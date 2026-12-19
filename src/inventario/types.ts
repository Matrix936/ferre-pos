export interface PromocionAplicadaPreview {
  id: string;
  nombre: string;
  tipoDescuento: string;
  valor: number;
  permitePerdida?: boolean;
}

export interface ProductoInventario {
  id: string;
  codigoBarras: string;
  codigoProveedor: string;
  proveedorId: string;
  claveProducto: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  precioCosto: number;
  precioVenta: number;
  satClaveProdServ: string;
  satClaveUnidad: string;
  sucursalId: string;
  stock: number;
  stockMinimo: number;
  costoPromedio: number;
  precioOriginal?: number | null;
  precioDescontado?: number | null;
  nombrePromo?: string | null;
  promocionId?: string | null;
  promoTipoDescuento?: string | null;
  promoValor?: number | null;
  promocionesActivas?: string[];
  promocionesAplicadas?: PromocionAplicadaPreview[];
  precioMedioMayoreoConIva?: number;
  precioMayoreoConIva?: number;
  precioDistribuidorConIva?: number;
  mayoreoApartir?: number;
  cajaInner?: number;
  cajaMaster?: number;
  aGranel?: boolean;
  noEnCatalogo?: boolean;
  ventasNegativas?: boolean;
  requiereTrazabilidad?: boolean;
  caducidad?: string | null;
  descripcionCatalogo?: string;
  unidadCompra?: string;
  unidadVenta?: string;
  factorConversion?: number;
  tieneCaducidad?: boolean;
  ultimaFechaIngreso?: string | null;
  fechaCaducidad?: string | null;
  esAltaRotacion?: boolean;
  pesoKg?: number;
  volumenCm3?: number;
  margenMercado?: string;
  precioDistribuidor?: number;
  precioMayoreo?: number;
  precioMedioMayoreo?: number;
  precioMinimoVenta?: number;
  permitePerdida?: boolean;
}

export interface ProductoPayload {
  id: string;
  codigoBarras: string;
  codigoProveedor: string;
  proveedorId: string;
  claveProducto: string;
  descripcion: string;
  marca: string;
  marcaId: string;
  categoria: string;
  categoriaId: string;
  unidad: string;
  unidadId: string;
  precioCosto: number;
  precioVenta: number;
  satClaveProdServ: string;
  satClaveUnidad: string;
  precioBase?: number;
  precioMinimoVenta?: number;
  precioPublicoConIva?: number;
  precioMedioMayoreoConIva?: number;
  precioMayoreoConIva?: number;
  precioDistribuidorConIva?: number;
  precioPublicoSinIva?: number;
  precioMedioMayoreoSinIva?: number;
  precioMayoreoSinIva?: number;
  precioDistribuidorSinIva?: number;
  mayoreoApartir?: number;
  cajaInner?: number;
  cajaMaster?: number;
  aGranel?: boolean;
  noEnCatalogo?: boolean;
  ventasNegativas?: boolean;
  requiereTrazabilidad?: boolean;
  caducidad?: string | null;
  descripcionCatalogo?: string;
  unidadCompra?: string;
  unidadVenta?: string;
  factorConversion?: number;
  esAltaRotacion?: boolean;
  pesoKg?: number;
  volumenCm3?: number;
  margenMercado?: string;
  familiaCodigo?: string;
  familiaDescripcion?: string;
}
export type ProductoCatalogo = ProductoPayload;

export interface ProductoCatalogoPage {
  rows: ProductoCatalogo[];
  total: number;
}

export interface ProductoInventarioPage {
  rows: ProductoInventario[];
  total: number;
}

export interface InventarioSucursalPayload {
  sucursalId: string;
  stock?: number;
  stockMinimo: number;
  costoPromedio: number;
  precioVenta: number;
  tieneCaducidad?: boolean;
  ultimaFechaIngreso?: string | null;
  fechaCaducidad?: string | null;
  precioDistribuidor?: number;
  precioMayoreo?: number;
  precioMedioMayoreo?: number;
}

export interface Proveedor {
  id: string;
  nombre: string;
  contactoNombre: string;
  telefono: string;
  email: string;
  direccion: string;
  preciosCsvConIva?: boolean;
}

export interface Marca {
  id: string;
  nombre: string;
}

export interface Categoria {
  id: string;
  nombre: string;
}

export interface UnidadMedida {
  id: string;
  nombre: string;
  claveSat: string;
}

export interface CompraDetallePayload {
  id: string;
  productoId: string;
  cantidad: number;
  precioCostoPactado: number;
  subtotalPactado?: number;
  tieneCaducidad?: boolean;
  ultimaFechaIngreso?: string | null;
  fechaCaducidad?: string | null;
}

export interface RegistrarCompraPayload {
  id: string;
  proveedorId: string;
  sucursalId: string;
  fecha: string;
  condicionPago?: string;
  detalles: CompraDetallePayload[];
  proyectoId?: string;
  fechaVencimientoPersonalizada?: string;
  ordenCompraId?: string;
  subtotalSinIva?: number;
  ivaTotal?: number;
  totalConIva?: number;
  ivaPorcentaje?: number;
  costoBase?: 'CON_IVA' | 'SIN_IVA';
  operacionId?: string;
}

export interface VentaDetallePayload {
  id: string;
  productoId: string;
  descripcion?: string;
  cantidad: number;
  precioVentaPactado: number;
  tipoPrecioVendido?: string;
  precioOriginal?: number;
  descuentoAplicado?: number;
  origenPrecioBase?: string;
  unidad?: string;
}

export interface RegistrarVentaPayload {
  id: string;
  usuarioId: string;
  sucursalId: string;
  fecha: string;
  metodoPago: string;
  clienteId?: string;
  efectivoRecibido?: number;
  cambioEntregado?: number;
  diverseAuthorizedUserId?: string;
  diverseAuthorizationSecret?: string;
  diverseAuthorizationReason?: string;
  clienteRapidoNombre?: string;
  clienteRapidoTelefono?: string;
  clienteRapidoDomicilio?: string;
  requiereFactura?: boolean;
  detalles: VentaDetallePayload[];
  proyectoId?: string;
  operacionId?: string;
  totalEsperado: number;
}

export interface Cliente {
  id: string;
  nombre: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string;
  telefono: string;
  direccion: string;
  limiteCredito: number;
  saldoDeudor: number;
  tipoCliente: string;
  diasCredito: number;
}
