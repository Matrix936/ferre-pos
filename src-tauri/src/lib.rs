use bcrypt::{hash, verify, DEFAULT_COST};
use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::fs::File;
use std::io::Write;
use std::net::ToSocketAddrs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

mod audit;
mod authorization;
mod backup;
mod billing;
mod cash;
mod credit;
mod db;
mod email;
mod errors;
mod ids;
mod images;
mod inventory;
mod layaways;
mod legacy_import;
mod notifications;
mod printing;
mod process;
mod products;
mod runtime;
mod sales;
mod schema;
mod sqlite_json;
mod stock_operations;
mod supabase_client;
mod sync_status;
mod traceability;
mod validation;
mod warranties;

use backup::{
    apply_backup_to_conn, backup_dir, build_backup, map_backup_column_to_local, BackupLocal,
    BACKUP_TABLES,
};
use billing::{
    build_invoice_payload, get_company_config, list_invoices, list_invoices_by_sales,
    list_invoices_page, mark_invoice_stamped, normalize_company_config, save_company_config,
    CompanyFiscalConfig as EmpresaConfigFiscal, Invoice as FacturaEmitida,
    InvoicePage as FacturasEmitidasPage, InvoicePayload as FacturaPayload,
    UpdateInvoiceStatusInput as ActualizarEstadoFacturaInput,
};
use cash::{
    close_cash as close_cash_transaction, expected_cash_amount, get_open_cash_state,
    open_cash as open_cash_transaction,
    register_cash_movement as register_cash_movement_transaction, repair_duplicate_open_sessions,
    CashActor, CashMovementInput as MovimientoCajaInput, CashState as CajaEstado,
    CloseCashInput as CerrarCajaInput, OpenCashInput as AbrirCajaInput,
};
use db::{create_sqlite_pool, get_conn, DbPool, DbState};
use errors::{map_write_error, to_command_error, AppError, AppResult};
use ids::{current_timestamp_string, generate_uuid_like, unix_millis};
use inventory::insertar_movimiento_inventario;
use legacy_import::{
    catalog_id, csv_value, ensure_import_catalog, import_legacy_articles, import_universal,
    inspect_csv_file, read_csv_file_to_utf8,
    LegacyArticlesInput as ImportarArticulosLegacyInput,
    LegacyArticlesResult as ImportarArticulosLegacyResult,
    SelectedCsvFile as CsvArchivoSeleccionado, UniversalImportInput as ImportarDatosUniversalInput,
    UniversalImportResult as ImportarDatosUniversalResult,
};
use notifications::{
    evaluate_business_notifications, list_notifications, mark_all_notifications_read,
    mark_notification_read, upsert_notification, Notification as Notificacion,
};
use printing::{
    build_label_plain_text, build_label_tspl, build_ticket_escpos, normalize_label_dimension_mm,
    normalize_label_gap_mm, normalize_label_mode, normalize_logo_width_dots,
    normalize_ticket_density, normalize_ticket_paper_width, LabelPrintPayloadInput,
    TicketPayloadInput, TicketProductoInput,
};
use process::{escape_powershell_single, run_command_output, run_command_with_timeout};
use products::{
    apply_active_promotion, discounted_price, map_producto_con_stock, ProductoConStock,
};
use runtime::run_blocking_task;
use sales::{
    cancel_sale as cancel_sale_transaction, is_admin_role, register_sale as register_sale_transaction,
    CancelSaleInput, RegisterSaleInput as RegistrarVentaInput, SaleActor,
};
use schema::{add_column_if_missing, table_columns, table_exists, table_has_column};
use sqlite_json::{is_safe_identifier, json_to_sql_value, query_json_rows_with_local_ids};
use stock_operations::{
    consolidate_purchase_lines, consolidate_transfer_lines, post_purchase,
    validate_inventory_adjustment, validate_purchase, validate_purchase_order_transition,
    validate_transfer, CompraDetalleInput, PurchasePosting, RecibirTraspasoInput,
    RegistrarCompraInput, RegistrarMermaAjusteInput, RegistrarTraspasoInput,
};
use supabase_client::{
    assert_supabase_config_values, supabase_request_builder, supabase_upsert_builder,
};
use sync_status::{
    count_sync_pending, count_table_sync_pending, current_sqlite_timestamp,
    get_sync_status_from_conn, record_sync_worker_status, update_sync_runtime_status, SyncStatus,
};
use validation::{
    build_full_name, cents_to_money, is_bcrypt_hash, is_valid_role, money_to_cents,
    normalize_email_trim, normalize_filter, normalize_money, normalize_page_args,
    normalize_plain_trim, normalize_title_trim, normalize_upper_trim, round_money,
    round_quantity,
    validate_codigo_postal_sat, validate_digits_exact, validate_exact_len,
    validate_regimen_fiscal_sat, validate_rfc_sat, validate_uuid_sat_like,
};

const SYNC_HTTP_CONNECT_TIMEOUT_SECS: u64 = 5;
const SYNC_HTTP_IDLE_POOL_TIMEOUT_SECS: u64 = 15;
const SYNC_NETWORK_RETRY_ATTEMPTS: usize = 3;
const SYNC_SQLITE_BUSY_RETRY_ATTEMPTS: usize = 3;
const SYNC_RETRY_BASE_DELAY_MS: u64 = 350;
const DEFAULT_STOCK_MINIMO_INICIAL: f64 = 5.0;

const SYNC_TABLES: &[&str] = &[
    "sucursales",
    "empresa_config_fiscal",
    "configuracion_general",
    "usuarios",
    "proveedores",
    "marcas",
    "categorias",
    "unidades",
    "productos",
    "inventario_sucursal",
    "clientes",
    "clientes_datos_fiscales",
    "compras",
    "detalle_compras",
    "pagos_compras",
    "ventas",
    "detalle_ventas",
    "creditos_abonos",
    "cajas_sesiones",
    "caja_movimientos",
    "traspasos",
    "detalle_traspasos",
    "mermas_ajustes",
    "movimientos_inventario",
    "facturas_emitidas",
    "promociones",
    "promocion_sucursales",
    "devoluciones",
    "detalle_devoluciones",
    "garantias",
    "bitacora_auditoria",
    "apartados",
    "detalle_apartados",
    "apartados_pagos",
    "ordenes_compra_sugeridas",
    "detalle_ordenes_compra_sugeridas",
    "producto_trazabilidad",
    "proyectos",
    "presupuestos_obra",
    "cotizaciones",
    "cotizacion_detalles",
    "catalogo_dun",
];

const PULL_TABLES: &[&str] = &[
    "sucursales",
    "empresa_config_fiscal",
    "configuracion_general",
    "usuarios",
    "proveedores",
    "marcas",
    "categorias",
    "unidades",
    "productos",
    "inventario_sucursal",
    "promociones",
    "promocion_sucursales",
    "clientes",
    "clientes_datos_fiscales",
    "compras",
    "detalle_compras",
    "pagos_compras",
    "ventas",
    "detalle_ventas",
    "creditos_abonos",
    "cajas_sesiones",
    "caja_movimientos",
    "traspasos",
    "detalle_traspasos",
    "mermas_ajustes",
    "movimientos_inventario",
    "facturas_emitidas",
    "devoluciones",
    "detalle_devoluciones",
    "garantias",
    "bitacora_auditoria",
    "apartados",
    "detalle_apartados",
    "apartados_pagos",
    "ordenes_compra_sugeridas",
    "detalle_ordenes_compra_sugeridas",
    "producto_trazabilidad",
    "proyectos",
    "presupuestos_obra",
    "catalogo_dun",
    "cotizaciones",
    "cotizacion_detalles",
];

const UUID_SYNC_TABLES: &[&str] = &[
    "compras",
    "detalle_compras",
    "pagos_compras",
    "ventas",
    "detalle_ventas",
    "creditos_abonos",
    "cajas_sesiones",
    "caja_movimientos",
    "traspasos",
    "detalle_traspasos",
    "mermas_ajustes",
    "facturas_emitidas",
    "devoluciones",
    "detalle_devoluciones",
    "garantias",
    "bitacora_auditoria",
    "apartados",
    "detalle_apartados",
    "apartados_pagos",
    "ordenes_compra_sugeridas",
    "detalle_ordenes_compra_sugeridas",
    "producto_trazabilidad",
    "proyectos",
    "presupuestos_obra",
    "cotizaciones",
    "cotizacion_detalles",
];

const SOFT_DELETE_TABLES: &[&str] = &[
    "sucursales",
    "usuarios",
    "proveedores",
    "marcas",
    "categorias",
    "unidades",
    "productos",
    "inventario_sucursal",
    "clientes",
    "promociones",
    "devoluciones",
    "detalle_devoluciones",
    "garantias",
    "bitacora_auditoria",
    "apartados",
    "detalle_apartados",
    "apartados_pagos",
    "ordenes_compra_sugeridas",
    "detalle_ordenes_compra_sugeridas",
    "producto_trazabilidad",
    "proyectos",
    "presupuestos_obra",
    "catalogo_dun",
];

const AUTO_SYNC_BATCH_SIZE: usize = 50;
const FULL_UPLOAD_BATCH_SIZE: usize = 10;

static IS_SYNCING: AtomicBool = AtomicBool::new(false);

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Usuario {
    id: String,
    email: String,
    nombre: String,
    role: String,
    sucursal_id: String,
    #[serde(default = "default_true")]
    activo: bool,
    #[serde(default)]
    email_verificado: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoginUsuarioOption {
    id: String,
    nombre: String,
    sucursal_id: String,
    sucursal_nombre: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Sucursal {
    id: String,
    nombre: String,
    direccion: String,
    telefono: String,
    #[serde(default)]
    codigo_postal: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Proveedor {
    id: String,
    nombre: String,
    contacto_nombre: String,
    telefono: String,
    email: String,
    direccion: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Marca {
    id: String,
    nombre: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Categoria {
    id: String,
    nombre: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UnidadMedida {
    id: String,
    nombre: String,
    clave_sat: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Producto {
    id: String,
    codigo_barras: String,
    codigo_proveedor: String,
    proveedor_id: String,
    clave_producto: String,
    descripcion: String,
    marca: String,
    #[serde(default)]
    marca_id: String,
    categoria: String,
    #[serde(default)]
    categoria_id: String,
    unidad: String,
    #[serde(default)]
    unidad_id: String,
    precio_costo: f64,
    #[serde(default)]
    costo_promedio: f64,
    precio_venta: f64,
    #[serde(default)]
    sat_clave_prod_serv: String,
    #[serde(default)]
    sat_clave_unidad: String,
    #[serde(default)]
    mayoreo_apartir: f64,
    #[serde(default)]
    a_granel: bool,
    #[serde(default)]
    no_en_catalogo: bool,
    #[serde(default)]
    ventas_negativas: bool,
    #[serde(default)]
    requiere_trazabilidad: bool,
    #[serde(default)]
    caducidad: Option<String>,
    #[serde(default)]
    descripcion_catalogo: String,
    #[serde(default)]
    unidad_compra: String,
    #[serde(default)]
    unidad_venta: String,
    #[serde(default)]
    factor_conversion: f64,
    #[serde(default)]
    margen_mercado: String,
    #[serde(default)]
    caja_inner: f64,
    #[serde(default)]
    caja_master: f64,
    #[serde(default)]
    precio_base: f64,
    #[serde(default)]
    precio_minimo_venta: f64,
    #[serde(default)]
    es_alta_rotacion: bool,
    #[serde(default)]
    precio_distribuidor_con_iva: f64,
    #[serde(default)]
    precio_mayoreo_con_iva: f64,
    #[serde(default)]
    precio_publico_con_iva: f64,
    #[serde(default)]
    precio_medio_mayoreo_con_iva: f64,
    #[serde(default)]
    precio_distribuidor_sin_iva: f64,
    #[serde(default)]
    precio_mayoreo_sin_iva: f64,
    #[serde(default)]
    precio_publico_sin_iva: f64,
    #[serde(default)]
    precio_medio_mayoreo_sin_iva: f64,
    #[serde(default)]
    familia_codigo: String,
    #[serde(default)]
    familia_descripcion: String,
    #[serde(default)]
    peso_kg: f64,
    #[serde(default)]
    volumen_cm3: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InventarioSucursalInput {
    sucursal_id: String,
    stock: f64,
    stock_minimo: f64,
    #[serde(default)]
    precio_venta: f64,
    #[serde(default)]
    costo_promedio: f64,
    #[serde(default)]
    tiene_caducidad: bool,
    #[serde(default)]
    ultima_fecha_ingreso: Option<String>,
    #[serde(default)]
    fecha_caducidad: Option<String>,
    #[serde(default)]
    precio_distribuidor: f64,
    #[serde(default)]
    precio_mayoreo: f64,
    #[serde(default)]
    precio_medio_mayoreo: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProductoCatalogoPage {
    rows: Vec<Producto>,
    total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProductoInventarioPage {
    rows: Vec<ProductoConStock>,
    total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HistorialVentasPage {
    rows: Vec<HistorialVenta>,
    total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HistorialTraspasosPage {
    rows: Vec<HistorialTraspaso>,
    total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HistorialMermasPage {
    rows: Vec<HistorialMerma>,
    total: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProductosBajoStockPage {
    rows: Vec<ProductoBajoStock>,
    total: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoPromocionPrecio {
    id: String,
    codigo_barras: String,
    codigo_proveedor: String,
    clave_producto: String,
    descripcion: String,
    marca: String,
    categoria: String,
    unidad: String,
    precio_costo: f64,
    precio_venta: f64,
    precio_costo_min: f64,
    precio_costo_max: f64,
    precio_venta_min: f64,
    precio_venta_max: f64,
    sucursales_con_precio: i64,
    precio_minimo_venta: f64,
    marca_id: String,
    categoria_id: String,
    unidad_id: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Promocion {
    id: String,
    nombre: String,
    tipo_descuento: String,
    valor: f64,
    fecha_inicio: String,
    fecha_fin: String,
    activo: bool,
    producto_id: Option<String>,
    categoria_id: Option<String>,
    marca: Option<String>,
    eliminado: bool,
    updated_at: String,
    sucursal_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromocionInput {
    id: String,
    nombre: String,
    tipo_descuento: String,
    valor: f64,
    fecha_inicio: String,
    fecha_fin: String,
    activo: bool,
    producto_id: Option<String>,
    categoria_id: Option<String>,
    marca: Option<String>,
    sucursal_ids: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Compra {
    id: String,
    proveedor_id: String,
    sucursal_id: String,
    fecha: String,
    total: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DetalleCompra {
    id: String,
    compra_id: String,
    producto_id: String,
    cantidad: f64,
    precio_costo_pactado: f64,
    #[serde(default)]
    costo_promedio_resultante: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Cliente {
    id: String,
    nombre: String,
    #[serde(default)]
    nombres: String,
    #[serde(default)]
    apellido_paterno: String,
    #[serde(default)]
    apellido_materno: String,
    telefono: String,
    direccion: String,
    limite_credito: f64,
    saldo_deudor: f64,
    #[serde(default = "default_tipo_cliente")]
    tipo_cliente: String,
    #[serde(default)]
    dias_credito: i64,
}

fn default_tipo_cliente() -> String {
    "CONSUMIDOR".to_string()
}

fn build_cliente_nombre_completo(
    nombres: &str,
    apellido_paterno: &str,
    apellido_materno: &str,
) -> String {
    [nombres.trim(), apellido_paterno.trim(), apellido_materno.trim()]
        .into_iter()
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn split_cliente_nombre(nombre_completo: &str) -> (String, String, String) {
    let parts: Vec<&str> = nombre_completo
        .split_whitespace()
        .filter(|value| !value.trim().is_empty())
        .collect();
    match parts.len() {
        0 => (String::new(), String::new(), String::new()),
        1 => (parts[0].to_string(), String::new(), String::new()),
        2 => (parts[0].to_string(), parts[1].to_string(), String::new()),
        _ => (
            parts[..parts.len() - 2].join(" "),
            parts[parts.len() - 2].to_string(),
            parts[parts.len() - 1].to_string(),
        ),
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Proyecto {
    pub id: String,
    pub cliente_id: String,
    pub nombre: String,
    pub descripcion: String,
    pub ubicacion: String,
    pub fecha_inicio: Option<String>,
    pub fecha_fin_estimada: Option<String>,
    pub presupuesto_total: f64,
    pub estado: String,
    #[serde(default)]
    pub sync_uuid: String,
    #[serde(default)]
    pub sincronizado: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProyectoInput {
    pub id: Option<String>,
    pub cliente_id: String,
    pub nombre: String,
    #[serde(default)]
    pub descripcion: Option<String>,
    #[serde(default)]
    pub ubicacion: Option<String>,
    #[serde(default)]
    pub fecha_inicio: Option<String>,
    #[serde(default)]
    pub fecha_fin_estimada: Option<String>,
    #[serde(default)]
    pub presupuesto_total: Option<f64>,
    #[serde(default)]
    pub estado: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PresupuestoObra {
    pub id: String,
    pub proyecto_id: String,
    pub concepto: String,
    pub categoria: String,
    pub monto_presupuestado: f64,
    pub monto_real: f64,
    #[serde(default)]
    pub sync_uuid: String,
    #[serde(default)]
    pub sincronizado: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresupuestoObraInput {
    pub id: Option<String>,
    pub proyecto_id: String,
    pub concepto: String,
    #[serde(default)]
    pub categoria: Option<String>,
    pub monto_presupuestado: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProyectoRentabilidadRow {
    pub proyecto_id: String,
    pub nombre_proyecto: String,
    pub cliente_nombre: String,
    pub presupuesto_total: f64,
    pub total_ventas: f64,
    pub total_compras: f64,
    pub costo_materiales: f64,
    pub margen_bruto: f64,
    pub porcentaje_avance: f64,
    pub estado: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProyectoRentabilidad {
    pub resumen: ProyectoRentabilidadRow,
    pub partidas: Vec<PresupuestoObra>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Requisicion {
    pub id: String,
    pub sucursal_id: String,
    pub sucursal_nombre: String,
    pub sucursal_bodega_id: String,
    pub sucursal_bodega_nombre: String,
    pub usuario_id: String,
    pub usuario_nombre: String,
    pub fecha: String,
    pub estado: String,
    pub observaciones: String,
    pub traspaso_id: Option<String>,
    pub detalles: Vec<RequisicionDetalleRow>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RequisicionDetalleRow {
    pub id: String,
    pub requisicion_id: String,
    pub producto_id: String,
    pub producto_descripcion: String,
    pub cantidad_solicitada: f64,
    pub cantidad_despachada: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequisicionInput {
    pub id: Option<String>,
    pub sucursal_id: String,
    pub sucursal_bodega_id: String,
    pub fecha: String,
    #[serde(default)]
    pub observaciones: Option<String>,
    pub detalles: Vec<RequisicionDetalleInput>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RequisicionDetalleInput {
    pub id: Option<String>,
    pub producto_id: String,
    pub cantidad_solicitada: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InventarioConsolidadoRow {
    pub producto_id: String,
    pub descripcion: String,
    pub marca: String,
    pub categoria: String,
    pub unidad: String,
    pub stock_total: f64,
    pub stock_minimo_total: f64,
    pub precio_costo: f64,
    pub sucursales: Vec<StockPorSucursal>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StockPorSucursal {
    pub sucursal_id: String,
    pub sucursal_nombre: String,
    pub stock: f64,
    pub stock_minimo: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CotizacionRow {
    pub id: String,
    pub cliente_id: String,
    pub cliente_nombre: String,
    pub sucursal_id: String,
    pub sucursal_nombre: String,
    pub usuario_id: String,
    pub usuario_nombre: String,
    pub fecha: String,
    pub vigencia_dias: i64,
    pub fecha_vencimiento: String,
    pub estado: String,
    pub observaciones: String,
    pub venta_id: Option<String>,
    #[serde(default)]
    pub folio: String,
    #[serde(default)]
    pub subtotal: f64,
    #[serde(default)]
    pub total_cotizacion: f64,
    #[serde(default)]
    pub origen: String,
    #[serde(default)]
    pub nombre_referencia: String,
    #[serde(default)]
    pub telefono_referencia: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Cotizacion {
    pub id: String,
    pub cliente_id: String,
    pub cliente_nombre: String,
    pub sucursal_id: String,
    pub sucursal_nombre: String,
    pub usuario_id: String,
    pub usuario_nombre: String,
    pub fecha: String,
    pub vigencia_dias: i64,
    pub fecha_vencimiento: String,
    pub estado: String,
    pub observaciones: String,
    pub venta_id: Option<String>,
    #[serde(default)]
    pub folio: String,
    #[serde(default)]
    pub subtotal: f64,
    #[serde(default)]
    pub total_cotizacion: f64,
    #[serde(default)]
    pub origen: String,
    #[serde(default)]
    pub nombre_referencia: String,
    #[serde(default)]
    pub telefono_referencia: String,
    pub detalles: Vec<CotizacionDetalleRow>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CotizacionDetalleRow {
    pub id: String,
    pub cotizacion_id: String,
    pub producto_id: String,
    #[serde(default)]
    pub codigo_proveedor: String,
    pub producto_descripcion: String,
    pub cantidad: f64,
    pub precio_unitario: f64,
    pub tipo_precio: String,
    #[serde(default)]
    pub producto_codigo: String,
    #[serde(default)]
    pub producto_marca: String,
    #[serde(default)]
    pub producto_unidad: String,
    #[serde(default)]
    pub precio_original: f64,
    #[serde(default)]
    pub descuento_unitario: f64,
    #[serde(default)]
    pub descuento_total: f64,
    #[serde(default)]
    pub promocion_id: String,
    #[serde(default)]
    pub promocion_nombre: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CotizacionInput {
    pub id: Option<String>,
    pub cliente_id: String,
    pub sucursal_id: String,
    pub fecha: String,
    #[serde(default = "default_vigencia_dias")]
    pub vigencia_dias: i64,
    #[serde(default)]
    pub observaciones: Option<String>,
    pub detalles: Vec<CotizacionDetalleInput>,
}

fn default_vigencia_dias() -> i64 { 15 }

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosCotizacionInput {
    pub id: Option<String>,
    pub cliente_id: Option<String>,
    pub sucursal_id: String,
    pub fecha: String,
    #[serde(default = "default_vigencia_dias")]
    pub vigencia_dias: i64,
    #[serde(default)]
    pub observaciones: Option<String>,
    #[serde(default)]
    pub nombre_referencia: Option<String>,
    #[serde(default)]
    pub telefono_referencia: Option<String>,
    pub detalles: Vec<CotizacionDetalleInput>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CotizacionDetalleInput {
    pub id: Option<String>,
    pub producto_id: String,
    pub cantidad: f64,
    pub precio_unitario: f64,
    #[serde(default)]
    pub producto_descripcion: Option<String>,
    #[serde(default = "default_tipo_precio")]
    pub tipo_precio: String,
}

fn default_tipo_precio() -> String { "MOSTRADOR".to_string() }

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CotizacionesPage {
    pub rows: Vec<CotizacionRow>,
    pub total: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistorialVenta {
    id: String,
    fecha: String,
    total: f64,
    metodo_pago: String,
    efectivo_recibido: Option<f64>,
    cambio_entregado: Option<f64>,
    estado: String,
    sucursal_id: String,
    sucursal_nombre: String,
    usuario_id: String,
    usuario_nombre: String,
    cliente_id: Option<String>,
    cliente_nombre: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistorialVentaDetalle {
    id: String,
    venta_id: String,
    producto_id: String,
    descripcion: String,
    marca: String,
    cantidad: f64,
    precio_venta_pactado: f64,
    #[serde(default)]
    descuento_aplicado: f64,
    #[serde(default)]
    costo_unitario_pactado: f64,
    #[serde(default)]
    cantidad_devuelta: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevolucionDetalleInput {
    id: String,
    detalle_venta_id: String,
    producto_id: String,
    cantidad: f64,
    #[serde(default)]
    reintegrar_stock: bool,
    #[serde(default)]
    motivo: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrarDevolucionInput {
    id: String,
    venta_id: String,
    usuario_solicito_id: String,
    usuario_autorizo_id: String,
    usuario_autorizo_clave: String,
    motivo: String,
    fecha: String,
    #[serde(default)]
    detalles: Vec<DevolucionDetalleInput>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DevolucionResumen {
    id: String,
    venta_id: String,
    sucursal_id: String,
    sucursal_nombre: String,
    usuario_solicito_id: String,
    usuario_solicito_nombre: String,
    usuario_autorizo_id: String,
    usuario_autorizo_nombre: String,
    motivo: String,
    fecha: String,
    total_devuelto: f64,
    metodo_pago_original: String,
    estado: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DetalleDevolucionResumen {
    id: String,
    devolucion_id: String,
    detalle_venta_id: String,
    producto_id: String,
    descripcion: String,
    marca: String,
    cantidad: f64,
    precio_venta_pactado: f64,
    total: f64,
    reintegrar_stock: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApartadoDetalleInput {
    id: String,
    producto_id: String,
    cantidad: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrearApartadoInput {
    id: String,
    cliente_id: Option<String>,
    cliente_nombre_rapido: Option<String>,
    sucursal_id: String,
    usuario_id: String,
    fecha: String,
    fecha_vencimiento: Option<String>,
    anticipo: f64,
    detalles: Vec<ApartadoDetalleInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PagoApartadoInput {
    id: String,
    apartado_id: String,
    usuario_id: String,
    fecha: String,
    monto: f64,
    metodo_pago: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelarApartadoInput {
    apartado_id: String,
    usuario_id: String,
    fecha: String,
    motivo: String,
    devolver_anticipo: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ApartadoResumen {
    id: String,
    cliente_id: Option<String>,
    cliente_nombre: String,
    sucursal_id: String,
    sucursal_nombre: String,
    usuario_id: String,
    usuario_nombre: String,
    fecha: String,
    fecha_vencimiento: Option<String>,
    total: f64,
    anticipo_total: f64,
    saldo_pendiente: f64,
    estado: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ApartadoDetalleResumen {
    id: String,
    apartado_id: String,
    producto_id: String,
    codigo_proveedor: String,
    producto_codigo: String,
    descripcion: String,
    marca: String,
    cantidad: f64,
    precio_venta_pactado: f64,
    total: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PagoApartadoResumen {
    id: String,
    apartado_id: String,
    fecha: String,
    monto: f64,
    metodo_pago: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistorialTraspaso {
    id: String,
    sucursal_origen_id: String,
    sucursal_origen_nombre: String,
    sucursal_destino_id: String,
    sucursal_destino_nombre: String,
    usuario_id: String,
    usuario_nombre: String,
    fecha: String,
    estado: String,
    usuario_recibio_id: Option<String>,
    usuario_recibio_nombre: Option<String>,
    fecha_recepcion: Option<String>,
    observaciones_recepcion: Option<String>,
    requisicion_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistorialMerma {
    id: String,
    producto_id: String,
    producto_descripcion: String,
    marca: String,
    sucursal_id: String,
    sucursal_nombre: String,
    usuario_id: String,
    usuario_nombre: String,
    cantidad: f64,
    tipo_movimiento: String,
    motivo: String,
    fecha: String,
    costo_unitario: f64,
    costo_total_perdido: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorialVentasFiltro {
    fecha_inicio: Option<String>,
    fecha_fin: Option<String>,
    sucursal_id: Option<String>,
    usuario_id: Option<String>,
    folio: Option<String>,
    estado: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnoResumen {
    id: String,
    usuario_id: String,
    usuario_nombre: String,
    sucursal_id: String,
    sucursal_nombre: String,
    fecha_apertura: String,
    fecha_cierre: Option<String>,
    monto_inicial: f64,
    ventas_efectivo: f64,
    ingresos: f64,
    egresos: f64,
    monto_esperado: f64,
    monto_final_real: Option<f64>,
    diferencia: Option<f64>,
    estado: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnosPage {
    rows: Vec<TurnoResumen>,
    total: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnosFiltro {
    fecha_inicio: Option<String>,
    fecha_fin: Option<String>,
    sucursal_id: Option<String>,
    usuario_id: Option<String>,
    estado: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PerifericosConfig {
    impresora_tickets: String,
    impresora_etiquetas: String,
    etiqueta_modo: String,
    etiqueta_ancho_mm: i64,
    etiqueta_alto_mm: i64,
    etiqueta_gap_mm: i64,
    ticket_paper_width: i64,
    ticket_density: i64,
    ticket_logo_width_dots: i64,
    mostrar_subtotal_iva: bool,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerifericosConfigInput {
    impresora_tickets: String,
    impresora_etiquetas: String,
    etiqueta_modo: Option<String>,
    etiqueta_ancho_mm: Option<i64>,
    etiqueta_alto_mm: Option<i64>,
    etiqueta_gap_mm: Option<i64>,
    ticket_paper_width: Option<i64>,
    ticket_density: Option<i64>,
    ticket_logo_width_dots: Option<i64>,
    mostrar_subtotal_iva: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguracionGeneral {
    sucursal_id: String,
    mayoreo_global: i64,
    stock_minimo_default: f64,
    articulo_diverso_tope_linea: f64,
    articulo_diverso_tope_venta: f64,
    promociones_acumulables: bool,
    smtp_host: String,
    smtp_port: String,
    smtp_usuario: String,
    smtp_password: String,
    email_origen: String,
    email_nombre_remitente: String,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguracionGeneralInput {
    sucursal_id: String,
    mayoreo_global: Option<i64>,
    stock_minimo_default: Option<f64>,
    articulo_diverso_tope_linea: Option<f64>,
    articulo_diverso_tope_venta: Option<f64>,
    promociones_acumulables: Option<bool>,
    smtp_host: Option<String>,
    smtp_port: Option<String>,
    smtp_usuario: Option<String>,
    smtp_password: Option<String>,
    email_origen: Option<String>,
    email_nombre_remitente: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SilentPrintInput {
    printer_name: String,
    contenido: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardFiltroInput {
    sucursal_id: Option<String>,
    fecha_inicio: Option<String>,
    fecha_fin: Option<String>,
    marca: Option<String>,
    categoria: Option<String>,
    proveedor_id: Option<String>,
    metodo_pago: Option<String>,
    usuario_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DashboardStats {
    total_vendido: f64,
    utilidad_neta: f64,
    transacciones: i64,
    ticket_promedio: f64,
    margen_porcentaje: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportarCatalogoResult {
    total_leidos: usize,
    insertados: usize,
    actualizados: usize,
    dun_insertados: usize,
    dun_actualizados: usize,
    errores: Vec<String>,
    duracion_ms: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoBajoStock {
    producto_id: String,
    codigo_proveedor: String,
    descripcion: String,
    marca: String,
    sucursal_id: String,
    sucursal_nombre: String,
    stock: f64,
    stock_minimo: f64,
    unidad: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReabastoSugeridoItem {
    producto_id: String,
    descripcion: String,
    marca: String,
    categoria: String,
    unidad: String,
    proveedor_id: String,
    proveedor_nombre: String,
    sucursal_id: String,
    sucursal_nombre: String,
    stock: f64,
    stock_minimo: f64,
    ventas_30_dias: f64,
    sugerido: f64,
    costo_promedio: f64,
    precio_venta: f64,
    costo_estimado: f64,
    motivo: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReabastoSugeridoPage {
    rows: Vec<ReabastoSugeridoItem>,
    total: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReabastoOrdenDetalleInput {
    id: String,
    producto_id: String,
    cantidad_sugerida: f64,
    cantidad_confirmada: f64,
    precio_costo_sugerido: f64,
    costo_promedio_sugerido: f64,
    ventas_30_dias: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrearOrdenCompraSugeridaInput {
    id: String,
    sucursal_id: String,
    proveedor_id: String,
    fecha: String,
    observaciones: String,
    detalles: Vec<ReabastoOrdenDetalleInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActualizarOrdenCompraSugeridaInput {
    id: String,
    sucursal_id: String,
    estado: String,
    observaciones: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraSugeridaResumen {
    id: String,
    sucursal_id: String,
    sucursal_nombre: String,
    proveedor_id: String,
    proveedor_nombre: String,
    usuario_id: String,
    usuario_nombre: String,
    fecha: String,
    estado: String,
    observaciones: String,
    total_estimado: f64,
    total_items: i64,
    compras_generadas: i64,
    compra_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraSugeridaPage {
    rows: Vec<OrdenCompraSugeridaResumen>,
    total: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraDetalleRow {
    producto_id: String,
    descripcion: String,
    codigo_barras: String,
    marca: String,
    unidad: String,
    cantidad_sugerida: f64,
    cantidad_confirmada: f64,
    precio_costo_sugerido: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraRecepcionOption {
    id: String,
    sucursal_id: String,
    sucursal_nombre: String,
    proveedor_id: String,
    proveedor_nombre: String,
    fecha: String,
    estado: String,
    total_items: i64,
    total_estimado: f64,
    compras_generadas: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraRecepcionDetalle {
    producto_id: String,
    codigo_proveedor: String,
    descripcion: String,
    marca: String,
    marca_id: String,
    categoria: String,
    categoria_id: String,
    unidad: String,
    unidad_id: String,
    cantidad_confirmada: f64,
    cantidad_recibida: f64,
    cantidad_pendiente: f64,
    precio_costo_sugerido: f64,
    costo_promedio_sugerido: f64,
    caja_inner: i64,
    caja_master: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OrdenCompraRecepcionPayload {
    id: String,
    sucursal_id: String,
    sucursal_nombre: String,
    proveedor_id: String,
    proveedor_nombre: String,
    fecha: String,
    estado: String,
    observaciones: String,
    total_estimado: f64,
    detalles: Vec<OrdenCompraRecepcionDetalle>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BitacoraAuditoriaItem {
    id: String,
    entidad_tipo: String,
    entidad_id: String,
    accion: String,
    descripcion: String,
    usuario_id: String,
    usuario_nombre: String,
    sucursal_id: Option<String>,
    sucursal_nombre: Option<String>,
    fecha: String,
    metadata_json: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitacoraAuditoriaPage {
    rows: Vec<BitacoraAuditoriaItem>,
    total: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BitacoraAuditoriaFiltro {
    fecha_inicio: Option<String>,
    fecha_fin: Option<String>,
    sucursal_id: Option<String>,
    usuario_id: Option<String>,
    entidad_tipo: Option<String>,
    accion: Option<String>,
    busqueda: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoTrazabilidadItem {
    id: String,
    producto_id: String,
    producto_descripcion: String,
    sucursal_id: String,
    sucursal_nombre: String,
    tipo: String,
    identificador: String,
    cantidad: f64,
    estado: String,
    referencia_tipo: Option<String>,
    referencia_id: Option<String>,
    usuario_id: Option<String>,
    usuario_nombre: Option<String>,
    fecha: String,
    observaciones: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductoTrazabilidadPage {
    rows: Vec<ProductoTrazabilidadItem>,
    total: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductoTrazabilidadFiltro {
    sucursal_id: Option<String>,
    producto_id: Option<String>,
    tipo: Option<String>,
    estado: Option<String>,
    busqueda: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrarProductoTrazabilidadInput {
    id: String,
    producto_id: String,
    sucursal_id: String,
    tipo: String,
    identificador: String,
    cantidad: f64,
    estado: String,
    referencia_tipo: Option<String>,
    referencia_id: Option<String>,
    usuario_id: String,
    fecha: String,
    observaciones: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActualizarProductoTrazabilidadInput {
    id: String,
    sucursal_id: String,
    estado: String,
    referencia_tipo: Option<String>,
    referencia_id: Option<String>,
    observaciones: Option<String>,
    usuario_id: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoMasVendido {
    producto_id: String,
    codigo_proveedor: String,
    descripcion: String,
    marca: String,
    unidades_vendidas: f64,
}

fn query_productos_bajo_stock(
    conn: &Connection,
    user: &Usuario,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<ProductosBajoStockPage> {
    let sid = scoped_sucursal_for_read(user, sucursal_id);
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;
    let mut where_sql = String::from(
        "
        WHERE i.stock_minimo > 0
          AND i.stock <= i.stock_minimo
          AND p.eliminado = 0
          AND i.eliminado = 0
          AND s.eliminado = 0
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sid {
        where_sql.push_str(" AND i.sucursal_id = ?");
        params_vec.push(value);
    }

    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM inventario_sucursal i
        INNER JOIN productos p ON p.id = i.producto_id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());
    let select_sql = format!(
        "
        SELECT p.id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''), s.id, s.nombre, i.stock, i.stock_minimo, COALESCE(u.nombre, '')
        FROM inventario_sucursal i
        INNER JOIN productos p ON p.id = i.producto_id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        {where_sql}
        ORDER BY (i.stock - i.stock_minimo) ASC, p.descripcion
        LIMIT ? OFFSET ?
        "
    );
    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            Ok(ProductoBajoStock {
                producto_id: row.get(0)?,
                codigo_proveedor: row.get(1)?,
                descripcion: row.get(2)?,
                marca: row.get(3)?,
                sucursal_id: row.get(4)?,
                sucursal_nombre: row.get(5)?,
                stock: row.get(6)?,
                stock_minimo: row.get(7)?,
                unidad: row.get(8)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(ProductosBajoStockPage { rows, total })
}

fn calcular_reabasto_sugerido(stock: f64, stock_minimo: f64, ventas_30_dias: f64) -> f64 {
    let por_minimo = (stock_minimo * 2.0 - stock).max(0.0);
    let por_rotacion = ((ventas_30_dias / 30.0) * 15.0).max(1.0);
    let sugerido = por_minimo.max(por_rotacion);
    sugerido.ceil().max(1.0)
}

fn motivo_reabasto(stock: f64, stock_minimo: f64, ventas_30_dias: f64) -> String {
    if stock <= 0.0 {
        "Sin stock".to_string()
    } else if stock <= stock_minimo {
        if ventas_30_dias > 0.0 {
            "Bajo stock y rotacion activa".to_string()
        } else {
            "Bajo stock".to_string()
        }
    } else {
        "Rotacion recomendada".to_string()
    }
}

fn query_reabasto_sugerido(
    conn: &Connection,
    user: &Usuario,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<ReabastoSugeridoPage> {
    let sid = scoped_sucursal_for_read(user, sucursal_id);
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;
    let mut where_sql = String::from(
        "
        WHERE i.stock_minimo > 0
          AND i.stock <= i.stock_minimo
          AND p.eliminado = 0
          AND i.eliminado = 0
          AND s.eliminado = 0
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sid {
        where_sql.push_str(" AND i.sucursal_id = ?");
        params_vec.push(value);
    }

    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM inventario_sucursal i
        INNER JOIN productos p ON p.id = i.producto_id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());
    let select_sql = format!(
        "
        SELECT
            p.id,
            p.descripcion,
            COALESCE(m.nombre, ''),
            COALESCE(c.nombre, ''),
            COALESCE(u.nombre, ''),
            p.proveedor_id,
            COALESCE(pr.nombre, ''),
            i.sucursal_id,
            s.nombre,
            i.stock,
            i.stock_minimo,
            COALESCE((
                SELECT SUM(dv.cantidad)
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                WHERE v.estado = 'COMPLETADA'
                  AND v.sucursal_id = i.sucursal_id
                  AND dv.producto_id = p.id
                  AND v.fecha >= datetime('now', '-30 day')
            ), 0),
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo),
            COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta),
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo)
        FROM inventario_sucursal i
        INNER JOIN productos p ON p.id = i.producto_id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        LEFT JOIN proveedores pr ON pr.id = p.proveedor_id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        {where_sql}
        ORDER BY (i.stock_minimo - i.stock) DESC, p.descripcion
        LIMIT ? OFFSET ?
        "
    );
    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            let stock: f64 = row.get(9)?;
            let stock_minimo: f64 = row.get(10)?;
            let ventas_30_dias: f64 = row.get(11)?;
            let costo_promedio: f64 = row.get(12)?;
            let precio_venta: f64 = row.get(13)?;
            let sugerido = calcular_reabasto_sugerido(stock, stock_minimo, ventas_30_dias);
            let costo_estimado = round_money(costo_promedio * sugerido);
            Ok(ReabastoSugeridoItem {
                producto_id: row.get(0)?,
                descripcion: row.get(1)?,
                marca: row.get(2)?,
                categoria: row.get(3)?,
                unidad: row.get(4)?,
                proveedor_id: row.get(5)?,
                proveedor_nombre: row.get(6)?,
                sucursal_id: row.get(7)?,
                sucursal_nombre: row.get(8)?,
                stock,
                stock_minimo,
                ventas_30_dias,
                sugerido,
                costo_promedio,
                precio_venta,
                costo_estimado,
                motivo: motivo_reabasto(stock, stock_minimo, ventas_30_dias),
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(ReabastoSugeridoPage { rows, total })
}

fn query_ordenes_compra_sugeridas(
    conn: &Connection,
    user: &Usuario,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<OrdenCompraSugeridaPage> {
    let sid = scoped_sucursal_for_read(user, sucursal_id);
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;
    let mut where_sql = String::from(" WHERE o.eliminado = 0 ");
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sid {
        where_sql.push_str(" AND o.sucursal_id = ?");
        params_vec.push(value);
    }

    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM ordenes_compra_sugeridas o
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());
    let select_sql = format!(
        "
        SELECT
            o.id,
            o.sucursal_id,
            s.nombre,
            o.proveedor_id,
            COALESCE(pr.nombre, ''),
            o.usuario_id,
            COALESCE(u.nombre, ''),
            o.fecha,
            o.estado,
            o.observaciones,
            o.total_estimado,
            COALESCE((
                SELECT COUNT(*)
                FROM detalle_ordenes_compra_sugeridas d
                WHERE d.orden_id = o.id
                  AND d.sucursal_id = o.sucursal_id
                  AND d.eliminado = 0
            ), 0),
            COALESCE((
                SELECT COUNT(*)
                FROM compras c
                WHERE c.id = 'COMPRA-REABASTO-' || o.id
                   OR c.id LIKE 'COMPRA-OC-' || o.id || '-%'
            ), 0),
            CASE
                WHEN o.estado IN ('PARCIAL', 'RECIBIDA') THEN (
                    SELECT c.id
                    FROM compras c
                    WHERE c.id = 'COMPRA-REABASTO-' || o.id
                       OR c.id LIKE 'COMPRA-OC-' || o.id || '-%'
                    ORDER BY datetime(c.fecha) DESC, c.updated_at DESC, c.id DESC
                    LIMIT 1
                )
                ELSE NULL
            END AS compra_id
        FROM ordenes_compra_sugeridas o
        INNER JOIN sucursales s ON s.id = o.sucursal_id
        LEFT JOIN proveedores pr ON pr.id = o.proveedor_id
        INNER JOIN usuarios u ON u.id = o.usuario_id
        {where_sql}
        ORDER BY o.fecha DESC, o.updated_at DESC
        LIMIT ? OFFSET ?
        "
    );
    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            Ok(OrdenCompraSugeridaResumen {
                id: row.get(0)?,
                sucursal_id: row.get(1)?,
                sucursal_nombre: row.get(2)?,
                proveedor_id: row.get(3)?,
                proveedor_nombre: row.get(4)?,
                usuario_id: row.get(5)?,
                usuario_nombre: row.get(6)?,
                fecha: row.get(7)?,
                estado: row.get(8)?,
                observaciones: row.get(9)?,
                total_estimado: row.get(10)?,
                total_items: row.get(11)?,
                compras_generadas: row.get(12)?,
                compra_id: row.get(13)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(OrdenCompraSugeridaPage { rows, total })
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoRentabilidad {
    producto_id: String,
    codigo_proveedor: String,
    descripcion: String,
    marca: String,
    unidades: f64,
    venta_total: f64,
    costo_total: f64,
    utilidad: f64,
    margen_porcentaje: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RentabilidadResumen {
    venta_total: f64,
    costo_total: f64,
    utilidad_bruta: f64,
    margen_porcentaje: f64,
    productos: Vec<ProductoRentabilidad>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MetodoPagoResumen {
    metodo_pago: String,
    total: f64,
    transacciones: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IndicadorVentasResumen {
    total_vendido: f64,
    transacciones: i64,
    ticket_promedio: f64,
    ventas_canceladas: i64,
    ventas_credito: f64,
    ventas_contado: f64,
    metodos: Vec<MetodoPagoResumen>,
    productos_mas_vendidos: Vec<ProductoMasVendido>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IndicadorInventarioResumen {
    productos_en_inventario: i64,
    valor_inventario: f64,
    stock_total: f64,
    stock_bajo: i64,
    sin_stock: i64,
    sobre_stock: i64,
    bajo_stock: Vec<ProductoBajoStock>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IndicadorFinancieroResumen {
    ingresos_caja: f64,
    egresos_caja: f64,
    ventas_efectivo: f64,
    ventas_tarjeta: f64,
    ventas_transferencia: f64,
    ventas_credito: f64,
    compras: f64,
    cuentas_por_cobrar: f64,
    cuentas_por_pagar: f64,
    flujo_neto_estimado: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ArAgingRow {
    pub cliente_id: String,
    pub cliente_nombre: String,
    pub total_deuda: f64,
    pub deuda_0_30: f64,
    pub deuda_31_60: f64,
    pub deuda_61_90: f64,
    pub deuda_90_plus: f64,
    pub limite_credito: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CxPAgingRow {
    pub proveedor_id: String,
    pub proveedor_nombre: String,
    pub total_deuda: f64,
    pub deuda_0_30: f64,
    pub deuda_31_60: f64,
    pub deuda_61_90: f64,
    pub deuda_90_plus: f64,
    pub compras_pendientes: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClienteDatosFiscales {
    cliente_id: String,
    rfc: String,
    razon_social: String,
    regimen_fiscal: String,
    codigo_postal: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SupabaseConfig {
    url: String,
    anon_key: String,
    is_connected: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMigrationStatus {
    tablas: Vec<String>,
    tablas_con_uuid: Vec<String>,
    tablas_sin_columnas_sync: Vec<String>,
    tablas_sin_uuid_sync: Vec<String>,
    tablas_sin_soft_delete: Vec<String>,
    tablas_en_upload: Vec<String>,
    tablas_en_pull: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncUploadResult {
    total_registros: usize,
    por_tabla: HashMap<String, usize>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForceResyncResult {
    total_registros: usize,
    por_tabla: HashMap<String, usize>,
    tablas_afectadas: Vec<String>,
}

pub struct SesionActual(Mutex<Option<Usuario>>);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfilUpdate {
    nombres: String,
    apellido_paterno: String,
    apellido_materno: String,
    email: String,
    password_actual: String,
    nueva_password: Option<String>,
}

fn inventario_costo_promedio(
    tx: &Transaction<'_>,
    producto_id: &str,
    sucursal_id: &str,
) -> Result<(f64, f64), AppError> {
    let costo_producto: f64 = tx
        .query_row(
            "SELECT COALESCE(NULLIF(costo_promedio, 0), precio_costo, 0) FROM productos WHERE id = ?1",
            [producto_id],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(0.0);

    let inventario: Option<(f64, f64)> = tx
        .query_row(
            "
            SELECT stock, COALESCE(NULLIF(costo_promedio, 0), ?3)
            FROM inventario_sucursal
            WHERE producto_id = ?1 AND sucursal_id = ?2
            ",
            params![producto_id, sucursal_id, costo_producto],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;

    Ok(inventario.unwrap_or((0.0, costo_producto)))
}

fn registrar_bitacora_tx(
    tx: &Transaction<'_>,
    entidad_tipo: &str,
    entidad_id: &str,
    accion: &str,
    descripcion: &str,
    usuario_id: &str,
    sucursal_id: Option<&str>,
    metadata_json: &str,
) -> Result<(), AppError> {
    audit::record(
        tx,
        entidad_tipo,
        entidad_id,
        accion,
        descripcion,
        usuario_id,
        sucursal_id,
        metadata_json,
    )
}

fn resolve_valid_producto_proveedor_id(
    conn: &Connection,
    proveedor_id: &str,
) -> Result<String, AppError> {
    let candidate = proveedor_id.trim();
    if candidate.is_empty() || candidate.eq_ignore_ascii_case("null") {
        return Err(AppError::Validation(
            "Error: Debes seleccionar un proveedor válido de la lista para poder registrar el producto.".to_string(),
        ));
    }

    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM proveedores WHERE id = ?1 AND eliminado = 0",
        [candidate],
        |row| row.get(0),
    )?;

    if exists > 0 {
        Ok(candidate.to_string())
    } else {
        Err(AppError::Validation(
            "Error: Debes seleccionar un proveedor válido de la lista para poder registrar el producto.".to_string(),
        ))
    }
}

fn ensure_sync_uuids(conn: &Connection) -> Result<(), AppError> {
    for table in UUID_SYNC_TABLES {
        if !table_has_column(conn, table, "sync_uuid")? {
            continue;
        }

        let mut stmt = conn.prepare(&format!(
            "SELECT id FROM {table} WHERE sync_uuid IS NULL OR sync_uuid = ''"
        ))?;
        let ids_iter = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut ids = Vec::new();
        for id in ids_iter {
            ids.push(id?);
        }
        drop(stmt);

        for id in ids {
            conn.execute(
                &format!("UPDATE {table} SET sync_uuid = ?1 WHERE id = ?2 AND (sync_uuid IS NULL OR sync_uuid = '')"),
                params![generate_uuid_like(), id],
            )?;
        }
    }

    Ok(())
}

fn verify_password_and_migrate(
    conn: &Connection,
    user_id: &str,
    clave: &str,
    stored_password: &str,
) -> Result<bool, AppError> {
    if is_bcrypt_hash(stored_password) {
        return verify(clave, stored_password).map_err(AppError::from);
    }

    if stored_password == clave {
        let migrated_hash = hash(clave, DEFAULT_COST)?;
        conn.execute(
            "UPDATE usuarios SET password_hash = ?1 WHERE id = ?2",
            params![migrated_hash, user_id],
        )?;
        return Ok(true);
    }

    Ok(false)
}

fn validate_usuario(usuario: &Usuario, require_admin_role: bool) -> Result<(), AppError> {
    if usuario.id.trim().is_empty() {
        return Err(AppError::Validation(
            "El usuario necesita un identificador interno.".to_string(),
        ));
    }

    if usuario.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "El usuario necesita nombre.".to_string(),
        ));
    }

    if usuario.email.trim().is_empty() {
        return Err(AppError::Validation(
            "El usuario necesita correo electrónico.".to_string(),
        ));
    }

    if !is_valid_role(&usuario.role) {
        return Err(AppError::Validation(
            "El rol del usuario no es válido.".to_string(),
        ));
    }

    if require_admin_role && usuario.role != "SUPERADMIN" && usuario.role != "ADMIN" {
        return Err(AppError::Validation(
            "El primer usuario debe ser Administrador o Super Administrador.".to_string(),
        ));
    }

    if usuario.sucursal_id.trim().is_empty() {
        return Err(AppError::Validation(
            "El usuario debe estar asociado a una sucursal.".to_string(),
        ));
    }

    Ok(())
}

fn validate_perfil_update(perfil: &PerfilUpdate) -> Result<(), AppError> {
    if perfil.nombres.trim().is_empty() {
        return Err(AppError::Validation("Ingresa tus nombres.".to_string()));
    }

    if perfil.apellido_paterno.trim().is_empty() {
        return Err(AppError::Validation(
            "Ingresa tu apellido paterno.".to_string(),
        ));
    }

    if perfil.email.trim().is_empty() {
        return Err(AppError::Validation(
            "Ingresa tu correo electrónico.".to_string(),
        ));
    }

    if perfil.password_actual.trim().is_empty() {
        return Err(AppError::Validation(
            "Ingresa tu contraseña actual para guardar cambios.".to_string(),
        ));
    }

    if let Some(nueva_password) = &perfil.nueva_password {
        if !nueva_password.trim().is_empty() && nueva_password.trim().len() < 4 {
            return Err(AppError::Validation(
                "La nueva contraseña debe tener al menos 4 caracteres.".to_string(),
            ));
        }
    }

    Ok(())
}

fn validate_sucursal(sucursal: &Sucursal) -> Result<(), AppError> {
    if sucursal.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La sucursal necesita un identificador interno.".to_string(),
        ));
    }

    if sucursal.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "La sucursal necesita nombre.".to_string(),
        ));
    }

    if sucursal.direccion.trim().is_empty() {
        return Err(AppError::Validation(
            "La sucursal necesita dirección.".to_string(),
        ));
    }

    if !sucursal.codigo_postal.trim().is_empty() && sucursal.codigo_postal.trim().len() != 5 {
        return Err(AppError::Validation(
            "El código postal de la sucursal debe tener 5 dígitos.".to_string(),
        ));
    }

    Ok(())
}

fn validate_proveedor(proveedor: &Proveedor) -> Result<(), AppError> {
    if proveedor.id.trim().is_empty() {
        return Err(AppError::Validation(
            "El proveedor necesita identificador interno.".to_string(),
        ));
    }

    if proveedor.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "El proveedor necesita nombre.".to_string(),
        ));
    }

    Ok(())
}

fn validate_marca(marca: &Marca) -> Result<(), AppError> {
    if marca.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La marca necesita identificador interno.".to_string(),
        ));
    }
    if marca.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "La marca necesita nombre.".to_string(),
        ));
    }
    Ok(())
}

fn validate_categoria(categoria: &Categoria) -> Result<(), AppError> {
    if categoria.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La categoría necesita identificador interno.".to_string(),
        ));
    }
    if categoria.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "La categoría necesita nombre.".to_string(),
        ));
    }
    Ok(())
}

fn validate_unidad(unidad: &UnidadMedida) -> Result<(), AppError> {
    if unidad.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La unidad necesita identificador interno.".to_string(),
        ));
    }
    if unidad.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "La unidad necesita nombre.".to_string(),
        ));
    }
    if !unidad.clave_sat.trim().is_empty() {
        validate_exact_len(
            &normalize_upper_trim(&unidad.clave_sat),
            3,
            "La Clave de Unidad SAT debe tener exactamente 3 caracteres (Ej: H87).",
        )?;
    }
    Ok(())
}

fn validate_producto_sat_claves(producto: &Producto) -> Result<(), AppError> {
    validate_digits_exact(
        producto.sat_clave_prod_serv.trim(),
        8,
        "La Clave de Producto/Servicio SAT debe tener exactamente 8 dígitos (Ej: 27111700).",
    )?;
    validate_exact_len(
        producto.sat_clave_unidad.trim(),
        3,
        "La Clave de Unidad SAT debe tener exactamente 3 caracteres (Ej: H87).",
    )?;
    Ok(())
}

fn sanitize_producto(mut producto: Producto) -> Producto {
    producto.codigo_barras = normalize_upper_trim(&producto.codigo_barras);
    producto.codigo_proveedor = normalize_upper_trim(&producto.codigo_proveedor);
    producto.proveedor_id = producto.proveedor_id.trim().to_string();
    producto.clave_producto = normalize_upper_trim(&producto.clave_producto);
    producto.descripcion = normalize_title_trim(&producto.descripcion);
    producto.marca_id = producto.marca_id.trim().to_string();
    producto.categoria_id = producto.categoria_id.trim().to_string();
    producto.unidad_id = producto.unidad_id.trim().to_string();
    producto.unidad = normalize_title_trim(&producto.unidad);
    let unidad_compra = if producto.unidad_compra.trim().is_empty() {
        producto.unidad.clone()
    } else {
        normalize_title_trim(&producto.unidad_compra)
    };
    let unidad_venta = if producto.unidad_venta.trim().is_empty() {
        producto.unidad.clone()
    } else {
        normalize_title_trim(&producto.unidad_venta)
    };
    producto.unidad_compra = unidad_compra;
    producto.unidad_venta = unidad_venta;
    if !producto.factor_conversion.is_finite() || producto.factor_conversion <= 0.0 {
        producto.factor_conversion = 1.0;
    }
    if matches!(
        producto.unidad_compra.trim().to_ascii_lowercase().as_str(),
        "master" | "inner"
    ) && (producto.factor_conversion - 1.0).abs() <= 0.001
    {
        producto.unidad_compra = producto.unidad_venta.clone();
    }
    if producto.unidad_venta.eq_ignore_ascii_case(&producto.unidad) {
        producto.factor_conversion = 1.0;
    }
    producto.sat_clave_prod_serv = normalize_upper_trim(&producto.sat_clave_prod_serv);
    producto.sat_clave_unidad = normalize_upper_trim(&producto.sat_clave_unidad);
    producto.mayoreo_apartir = producto.mayoreo_apartir.max(0.0);
    producto.descripcion_catalogo = normalize_title_trim(&producto.descripcion_catalogo);
    producto.caducidad = producto
        .caducidad
        .as_deref()
        .map(normalize_plain_trim)
        .filter(|value| !value.is_empty());
    producto
}

fn validate_producto(producto: &Producto) -> Result<(), AppError> {
    if producto.id.trim().is_empty() {
        return Err(AppError::Validation(
            "El producto necesita identificador interno.".to_string(),
        ));
    }

    if producto.descripcion.trim().is_empty() {
        return Err(AppError::Validation(
            "El producto necesita descripción.".to_string(),
        ));
    }

    let proveedor_id = producto.proveedor_id.trim();
    if proveedor_id.is_empty() || proveedor_id.eq_ignore_ascii_case("null") {
        return Err(AppError::Validation(
            "Error: Debes seleccionar un proveedor válido de la lista para poder registrar el producto.".to_string(),
        ));
    }

    if producto.marca_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Selecciona una marca válida de la lista.".to_string(),
        ));
    }
    if producto.categoria_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Selecciona una categoría válida de la lista.".to_string(),
        ));
    }
    if producto.unidad_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Selecciona una unidad válida de la lista.".to_string(),
        ));
    }
    if producto.unidad_compra.trim().is_empty() {
        return Err(AppError::Validation(
            "La unidad base del producto es obligatoria.".to_string(),
        ));
    }
    if producto.unidad_venta.trim().is_empty() {
        return Err(AppError::Validation(
            "La unidad de venta debe salir del catálogo de unidades.".to_string(),
        ));
    }
    if !producto.factor_conversion.is_finite() || producto.factor_conversion <= 0.0 {
        return Err(AppError::Validation(
            "El factor de conversión debe ser un número mayor a cero.".to_string(),
        ));
    }

    if !producto.precio_costo.is_finite()
        || !producto.costo_promedio.is_finite()
        || !producto.precio_venta.is_finite()
    {
        return Err(AppError::Validation(
            "Los precios deben ser números válidos.".to_string(),
        ));
    }

    if producto.precio_costo < 0.0 || producto.precio_venta < 0.0 {
        return Err(AppError::Validation(
            "Los precios no pueden ser negativos.".to_string(),
        ));
    }

    validate_producto_sat_claves(producto)?;

    Ok(())
}

fn validate_inventario_input(inventario: &InventarioSucursalInput) -> Result<(), AppError> {
    if inventario.sucursal_id.trim().is_empty() {
        return Err(AppError::Validation(
            "La sucursal del inventario es obligatoria.".to_string(),
        ));
    }

    if inventario.stock < 0.0 || inventario.stock_minimo < 0.0 {
        return Err(AppError::Validation(
            "Stock y stock mínimo no pueden ser negativos.".to_string(),
        ));
    }

    Ok(())
}

fn validate_cliente(cliente: &Cliente) -> Result<(), AppError> {
    if cliente.id.trim().is_empty() {
        return Err(AppError::Validation(
            "El cliente necesita identificador interno.".to_string(),
        ));
    }
    if cliente.nombres.trim().is_empty() {
        return Err(AppError::Validation(
            "El cliente necesita nombre(s).".to_string(),
        ));
    }
    if cliente.apellido_paterno.trim().is_empty() {
        return Err(AppError::Validation(
            "El cliente necesita apellido paterno.".to_string(),
        ));
    }
    if cliente.nombre.trim().is_empty() {
        return Err(AppError::Validation(
            "El cliente necesita nombre completo.".to_string(),
        ));
    }
    if !valid_tipo_cliente(&cliente.tipo_cliente) {
        return Err(AppError::Validation(
            "Tipo de cliente inválido. Usa: CONSUMIDOR, MEDIO_MAYOREO, MAYOREO, DISTRIBUIDOR.".to_string(),
        ));
    }
    if !cliente.limite_credito.is_finite() || !cliente.saldo_deudor.is_finite() {
        return Err(AppError::Validation(
            "Límite de crédito y saldo deben ser números válidos.".to_string(),
        ));
    }
    if cliente.limite_credito < 0.0 || cliente.saldo_deudor < 0.0 {
        return Err(AppError::Validation(
            "Límite de crédito y saldo no pueden ser negativos.".to_string(),
        ));
    }
    Ok(())
}

fn valid_tipo_cliente(tipo: &str) -> bool {
    matches!(
        tipo.trim(),
        "CONSUMIDOR" | "MEDIO_MAYOREO" | "MAYOREO" | "DISTRIBUIDOR"
    )
}

fn validate_cliente_datos_fiscales(input: &ClienteDatosFiscales) -> Result<(), AppError> {
    if input.cliente_id.trim().is_empty()
        || input.rfc.trim().is_empty()
        || input.razon_social.trim().is_empty()
        || input.regimen_fiscal.trim().is_empty()
        || input.codigo_postal.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Completa todos los datos fiscales del cliente.".to_string(),
        ));
    }

    validate_rfc_sat(&normalize_upper_trim(&input.rfc))?;
    validate_regimen_fiscal_sat(&input.regimen_fiscal.trim())?;
    validate_codigo_postal_sat(&input.codigo_postal.trim())?;

    Ok(())
}

pub(crate) fn current_session_user(state_sesion: &tauri::State<SesionActual>) -> AppResult<Usuario> {
    state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo leer la sesión actual.".to_string())?
        .clone()
        .ok_or_else(|| "No hay una sesión activa.".to_string())
}

fn is_superadmin(user: &Usuario) -> bool {
    user.role.eq_ignore_ascii_case("SUPERADMIN")
}

fn is_admin_or_superadmin_role(role: &str) -> bool {
    matches!(role.to_ascii_uppercase().as_str(), "ADMIN" | "SUPERADMIN")
}

fn ensure_admin_or_superadmin(user: &Usuario) -> AppResult<()> {
    if is_admin_or_superadmin_role(&user.role) {
        Ok(())
    } else {
        Err("No tienes permisos para realizar esta operación.".to_string())
    }
}

fn ensure_active_user_tx(tx: &Transaction<'_>, user_id: &str) -> AppResult<()> {
    authorization::require_active_user(tx, user_id)
        .map(|_| ())
        .map_err(to_command_error)
}

fn ensure_unique_catalog_name(
    conn: &Connection,
    table: &str,
    label: &str,
    current_id: Option<&str>,
    name: &str,
) -> Result<(), AppError> {
    let table = match table {
        "proveedores" => "proveedores",
        "marcas" => "marcas",
        "categorias" => "categorias",
        "unidades" => "unidades",
        _ => return Err(AppError::Validation("Catálogo inválido.".to_string())),
    };
    let normalized = name.trim();
    if normalized.is_empty() {
        return Err(AppError::Validation(format!("El {label} necesita nombre.")));
    }

    let count: i64 = if let Some(id) = current_id {
        conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM {table} WHERE eliminado = 0 AND nombre = ?1 COLLATE NOCASE AND id <> ?2"
            ),
            params![normalized, id],
            |row| row.get(0),
        )?
    } else {
        conn.query_row(
            &format!(
                "SELECT COUNT(*) FROM {table} WHERE eliminado = 0 AND nombre = ?1 COLLATE NOCASE"
            ),
            [normalized],
            |row| row.get(0),
        )?
    };

    if count > 0 {
        return Err(AppError::Validation(format!(
            "Ya existe un {label} activo con ese nombre."
        )));
    }
    Ok(())
}

fn ensure_catalog_value_exists(
    conn: &Connection,
    table: &str,
    label: &str,
    name: &str,
) -> Result<String, AppError> {
    let table = match table {
        "marcas" => "marcas",
        "categorias" => "categorias",
        "unidades" => "unidades",
        _ => return Err(AppError::Validation("Catálogo inválido.".to_string())),
    };
    let normalized = name.trim();
    if normalized.is_empty() {
        return Err(AppError::Validation(format!(
            "Selecciona una {label} válida de la lista."
        )));
    }

    let stored: Option<String> = conn
        .query_row(
            &format!("SELECT id FROM {table} WHERE eliminado = 0 AND nombre = ?1 COLLATE NOCASE LIMIT 1"),
            [normalized],
            |row| row.get(0),
        )
        .optional()?;

    stored
        .ok_or_else(|| AppError::Validation(format!("Selecciona una {label} válida de la lista.")))
}

fn ensure_superadmin(user: &Usuario) -> AppResult<()> {
    if is_superadmin(user) {
        Ok(())
    } else {
        Err("Esta operación requiere permisos de SUPERADMIN.".to_string())
    }
}

fn require_admin_or_superadmin(state_sesion: &tauri::State<SesionActual>) -> AppResult<Usuario> {
    let user = current_session_user(state_sesion)?;
    ensure_admin_or_superadmin(&user)?;
    Ok(user)
}

fn require_superadmin(state_sesion: &tauri::State<SesionActual>) -> AppResult<Usuario> {
    let user = current_session_user(state_sesion)?;
    ensure_superadmin(&user)?;
    Ok(user)
}

#[allow(dead_code)]
pub(crate) fn revalidate_active_session(conn: &Connection, state_sesion: &tauri::State<SesionActual>) -> AppResult<()> {
    let session_user = current_session_user(state_sesion)?;
    let active: bool = conn
        .query_row(
            "SELECT activo FROM usuarios WHERE id = ?1 AND eliminado = 0",
            [&session_user.id],
            |row| row.get(0),
        )
        .map_err(|e| to_command_error(AppError::from(e)))?;
    if !active {
        Err("Sesión inválida: usuario desactivado.".to_string())
    } else {
        Ok(())
    }
}

fn require_superadmin_or_initial_setup_user(
    conn: &Connection,
    session_user: Option<&Usuario>,
) -> AppResult<()> {
    if let Some(user) = session_user {
        return ensure_superadmin(user);
    }

    let user_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM usuarios WHERE eliminado = 0",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if user_count == 0 {
        Ok(())
    } else {
        Err("Esta operación requiere una sesión activa de SUPERADMIN.".to_string())
    }
}

fn scoped_sucursal_for_read(
    user: &Usuario,
    requested_sucursal_id: Option<String>,
) -> Option<String> {
    if is_superadmin(user) {
        requested_sucursal_id
    } else {
        Some(user.sucursal_id.clone())
    }
}

fn scoped_usuario_for_sales_read(
    user: &Usuario,
    requested_usuario_id: Option<String>,
) -> Option<String> {
    if is_admin_or_superadmin_role(&user.role) {
        requested_usuario_id
    } else {
        Some(user.id.clone())
    }
}

fn scoped_usuario_for_apartados_read(user: &Usuario) -> Option<String> {
    if is_admin_or_superadmin_role(&user.role) {
        None
    } else {
        Some(user.id.clone())
    }
}

fn ensure_can_read_sucursal(user: &Usuario, sucursal_id: &str) -> AppResult<()> {
    if is_superadmin(user) || user.sucursal_id == sucursal_id {
        Ok(())
    } else {
        Err("No tienes permisos para consultar información de otra sucursal.".to_string())
    }
}

fn ensure_can_read_venta(user: &Usuario, sucursal_id: &str, usuario_id: &str) -> AppResult<()> {
    if is_superadmin(user) {
        return Ok(());
    }
    if user.sucursal_id != sucursal_id {
        return Err("No tienes permisos para consultar información de otra sucursal.".to_string());
    }
    if is_admin_or_superadmin_role(&user.role) || user.id == usuario_id {
        Ok(())
    } else {
        Err("No tienes permisos para consultar ventas de otros usuarios.".to_string())
    }
}

fn ensure_can_read_apartado(user: &Usuario, sucursal_id: &str, usuario_id: &str) -> AppResult<()> {
    if is_superadmin(user) {
        return Ok(());
    }
    if user.sucursal_id != sucursal_id {
        return Err("No tienes permisos para consultar información de otra sucursal.".to_string());
    }
    if is_admin_or_superadmin_role(&user.role) || user.id == usuario_id {
        Ok(())
    } else {
        Err("No tienes permisos para consultar apartados de otros usuarios.".to_string())
    }
}

fn get_active_usuario_by_id(conn: &Connection, id: &str) -> AppResult<Usuario> {
    conn.query_row(
        "SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), COALESCE(email_verificado, 0) FROM usuarios WHERE id = ?1 AND eliminado = 0",
        [id],
        |row| {
            Ok(Usuario {
                id: row.get(0)?,
                email: row.get(1)?,
                nombre: row.get(2)?,
                role: row.get(3)?,
                sucursal_id: row.get(4)?,
                activo: row.get::<_, i64>(5)? == 1,
                email_verificado: row.get::<_, i64>(6)? == 1,
            })
        },
    )
    .optional()
    .map_err(AppError::from)
    .map_err(to_command_error)?
    .ok_or_else(|| "No se encontró el usuario indicado.".to_string())
}

fn count_active_superadmins(conn: &Connection) -> AppResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM usuarios WHERE role = 'SUPERADMIN' AND eliminado = 0 AND COALESCE(activo, 1) = 1",
        [],
        |row| row.get(0),
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

fn ensure_can_manage_usuario(
    conn: &Connection,
    actor: &Usuario,
    target: Option<&Usuario>,
    nuevo_usuario: Option<&Usuario>,
) -> AppResult<()> {
    if let Some(target_user) = target {
        if actor.id == target_user.id {
            return Err(
                "Operación inválida: No puedes eliminar ni modificar tu propia cuenta.".to_string(),
            );
        }
    }

    if let Some(new_user) = nuevo_usuario {
        if !is_superadmin(actor) {
            if new_user.role != "USUARIO" || new_user.sucursal_id != actor.sucursal_id {
                return Err("Operación inválida: Un administrador solo puede crear o modificar usuarios de rol USUARIO en su propia sucursal.".to_string());
            }
        }

        if let Some(target_user) = target {
            if target_user.role == "SUPERADMIN"
                && target_user.activo
                && (new_user.role != "SUPERADMIN" || !new_user.activo)
                && count_active_superadmins(conn)? <= 1
            {
                return Err(
                    "Operación inválida: El sistema no puede quedarse sin un Superadmin activo."
                        .to_string(),
                );
            }
        }
    } else if let Some(target_user) = target {
        if target_user.role == "SUPERADMIN"
            && target_user.activo
            && count_active_superadmins(conn)? <= 1
        {
            return Err(
                "Operación inválida: El sistema no puede quedarse sin un Superadmin activo."
                    .to_string(),
            );
        }
    }

    if !is_superadmin(actor) {
        if let Some(target_user) = target {
            if target_user.sucursal_id != actor.sucursal_id {
                return Err(
                    "Operación inválida: Solo puedes administrar usuarios de tu sucursal."
                        .to_string(),
                );
            }
            if target_user.role != "USUARIO" {
                return Err("Operación inválida: Un administrador solo puede modificar usuarios operativos.".to_string());
            }
        } else if nuevo_usuario.is_none() {
            return Err("Operación inválida: No se encontró el usuario indicado.".to_string());
        }
    }

    Ok(())
}

fn init_db(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = ON;
        ",
    )?;

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sucursales (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            direccion TEXT NOT NULL,
            telefono TEXT NOT NULL DEFAULT '',
            codigo_postal TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS empresa_config_fiscal (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            rfc TEXT NOT NULL DEFAULT '',
            razon_social TEXT NOT NULL DEFAULT '',
            regimen_fiscal TEXT NOT NULL DEFAULT '',
            registro_patronal TEXT NULL,
            actualizado_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS supabase_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            url TEXT NOT NULL DEFAULT '',
            anon_key TEXT NOT NULL DEFAULT '',
            is_connected INTEGER NOT NULL DEFAULT 0 CHECK(is_connected IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS sync_runtime_status (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            ultimo_intento_at TEXT NULL,
            ultimo_exito_at TEXT NULL,
            ultimo_error_at TEXT NULL,
            ultimo_error TEXT NULL
        );

        CREATE TABLE IF NOT EXISTS perifericos_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            impresora_tickets TEXT NOT NULL DEFAULT '',
            impresora_etiquetas TEXT NOT NULL DEFAULT '',
            etiqueta_modo TEXT NOT NULL DEFAULT 'TEXTO',
            etiqueta_ancho_mm INTEGER NOT NULL DEFAULT 50,
            etiqueta_alto_mm INTEGER NOT NULL DEFAULT 30,
            etiqueta_gap_mm INTEGER NOT NULL DEFAULT 2,
            ticket_paper_width INTEGER NOT NULL DEFAULT 42,
            ticket_density INTEGER NOT NULL DEFAULT 2,
            ticket_logo_width_dots INTEGER NOT NULL DEFAULT 384,
            mostrar_subtotal_iva INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS notificaciones (
            id TEXT PRIMARY KEY,
            categoria TEXT NOT NULL,
            severidad TEXT NOT NULL CHECK(severidad IN ('INFO', 'WARNING', 'CRITICAL')),
            titulo TEXT NOT NULL,
            mensaje TEXT NOT NULL,
            entidad_tipo TEXT NULL,
            entidad_id TEXT NULL,
            event_key TEXT NOT NULL UNIQUE,
            leida INTEGER NOT NULL DEFAULT 0 CHECK(leida IN (0, 1)),
            creada_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS usuarios (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            nombre TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('SUPERADMIN', 'ADMIN', 'USUARIO')),
            sucursal_id TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1)),
            email_verificado INTEGER NOT NULL DEFAULT 0 CHECK(email_verificado IN (0, 1)),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS proveedores (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            contacto_nombre TEXT NOT NULL DEFAULT '',
            telefono TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '',
            direccion TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS marcas (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE
        );

        CREATE TABLE IF NOT EXISTS categorias (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE
        );

        CREATE TABLE IF NOT EXISTS unidades (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE,
            clave_sat TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS productos (
            id TEXT PRIMARY KEY,
            codigo_barras TEXT UNIQUE,
            codigo_proveedor TEXT NOT NULL DEFAULT '',
            proveedor_id TEXT NOT NULL,
            clave_producto TEXT NOT NULL DEFAULT '',
            descripcion TEXT NOT NULL,
            precio_costo REAL NOT NULL DEFAULT 0,
            costo_promedio REAL NOT NULL DEFAULT 0,
            precio_venta REAL NOT NULL DEFAULT 0,
            sat_clave_prod_serv TEXT NOT NULL DEFAULT '',
            sat_clave_unidad TEXT NOT NULL DEFAULT '',
            mayoreo_apartir REAL NOT NULL DEFAULT 0,
            a_granel INTEGER NOT NULL DEFAULT 0 CHECK(a_granel IN (0, 1)),
            no_en_catalogo INTEGER NOT NULL DEFAULT 0 CHECK(no_en_catalogo IN (0, 1)),
            ventas_negativas INTEGER NOT NULL DEFAULT 0 CHECK(ventas_negativas IN (0, 1)),
            requiere_trazabilidad INTEGER NOT NULL DEFAULT 0 CHECK(requiere_trazabilidad IN (0, 1)),
            caducidad TEXT NULL,
            descripcion_catalogo TEXT NOT NULL DEFAULT '',
            precio_contratista REAL NOT NULL DEFAULT 0,
            precio_constructor REAL NOT NULL DEFAULT 0,
            precio_empresa REAL NOT NULL DEFAULT 0,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS inventario_sucursal (
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            stock REAL NOT NULL DEFAULT 0,
            stock_minimo REAL NOT NULL DEFAULT 5,
            costo_promedio REAL NOT NULL DEFAULT 0,
            precio_venta REAL NOT NULL DEFAULT 0,
            precio_contratista REAL NOT NULL DEFAULT 0,
            precio_constructor REAL NOT NULL DEFAULT 0,
            precio_empresa REAL NOT NULL DEFAULT 0,
            PRIMARY KEY (producto_id, sucursal_id),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS catalogo_dun (
            codigo TEXT NOT NULL PRIMARY KEY,
            dun14_inner TEXT NOT NULL DEFAULT '',
            dun14_master TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS promociones (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            tipo_descuento TEXT NOT NULL CHECK(tipo_descuento IN ('PORCENTAJE', 'MONTO_FIJO')),
            valor REAL NOT NULL,
            fecha_inicio TEXT NOT NULL,
            fecha_fin TEXT NOT NULL,
            activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1)),
            producto_id TEXT NULL,
            categoria_id TEXT NULL,
            marca TEXT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS promocion_sucursales (
            promocion_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (promocion_id, sucursal_id),
            FOREIGN KEY (promocion_id) REFERENCES promociones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS compras (
            id TEXT PRIMARY KEY,
            proveedor_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total REAL NOT NULL DEFAULT 0,
            condicion_pago TEXT NOT NULL DEFAULT 'CONTADO',
            fecha_vencimiento TEXT NULL,
            estado_pago TEXT NOT NULL DEFAULT 'PENDIENTE',
            proyecto_id TEXT NULL,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_compras (
            id TEXT PRIMARY KEY,
            compra_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_costo_pactado REAL NOT NULL DEFAULT 0,
            costo_promedio_resultante REAL NULL,
            FOREIGN KEY (compra_id) REFERENCES compras(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS pagos_compras (
            id TEXT PRIMARY KEY,
            compra_id TEXT NOT NULL,
            monto REAL NOT NULL,
            fecha TEXT NOT NULL,
            metodo_pago TEXT NOT NULL DEFAULT 'EFECTIVO',
            afecta_caja INTEGER NOT NULL DEFAULT 1,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (compra_id) REFERENCES compras(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS codigos_verificacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            tipo TEXT NOT NULL DEFAULT 'VERIFICACION',
            expira_en TEXT NOT NULL,
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS tokens_recuperacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            token TEXT NOT NULL UNIQUE,
            expira_en TEXT NOT NULL DEFAULT (datetime('now', '+15 minutes')),
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS ventas (
            id TEXT PRIMARY KEY,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total REAL NOT NULL DEFAULT 0,
            metodo_pago TEXT NOT NULL,
            efectivo_recibido REAL NULL,
            cambio_entregado REAL NULL,
            cliente_id TEXT NULL,
            cliente_rapido_nombre TEXT NULL,
            cliente_rapido_telefono TEXT NULL,
            cliente_rapido_domicilio TEXT NULL,
            requiere_factura INTEGER NOT NULL DEFAULT 0 CHECK(requiere_factura IN (0, 1)),
            usuario_autorizo_diverso_id TEXT NULL,
            motivo_autorizacion_diverso TEXT NULL,
            usuario_autorizo_cancelacion_id TEXT NULL,
            motivo_cancelacion TEXT NULL,
            fecha_cancelacion TEXT NULL,
            estado TEXT NOT NULL DEFAULT 'COMPLETADA' CHECK(estado IN ('COMPLETADA', 'CANCELADA')),
            fecha_vencimiento TEXT NULL,
            proyecto_id TEXT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_diverso_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_cancelacion_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_ventas (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            tipo_precio_vendido TEXT NOT NULL DEFAULT 'MOSTRADOR',
            precio_original REAL NOT NULL DEFAULT 0,
            descuento_aplicado REAL NOT NULL DEFAULT 0,
            producto_descripcion TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS devoluciones (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_solicito_id TEXT NOT NULL,
            usuario_autorizo_id TEXT NOT NULL,
            motivo TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total_devuelto REAL NOT NULL DEFAULT 0,
            metodo_pago_original TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'REGISTRADA' CHECK(estado IN ('REGISTRADA', 'ANULADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_solicito_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_devoluciones (
            id TEXT PRIMARY KEY,
            devolucion_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            reintegrar_stock INTEGER NOT NULL DEFAULT 1 CHECK(reintegrar_stock IN (0, 1)),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (detalle_venta_id) REFERENCES detalle_ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS garantias (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cliente_id TEXT NULL,
            usuario_registro_id TEXT NOT NULL,
            usuario_resolvio_id TEXT NULL,
            fecha_registro TEXT NOT NULL,
            fecha_resolucion TEXT NULL,
            motivo TEXT NOT NULL,
            diagnostico TEXT NULL,
            solucion TEXT NULL,
            estado TEXT NOT NULL DEFAULT 'ABIERTA' CHECK(estado IN ('ABIERTA', 'RESUELTA', 'RECHAZADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (detalle_venta_id) REFERENCES detalle_ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_registro_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_resolvio_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS bitacora_auditoria (
            id TEXT PRIMARY KEY,
            entidad_tipo TEXT NOT NULL,
            entidad_id TEXT NOT NULL,
            accion TEXT NOT NULL,
            descripcion TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            metadata_json TEXT NOT NULL DEFAULT '{}',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS producto_trazabilidad (
            id TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('SERIAL', 'LOTE')),
            identificador TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 1,
            estado TEXT NOT NULL DEFAULT 'DISPONIBLE' CHECK(estado IN ('DISPONIBLE', 'VENDIDO', 'DEVUELTO', 'GARANTIA', 'BAJA')),
            referencia_tipo TEXT NULL,
            referencia_id TEXT NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            observaciones TEXT NOT NULL DEFAULT '',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS apartados (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NULL,
            cliente_nombre_rapido TEXT NOT NULL DEFAULT '',
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            fecha_vencimiento TEXT NULL,
            total REAL NOT NULL DEFAULT 0,
            anticipo_total REAL NOT NULL DEFAULT 0,
            saldo_pendiente REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ABIERTO' CHECK(estado IN ('ABIERTO', 'LIQUIDADO', 'CANCELADO')),
            motivo_cancelacion TEXT NULL,
            fecha_cancelacion TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_apartados (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (apartado_id) REFERENCES apartados(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS apartados_pagos (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            monto REAL NOT NULL DEFAULT 0,
            metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO', 'TARJETA', 'TRANSFERENCIA')),
            caja_movimiento_id TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (apartado_id) REFERENCES apartados(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (caja_movimiento_id) REFERENCES caja_movimientos(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS clientes (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            nombres TEXT NOT NULL DEFAULT '',
            apellido_paterno TEXT NOT NULL DEFAULT '',
            apellido_materno TEXT NOT NULL DEFAULT '',
            telefono TEXT NOT NULL DEFAULT '',
            direccion TEXT NOT NULL DEFAULT '',
            limite_credito REAL NOT NULL DEFAULT 0,
            saldo_deudor REAL NOT NULL DEFAULT 0,
            tipo_cliente TEXT NOT NULL DEFAULT 'CONSUMIDOR',
            dias_credito INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS clientes_datos_fiscales (
            cliente_id TEXT PRIMARY KEY,
            rfc TEXT NOT NULL UNIQUE,
            razon_social TEXT NOT NULL,
            regimen_fiscal TEXT NOT NULL,
            codigo_postal TEXT NOT NULL,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS creditos_abonos (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            monto REAL NOT NULL DEFAULT 0,
            fecha TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS proyectos (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            nombre TEXT NOT NULL,
            descripcion TEXT NOT NULL DEFAULT '',
            ubicacion TEXT NOT NULL DEFAULT '',
            fecha_inicio TEXT NULL,
            fecha_fin_estimada TEXT NULL,
            presupuesto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ACTIVO' CHECK(estado IN ('ACTIVO', 'COMPLETADO', 'CANCELADO')),
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS presupuestos_obra (
            id TEXT PRIMARY KEY,
            proyecto_id TEXT NOT NULL,
            concepto TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'MATERIALES' CHECK(categoria IN ('MATERIALES', 'MANO_OBRA', 'EQUIPO', 'OTROS')),
            monto_presupuestado REAL NOT NULL DEFAULT 0,
            monto_real REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS cajas_sesiones (
            id TEXT PRIMARY KEY,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha_apertura TEXT NOT NULL,
            monto_inicial REAL NOT NULL DEFAULT 0,
            fecha_cierre TEXT NULL,
            monto_final_real REAL NULL,
            monto_esperado REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL CHECK(estado IN ('ABIERTA', 'CERRADA')),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS caja_movimientos (
            id TEXT PRIMARY KEY,
            sesion_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('INGRESO', 'EGRESO')),
            monto REAL NOT NULL DEFAULT 0,
            motivo TEXT NOT NULL DEFAULT '',
            afecta_efectivo INTEGER NOT NULL DEFAULT 1 CHECK(afecta_efectivo IN (0, 1)),
            FOREIGN KEY (sesion_id) REFERENCES cajas_sesiones(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS traspasos (
            id TEXT PRIMARY KEY,
            sucursal_origen_id TEXT NOT NULL,
            sucursal_destino_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'EN_TRANSITO' CHECK(estado IN ('EN_TRANSITO', 'RECIBIDO', 'RECHAZADO', 'CANCELADO')),
            usuario_recibio_id TEXT NULL,
            fecha_recepcion TEXT NULL,
            observaciones_recepcion TEXT NULL,
            FOREIGN KEY (sucursal_origen_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_destino_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_recibio_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_traspasos (
            id TEXT PRIMARY KEY,
            traspaso_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            FOREIGN KEY (traspaso_id) REFERENCES traspasos(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS requisiciones (
            id TEXT PRIMARY KEY,
            sucursal_id TEXT NOT NULL,
            sucursal_bodega_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'APROBADA', 'DESPACHADA', 'RECIBIDA', 'CANCELADA', 'DEVUELTA')),
            observaciones TEXT NOT NULL DEFAULT '',
            traspaso_id TEXT NULL,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_bodega_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (traspaso_id) REFERENCES traspasos(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS requisicion_detalles (
            id TEXT PRIMARY KEY,
            requisicion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad_solicitada REAL NOT NULL DEFAULT 0,
            cantidad_despachada REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (requisicion_id) REFERENCES requisiciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS mermas_ajustes (
            id TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            tipo_movimiento TEXT NOT NULL CHECK(tipo_movimiento IN ('MERMA', 'AJUSTE', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
            motivo TEXT NOT NULL,
            fecha TEXT NOT NULL,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS facturas_emitidas (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL UNIQUE,
            uuid TEXT NULL,
            rfc_receptor TEXT NOT NULL,
            monto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'TIMBRADA', 'CANCELADA')),
            fecha_emision TEXT NOT NULL,
            pdf_path TEXT NULL,
            xml_path TEXT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS movimientos_inventario (
            uuid TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('COMPRA', 'VENTA', 'CANCELACION_VENTA', 'TRASPASO_SALIDA', 'TRASPASO_ENTRADA', 'TRASPASO_RECHAZO', 'MERMA', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
            referencia_tipo TEXT NOT NULL,
            referencia_id TEXT NOT NULL,
            cantidad REAL NOT NULL,
            costo_unitario REAL NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_productos_descripcion ON productos(descripcion);
        CREATE INDEX IF NOT EXISTS idx_marcas_nombre ON marcas(nombre);
        CREATE INDEX IF NOT EXISTS idx_categorias_nombre ON categorias(nombre);
        CREATE INDEX IF NOT EXISTS idx_unidades_nombre ON unidades(nombre);
        CREATE INDEX IF NOT EXISTS idx_productos_codigo_barras ON productos(codigo_barras);
        CREATE INDEX IF NOT EXISTS idx_productos_clave_producto ON productos(clave_producto);
        CREATE INDEX IF NOT EXISTS idx_productos_codigo_proveedor ON productos(codigo_proveedor);
        CREATE INDEX IF NOT EXISTS idx_productos_descripcion_nocase ON productos(descripcion COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_productos_codigo_barras_nocase ON productos(codigo_barras COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_productos_codigo_proveedor_nocase ON productos(codigo_proveedor COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_productos_clave_producto_nocase ON productos(clave_producto COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_inventario_sucursal_id ON inventario_sucursal(sucursal_id);
        CREATE INDEX IF NOT EXISTS idx_promociones_producto ON promociones(producto_id);
        CREATE INDEX IF NOT EXISTS idx_promociones_categoria ON promociones(categoria_id);
        CREATE INDEX IF NOT EXISTS idx_promociones_vigencia ON promociones(activo, fecha_inicio, fecha_fin, eliminado);
        CREATE INDEX IF NOT EXISTS idx_promocion_sucursales_sucursal ON promocion_sucursales(sucursal_id);
        CREATE INDEX IF NOT EXISTS idx_compras_sucursal_fecha ON compras(sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_compras_compra ON detalle_compras(compra_id);
        CREATE INDEX IF NOT EXISTS idx_ventas_sucursal_fecha ON ventas(sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_ventas_cancelacion_usuario ON ventas(usuario_autorizo_cancelacion_id);
        CREATE INDEX IF NOT EXISTS idx_detalle_ventas_venta ON detalle_ventas(venta_id);
        CREATE INDEX IF NOT EXISTS idx_devoluciones_venta ON devoluciones(venta_id);
        CREATE INDEX IF NOT EXISTS idx_devoluciones_sucursal_fecha ON devoluciones(sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_devoluciones_devolucion ON detalle_devoluciones(devolucion_id);
        CREATE INDEX IF NOT EXISTS idx_detalle_devoluciones_venta_detalle ON detalle_devoluciones(venta_id, detalle_venta_id);
        CREATE INDEX IF NOT EXISTS idx_garantias_sucursal_estado ON garantias(sucursal_id, estado, fecha_registro);
        CREATE INDEX IF NOT EXISTS idx_garantias_venta ON garantias(venta_id);
        CREATE INDEX IF NOT EXISTS idx_bitacora_entidad ON bitacora_auditoria(entidad_tipo, entidad_id);
        CREATE INDEX IF NOT EXISTS idx_bitacora_sucursal_fecha ON bitacora_auditoria(sucursal_id, fecha);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_producto_trazabilidad_unico_activo ON producto_trazabilidad(producto_id, sucursal_id, tipo, identificador) WHERE eliminado = 0;
        CREATE INDEX IF NOT EXISTS idx_producto_trazabilidad_sucursal_estado ON producto_trazabilidad(sucursal_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_producto_trazabilidad_producto ON producto_trazabilidad(producto_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_apartados_sucursal_estado ON apartados(sucursal_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_apartados_apartado ON detalle_apartados(apartado_id);
        CREATE INDEX IF NOT EXISTS idx_apartados_pagos_apartado ON apartados_pagos(apartado_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes(nombre);
        CREATE INDEX IF NOT EXISTS idx_abonos_cliente_fecha ON creditos_abonos(cliente_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_cajas_sesiones_usuario_estado ON cajas_sesiones(usuario_id, sucursal_id, estado);
        CREATE INDEX IF NOT EXISTS idx_caja_movimientos_sesion ON caja_movimientos(sesion_id);
        CREATE INDEX IF NOT EXISTS idx_traspasos_fecha ON traspasos(fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_traspasos_traspaso ON detalle_traspasos(traspaso_id);
        CREATE INDEX IF NOT EXISTS idx_mermas_fecha ON mermas_ajustes(fecha);
        CREATE INDEX IF NOT EXISTS idx_mermas_sucursal ON mermas_ajustes(sucursal_id);
        CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_producto_sucursal ON movimientos_inventario(producto_id, sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_referencia ON movimientos_inventario(referencia_tipo, referencia_id);
        CREATE INDEX IF NOT EXISTS idx_clientes_datos_fiscales_rfc ON clientes_datos_fiscales(rfc);
        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_venta ON facturas_emitidas(venta_id);
        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_estado_fecha ON facturas_emitidas(estado, fecha_emision);
        CREATE INDEX IF NOT EXISTS idx_notificaciones_leida_fecha ON notificaciones(leida, creada_at);
        CREATE INDEX IF NOT EXISTS idx_notificaciones_categoria ON notificaciones(categoria);
        ",
    )?;

    migrate_user_role_schema(conn)?;
    migrate_usuarios_activo(conn)?;
    migrate_sucursales_add_codigo_postal(conn)?;
    migrate_productos_add_proveedor(conn)?;
    migrate_productos_add_sat_claves(conn)?;
    migrate_productos_add_trazabilidad(conn)?;
    migrate_ventas_add_estado_cliente(conn)?;
    migrate_ventas_add_pago_efectivo(conn)?;
    migrate_ventas_add_cancelacion_auditoria(conn)?;
    migrate_facturacion_cfdi40(conn)?;
    migrate_supabase_config(conn)?;
    migrate_sync_runtime_status(conn)?;
    migrate_perifericos_config(conn)?;
    migrate_notificaciones(conn)?;
    migrate_inventario_empresarial(conn)?;
    migrate_promociones(conn)?;
    migrate_legacy_business_fields(conn)?;
    migrate_modulos_alto_valor(conn)?;
    migrate_ferremateriales_phase1(conn)?;
    migrate_ferremateriales_phase2(conn)?;
    migrate_ferremateriales_phase3(conn)?;
    migrate_ferremateriales_phase4(conn)?;
    migrate_ferremateriales_phase5(conn)?;
    migrate_consolidacion_catalogo(conn)?;
    migrate_remove_catalogo_dun_fk(conn)?;
    migrate_remove_precio_1234(conn)?;
    migrate_configuracion_general(conn)?;
    migrate_add_sincronizacion_fields(conn)?;
    migrate_caja_movimientos_afecta_efectivo(conn)?;
    migrate_performance_indexes(conn)?;
    migrate_normalize_producto_catalog_columns(conn)?;
    migrate_promociones_to_ids(conn)?;
    migrate_drop_producto_text_columns(conn)?;
    migrate_clean_margen_mercado(conn)?;
    migrate_inventario_caducidad_fields(conn)?;
    migrate_drop_producto_fotos(conn)?;
    migrate_reset_factor_conversion(conn)?;
    migrate_normalize_legacy_packaging_units(conn)?;
    migrate_pagos_compras(conn)?;
    migrate_email_verificacion(conn)?;
    migrate_devolucion_motivo(conn)?;
    migrate_precios_mayoreo_inventario(conn)?;
    migrate_fix_uuid_fk_columns(conn)?;
    Ok(())
}

fn migrate_legacy_business_fields(conn: &Connection) -> Result<(), AppError> {
    for (column, definition) in [
        ("mayoreo_apartir", "REAL NOT NULL DEFAULT 0"),
        ("a_granel", "INTEGER NOT NULL DEFAULT 0"),
        ("no_en_catalogo", "INTEGER NOT NULL DEFAULT 0"),
        ("ventas_negativas", "INTEGER NOT NULL DEFAULT 0"),
        ("caducidad", "TEXT NULL"),
        ("descripcion_catalogo", "TEXT NOT NULL DEFAULT ''"),
    ] {
        add_column_if_missing(conn, "productos", column, definition)?;
    }
    for (column, definition) in [
        ("cliente_rapido_nombre", "TEXT NULL"),
        ("cliente_rapido_telefono", "TEXT NULL"),
        ("cliente_rapido_domicilio", "TEXT NULL"),
        ("requiere_factura", "INTEGER NOT NULL DEFAULT 0"),
        ("usuario_autorizo_diverso_id", "TEXT NULL"),
        ("motivo_autorizacion_diverso", "TEXT NULL"),
    ] {
        add_column_if_missing(conn, "ventas", column, definition)?;
    }
    for (column, definition) in [
        ("tipo_precio_vendido", "TEXT NOT NULL DEFAULT 'MOSTRADOR'"),
        ("precio_original", "REAL NOT NULL DEFAULT 0"),
        ("descuento_aplicado", "REAL NOT NULL DEFAULT 0"),
        ("producto_descripcion", "TEXT NOT NULL DEFAULT ''"),
    ] {
        add_column_if_missing(conn, "detalle_ventas", column, definition)?;
    }
    Ok(())
}

fn migrate_promociones(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS promociones (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            tipo_descuento TEXT NOT NULL CHECK(tipo_descuento IN ('PORCENTAJE', 'MONTO_FIJO')),
            valor REAL NOT NULL,
            fecha_inicio TEXT NOT NULL,
            fecha_fin TEXT NOT NULL,
            activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1)),
            producto_id TEXT NULL,
            categoria_id TEXT NULL,
            marca TEXT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS promocion_sucursales (
            promocion_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (promocion_id, sucursal_id),
            FOREIGN KEY (promocion_id) REFERENCES promociones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_promociones_producto ON promociones(producto_id);
        CREATE INDEX IF NOT EXISTS idx_promociones_categoria ON promociones(categoria_id);
        CREATE INDEX IF NOT EXISTS idx_promociones_vigencia ON promociones(activo, fecha_inicio, fecha_fin, eliminado);
        CREATE INDEX IF NOT EXISTS idx_promocion_sucursales_sucursal ON promocion_sucursales(sucursal_id);
        ",
    )?;
    if !table_has_column(conn, "promocion_sucursales", "eliminado")? {
        conn.execute(
            "ALTER TABLE promocion_sucursales ADD COLUMN eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))",
            [],
        )?;
    }
    if !table_has_column(conn, "promociones", "marca")? {
        conn.execute("ALTER TABLE promociones ADD COLUMN marca TEXT NULL", [])?;
    }
    if !table_has_column(conn, "promociones", "sincronizado")? {
        conn.execute_batch(
            "ALTER TABLE promociones ADD COLUMN sincronizado INTEGER NOT NULL DEFAULT 0;
             UPDATE promociones SET sincronizado = 0 WHERE sincronizado IS NULL;"
        )?;
    }
    Ok(())
}

fn migrate_modulos_alto_valor(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS devoluciones (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_solicito_id TEXT NOT NULL,
            usuario_autorizo_id TEXT NOT NULL,
            motivo TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total_devuelto REAL NOT NULL DEFAULT 0,
            metodo_pago_original TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'REGISTRADA' CHECK(estado IN ('REGISTRADA', 'ANULADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS apartados (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NULL,
            cliente_nombre_rapido TEXT NOT NULL DEFAULT '',
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            fecha_vencimiento TEXT NULL,
            total REAL NOT NULL DEFAULT 0,
            anticipo_total REAL NOT NULL DEFAULT 0,
            saldo_pendiente REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ABIERTO' CHECK(estado IN ('ABIERTO', 'LIQUIDADO', 'CANCELADO')),
            motivo_cancelacion TEXT NULL,
            fecha_cancelacion TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS detalle_apartados (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS apartados_pagos (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            monto REAL NOT NULL DEFAULT 0,
            metodo_pago TEXT NOT NULL DEFAULT 'EFECTIVO',
            caja_movimiento_id TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS ordenes_compra_sugeridas (
            id TEXT PRIMARY KEY,
            sucursal_id TEXT NOT NULL,
            proveedor_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'CONFIRMADA' CHECK(estado IN ('SUGERIDA', 'CONFIRMADA', 'RECIBIDA', 'CANCELADA')),
            observaciones TEXT NOT NULL DEFAULT '',
            total_estimado REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_ordenes_compra_sugeridas (
            id TEXT PRIMARY KEY,
            orden_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad_sugerida REAL NOT NULL DEFAULT 0,
            cantidad_confirmada REAL NOT NULL DEFAULT 0,
            precio_costo_sugerido REAL NOT NULL DEFAULT 0,
            costo_promedio_sugerido REAL NOT NULL DEFAULT 0,
            ventas_30_dias REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (orden_id) REFERENCES ordenes_compra_sugeridas(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS detalle_devoluciones (
            id TEXT PRIMARY KEY,
            devolucion_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            reintegrar_stock INTEGER NOT NULL DEFAULT 1 CHECK(reintegrar_stock IN (0, 1)),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS garantias (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cliente_id TEXT NULL,
            usuario_registro_id TEXT NOT NULL,
            usuario_resolvio_id TEXT NULL,
            fecha_registro TEXT NOT NULL,
            fecha_resolucion TEXT NULL,
            motivo TEXT NOT NULL,
            diagnostico TEXT NULL,
            solucion TEXT NULL,
            estado TEXT NOT NULL DEFAULT 'ABIERTA' CHECK(estado IN ('ABIERTA', 'RESUELTA', 'RECHAZADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS bitacora_auditoria (
            id TEXT PRIMARY KEY,
            entidad_tipo TEXT NOT NULL,
            entidad_id TEXT NOT NULL,
            accion TEXT NOT NULL,
            descripcion TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            metadata_json TEXT NOT NULL DEFAULT '{}',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE TABLE IF NOT EXISTS producto_trazabilidad (
            id TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('SERIAL', 'LOTE')),
            identificador TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 1,
            estado TEXT NOT NULL DEFAULT 'DISPONIBLE' CHECK(estado IN ('DISPONIBLE', 'VENDIDO', 'DEVUELTO', 'GARANTIA', 'BAJA')),
            referencia_tipo TEXT NULL,
            referencia_id TEXT NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            observaciones TEXT NOT NULL DEFAULT '',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1))
        );

        CREATE INDEX IF NOT EXISTS idx_devoluciones_venta ON devoluciones(venta_id);
        CREATE INDEX IF NOT EXISTS idx_devoluciones_sucursal_fecha ON devoluciones(sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_devoluciones_devolucion ON detalle_devoluciones(devolucion_id);
        CREATE INDEX IF NOT EXISTS idx_detalle_devoluciones_venta_detalle ON detalle_devoluciones(venta_id, detalle_venta_id);
        CREATE INDEX IF NOT EXISTS idx_garantias_sucursal_estado ON garantias(sucursal_id, estado, fecha_registro);
        CREATE INDEX IF NOT EXISTS idx_garantias_venta ON garantias(venta_id);
        CREATE INDEX IF NOT EXISTS idx_bitacora_entidad ON bitacora_auditoria(entidad_tipo, entidad_id);
        CREATE INDEX IF NOT EXISTS idx_bitacora_sucursal_fecha ON bitacora_auditoria(sucursal_id, fecha);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_producto_trazabilidad_unico_activo ON producto_trazabilidad(producto_id, sucursal_id, tipo, identificador) WHERE eliminado = 0;
        CREATE INDEX IF NOT EXISTS idx_producto_trazabilidad_sucursal_estado ON producto_trazabilidad(sucursal_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_producto_trazabilidad_producto ON producto_trazabilidad(producto_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_apartados_sucursal_estado ON apartados(sucursal_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_apartados_apartado ON detalle_apartados(apartado_id);
        CREATE INDEX IF NOT EXISTS idx_apartados_pagos_apartado ON apartados_pagos(apartado_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_ordenes_compra_sugeridas_sucursal_estado ON ordenes_compra_sugeridas(sucursal_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_ordenes_compra_sugeridas_proveedor ON ordenes_compra_sugeridas(proveedor_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_ordenes_compra_sugeridas_orden ON detalle_ordenes_compra_sugeridas(orden_id);
        ",
    )?;
    Ok(())
}

fn migrate_inventario_empresarial(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "productos", "costo_promedio")? {
        conn.execute(
            "ALTER TABLE productos ADD COLUMN costo_promedio REAL NOT NULL DEFAULT 0",
            [],
        )?;
        conn.execute(
            "UPDATE productos SET costo_promedio = precio_costo WHERE costo_promedio = 0 AND precio_costo > 0",
            [],
        )?;
    }
    if !table_has_column(conn, "inventario_sucursal", "costo_promedio")? {
        conn.execute(
            "ALTER TABLE inventario_sucursal ADD COLUMN costo_promedio REAL NOT NULL DEFAULT 0",
            [],
        )?;
        conn.execute(
            "
            UPDATE inventario_sucursal
            SET costo_promedio = COALESCE((SELECT NULLIF(p.costo_promedio, 0) FROM productos p WHERE p.id = producto_id),
                                          (SELECT p.precio_costo FROM productos p WHERE p.id = producto_id),
                                          0)
            WHERE costo_promedio = 0
            ",
            [],
        )?;
    }
    if !table_has_column(conn, "inventario_sucursal", "precio_venta")? {
        conn.execute(
            "ALTER TABLE inventario_sucursal ADD COLUMN precio_venta REAL NOT NULL DEFAULT 0",
            [],
        )?;
        conn.execute(
            "
            UPDATE inventario_sucursal
            SET precio_venta = COALESCE((SELECT p.precio_venta FROM productos p WHERE p.id = producto_id), 0)
            WHERE precio_venta = 0
            ",
            [],
        )?;
    }
    if !table_has_column(conn, "detalle_compras", "costo_promedio_resultante")? {
        conn.execute(
            "ALTER TABLE detalle_compras ADD COLUMN costo_promedio_resultante REAL NULL",
            [],
        )?;
    }
    if !table_has_column(conn, "detalle_ventas", "costo_unitario_pactado")? {
        conn.execute(
            "ALTER TABLE detalle_ventas ADD COLUMN costo_unitario_pactado REAL NOT NULL DEFAULT 0",
            [],
        )?;
        conn.execute(
            "
            UPDATE detalle_ventas
            SET costo_unitario_pactado = COALESCE((SELECT NULLIF(p.costo_promedio, 0) FROM productos p WHERE p.id = detalle_ventas.producto_id),
                                                  (SELECT p.precio_costo FROM productos p WHERE p.id = detalle_ventas.producto_id),
                                                  0)
            WHERE costo_unitario_pactado = 0
            ",
            [],
        )?;
    }
    for (column, definition) in [
        ("estado", "TEXT NOT NULL DEFAULT 'RECIBIDO'"),
        ("usuario_recibio_id", "TEXT NULL"),
        ("fecha_recepcion", "TEXT NULL"),
        ("observaciones_recepcion", "TEXT NULL"),
    ] {
        if !table_has_column(conn, "traspasos", column)? {
            conn.execute(
                &format!("ALTER TABLE traspasos ADD COLUMN {column} {definition}"),
                [],
            )?;
        }
    }
    conn.execute(
        "
        UPDATE traspasos
        SET estado = 'RECIBIDO',
            fecha_recepcion = COALESCE(fecha_recepcion, fecha)
        WHERE estado IS NULL OR estado = ''
        ",
        [],
    )?;
    let mermas_schema: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'mermas_ajustes'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if mermas_schema
        .as_deref()
        .is_some_and(|sql| sql.contains("CHECK(tipo_movimiento IN ('MERMA', 'AJUSTE'))"))
    {
        conn.execute_batch(
            "
            ALTER TABLE mermas_ajustes RENAME TO mermas_ajustes_old;
            CREATE TABLE mermas_ajustes (
                id TEXT PRIMARY KEY,
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                usuario_id TEXT NOT NULL,
                cantidad REAL NOT NULL DEFAULT 0,
                tipo_movimiento TEXT NOT NULL CHECK(tipo_movimiento IN ('MERMA', 'AJUSTE', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
                motivo TEXT NOT NULL,
                fecha TEXT NOT NULL,
                FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
                FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
                FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
            );
            INSERT INTO mermas_ajustes (id, producto_id, sucursal_id, usuario_id, cantidad, tipo_movimiento, motivo, fecha)
            SELECT id, producto_id, sucursal_id, usuario_id, cantidad, tipo_movimiento, motivo, fecha
            FROM mermas_ajustes_old;
            DROP TABLE mermas_ajustes_old;
            CREATE INDEX IF NOT EXISTS idx_mermas_fecha ON mermas_ajustes(fecha);
            CREATE INDEX IF NOT EXISTS idx_mermas_sucursal ON mermas_ajustes(sucursal_id);
            ",
        )?;
    }
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS movimientos_inventario (
            uuid TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('COMPRA', 'VENTA', 'CANCELACION_VENTA', 'TRASPASO_SALIDA', 'TRASPASO_ENTRADA', 'TRASPASO_RECHAZO', 'MERMA', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
            referencia_tipo TEXT NOT NULL,
            referencia_id TEXT NOT NULL,
            cantidad REAL NOT NULL,
            costo_unitario REAL NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_producto_sucursal ON movimientos_inventario(producto_id, sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_referencia ON movimientos_inventario(referencia_tipo, referencia_id);
        ",
    )?;
    Ok(())
}

fn migrate_notificaciones(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS notificaciones (
            id TEXT PRIMARY KEY,
            categoria TEXT NOT NULL,
            severidad TEXT NOT NULL CHECK(severidad IN ('INFO', 'WARNING', 'CRITICAL')),
            titulo TEXT NOT NULL,
            mensaje TEXT NOT NULL,
            entidad_tipo TEXT NULL,
            entidad_id TEXT NULL,
            event_key TEXT NOT NULL UNIQUE,
            leida INTEGER NOT NULL DEFAULT 0 CHECK(leida IN (0, 1)),
            creada_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_notificaciones_leida_fecha ON notificaciones(leida, creada_at);
        CREATE INDEX IF NOT EXISTS idx_notificaciones_categoria ON notificaciones(categoria);
        ",
    )?;
    Ok(())
}

fn migrate_caja_movimientos_afecta_efectivo(conn: &Connection) -> Result<(), AppError> {
    add_column_if_missing(
        conn,
        "caja_movimientos",
        "afecta_efectivo",
        "INTEGER NOT NULL DEFAULT 1 CHECK(afecta_efectivo IN (0, 1))",
    )?;
    conn.execute(
        "
        UPDATE caja_movimientos
        SET afecta_efectivo = 0,
            sincronizado = CASE WHEN COALESCE(sincronizado, 0) = 1 THEN 0 ELSE sincronizado END,
            updated_at = datetime('now')
        WHERE motivo LIKE 'DEVOLUCIÓN EN VENTA #%'
          AND afecta_efectivo <> 0
        ",
        [],
    )?;
    Ok(())
}

fn migrate_add_sincronizacion_fields(conn: &Connection) -> Result<(), AppError> {
    for table in SYNC_TABLES {
        if !table_exists(conn, table)? {
            continue;
        }
        if !table_has_column(conn, table, "sincronizado")? {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN sincronizado INTEGER NOT NULL DEFAULT 0"),
                [],
            )?;
        }

        if !table_has_column(conn, table, "updated_at")? {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN updated_at TEXT NOT NULL DEFAULT (datetime('now'))"),
                [],
            )?;
        }
    }

    for table in SOFT_DELETE_TABLES {
        if !table_exists(conn, table)? {
            continue;
        }
        if !table_has_column(conn, table, "eliminado")? {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN eliminado INTEGER NOT NULL DEFAULT 0"),
                [],
            )?;
        }
        conn.execute(
            &format!("CREATE INDEX IF NOT EXISTS idx_{table}_eliminado ON {table}(eliminado)"),
            [],
        )?;
    }

    for table in UUID_SYNC_TABLES {
        if !table_exists(conn, table)? {
            continue;
        }
        if !table_has_column(conn, table, "sync_uuid")? {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN sync_uuid TEXT NULL"),
                [],
            )?;
            conn.execute(
                &format!("CREATE UNIQUE INDEX IF NOT EXISTS idx_{table}_sync_uuid ON {table}(sync_uuid) WHERE sync_uuid IS NOT NULL"),
                [],
            )?;
        }
    }
    ensure_sync_uuids(conn)?;

    for table in SYNC_TABLES {
        if !table_exists(conn, table)? {
            continue;
        }
        conn.execute(
            &format!("CREATE INDEX IF NOT EXISTS idx_{table}_sync_pending ON {table}(sincronizado, updated_at)"),
            [],
        )?;
    }

    repair_duplicate_open_sessions(conn)?;
    conn.execute(
        "
        CREATE UNIQUE INDEX IF NOT EXISTS idx_cajas_sesiones_abierta_unica
        ON cajas_sesiones(usuario_id, sucursal_id)
        WHERE estado = 'ABIERTA'
        ",
        [],
    )?;

    create_sync_dirty_triggers(conn)?;

    Ok(())
}

fn sync_dirty_predicate(table: &str) -> Option<&'static str> {
    match table {
        "inventario_sucursal" => {
            Some("producto_id = NEW.producto_id AND sucursal_id = NEW.sucursal_id")
        }
        "promocion_sucursales" => {
            Some("promocion_id = NEW.promocion_id AND sucursal_id = NEW.sucursal_id")
        }
        "clientes_datos_fiscales" => Some("cliente_id = NEW.cliente_id"),
        "empresa_config_fiscal" => Some("id = NEW.id"),
        "configuracion_general" => Some("sucursal_id = NEW.sucursal_id"),
        "movimientos_inventario" => Some("uuid = NEW.uuid"),
        "catalogo_dun" => Some("codigo = NEW.codigo"),
        _ => Some("id = NEW.id"),
    }
}

fn create_sync_dirty_triggers(conn: &Connection) -> Result<(), AppError> {
    for table in SYNC_TABLES {
        let Some(predicate) = sync_dirty_predicate(table) else {
            continue;
        };
        conn.execute_batch(&format!(
            "
            DROP TRIGGER IF EXISTS trg_{table}_mark_dirty;
            CREATE TRIGGER trg_{table}_mark_dirty
            AFTER UPDATE ON {table}
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE {table}
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE {predicate};
            END;
            "
        ))?;
    }

    Ok(())
}

fn migrate_performance_indexes(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_ventas_estado_fecha ON ventas(estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_ventas_estado_sucursal_fecha ON ventas(estado, sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_ventas_estado_metodo_fecha ON ventas(estado, metodo_pago, fecha);
        CREATE INDEX IF NOT EXISTS idx_ventas_estado_usuario_fecha ON ventas(estado, usuario_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_detalle_ventas_producto_venta ON detalle_ventas(producto_id, venta_id);

        CREATE INDEX IF NOT EXISTS idx_inventario_bajo_stock_scope
            ON inventario_sucursal(sucursal_id, eliminado, stock_minimo, stock);
        CREATE INDEX IF NOT EXISTS idx_inventario_producto_sucursal_eliminado
            ON inventario_sucursal(producto_id, sucursal_id, eliminado);

        CREATE INDEX IF NOT EXISTS idx_traspasos_estado_fecha ON traspasos(estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_traspasos_origen_estado_fecha ON traspasos(sucursal_origen_id, estado, fecha);
        CREATE INDEX IF NOT EXISTS idx_traspasos_destino_estado_fecha ON traspasos(sucursal_destino_id, estado, fecha);

        CREATE INDEX IF NOT EXISTS idx_mermas_sucursal_fecha ON mermas_ajustes(sucursal_id, fecha);
        CREATE INDEX IF NOT EXISTS idx_mermas_producto_fecha ON mermas_ajustes(producto_id, fecha);

        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_fecha ON facturas_emitidas(fecha_emision);
        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_venta_fecha ON facturas_emitidas(venta_id, fecha_emision);

        CREATE INDEX IF NOT EXISTS idx_caja_movimientos_sesion_tipo_updated_at ON caja_movimientos(sesion_id, tipo, updated_at);
        CREATE INDEX IF NOT EXISTS idx_compras_fecha ON compras(fecha);
        CREATE INDEX IF NOT EXISTS idx_cotizaciones_sucursal ON cotizaciones(sucursal_id);
        CREATE INDEX IF NOT EXISTS idx_cotizaciones_estado_sucursal ON cotizaciones(estado, sucursal_id);
        ",
    )?;
    Ok(())
}

fn migrate_ferremateriales_phase1(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "clientes", "nombres")? {
        conn.execute("ALTER TABLE clientes ADD COLUMN nombres TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "clientes", "apellido_paterno")? {
        conn.execute("ALTER TABLE clientes ADD COLUMN apellido_paterno TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "clientes", "apellido_materno")? {
        conn.execute("ALTER TABLE clientes ADD COLUMN apellido_materno TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "clientes", "tipo_cliente")? {
        conn.execute("ALTER TABLE clientes ADD COLUMN tipo_cliente TEXT NOT NULL DEFAULT 'CONSUMIDOR'", [])?;
    }
    if !table_has_column(conn, "clientes", "dias_credito")? {
        conn.execute("ALTER TABLE clientes ADD COLUMN dias_credito INTEGER NOT NULL DEFAULT 0", [])?;
    }

    if !table_has_column(conn, "inventario_sucursal", "precio_contratista")? {
        conn.execute("ALTER TABLE inventario_sucursal ADD COLUMN precio_contratista REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "inventario_sucursal", "precio_constructor")? {
        conn.execute("ALTER TABLE inventario_sucursal ADD COLUMN precio_constructor REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "inventario_sucursal", "precio_empresa")? {
        conn.execute("ALTER TABLE inventario_sucursal ADD COLUMN precio_empresa REAL NOT NULL DEFAULT 0", [])?;
    }

    if !table_has_column(conn, "productos", "precio_contratista")? {
        conn.execute("ALTER TABLE productos ADD COLUMN precio_contratista REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "productos", "precio_constructor")? {
        conn.execute("ALTER TABLE productos ADD COLUMN precio_constructor REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "productos", "precio_empresa")? {
        conn.execute("ALTER TABLE productos ADD COLUMN precio_empresa REAL NOT NULL DEFAULT 0", [])?;
    }

    if !table_has_column(conn, "ventas", "fecha_vencimiento")? {
        conn.execute("ALTER TABLE ventas ADD COLUMN fecha_vencimiento TEXT NULL", [])?;
    }

    if !table_has_column(conn, "compras", "condicion_pago")? {
        conn.execute("ALTER TABLE compras ADD COLUMN condicion_pago TEXT NOT NULL DEFAULT 'CONTADO'", [])?;
    }
    if !table_has_column(conn, "compras", "fecha_vencimiento")? {
        conn.execute("ALTER TABLE compras ADD COLUMN fecha_vencimiento TEXT NULL", [])?;
    }
    if !table_has_column(conn, "compras", "estado_pago")? {
        conn.execute("ALTER TABLE compras ADD COLUMN estado_pago TEXT NOT NULL DEFAULT 'PENDIENTE'", [])?;
    }
    if !table_has_column(conn, "compras", "eliminado")? {
        conn.execute("ALTER TABLE compras ADD COLUMN eliminado INTEGER NOT NULL DEFAULT 0", [])?;
    }

    Ok(())
}

fn migrate_ferremateriales_phase2(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS proyectos (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            nombre TEXT NOT NULL,
            descripcion TEXT NOT NULL DEFAULT '',
            ubicacion TEXT NOT NULL DEFAULT '',
            fecha_inicio TEXT NULL,
            fecha_fin_estimada TEXT NULL,
            presupuesto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ACTIVO' CHECK(estado IN ('ACTIVO', 'COMPLETADO', 'CANCELADO')),
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE TABLE IF NOT EXISTS presupuestos_obra (
            id TEXT PRIMARY KEY,
            proyecto_id TEXT NOT NULL,
            concepto TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'MATERIALES' CHECK(categoria IN ('MATERIALES', 'MANO_OBRA', 'EQUIPO', 'OTROS')),
            monto_presupuestado REAL NOT NULL DEFAULT 0,
            monto_real REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON UPDATE CASCADE ON DELETE CASCADE
        );
        ",
    )?;

    if !table_has_column(conn, "ventas", "proyecto_id")? {
        conn.execute("ALTER TABLE ventas ADD COLUMN proyecto_id TEXT NULL REFERENCES proyectos(id) ON UPDATE CASCADE ON DELETE SET NULL", [])?;
    }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_ventas_proyecto_id ON ventas(proyecto_id)", [])?;
    if !table_has_column(conn, "compras", "proyecto_id")? {
        conn.execute("ALTER TABLE compras ADD COLUMN proyecto_id TEXT NULL REFERENCES proyectos(id) ON UPDATE CASCADE ON DELETE SET NULL", [])?;
    }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_compras_proyecto_id ON compras(proyecto_id)", [])?;

    Ok(())
}

fn migrate_ferremateriales_phase3(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS requisiciones (
            id TEXT PRIMARY KEY,
            sucursal_id TEXT NOT NULL,
            sucursal_bodega_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'APROBADA', 'DESPACHADA', 'RECIBIDA', 'CANCELADA', 'DEVUELTA')),
            observaciones TEXT NOT NULL DEFAULT '',
            traspaso_id TEXT NULL,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_bodega_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (traspaso_id) REFERENCES traspasos(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS requisicion_detalles (
            id TEXT PRIMARY KEY,
            requisicion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad_solicitada REAL NOT NULL DEFAULT 0,
            cantidad_despachada REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (requisicion_id) REFERENCES requisiciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );
        ",
    )?;

    if !table_has_column(conn, "traspasos", "requisicion_id")? {
        conn.execute("ALTER TABLE traspasos ADD COLUMN requisicion_id TEXT NULL", [])?;
    }

    conn.execute("CREATE INDEX IF NOT EXISTS idx_requisiciones_sucursal_id ON requisiciones(sucursal_id)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_requisiciones_estado ON requisiciones(estado)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_requisicion_detalles_req ON requisicion_detalles(requisicion_id)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_traspasos_requisicion_id ON traspasos(requisicion_id)", [])?;

    Ok(())
}

fn migrate_ferremateriales_phase4(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS cotizaciones (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            vigencia_dias INTEGER NOT NULL DEFAULT 15,
            fecha_vencimiento TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'BORRADOR' CHECK(estado IN ('BORRADOR', 'ENVIADA', 'ACEPTADA', 'VENCIDA', 'CANCELADA')),
            observaciones TEXT NOT NULL DEFAULT '',
            venta_id TEXT NULL,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS cotizacion_detalles (
            id TEXT PRIMARY KEY,
            cotizacion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_unitario REAL NOT NULL DEFAULT 0,
            tipo_precio TEXT NOT NULL DEFAULT 'MOSTRADOR',
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (cotizacion_id) REFERENCES cotizaciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );
        ",
    )?;

    if !table_has_column(conn, "ventas", "cotizacion_id")? {
        conn.execute("ALTER TABLE ventas ADD COLUMN cotizacion_id TEXT NULL", [])?;
    }

    conn.execute("CREATE INDEX IF NOT EXISTS idx_cotizaciones_cliente_id ON cotizaciones(cliente_id)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_cotizaciones_estado ON cotizaciones(estado)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_cotizacion_detalles_cot ON cotizacion_detalles(cotizacion_id)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_ventas_cotizacion_id ON ventas(cotizacion_id)", [])?;

    if !table_has_column(conn, "cotizaciones", "folio")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN folio TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "subtotal")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN subtotal REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "total")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN total REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "origen")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN origen TEXT NOT NULL DEFAULT 'MODULO'", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "motivo_cancelacion")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN motivo_cancelacion TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "nombre_referencia")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN nombre_referencia TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "telefono_referencia")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN telefono_referencia TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "fecha_aceptacion")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN fecha_aceptacion TEXT NULL", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "fecha_cancelacion")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN fecha_cancelacion TEXT NULL", [])?;
    }
    if !table_has_column(conn, "cotizaciones", "usuario_cancelo")? {
        conn.execute("ALTER TABLE cotizaciones ADD COLUMN usuario_cancelo TEXT NULL", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "producto_codigo")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN producto_codigo TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "producto_descripcion")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN producto_descripcion TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "producto_marca")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN producto_marca TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "producto_unidad")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN producto_unidad TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "precio_original")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN precio_original REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "descuento_unitario")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN descuento_unitario REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "descuento_total")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN descuento_total REAL NOT NULL DEFAULT 0", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "promocion_id")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN promocion_id TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "promocion_nombre")? {
        conn.execute("ALTER TABLE cotizacion_detalles ADD COLUMN promocion_nombre TEXT NOT NULL DEFAULT ''", [])?;
    }

    Ok(())
}

fn migrate_ferremateriales_phase5(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "productos", "unidad_compra")? {
        conn.execute("ALTER TABLE productos ADD COLUMN unidad_compra TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "productos", "unidad_venta")? {
        conn.execute("ALTER TABLE productos ADD COLUMN unidad_venta TEXT NOT NULL DEFAULT ''", [])?;
    }
    if !table_has_column(conn, "productos", "factor_conversion")? {
        conn.execute("ALTER TABLE productos ADD COLUMN factor_conversion REAL NOT NULL DEFAULT 1.0", [])?;
    }
    if !table_has_column(conn, "detalle_ventas", "unidad_venta")? {
        conn.execute("ALTER TABLE detalle_ventas ADD COLUMN unidad_venta TEXT NOT NULL DEFAULT ''", [])?;
    }
    Ok(())
}

fn migrate_consolidacion_catalogo(conn: &Connection) -> Result<(), AppError> {
    for (col, def) in [
        ("margen_mercado", "TEXT NOT NULL DEFAULT ''"),
        ("caja_inner", "REAL NOT NULL DEFAULT 0"),
        ("caja_master", "REAL NOT NULL DEFAULT 0"),
        ("precio_base", "REAL NOT NULL DEFAULT 0"),
        ("precio_minimo_venta", "REAL NOT NULL DEFAULT 0"),
        ("es_alta_rotacion", "INTEGER NOT NULL DEFAULT 0"),
        ("precio_distribuidor_con_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_mayoreo_con_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_publico_con_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_medio_mayoreo_con_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_distribuidor_sin_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_mayoreo_sin_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_publico_sin_iva", "REAL NOT NULL DEFAULT 0"),
        ("precio_medio_mayoreo_sin_iva", "REAL NOT NULL DEFAULT 0"),
        ("familia_codigo", "TEXT NOT NULL DEFAULT ''"),
        ("familia_descripcion", "TEXT NOT NULL DEFAULT ''"),
        ("peso_kg", "REAL NOT NULL DEFAULT 0"),
        ("volumen_cm3", "REAL NOT NULL DEFAULT 0"),
    ] {
        if !table_has_column(conn, "productos", col)? {
            conn.execute(&format!("ALTER TABLE productos ADD COLUMN {col} {def}"), [])?;
        }
    }
    Ok(())
}

fn migrate_remove_precio_1234(conn: &Connection) -> Result<(), AppError> {
    if table_has_column(conn, "productos", "precio_1")? {
        conn.execute_batch("ALTER TABLE productos DROP COLUMN precio_1;")?;
    }
    if table_has_column(conn, "productos", "precio_2")? {
        conn.execute_batch("ALTER TABLE productos DROP COLUMN precio_2;")?;
    }
    if table_has_column(conn, "productos", "precio_3")? {
        conn.execute_batch("ALTER TABLE productos DROP COLUMN precio_3;")?;
    }
    if table_has_column(conn, "productos", "precio_4")? {
        conn.execute_batch("ALTER TABLE productos DROP COLUMN precio_4;")?;
    }
    Ok(())
}

fn migrate_remove_catalogo_dun_fk(conn: &Connection) -> Result<(), AppError> {
    let ddl: String = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='catalogo_dun'",
            [],
            |row| row.get(0),
        )
        .unwrap_or_default();
    if ddl.contains("FOREIGN KEY") {
        conn.execute_batch(
            "
            PRAGMA foreign_keys=OFF;
            CREATE TABLE IF NOT EXISTS catalogo_dun_new (
                codigo TEXT NOT NULL PRIMARY KEY,
                dun14_inner TEXT NOT NULL DEFAULT '',
                dun14_master TEXT NOT NULL DEFAULT '',
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            INSERT OR IGNORE INTO catalogo_dun_new SELECT codigo, dun14_inner, dun14_master, sincronizado, updated_at, eliminado FROM catalogo_dun;
            DROP TABLE IF EXISTS catalogo_dun;
            ALTER TABLE catalogo_dun_new RENAME TO catalogo_dun;
            PRAGMA foreign_keys=ON;
            ",
        )?;
    }
    Ok(())
}

fn migrate_supabase_config(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS supabase_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            url TEXT NOT NULL DEFAULT '',
            anon_key TEXT NOT NULL DEFAULT '',
            is_connected INTEGER NOT NULL DEFAULT 0 CHECK(is_connected IN (0, 1))
        );
        ",
    )?;
    Ok(())
}

fn migrate_sync_runtime_status(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sync_runtime_status (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            ultimo_intento_at TEXT NULL,
            ultimo_exito_at TEXT NULL,
            ultimo_error_at TEXT NULL,
            ultimo_error TEXT NULL
        );
        INSERT OR IGNORE INTO sync_runtime_status (id) VALUES (1);
        ",
    )?;
    Ok(())
}

fn migrate_perifericos_config(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS perifericos_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            impresora_tickets TEXT NOT NULL DEFAULT '',
            impresora_etiquetas TEXT NOT NULL DEFAULT '',
            etiqueta_modo TEXT NOT NULL DEFAULT 'TEXTO',
            etiqueta_ancho_mm INTEGER NOT NULL DEFAULT 50,
            etiqueta_alto_mm INTEGER NOT NULL DEFAULT 30,
            etiqueta_gap_mm INTEGER NOT NULL DEFAULT 2,
            ticket_paper_width INTEGER NOT NULL DEFAULT 42,
            ticket_density INTEGER NOT NULL DEFAULT 2,
            ticket_logo_width_dots INTEGER NOT NULL DEFAULT 384,
            mostrar_subtotal_iva INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        ",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "etiqueta_modo",
        "TEXT NOT NULL DEFAULT 'TEXTO'",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "etiqueta_ancho_mm",
        "INTEGER NOT NULL DEFAULT 50",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "etiqueta_alto_mm",
        "INTEGER NOT NULL DEFAULT 30",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "etiqueta_gap_mm",
        "INTEGER NOT NULL DEFAULT 2",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "ticket_paper_width",
        "INTEGER NOT NULL DEFAULT 42",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "ticket_density",
        "INTEGER NOT NULL DEFAULT 2",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "ticket_logo_width_dots",
        "INTEGER NOT NULL DEFAULT 384",
    )?;
    add_column_if_missing(
        conn,
        "perifericos_config",
        "mostrar_subtotal_iva",
        "INTEGER NOT NULL DEFAULT 1",
    )?;
    Ok(())
}

fn migrate_productos_add_proveedor(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare("PRAGMA table_info(productos)")?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_proveedor_id = false;
    for col in columns_iter {
        if col? == "proveedor_id" {
            has_proveedor_id = true;
            break;
        }
    }

    if has_proveedor_id {
        return Ok(());
    }

    conn.execute(
        "ALTER TABLE productos ADD COLUMN proveedor_id TEXT NOT NULL DEFAULT ''",
        [],
    )?;
    Ok(())
}

fn migrate_sucursales_add_codigo_postal(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare("PRAGMA table_info(sucursales)")?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_codigo_postal = false;

    for col in columns_iter {
        if col? == "codigo_postal" {
            has_codigo_postal = true;
            break;
        }
    }

    if !has_codigo_postal {
        conn.execute(
            "ALTER TABLE sucursales ADD COLUMN codigo_postal TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    Ok(())
}

fn migrate_productos_add_sat_claves(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare("PRAGMA table_info(productos)")?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_sat_clave_prod_serv = false;
    let mut has_sat_clave_unidad = false;

    for col in columns_iter {
        match col?.as_str() {
            "sat_clave_prod_serv" => has_sat_clave_prod_serv = true,
            "sat_clave_unidad" => has_sat_clave_unidad = true,
            _ => {}
        }
    }

    if !has_sat_clave_prod_serv {
        conn.execute(
            "ALTER TABLE productos ADD COLUMN sat_clave_prod_serv TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    if !has_sat_clave_unidad {
        conn.execute(
            "ALTER TABLE productos ADD COLUMN sat_clave_unidad TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    Ok(())
}

fn migrate_productos_add_trazabilidad(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "productos", "requiere_trazabilidad")? {
        conn.execute(
            "ALTER TABLE productos ADD COLUMN requiere_trazabilidad INTEGER NOT NULL DEFAULT 0 CHECK(requiere_trazabilidad IN (0, 1))",
            [],
        )
        .map_err(AppError::from)?;
    }
    Ok(())
}

fn migrate_facturacion_cfdi40(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS empresa_config_fiscal (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            rfc TEXT NOT NULL DEFAULT '',
            razon_social TEXT NOT NULL DEFAULT '',
            regimen_fiscal TEXT NOT NULL DEFAULT '',
            registro_patronal TEXT NULL,
            actualizado_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS clientes_datos_fiscales (
            cliente_id TEXT PRIMARY KEY,
            rfc TEXT NOT NULL UNIQUE,
            razon_social TEXT NOT NULL,
            regimen_fiscal TEXT NOT NULL,
            codigo_postal TEXT NOT NULL,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS facturas_emitidas (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL UNIQUE,
            uuid TEXT NULL,
            rfc_receptor TEXT NOT NULL,
            monto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'TIMBRADA', 'CANCELADA')),
            fecha_emision TEXT NOT NULL,
            pdf_path TEXT NULL,
            xml_path TEXT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_clientes_datos_fiscales_rfc ON clientes_datos_fiscales(rfc);
        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_venta ON facturas_emitidas(venta_id);
        CREATE INDEX IF NOT EXISTS idx_facturas_emitidas_estado_fecha ON facturas_emitidas(estado, fecha_emision);
        ",
    )?;

    Ok(())
}

fn migrate_ventas_add_estado_cliente(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare("PRAGMA table_info(ventas)")?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_estado = false;
    let mut has_cliente_id = false;

    for col in columns_iter {
        let name = col?;
        if name == "estado" {
            has_estado = true;
        } else if name == "cliente_id" {
            has_cliente_id = true;
        }
    }

    if !has_estado {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN estado TEXT NOT NULL DEFAULT 'COMPLETADA'",
            [],
        )?;
    }
    if !has_cliente_id {
        conn.execute("ALTER TABLE ventas ADD COLUMN cliente_id TEXT NULL", [])?;
    }

    Ok(())
}

fn migrate_ventas_add_pago_efectivo(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "ventas", "efectivo_recibido")? {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN efectivo_recibido REAL NULL",
            [],
        )?;
    }
    if !table_has_column(conn, "ventas", "cambio_entregado")? {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN cambio_entregado REAL NULL",
            [],
        )?;
    }

    Ok(())
}

fn migrate_ventas_add_cancelacion_auditoria(conn: &Connection) -> Result<(), AppError> {
    let mut stmt = conn.prepare("PRAGMA table_info(ventas)")?;
    let columns_iter = stmt.query_map([], |row| row.get::<_, String>(1))?;
    let mut has_usuario_autorizo = false;
    let mut has_motivo = false;
    let mut has_fecha = false;

    for col in columns_iter {
        match col?.as_str() {
            "usuario_autorizo_cancelacion_id" => has_usuario_autorizo = true,
            "motivo_cancelacion" => has_motivo = true,
            "fecha_cancelacion" => has_fecha = true,
            _ => {}
        }
    }

    if !has_usuario_autorizo {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN usuario_autorizo_cancelacion_id TEXT NULL",
            [],
        )?;
    }
    if !has_motivo {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN motivo_cancelacion TEXT NULL",
            [],
        )?;
    }
    if !has_fecha {
        conn.execute(
            "ALTER TABLE ventas ADD COLUMN fecha_cancelacion TEXT NULL",
            [],
        )?;
    }

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_ventas_cancelacion_usuario ON ventas(usuario_autorizo_cancelacion_id)",
        [],
    )?;

    Ok(())
}

fn migrate_user_role_schema(conn: &Connection) -> Result<(), AppError> {
    let sql: String = conn.query_row(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usuarios'",
        [],
        |row| row.get(0),
    )?;

    if !sql.contains("'USER'") {
        conn.execute(
            "UPDATE usuarios SET role = 'USUARIO' WHERE role = 'USER'",
            [],
        )?;
        return Ok(());
    }

    conn.execute_batch(
        "
        PRAGMA foreign_keys = OFF;

        CREATE TABLE usuarios_new (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            nombre TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('SUPERADMIN', 'ADMIN', 'USUARIO')),
            sucursal_id TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

        INSERT INTO usuarios_new (id, email, nombre, role, sucursal_id, password_hash)
        SELECT id, email, nombre, CASE WHEN role = 'USER' THEN 'USUARIO' ELSE role END, sucursal_id, password_hash
        FROM usuarios;

        DROP TABLE usuarios;
        ALTER TABLE usuarios_new RENAME TO usuarios;

        PRAGMA foreign_keys = ON;
        ",
    )?;

    Ok(())
}

fn migrate_usuarios_activo(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "usuarios", "activo")? {
        conn.execute(
            "ALTER TABLE usuarios ADD COLUMN activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1))",
            [],
        )
        .map_err(AppError::from)?;
    }
    conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_usuarios_activo ON usuarios(activo, eliminado)",
        [],
    )?;
    Ok(())
}

fn migrate_normalize_producto_catalog_columns(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "productos", "marca_id")? {
        conn.execute("ALTER TABLE productos ADD COLUMN marca_id TEXT REFERENCES marcas(id)", [])?;
    }
    if !table_has_column(conn, "productos", "categoria_id")? {
        conn.execute("ALTER TABLE productos ADD COLUMN categoria_id TEXT REFERENCES categorias(id)", [])?;
    }
    if !table_has_column(conn, "productos", "unidad_id")? {
        conn.execute("ALTER TABLE productos ADD COLUMN unidad_id TEXT REFERENCES unidades(id)", [])?;
    }

    if table_has_column(conn, "productos", "marca")? {
        conn.execute_batch(
            "
            UPDATE productos SET marca_id = (
                SELECT id FROM marcas WHERE nombre = TRIM(productos.marca) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(marca, '')) <> '' AND marca_id IS NULL;

            INSERT OR IGNORE INTO marcas (id, nombre, sincronizado, updated_at, eliminado)
            SELECT
                'MIGRATED-MARCA-' || UPPER(REPLACE(REPLACE(REPLACE(TRIM(marca), ' ', '_'), '/', '_'), '-', '_')),
                TRIM(marca),
                0, datetime('now'), 0
            FROM productos
            WHERE TRIM(marca) <> '' AND marca_id IS NULL
            GROUP BY TRIM(marca);

            UPDATE productos SET marca_id = (
                SELECT id FROM marcas WHERE nombre = TRIM(productos.marca) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(marca, '')) <> '' AND marca_id IS NULL;

            UPDATE productos SET categoria_id = (
                SELECT id FROM categorias WHERE nombre = TRIM(productos.categoria) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(categoria, '')) <> '' AND categoria_id IS NULL;

            INSERT OR IGNORE INTO categorias (id, nombre, sincronizado, updated_at, eliminado)
            SELECT
                'MIGRATED-CAT-' || UPPER(REPLACE(REPLACE(REPLACE(TRIM(categoria), ' ', '_'), '/', '_'), '-', '_')),
                TRIM(categoria),
                0, datetime('now'), 0
            FROM productos
            WHERE TRIM(categoria) <> '' AND categoria_id IS NULL
            GROUP BY TRIM(categoria);

            UPDATE productos SET categoria_id = (
                SELECT id FROM categorias WHERE nombre = TRIM(productos.categoria) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(categoria, '')) <> '' AND categoria_id IS NULL;

            UPDATE productos SET unidad_id = (
                SELECT id FROM unidades WHERE nombre = TRIM(productos.unidad) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(unidad, '')) <> '' AND unidad_id IS NULL;

            INSERT OR IGNORE INTO unidades (id, nombre, sincronizado, updated_at, eliminado)
            SELECT
                'MIGRATED-UNI-' || UPPER(REPLACE(REPLACE(REPLACE(TRIM(unidad), ' ', '_'), '/', '_'), '-', '_')),
                TRIM(unidad),
                0, datetime('now'), 0
            FROM productos
            WHERE TRIM(unidad) <> '' AND unidad_id IS NULL
            GROUP BY TRIM(unidad);

            UPDATE productos SET unidad_id = (
                SELECT id FROM unidades WHERE nombre = TRIM(productos.unidad) COLLATE NOCASE AND eliminado = 0 LIMIT 1
            ) WHERE TRIM(COALESCE(unidad, '')) <> '' AND unidad_id IS NULL;
            "
        )?;
    }

    Ok(())
}

fn migrate_promociones_to_ids(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        UPDATE promociones SET marca = (
            SELECT id FROM marcas WHERE nombre = TRIM(promociones.marca) COLLATE NOCASE AND eliminado = 0 LIMIT 1
        ) WHERE TRIM(COALESCE(marca, '')) != ''
          AND EXISTS (SELECT 1 FROM marcas WHERE nombre = TRIM(promociones.marca) COLLATE NOCASE AND eliminado = 0);

        UPDATE promociones SET categoria_id = (
            SELECT id FROM categorias WHERE nombre = TRIM(promociones.categoria_id) COLLATE NOCASE AND eliminado = 0 LIMIT 1
        ) WHERE TRIM(COALESCE(categoria_id, '')) != ''
          AND EXISTS (SELECT 1 FROM categorias WHERE nombre = TRIM(promociones.categoria_id) COLLATE NOCASE AND eliminado = 0);
        "
    )?;
    Ok(())
}

fn migrate_configuracion_general(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS configuracion_general (
            sucursal_id TEXT PRIMARY KEY REFERENCES sucursales(id),
            mayoreo_global INTEGER NOT NULL DEFAULT 0,
            stock_minimo_default REAL NOT NULL DEFAULT 5,
            articulo_diverso_tope_linea REAL NOT NULL DEFAULT 0,
            articulo_diverso_tope_venta REAL NOT NULL DEFAULT 0,
            promociones_acumulables INTEGER NOT NULL DEFAULT 0 CHECK(promociones_acumulables IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        ",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "mayoreo_global",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "stock_minimo_default",
        "REAL NOT NULL DEFAULT 5",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "articulo_diverso_tope_linea",
        "REAL NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "articulo_diverso_tope_venta",
        "REAL NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "promociones_acumulables",
        "INTEGER NOT NULL DEFAULT 0 CHECK(promociones_acumulables IN (0, 1))",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "sincronizado",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "smtp_host",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "smtp_port",
        "TEXT NOT NULL DEFAULT '587'",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "smtp_usuario",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "smtp_password",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "email_origen",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    add_column_if_missing(
        conn,
        "configuracion_general",
        "email_nombre_remitente",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    Ok(())
}

fn migrate_drop_producto_text_columns(conn: &Connection) -> Result<(), AppError> {
    for column in ["marca", "categoria", "unidad"] {
        if table_has_column(conn, "productos", column)? {
            conn.execute(&format!("ALTER TABLE productos DROP COLUMN {column}"), [])
                .map_err(AppError::from)?;
        }
    }
    Ok(())
}

fn migrate_clean_margen_mercado(conn: &Connection) -> Result<(), AppError> {
    if table_has_column(conn, "productos", "margen_mercado")? {
        conn.execute(
            "UPDATE productos SET margen_mercado = '0' WHERE TRIM(COALESCE(margen_mercado, '')) = ''",
            [],
        )?;
        conn.execute(
            "UPDATE productos SET margen_mercado = '0' WHERE CAST(margen_mercado AS REAL) = 0 AND margen_mercado NOT IN ('0', '0.0', '.0')",
            [],
        )?;
    }
    Ok(())
}

fn migrate_inventario_caducidad_fields(conn: &Connection) -> Result<(), AppError> {
    add_column_if_missing(conn, "inventario_sucursal", "tiene_caducidad", "INTEGER NOT NULL DEFAULT 0")?;
    add_column_if_missing(conn, "inventario_sucursal", "ultima_fecha_ingreso", "TEXT NULL")?;
    add_column_if_missing(conn, "inventario_sucursal", "fecha_caducidad", "TEXT NULL")?;
    Ok(())
}

fn migrate_drop_producto_fotos(conn: &Connection) -> Result<(), AppError> {
    if table_has_column(conn, "productos", "fotos")? {
        conn.execute("ALTER TABLE productos DROP COLUMN fotos", [])
            .map_err(AppError::from)?;
    }
    Ok(())
}

fn migrate_reset_factor_conversion(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "productos", "factor_conversion_reseteado")? {
        conn.execute(
            "ALTER TABLE productos ADD COLUMN factor_conversion_reseteado INTEGER NOT NULL DEFAULT 1",
            [],
        ).map_err(AppError::from)?;
    }
    Ok(())
}

fn get_stock_minimo_default(conn: &Connection, sucursal_id: &str) -> Result<f64, AppError> {
    let value = conn
        .query_row(
            "
            SELECT COALESCE(stock_minimo_default, ?2)
            FROM configuracion_general
            WHERE sucursal_id = ?1
            ",
            params![sucursal_id, DEFAULT_STOCK_MINIMO_INICIAL],
            |row| row.get::<_, f64>(0),
        )
        .optional()?;
    Ok(value.unwrap_or(DEFAULT_STOCK_MINIMO_INICIAL).max(0.0))
}

fn migrate_normalize_legacy_packaging_units(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "
        UPDATE productos
           SET unidad_compra = COALESCE(
                    NULLIF(TRIM(unidad_venta), ''),
                    (SELECT nombre FROM unidades WHERE id = productos.unidad_id),
                    unidad_compra
               ),
               updated_at = datetime('now'),
               sincronizado = 0
         WHERE eliminado = 0
           AND ABS(COALESCE(factor_conversion, 1) - 1) <= 0.001
           AND lower(TRIM(COALESCE(unidad_compra, ''))) IN ('master', 'inner');

        UPDATE productos
           SET unidad_venta = COALESCE(
                    NULLIF(TRIM(unidad_venta), ''),
                    (SELECT nombre FROM unidades WHERE id = productos.unidad_id),
                    unidad_compra
               ),
               updated_at = datetime('now'),
               sincronizado = 0
         WHERE eliminado = 0
           AND TRIM(COALESCE(unidad_venta, '')) = '';
        ",
    )
    .map_err(AppError::from)?;
    Ok(())
}

fn migrate_pagos_compras(conn: &Connection) -> Result<(), AppError> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS pagos_compras (
            id TEXT PRIMARY KEY,
            compra_id TEXT NOT NULL,
            monto REAL NOT NULL,
            fecha TEXT NOT NULL,
            metodo_pago TEXT NOT NULL DEFAULT 'EFECTIVO',
            afecta_caja INTEGER NOT NULL DEFAULT 1,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (compra_id) REFERENCES compras(id) ON UPDATE CASCADE ON DELETE RESTRICT
        )",
        [],
    ).map_err(AppError::from)?;
    if !table_has_column(conn, "pagos_compras", "sync_uuid")? {
        conn.execute("ALTER TABLE pagos_compras ADD COLUMN sync_uuid TEXT NOT NULL DEFAULT ''", [])
            .map_err(AppError::from)?;
    }
    if !table_has_column(conn, "pagos_compras", "sincronizado")? {
        conn.execute("ALTER TABLE pagos_compras ADD COLUMN sincronizado INTEGER NOT NULL DEFAULT 0", [])
            .map_err(AppError::from)?;
    }
    if !table_has_column(conn, "pagos_compras", "updated_at")? {
        conn.execute("ALTER TABLE pagos_compras ADD COLUMN updated_at TEXT NOT NULL DEFAULT datetime('now')", [])
            .map_err(AppError::from)?;
    }
    Ok(())
}

fn migrate_email_verificacion(conn: &Connection) -> Result<(), AppError> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS codigos_verificacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            tipo TEXT NOT NULL DEFAULT 'VERIFICACION',
            expira_en TEXT NOT NULL,
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )",
        [],
    ).map_err(AppError::from)?;
    if !table_has_column(conn, "usuarios", "email_verificado")? {
        conn.execute("ALTER TABLE usuarios ADD COLUMN email_verificado INTEGER NOT NULL DEFAULT 0", [])
            .map_err(AppError::from)?;
    }
    conn.execute(
        "CREATE TABLE IF NOT EXISTS tokens_recuperacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            token TEXT NOT NULL UNIQUE,
            expira_en TEXT NOT NULL DEFAULT (datetime('now', '+15 minutes')),
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )",
        [],
    ).map_err(AppError::from)?;
    Ok(())
}

fn migrate_devolucion_motivo(conn: &Connection) -> Result<(), AppError> {
    if !table_has_column(conn, "detalle_devoluciones", "motivo")? {
        conn.execute("ALTER TABLE detalle_devoluciones ADD COLUMN motivo TEXT NOT NULL DEFAULT ''", [])
            .map_err(AppError::from)?;
    }
    Ok(())
}

fn migrate_precios_mayoreo_inventario(conn: &Connection) -> Result<(), AppError> {
    for (column, definition) in [
        ("precio_distribuidor", "REAL NOT NULL DEFAULT 0"),
        ("precio_mayoreo", "REAL NOT NULL DEFAULT 0"),
        ("precio_medio_mayoreo", "REAL NOT NULL DEFAULT 0"),
    ] {
        add_column_if_missing(conn, "inventario_sucursal", column, definition)?;
    }
    Ok(())
}

fn migrate_fix_uuid_fk_columns(conn: &Connection) -> Result<(), AppError> {
    let fix_sql = |table: &str, column: &str, ref_table: &str| -> Result<(), AppError> {
        let affected = conn.execute(
            &format!(
                "UPDATE {table} SET {column} = (SELECT id FROM {ref_table} WHERE id = {table}.{column}) WHERE length({column}) = 36 AND EXISTS (SELECT 1 FROM {ref_table} WHERE id = {table}.{column})"
            ),
            [],
        ).map_err(AppError::from)?;
        if affected > 0 {
            eprintln!("migrate_fix_uuid_fk_columns: fixed {affected} row(s) in {table}.{column}");
        }
        Ok(())
    };
    let orphan_sql = |table: &str, column: &str, ref_table: &str| -> Result<(), AppError> {
        let affected = conn.execute(
            &format!(
                "UPDATE {table} SET sincronizado = 1 WHERE length({column}) = 36 AND NOT EXISTS (SELECT 1 FROM {ref_table} WHERE id = {table}.{column})"
            ),
            [],
        ).map_err(AppError::from)?;
        if affected > 0 {
            eprintln!("migrate_fix_uuid_fk_columns: marked {affected} orphan row(s) as synced in {table}.{column} (no matching {ref_table})");
        }
        Ok(())
    };

    if table_has_column(conn, "configuracion_general", "sucursal_id")? {
        fix_sql("configuracion_general", "sucursal_id", "sucursales")?;
        orphan_sql("configuracion_general", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "cotizaciones", "sucursal_id")? {
        fix_sql("cotizaciones", "sucursal_id", "sucursales")?;
        orphan_sql("cotizaciones", "sucursal_id", "sucursales")?;
    }
    if !table_has_column(conn, "cotizacion_detalles", "sucursal_id")? {
        conn.execute(
            "ALTER TABLE cotizacion_detalles ADD COLUMN sucursal_id TEXT NOT NULL DEFAULT ''",
            [],
        ).map_err(AppError::from)?;
        conn.execute(
            "UPDATE cotizacion_detalles SET sucursal_id = COALESCE((SELECT sucursal_id FROM cotizaciones WHERE id = cotizacion_detalles.cotizacion_id), '') WHERE sucursal_id = ''",
            [],
        ).map_err(AppError::from)?;
    }
    if table_has_column(conn, "cotizacion_detalles", "sucursal_id")? {
        conn.execute(
            "UPDATE cotizacion_detalles SET sucursal_id = COALESCE((SELECT sucursal_id FROM cotizaciones WHERE id = cotizacion_detalles.cotizacion_id), '') WHERE sucursal_id = '' OR sucursal_id IS NULL",
            [],
        ).map_err(AppError::from)?;
        fix_sql("cotizacion_detalles", "sucursal_id", "sucursales")?;
        orphan_sql("cotizacion_detalles", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "productos", "proveedor_id")? {
        fix_sql("productos", "proveedor_id", "proveedores")?;
        orphan_sql("productos", "proveedor_id", "proveedores")?;
    }
    if table_has_column(conn, "productos", "marca_id")? {
        fix_sql("productos", "marca_id", "marcas")?;
    }
    if table_has_column(conn, "productos", "categoria_id")? {
        fix_sql("productos", "categoria_id", "categorias")?;
    }
    if table_has_column(conn, "productos", "unidad_id")? {
        fix_sql("productos", "unidad_id", "unidades")?;
    }
    if table_has_column(conn, "compras", "proveedor_id")? {
        fix_sql("compras", "proveedor_id", "proveedores")?;
        orphan_sql("compras", "proveedor_id", "proveedores")?;
    }
    if table_has_column(conn, "compras", "proyecto_id")? {
        fix_sql("compras", "proyecto_id", "proyectos")?;
        orphan_sql("compras", "proyecto_id", "proyectos")?;
    }
    if table_has_column(conn, "compras", "sucursal_id")? {
        fix_sql("compras", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "ventas", "sucursal_id")? {
        fix_sql("ventas", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "usuarios", "sucursal_id")? {
        fix_sql("usuarios", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "inventario_sucursal", "sucursal_id")? {
        fix_sql("inventario_sucursal", "sucursal_id", "sucursales")?;
    }
    if table_has_column(conn, "inventario_sucursal", "producto_id")? {
        fix_sql("inventario_sucursal", "producto_id", "productos")?;
    }

    Ok(())
}

#[tauri::command]
async fn iniciar_sesion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    email: String,
    clave: String,
) -> AppResult<Usuario> {
    let pool = state_db.0.clone();
    let usuario = run_blocking_task("El inicio de sesión", move || {
        iniciar_sesion_blocking(pool, email, clave)
    })
    .await?;

    let mut sesion = state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo actualizar la sesión actual.".to_string())?;
    *sesion = Some(usuario.clone());

    Ok(usuario)
}

#[tauri::command]
async fn iniciar_sesion_por_usuario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    usuario_id: String,
    clave: String,
    terminal_sucursal_id: Option<String>,
) -> AppResult<Usuario> {
    let pool = state_db.0.clone();
    let usuario = run_blocking_task("El inicio de sesión por usuario", move || {
        iniciar_sesion_por_usuario_blocking(pool, usuario_id, clave, terminal_sucursal_id)
    })
    .await?;

    let mut sesion = state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo actualizar la sesión actual.".to_string())?;
    *sesion = Some(usuario.clone());

    Ok(usuario)
}

#[tauri::command]
async fn buscar_usuarios_login(
    state_db: tauri::State<'_, DbState>,
    query: String,
    sucursal_id: Option<String>,
) -> AppResult<Vec<LoginUsuarioOption>> {
    let pool = state_db.0.clone();
    run_blocking_task("La búsqueda de usuarios para login", move || {
        buscar_usuarios_login_blocking(pool, query, sucursal_id)
    })
    .await
}

fn iniciar_sesion_blocking(pool: DbPool, email: String, clave: String) -> AppResult<Usuario> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let email_normalizado = normalize_email_trim(&email);

    let (usuario, stored_password): (Usuario, String) = conn
        .query_row(
            "SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), password_hash, COALESCE(email_verificado, 0) FROM usuarios WHERE email = ?1 AND eliminado = 0",
            [&email_normalizado],
            |row| {
                Ok((
                    Usuario {
                        id: row.get(0)?,
                        email: row.get(1)?,
                        nombre: row.get(2)?,
                        role: row.get(3)?,
                        sucursal_id: row.get(4)?,
                        activo: row.get::<_, i64>(5)? == 1,
                        email_verificado: row.get::<_, i64>(7)? == 1,
                    },
                    row.get(6)?,
                ))
            },
        )
        .map_err(|_| to_command_error(AppError::Auth("Credenciales inválidas o usuario no encontrado.".to_string())))?;

    if !usuario.activo {
        return Err(to_command_error(AppError::Auth(
            "Tu cuenta está bloqueada temporalmente. Solicita reactivación a un administrador."
                .to_string(),
        )));
    }

    let password_ok = verify_password_and_migrate(&conn, &usuario.id, &clave, &stored_password)
        .map_err(|_| {
            to_command_error(AppError::Auth(
                "Credenciales inválidas o usuario no encontrado.".to_string(),
            ))
        })?;

    if !password_ok {
        return Err("Credenciales inválidas o usuario no encontrado.".to_string());
    }

    Ok(usuario)
}

fn iniciar_sesion_por_usuario_blocking(
    pool: DbPool,
    usuario_id: String,
    clave: String,
    terminal_sucursal_id: Option<String>,
) -> AppResult<Usuario> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let usuario_id = usuario_id.trim().to_string();
    if usuario_id.is_empty() {
        return Err("Selecciona un usuario válido.".to_string());
    }

    let (usuario, stored_password): (Usuario, String) = conn
        .query_row(
            "SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), password_hash, COALESCE(email_verificado, 0) FROM usuarios WHERE id = ?1 AND eliminado = 0",
            [&usuario_id],
            |row| {
                Ok((
                    Usuario {
                        id: row.get(0)?,
                        email: row.get(1)?,
                        nombre: row.get(2)?,
                        role: row.get(3)?,
                        sucursal_id: row.get(4)?,
                        activo: row.get::<_, i64>(5)? == 1,
                        email_verificado: row.get::<_, i64>(7)? == 1,
                    },
                    row.get(6)?,
                ))
            },
        )
        .map_err(|_| to_command_error(AppError::Auth("Credenciales inválidas o usuario no encontrado.".to_string())))?;

    if !usuario.activo {
        return Err(to_command_error(AppError::Auth(
            "Tu cuenta está bloqueada temporalmente. Solicita reactivación a un administrador."
                .to_string(),
        )));
    }

    let terminal_sucursal_id = terminal_sucursal_id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(terminal_sucursal_id) = terminal_sucursal_id {
        let is_superadmin_login = usuario.role.trim().eq_ignore_ascii_case("SUPERADMIN");
        if !is_superadmin_login && usuario.sucursal_id != terminal_sucursal_id {
            return Err(to_command_error(AppError::Auth(
                "Este usuario no pertenece a la sucursal configurada en este equipo."
                    .to_string(),
            )));
        }
    }

    let password_ok = verify_password_and_migrate(&conn, &usuario.id, &clave, &stored_password)
        .map_err(|_| {
            to_command_error(AppError::Auth(
                "Credenciales inválidas o usuario no encontrado.".to_string(),
            ))
        })?;

    if !password_ok {
        return Err("Credenciales inválidas o usuario no encontrado.".to_string());
    }

    Ok(usuario)
}

fn buscar_usuarios_login_blocking(
    pool: DbPool,
    query: String,
    sucursal_id: Option<String>,
) -> AppResult<Vec<LoginUsuarioOption>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let query = normalize_plain_trim(&query);
    if query.chars().count() < 2 {
        return Ok(Vec::new());
    }

    let mut sql = String::from(
        "
        SELECT u.id, u.nombre, u.sucursal_id, COALESCE(s.nombre, '')
        FROM usuarios u
        LEFT JOIN sucursales s ON s.id = u.sucursal_id
        WHERE u.eliminado = 0
          AND COALESCE(u.activo, 1) = 1
        ",
    );
    let mut params_vec: Vec<Value> = Vec::new();
    if let Some(value) = sucursal_id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
    {
        sql.push_str(" AND (u.sucursal_id = ? OR upper(trim(u.role)) = 'SUPERADMIN')");
        params_vec.push(Value::Text(value));
    }

    let pattern = format!("%{query}%");
    let prefix = format!("{query}%");
    sql.push_str(
        " AND (u.nombre LIKE ? COLLATE NOCASE OR u.id LIKE ? COLLATE NOCASE)
          ORDER BY CASE WHEN u.nombre LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END,
                   TRIM(u.nombre), u.id
          LIMIT 15",
    );
    params_vec.push(Value::Text(pattern.clone()));
    params_vec.push(Value::Text(pattern));
    params_vec.push(Value::Text(prefix));

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            Ok(LoginUsuarioOption {
                id: row.get(0)?,
                nombre: row.get(1)?,
                sucursal_id: row.get(2)?,
                sucursal_nombre: row.get(3)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut result = Vec::new();
    for row in rows {
        result.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(result)
}

#[tauri::command]
fn get_sesion_actual(state_sesion: tauri::State<SesionActual>) -> AppResult<Option<Usuario>> {
    let sesion = state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
    Ok(sesion.clone())
}

#[tauri::command]
async fn cerrar_sesion_local(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    let usuario_actual = {
        let sesion = state_sesion
            .0
            .lock()
            .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
        sesion.clone()
    };

    if let Some(usuario) = usuario_actual {
        let pool = state_db.0.clone();
        run_blocking_task("La validación de cierre de sesión", move || {
            cerrar_sesion_local_blocking(pool, usuario)
        })
        .await?;
    }

    let mut sesion = state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo cerrar la sesión actual.".to_string())?;
    *sesion = None;
    Ok(())
}

fn cerrar_sesion_local_blocking(pool: DbPool, usuario: Usuario) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let cajas_abiertas: i64 = conn
        .query_row(
            "
            SELECT COUNT(*)
            FROM cajas_sesiones
            WHERE usuario_id = ?1
              AND sucursal_id = ?2
              AND estado = 'ABIERTA'
            ",
            params![usuario.id, usuario.sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if cajas_abiertas > 0 {
        return Err("No puedes cerrar sesión mientras tu caja esté ABIERTA. Realiza el corte de caja primero.".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn update_mi_perfil(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    perfil: PerfilUpdate,
) -> AppResult<Usuario> {
    validate_perfil_update(&perfil).map_err(to_command_error)?;

    let usuario_actual = {
        let sesion = state_sesion
            .0
            .lock()
            .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
        sesion
            .clone()
            .ok_or_else(|| "No hay una sesión activa para actualizar el perfil.".to_string())?
    };

    let pool = state_db.0.clone();
    let usuario_actualizado = run_blocking_task("La actualización de perfil", move || {
        update_mi_perfil_blocking(pool, usuario_actual, perfil)
    })
    .await?;

    let mut sesion = state_sesion
        .0
        .lock()
        .map_err(|_| "No se pudo actualizar la sesión actual.".to_string())?;
    *sesion = Some(usuario_actualizado.clone());

    Ok(usuario_actualizado)
}

fn update_mi_perfil_blocking(
    pool: DbPool,
    usuario_actual: Usuario,
    perfil: PerfilUpdate,
) -> AppResult<Usuario> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let stored_password: String = conn
        .query_row(
            "SELECT password_hash FROM usuarios WHERE id = ?1",
            [&usuario_actual.id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let password_ok = verify_password_and_migrate(
        &conn,
        &usuario_actual.id,
        &perfil.password_actual,
        &stored_password,
    )
    .map_err(|_| {
        to_command_error(AppError::Auth(
            "La contraseña actual no es correcta.".to_string(),
        ))
    })?;

    if !password_ok {
        return Err("La contraseña actual no es correcta.".to_string());
    }

    let nombre = build_full_name(
        &perfil.nombres,
        &perfil.apellido_paterno,
        &perfil.apellido_materno,
    );
    let email = normalize_email_trim(&perfil.email);
    let email_cambio = email != usuario_actual.email;
    let nueva_password_limpia = perfil
        .nueva_password
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    if let Some(nueva_password) = nueva_password_limpia {
        let password_hash = hash(nueva_password, DEFAULT_COST)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        conn.execute(
            "UPDATE usuarios SET nombre = ?1, email = ?2, password_hash = ?3, email_verificado = CASE WHEN ?5 THEN 0 ELSE email_verificado END WHERE id = ?4 AND eliminado = 0",
            params![nombre, email, password_hash, usuario_actual.id, email_cambio],
        )
        .map_err(|error| map_write_error(error, "usuario"))
        .map_err(to_command_error)?;
    } else {
        conn.execute(
            "UPDATE usuarios SET nombre = ?1, email = ?2, email_verificado = CASE WHEN ?4 THEN 0 ELSE email_verificado END WHERE id = ?3 AND eliminado = 0",
            params![nombre, email, usuario_actual.id, email_cambio],
        )
        .map_err(|error| map_write_error(error, "usuario"))
        .map_err(to_command_error)?;
    }

    if email_cambio {
        conn.execute(
            "UPDATE codigos_verificacion SET usado = 1 WHERE email = ?1 AND usado = 0",
            [&usuario_actual.email],
        ).map_err(AppError::from).map_err(to_command_error)?;
    }

    let usuario_actualizado = conn
        .query_row(
            "SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), COALESCE(email_verificado, 0) FROM usuarios WHERE id = ?1 AND eliminado = 0",
            [&usuario_actual.id],
            |row| {
                Ok(Usuario {
                    id: row.get(0)?,
                    email: row.get(1)?,
                    nombre: row.get(2)?,
                    role: row.get(3)?,
                    sucursal_id: row.get(4)?,
                    activo: row.get::<_, i64>(5)? == 1,
                    email_verificado: row.get::<_, i64>(6)? == 1,
                })
            },
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    Ok(usuario_actualizado)
}

#[tauri::command]
async fn necesita_configuracion_inicial(state_db: tauri::State<'_, DbState>) -> AppResult<bool> {
    let pool = state_db.0.clone();
    run_blocking_task("La verificación de configuración inicial", move || {
        necesita_configuracion_inicial_blocking(pool)
    })
    .await
}

fn necesita_configuracion_inicial_blocking(pool: DbPool) -> AppResult<bool> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let user_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM usuarios WHERE eliminado = 0",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    Ok(user_count == 0)
}

#[tauri::command]
async fn crear_configuracion_inicial(
    state_db: tauri::State<'_, DbState>,
    sucursal: Sucursal,
    usuario: Usuario,
    password: String,
) -> AppResult<()> {
    validate_sucursal(&sucursal).map_err(to_command_error)?;
    validate_usuario(&usuario, true).map_err(to_command_error)?;

    if password.trim().is_empty() {
        return Err("El primer usuario necesita contraseña.".to_string());
    }

    if usuario.sucursal_id != sucursal.id {
        return Err("El usuario inicial debe estar asociado a la sucursal creada.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La configuración inicial", move || {
        crear_configuracion_inicial_blocking(pool, sucursal, usuario, password)
    })
    .await
}

fn crear_configuracion_inicial_blocking(
    pool: DbPool,
    sucursal: Sucursal,
    usuario: Usuario,
    password: String,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let user_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM usuarios WHERE eliminado = 0",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if user_count > 0 {
        return Err("El sistema ya tiene usuarios registrados.".to_string());
    }

    let password_hash = hash(password, DEFAULT_COST)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO sucursales (
            id, nombre, direccion, telefono, codigo_postal,
            eliminado, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, datetime('now'))
        ",
        params![
            sucursal.id,
            sucursal.nombre,
            sucursal.direccion,
            sucursal.telefono,
            sucursal.codigo_postal
        ],
    )
    .map_err(|error| map_write_error(error, "sucursal"))
    .map_err(to_command_error)?;

    tx.execute(
        "INSERT INTO usuarios (id, email, nombre, role, sucursal_id, password_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            usuario.id,
            normalize_email_trim(&usuario.email),
            usuario.nombre,
            usuario.role,
            usuario.sucursal_id,
            password_hash
        ],
    )
    .map_err(|error| map_write_error(error, "usuario"))
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_usuarios(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Usuario>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de usuarios", move || {
        get_usuarios_blocking(pool, actor)
    })
    .await
}

#[tauri::command]
async fn get_autorizadores_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<String>,
) -> AppResult<Vec<Usuario>> {
    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de autorizadores de venta", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let filtro = normalize_filter(&filtro).unwrap_or_default();
        let has_filter = !filtro.is_empty();
        let like = format!("%{filtro}%");
        let mut stmt = conn
            .prepare(
                "
                SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), COALESCE(email_verificado, 0)
                FROM usuarios
                WHERE eliminado = 0
                  AND COALESCE(activo, 1) = 1
                  AND sucursal_id = ?1
                  AND role IN ('ADMIN', 'SUPERADMIN')
                  AND (?2 = '' OR nombre LIKE ?3 COLLATE NOCASE OR email LIKE ?3 COLLATE NOCASE OR id LIKE ?3 COLLATE NOCASE)
                ORDER BY CASE role WHEN 'SUPERADMIN' THEN 0 ELSE 1 END, nombre
                LIMIT 20
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let iter = stmt
            .query_map(params![actor.sucursal_id, if has_filter { filtro.as_str() } else { "" }, like], |row| {
                Ok(Usuario {
                    id: row.get(0)?,
                    email: row.get(1)?,
                    nombre: row.get(2)?,
                    role: row.get(3)?,
                    sucursal_id: row.get(4)?,
                    activo: row.get::<_, i64>(5)? != 0,
                    email_verificado: row.get::<_, i64>(6)? != 0,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let mut rows = Vec::new();
        for item in iter {
            rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
        Ok(rows)
    })
    .await
}

fn get_usuarios_blocking(pool: DbPool, actor: Usuario) -> AppResult<Vec<Usuario>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let sucursal_scope = scoped_sucursal_for_read(&actor, None);
    let mut sql = String::from("SELECT id, email, nombre, role, sucursal_id, COALESCE(activo, 1), COALESCE(email_verificado, 0) FROM usuarios WHERE eliminado = 0");
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(sucursal_id) = sucursal_scope {
        sql.push_str(" AND sucursal_id = ?1");
        params_vec.push(sucursal_id);
    }
    sql.push_str(" ORDER BY nombre");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let usuarios_iter = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            Ok(Usuario {
                id: row.get(0)?,
                email: row.get(1)?,
                nombre: row.get(2)?,
                role: row.get(3)?,
                sucursal_id: row.get(4)?,
                activo: row.get::<_, i64>(5)? == 1,
                email_verificado: row.get::<_, i64>(6)? == 1,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut usuarios = Vec::new();
    for usuario in usuarios_iter {
        usuarios.push(usuario.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(usuarios)
}

#[tauri::command]
async fn create_usuario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    usuario: Usuario,
    password: String,
) -> AppResult<()> {
    validate_usuario(&usuario, false).map_err(to_command_error)?;

    if password.trim().is_empty() {
        return Err("El usuario necesita contraseña.".to_string());
    }

    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de usuario", move || {
        create_usuario_blocking(pool, actor, usuario, password)
    })
    .await
}

fn create_usuario_blocking(
    pool: DbPool,
    actor: Usuario,
    usuario: Usuario,
    password: String,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_can_manage_usuario(&conn, &actor, None, Some(&usuario))?;

    let password_hash = hash(password, DEFAULT_COST)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    conn.execute(
        "
        INSERT INTO usuarios (
            id, email, nombre, role, sucursal_id, password_hash,
            activo, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, datetime('now'), 0)
        ",
        params![
            usuario.id,
            normalize_email_trim(&usuario.email),
            usuario.nombre,
            usuario.role,
            usuario.sucursal_id,
            password_hash,
            if usuario.activo { 1 } else { 0 }
        ],
    )
    .map_err(|error| map_write_error(error, "usuario"))
    .map_err(to_command_error)?;

    Ok(())
}

#[tauri::command]
async fn update_usuario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    usuario: Usuario,
) -> AppResult<()> {
    validate_usuario(&usuario, false).map_err(to_command_error)?;

    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de usuario", move || {
        update_usuario_blocking(pool, actor, id, usuario)
    })
    .await
}

fn update_usuario_blocking(
    pool: DbPool,
    actor: Usuario,
    id: String,
    usuario: Usuario,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let target = get_active_usuario_by_id(&conn, &id)?;
    ensure_can_manage_usuario(&conn, &actor, Some(&target), Some(&usuario))?;

    let affected = conn
        .execute(
            "
            UPDATE usuarios
            SET email = ?1,
                nombre = ?2,
                role = ?3,
                sucursal_id = ?4,
                activo = ?5,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?6 AND eliminado = 0
            ",
            params![
                normalize_email_trim(&usuario.email),
                usuario.nombre,
                usuario.role,
                usuario.sucursal_id,
                if usuario.activo { 1 } else { 0 },
                id
            ],
        )
        .map_err(|error| map_write_error(error, "usuario"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el usuario que intentas actualizar.".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn delete_usuario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de usuario", move || {
        delete_usuario_blocking(pool, actor, id)
    })
    .await
}

fn delete_usuario_blocking(pool: DbPool, actor: Usuario, id: String) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let target = get_active_usuario_by_id(&conn, &id)?;
    ensure_can_manage_usuario(&conn, &actor, Some(&target), None)?;

    let affected = conn
        .execute(
            "UPDATE usuarios SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [&id],
        )
        .map_err(|error| map_write_error(error, "usuario"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el usuario que intentas eliminar.".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn set_usuario_activo(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    activo: bool,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El cambio de estado de usuario", move || {
        set_usuario_activo_blocking(pool, actor, id, activo)
    })
    .await
}

fn set_usuario_activo_blocking(
    pool: DbPool,
    actor: Usuario,
    id: String,
    activo: bool,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let target = get_active_usuario_by_id(&conn, &id)?;
    let mut next = target.clone();
    next.activo = activo;
    ensure_can_manage_usuario(&conn, &actor, Some(&target), Some(&next))?;

    let affected = conn
        .execute(
            "
            UPDATE usuarios
            SET activo = ?1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?2 AND eliminado = 0
            ",
            params![if activo { 1 } else { 0 }, id],
        )
        .map_err(|error| map_write_error(error, "usuario"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el usuario indicado.".to_string());
    }

    Ok(())
}

fn query_sucursales(conn: &Connection, sucursal_scope: Option<&str>) -> AppResult<Vec<Sucursal>> {
    let mut sql = String::from(
        "SELECT id, nombre, direccion, telefono, codigo_postal FROM sucursales WHERE eliminado = 0",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(sucursal_id) = sucursal_scope {
        sql.push_str(" AND id = ?1");
        params_vec.push(sucursal_id.to_string());
    }
    sql.push_str(" ORDER BY nombre");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = stmt
        .query(params_from_iter(params_vec.iter()))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sucursales = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(AppError::from)
        .map_err(to_command_error)?
    {
        sucursales.push(Sucursal {
            id: row
                .get(0)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            nombre: row
                .get(1)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            direccion: row
                .get(2)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            telefono: row
                .get(3)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            codigo_postal: row
                .get(4)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
        });
    }
    Ok(sucursales)
}

#[tauri::command]
async fn get_sucursales(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Sucursal>> {
    let actor = current_session_user(&state_sesion)?;
    let scope = scoped_sucursal_for_read(&actor, None);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de sucursales", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_sucursales(&conn, scope.as_deref())
    })
    .await
}

#[tauri::command]
async fn get_sucursales_para_traspaso(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Sucursal>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de sucursales para traspaso", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_sucursales(&conn, None)
    })
    .await
}

#[tauri::command]
async fn get_sucursales_configuracion_inicial(
    state_db: tauri::State<'_, DbState>,
) -> AppResult<Vec<Sucursal>> {
    let pool = state_db.0.clone();
    run_blocking_task("La consulta inicial de sucursales", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_sucursales(&conn, None)
    })
    .await
}

#[tauri::command]
async fn get_proveedores(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Proveedor>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de proveedores", move || {
        get_proveedores_blocking(pool)
    })
    .await
}

fn get_proveedores_blocking(pool: DbPool) -> AppResult<Vec<Proveedor>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut stmt = conn
        .prepare("SELECT id, TRIM(COALESCE(nombre, '')), TRIM(COALESCE(contacto_nombre, '')), TRIM(COALESCE(telefono, '')), TRIM(COALESCE(email, '')), TRIM(COALESCE(direccion, '')) FROM proveedores WHERE eliminado = 0 ORDER BY TRIM(nombre)")
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map([], |row| {
            Ok(Proveedor {
                id: row.get(0)?,
                nombre: row.get(1)?,
                contacto_nombre: row.get(2)?,
                telefono: row.get(3)?,
                email: row.get(4)?,
                direccion: row.get(5)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut proveedores = Vec::new();
    for item in iter {
        proveedores.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(proveedores)
}

#[tauri::command]
async fn create_proveedor(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    proveedor: Proveedor,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let proveedor = Proveedor {
        id: proveedor.id.trim().to_string(),
        nombre: normalize_title_trim(&proveedor.nombre),
        contacto_nombre: normalize_title_trim(&proveedor.contacto_nombre),
        telefono: normalize_plain_trim(&proveedor.telefono),
        email: normalize_email_trim(&proveedor.email),
        direccion: normalize_title_trim(&proveedor.direccion),
    };
    validate_proveedor(&proveedor).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de proveedor", move || {
        create_proveedor_blocking(pool, proveedor)
    })
    .await
}

fn create_proveedor_blocking(pool: DbPool, proveedor: Proveedor) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(&conn, "proveedores", "proveedor", None, &proveedor.nombre)
        .map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO proveedores (
            id, nombre, contacto_nombre, telefono, email, direccion,
            sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, datetime('now'), 0)
        ",
        params![
            proveedor.id,
            proveedor.nombre,
            proveedor.contacto_nombre,
            proveedor.telefono,
            proveedor.email,
            proveedor.direccion
        ],
    )
    .map_err(|error| map_write_error(error, "proveedor"))
    .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn update_proveedor(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    proveedor: Proveedor,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let proveedor = Proveedor {
        id: id.trim().to_string(),
        nombre: normalize_title_trim(&proveedor.nombre),
        contacto_nombre: normalize_title_trim(&proveedor.contacto_nombre),
        telefono: normalize_plain_trim(&proveedor.telefono),
        email: normalize_email_trim(&proveedor.email),
        direccion: normalize_title_trim(&proveedor.direccion),
    };
    validate_proveedor(&proveedor).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de proveedor", move || {
        update_proveedor_blocking(pool, id, proveedor)
    })
    .await
}

fn update_proveedor_blocking(pool: DbPool, id: String, proveedor: Proveedor) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(
        &conn,
        "proveedores",
        "proveedor",
        Some(&id),
        &proveedor.nombre,
    )
    .map_err(to_command_error)?;
    let affected = conn
        .execute(
            "
            UPDATE proveedores
            SET nombre = ?1,
                contacto_nombre = ?2,
                telefono = ?3,
                email = ?4,
                direccion = ?5,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?6 AND eliminado = 0
            ",
            params![
                proveedor.nombre,
                proveedor.contacto_nombre,
                proveedor.telefono,
                proveedor.email,
                proveedor.direccion,
                id
            ],
        )
        .map_err(|error| map_write_error(error, "proveedor"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el proveedor que intentas actualizar.".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn delete_provider(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de proveedor", move || {
        delete_provider_blocking(pool, id)
    })
    .await
}

fn delete_provider_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let active_products: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM productos WHERE proveedor_id = ?1 AND eliminado = 0",
            [&id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if active_products > 0 {
        return Err(
            "No se puede eliminar el proveedor porque tiene productos asociados.".to_string(),
        );
    }

    let affected = conn
        .execute(
            "UPDATE proveedores SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [&id],
        )
        .map_err(|error| map_write_error(error, "proveedor"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró el proveedor que intentas eliminar.".to_string());
    }
    Ok(())
}

fn create_named_catalog_blocking(
    pool: DbPool,
    table: &'static str,
    entity: &'static str,
    id: String,
    nombre: String,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(&conn, table, entity, None, &nombre).map_err(to_command_error)?;
    let sql = format!(
        "INSERT INTO {table} (id, nombre, sincronizado, updated_at, eliminado) VALUES (?1, ?2, 0, datetime('now'), 0)"
    );
    conn.execute(&sql, params![id, nombre])
        .map_err(|error| map_write_error(error, entity))
        .map_err(to_command_error)?;
    Ok(())
}

fn update_named_catalog_blocking(
    pool: DbPool,
    table: &'static str,
    entity: &'static str,
    id: String,
    nombre: String,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(&conn, table, entity, Some(&id), &nombre)
        .map_err(to_command_error)?;
    let sql = format!(
        "UPDATE {table} SET nombre = ?1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?2 AND eliminado = 0"
    );
    let affected = conn
        .execute(&sql, params![nombre, id])
        .map_err(|error| map_write_error(error, entity))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err(format!(
            "No se encontró la {entity} que intentas actualizar."
        ));
    }
    Ok(())
}

fn delete_named_catalog_blocking(
    pool: DbPool,
    table: &'static str,
    entity: &'static str,
    product_column: &'static str,
    id: String,
) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let count_sql =
        format!("SELECT COUNT(*) FROM productos WHERE {product_column} = ?1 AND eliminado = 0");
    let active_products: i64 = conn
        .query_row(&count_sql, [&id], |row| row.get(0))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if active_products > 0 {
        return Err(format!(
            "No se puede eliminar la {entity} porque tiene productos asociados."
        ));
    }
    let update_sql = format!(
        "UPDATE {table} SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0"
    );
    conn.execute(&update_sql, [&id])
        .map_err(|error| map_write_error(error, entity))
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_marcas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Marca>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de marcas", move || get_marcas_blocking(pool)).await
}

fn get_marcas_blocking(pool: DbPool) -> AppResult<Vec<Marca>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut stmt = conn
        .prepare("SELECT id, TRIM(COALESCE(nombre, '')) FROM marcas WHERE eliminado = 0 ORDER BY TRIM(nombre)")
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map([], |row| {
            Ok(Marca {
                id: row.get(0)?,
                nombre: row.get(1)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut marcas = Vec::new();
    for item in iter {
        marcas.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(marcas)
}

#[tauri::command]
async fn create_marca(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    marca: Marca,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let marca = Marca {
        id: marca.id.trim().to_string(),
        nombre: normalize_title_trim(&marca.nombre),
    };
    validate_marca(&marca).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de marca", move || {
        create_named_catalog_blocking(pool, "marcas", "marca", marca.id, marca.nombre)
    })
    .await
}

#[tauri::command]
async fn update_marca(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    marca: Marca,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let marca = Marca {
        id: id.trim().to_string(),
        nombre: normalize_title_trim(&marca.nombre),
    };
    validate_marca(&marca).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de marca", move || {
        update_named_catalog_blocking(pool, "marcas", "marca", id, marca.nombre)
    })
    .await
}

#[tauri::command]
async fn delete_marca(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de marca", move || {
        delete_named_catalog_blocking(pool, "marcas", "marca", "marca_id", id)
    })
    .await
}

#[tauri::command]
async fn get_categorias(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Categoria>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de categorías", move || {
        get_categorias_blocking(pool)
    })
    .await
}

fn get_categorias_blocking(pool: DbPool) -> AppResult<Vec<Categoria>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut stmt = conn
        .prepare("SELECT id, TRIM(COALESCE(nombre, '')) FROM categorias WHERE eliminado = 0 ORDER BY TRIM(nombre)")
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map([], |row| {
            Ok(Categoria {
                id: row.get(0)?,
                nombre: row.get(1)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut categorias = Vec::new();
    for item in iter {
        categorias.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(categorias)
}

#[tauri::command]
async fn create_categoria(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    categoria: Categoria,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let categoria = Categoria {
        id: categoria.id.trim().to_string(),
        nombre: normalize_title_trim(&categoria.nombre),
    };
    validate_categoria(&categoria).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de categoría", move || {
        create_named_catalog_blocking(
            pool,
            "categorias",
            "categoría",
            categoria.id,
            categoria.nombre,
        )
    })
    .await
}

#[tauri::command]
async fn update_categoria(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    categoria: Categoria,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let categoria = Categoria {
        id: id.trim().to_string(),
        nombre: normalize_title_trim(&categoria.nombre),
    };
    validate_categoria(&categoria).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de categoría", move || {
        update_named_catalog_blocking(pool, "categorias", "categoría", id, categoria.nombre)
    })
    .await
}

#[tauri::command]
async fn delete_categoria(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de categoría", move || {
        delete_named_catalog_blocking(pool, "categorias", "categoría", "categoria_id", id)
    })
    .await
}

#[tauri::command]
async fn get_unidades(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<UnidadMedida>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de unidades", move || {
        get_unidades_blocking(pool)
    })
    .await
}

fn get_unidades_blocking(pool: DbPool) -> AppResult<Vec<UnidadMedida>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut stmt = conn
        .prepare("SELECT id, TRIM(COALESCE(nombre, '')), TRIM(COALESCE(clave_sat, '')) FROM unidades WHERE eliminado = 0 ORDER BY TRIM(nombre)")
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map([], |row| {
            Ok(UnidadMedida {
                id: row.get(0)?,
                nombre: row.get(1)?,
                clave_sat: row.get(2)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut unidades = Vec::new();
    for item in iter {
        unidades.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(unidades)
}

#[tauri::command]
async fn create_unidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    unidad: UnidadMedida,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let unidad = UnidadMedida {
        id: unidad.id.trim().to_string(),
        nombre: normalize_title_trim(&unidad.nombre),
        clave_sat: normalize_upper_trim(&unidad.clave_sat),
    };
    validate_unidad(&unidad).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de unidad", move || {
        create_unidad_blocking(pool, unidad)
    })
    .await
}

fn create_unidad_blocking(pool: DbPool, unidad: UnidadMedida) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(&conn, "unidades", "unidad", None, &unidad.nombre)
        .map_err(to_command_error)?;
    conn.execute(
        "INSERT INTO unidades (id, nombre, clave_sat, sincronizado, updated_at, eliminado) VALUES (?1, ?2, ?3, 0, datetime('now'), 0)",
        params![unidad.id, unidad.nombre, unidad.clave_sat],
    )
    .map_err(|error| map_write_error(error, "unidad"))
    .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn update_unidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    unidad: UnidadMedida,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let unidad = UnidadMedida {
        id: id.trim().to_string(),
        nombre: normalize_title_trim(&unidad.nombre),
        clave_sat: normalize_upper_trim(&unidad.clave_sat),
    };
    validate_unidad(&unidad).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de unidad", move || {
        update_unidad_blocking(pool, id, unidad)
    })
    .await
}

fn update_unidad_blocking(pool: DbPool, id: String, unidad: UnidadMedida) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_unique_catalog_name(&conn, "unidades", "unidad", Some(&id), &unidad.nombre)
        .map_err(to_command_error)?;
    let affected = conn
        .execute(
            "
            UPDATE unidades
            SET nombre = ?1,
                clave_sat = ?2,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?3 AND eliminado = 0
            ",
            params![unidad.nombre, unidad.clave_sat, id],
        )
        .map_err(|error| map_write_error(error, "unidad"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró la unidad que intentas actualizar.".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn delete_unidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de unidad", move || {
        delete_named_catalog_blocking(pool, "unidades", "unidad", "unidad_id", id)
    })
    .await
}

#[tauri::command]
fn get_clientes(
    state_db: tauri::State<DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<String>,
) -> AppResult<Vec<Cliente>> {
    current_session_user(&state_sesion)?;
    let conn = get_conn(&state_db).map_err(to_command_error)?;
    let filtro = filtro
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty());

    fn map_cliente_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Cliente> {
        let nombre: String = row.get(1)?;
        let mut nombres: String = row.get(8)?;
        let mut apellido_paterno: String = row.get(9)?;
        let mut apellido_materno: String = row.get(10)?;
        if nombres.trim().is_empty() && apellido_paterno.trim().is_empty() && !nombre.trim().is_empty() {
            let (fallback_nombres, fallback_apellido_paterno, fallback_apellido_materno) =
                split_cliente_nombre(&nombre);
            nombres = fallback_nombres;
            apellido_paterno = fallback_apellido_paterno;
            apellido_materno = fallback_apellido_materno;
        }
        Ok(Cliente {
            id: row.get(0)?,
            nombre,
            nombres,
            apellido_paterno,
            apellido_materno,
            telefono: row.get(2)?,
            direccion: row.get(3)?,
            limite_credito: row.get(4)?,
            saldo_deudor: row.get(5)?,
            tipo_cliente: row.get(6)?,
            dias_credito: row.get(7)?,
        })
    }

    let mut stmt = conn
        .prepare(if filtro.is_some() {
            "SELECT id, TRIM(COALESCE(nombre, '')), TRIM(COALESCE(telefono, '')), TRIM(COALESCE(direccion, '')), limite_credito, saldo_deudor, COALESCE(tipo_cliente, 'CONSUMIDOR'), COALESCE(dias_credito, 0), TRIM(COALESCE(nombres, '')), TRIM(COALESCE(apellido_paterno, '')), TRIM(COALESCE(apellido_materno, '')) FROM clientes WHERE eliminado = 0 AND (LOWER(TRIM(nombre)) LIKE ?1 OR LOWER(TRIM(COALESCE(nombres, ''))) LIKE ?1 OR LOWER(TRIM(COALESCE(apellido_paterno, ''))) LIKE ?1 OR LOWER(TRIM(COALESCE(apellido_materno, ''))) LIKE ?1 OR LOWER(TRIM(telefono)) LIKE ?1 OR LOWER(id) LIKE ?1) ORDER BY TRIM(nombre) LIMIT 50"
        } else {
            "SELECT id, TRIM(COALESCE(nombre, '')), TRIM(COALESCE(telefono, '')), TRIM(COALESCE(direccion, '')), limite_credito, saldo_deudor, COALESCE(tipo_cliente, 'CONSUMIDOR'), COALESCE(dias_credito, 0), TRIM(COALESCE(nombres, '')), TRIM(COALESCE(apellido_paterno, '')), TRIM(COALESCE(apellido_materno, '')) FROM clientes WHERE eliminado = 0 ORDER BY TRIM(nombre)"
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut clientes = Vec::new();
    if let Some(filtro) = filtro {
        let like = format!("%{}%", filtro);
        let iter = stmt
            .query_map([like], map_cliente_row)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            clientes.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    } else {
        let iter = stmt
            .query_map([], map_cliente_row)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            clientes.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    }
    Ok(clientes)
}

#[tauri::command]
async fn create_cliente(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    cliente: Cliente,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let nombre_base = normalize_title_trim(&cliente.nombre);
    let mut nombres = normalize_title_trim(&cliente.nombres);
    let mut apellido_paterno = normalize_title_trim(&cliente.apellido_paterno);
    let mut apellido_materno = normalize_title_trim(&cliente.apellido_materno);
    if nombres.is_empty() && apellido_paterno.is_empty() && !nombre_base.is_empty() {
        let (fallback_nombres, fallback_apellido_paterno, fallback_apellido_materno) =
            split_cliente_nombre(&nombre_base);
        nombres = fallback_nombres;
        apellido_paterno = fallback_apellido_paterno;
        apellido_materno = fallback_apellido_materno;
    }
    let nombre_completo = build_cliente_nombre_completo(&nombres, &apellido_paterno, &apellido_materno);
    let cliente = Cliente {
        id: cliente.id.trim().to_string(),
        nombre: nombre_completo,
        nombres,
        apellido_paterno,
        apellido_materno,
        telefono: normalize_plain_trim(&cliente.telefono),
        direccion: normalize_title_trim(&cliente.direccion),
        limite_credito: normalize_money(cliente.limite_credito, "El límite de crédito", true)
            .map_err(to_command_error)?,
        saldo_deudor: 0.0,
        tipo_cliente: normalize_upper_trim(&cliente.tipo_cliente),
        dias_credito: cliente.dias_credito.max(0),
    };
    validate_cliente(&cliente).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de cliente", move || {
        create_cliente_blocking(pool, cliente)
    })
    .await
}

fn create_cliente_blocking(pool: DbPool, cliente: Cliente) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO clientes (
            id, nombre, nombres, apellido_paterno, apellido_materno, telefono, direccion, limite_credito, saldo_deudor,
            tipo_cliente, dias_credito,
            sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, 0, datetime('now'), 0)
        ",
        params![
            cliente.id,
            cliente.nombre,
            cliente.nombres,
            cliente.apellido_paterno,
            cliente.apellido_materno,
            cliente.telefono,
            cliente.direccion,
            cliente.limite_credito,
            cliente.tipo_cliente,
            cliente.dias_credito
        ],
    )
    .map_err(|error| map_write_error(error, "cliente"))
    .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn update_cliente(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    cliente: Cliente,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let nombre_base = normalize_title_trim(&cliente.nombre);
    let mut nombres = normalize_title_trim(&cliente.nombres);
    let mut apellido_paterno = normalize_title_trim(&cliente.apellido_paterno);
    let mut apellido_materno = normalize_title_trim(&cliente.apellido_materno);
    if nombres.is_empty() && apellido_paterno.is_empty() && !nombre_base.is_empty() {
        let (fallback_nombres, fallback_apellido_paterno, fallback_apellido_materno) =
            split_cliente_nombre(&nombre_base);
        nombres = fallback_nombres;
        apellido_paterno = fallback_apellido_paterno;
        apellido_materno = fallback_apellido_materno;
    }
    let nombre_completo = build_cliente_nombre_completo(&nombres, &apellido_paterno, &apellido_materno);
    let cliente = Cliente {
        id: id.trim().to_string(),
        nombre: nombre_completo,
        nombres,
        apellido_paterno,
        apellido_materno,
        telefono: normalize_plain_trim(&cliente.telefono),
        direccion: normalize_title_trim(&cliente.direccion),
        limite_credito: normalize_money(cliente.limite_credito, "El límite de crédito", true)
            .map_err(to_command_error)?,
        saldo_deudor: cliente.saldo_deudor,
        tipo_cliente: normalize_upper_trim(&cliente.tipo_cliente),
        dias_credito: cliente.dias_credito.max(0),
    };
    validate_cliente(&cliente).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de cliente", move || {
        update_cliente_blocking(pool, cliente)
    })
    .await
}

fn update_cliente_blocking(pool: DbPool, cliente: Cliente) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let saldo_actual: f64 = conn
        .query_row(
            "SELECT COALESCE(saldo_deudor, 0) FROM clientes WHERE id = ?1 AND eliminado = 0",
            [&cliente.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?
        .ok_or_else(|| "No se encontró el cliente que intentas actualizar.".to_string())?;
    if cliente.limite_credito > 0.0
        && round_money(cliente.limite_credito) < round_money(saldo_actual)
    {
        return Err(format!(
            "El límite de crédito no puede ser menor al saldo deudor actual (${:.2}).",
            saldo_actual
        ));
    }

    let affected = conn
        .execute(
            "
            UPDATE clientes
            SET nombre = ?1,
                nombres = ?2,
                apellido_paterno = ?3,
                apellido_materno = ?4,
                telefono = ?5,
                direccion = ?6,
                limite_credito = ?7,
                tipo_cliente = ?8,
                dias_credito = ?9,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?10
              AND eliminado = 0
              AND (?7 = 0 OR ROUND(?7, 2) >= ROUND(COALESCE(saldo_deudor, 0), 2))
            ",
            params![
                cliente.nombre,
                cliente.nombres,
                cliente.apellido_paterno,
                cliente.apellido_materno,
                cliente.telefono,
                cliente.direccion,
                cliente.limite_credito,
                cliente.tipo_cliente,
                cliente.dias_credito,
                cliente.id
            ],
        )
        .map_err(|error| map_write_error(error, "cliente"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el cliente que intentas actualizar.".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn delete_cliente(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de cliente", move || {
        delete_cliente_blocking(pool, id)
    })
    .await
}

fn delete_cliente_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let saldo: f64 = conn
        .query_row(
            "SELECT COALESCE(saldo_deudor, 0) FROM clientes WHERE id = ?1 AND eliminado = 0",
            [&id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if saldo > 0.0 {
        return Err("No se puede eliminar cliente con saldo deudor pendiente.".to_string());
    }

    let affected = conn
        .execute(
            "UPDATE clientes SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [&id],
        )
        .map_err(|error| map_write_error(error, "cliente"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró el cliente que intentas eliminar.".to_string());
    }
    Ok(())
}

#[tauri::command]
fn get_cliente_datos_fiscales(
    state_db: tauri::State<DbState>,
    state_sesion: tauri::State<SesionActual>,
    cliente_id: String,
) -> AppResult<Option<ClienteDatosFiscales>> {
    require_admin_or_superadmin(&state_sesion)?;
    if cliente_id.trim().is_empty() {
        return Err("Falta el cliente para consultar datos fiscales.".to_string());
    }

    let conn = get_conn(&state_db).map_err(to_command_error)?;
    conn.query_row(
        "
        SELECT cliente_id, rfc, razon_social, regimen_fiscal, codigo_postal
        FROM clientes_datos_fiscales
        WHERE cliente_id = ?1
        ",
        [&cliente_id],
        |row| {
            Ok(ClienteDatosFiscales {
                cliente_id: row.get(0)?,
                rfc: row.get(1)?,
                razon_social: row.get(2)?,
                regimen_fiscal: row.get(3)?,
                codigo_postal: row.get(4)?,
            })
        },
    )
    .optional()
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[tauri::command]
async fn guardar_cliente_datos_fiscales(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    datos: ClienteDatosFiscales,
) -> AppResult<ClienteDatosFiscales> {
    require_admin_or_superadmin(&state_sesion)?;
    let datos = ClienteDatosFiscales {
        cliente_id: datos.cliente_id.trim().to_string(),
        rfc: normalize_upper_trim(&datos.rfc),
        razon_social: datos.razon_social.trim().to_string(),
        regimen_fiscal: datos.regimen_fiscal.trim().to_string(),
        codigo_postal: datos.codigo_postal.trim().to_string(),
    };
    validate_cliente_datos_fiscales(&datos).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de datos fiscales del cliente", move || {
        guardar_cliente_datos_fiscales_blocking(pool, datos)
    })
    .await
}

fn guardar_cliente_datos_fiscales_blocking(
    pool: DbPool,
    datos: ClienteDatosFiscales,
) -> AppResult<ClienteDatosFiscales> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let cliente_exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM clientes WHERE id = ?1 AND eliminado = 0",
            [&datos.cliente_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if cliente_exists == 0 {
        return Err("El cliente no existe.".to_string());
    }

    conn.execute(
        "
        INSERT INTO clientes_datos_fiscales (
            cliente_id, rfc, razon_social, regimen_fiscal, codigo_postal,
            sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 0, datetime('now'))
        ON CONFLICT(cliente_id) DO UPDATE SET
            rfc = excluded.rfc,
            razon_social = excluded.razon_social,
            regimen_fiscal = excluded.regimen_fiscal,
            codigo_postal = excluded.codigo_postal,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        params![
            datos.cliente_id,
            datos.rfc,
            datos.razon_social,
            datos.regimen_fiscal,
            datos.codigo_postal
        ],
    )
    .map_err(|error| map_write_error(error, "datos fiscales del cliente"))
    .map_err(to_command_error)?;

    Ok(datos)
}

#[tauri::command]
async fn registrar_abono(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    abono: credit::CreditPaymentInput,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de abono de crédito", move || {
        credit::register_payment(pool, actor.id, actor.sucursal_id, abono).map_err(to_command_error)
    })
    .await
}

#[tauri::command]
async fn buscar_productos_para_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
    query: String,
    proveedor_id: Option<String>,
) -> AppResult<Vec<ProductoConStock>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La búsqueda de productos para compra", move || {
        buscar_productos_para_compra_blocking(pool, sucursal_id, query, proveedor_id)
    })
    .await
}

fn buscar_productos_para_compra_blocking(
    pool: DbPool,
    sucursal_id: String,
    exact_query: String,
    proveedor_id: Option<String>,
) -> AppResult<Vec<ProductoConStock>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let prefix_pattern = format!("{}%", exact_query);
    let contains_pattern = format!("%{}%", exact_query);

    let proveedor_filter = if proveedor_id.as_ref().is_some_and(|id| !id.is_empty()) {
        " AND p.proveedor_id = ?5"
    } else {
        ""
    };

    let sql = format!(
        "
        SELECT
            p.id,
            TRIM(COALESCE(p.codigo_barras, '')),
            TRIM(COALESCE(p.codigo_proveedor, '')),
            TRIM(COALESCE(p.proveedor_id, '')),
            TRIM(COALESCE(p.clave_producto, '')),
            TRIM(COALESCE(p.descripcion, '')),
          COALESCE(m.nombre, ''),
            COALESCE(c.nombre, ''),
            COALESCE(u.nombre, ''),
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS precio_costo_local,
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS costo_promedio,
            COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta) AS precio_venta_local,
            TRIM(COALESCE(p.sat_clave_prod_serv, '')),
            TRIM(COALESCE(p.sat_clave_unidad, '')),
            COALESCE(i.sucursal_id, ?1) AS sucursal_id,
            COALESCE(i.stock, 0) AS stock,
            COALESCE(i.stock_minimo, 0) AS stock_minimo,
            COALESCE(p.mayoreo_apartir, 0),
            COALESCE(p.a_granel, 0),
            COALESCE(p.no_en_catalogo, 0),
            COALESCE(p.ventas_negativas, 0),
            COALESCE(p.requiere_trazabilidad, 0),
            p.caducidad,
            TRIM(COALESCE(p.descripcion_catalogo, '')),
            TRIM(COALESCE(p.unidad_compra, '')),
            TRIM(COALESCE(p.unidad_venta, '')),
            COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
            TRIM(COALESCE(p.margen_mercado, '')),
            COALESCE(p.caja_inner, 0),
            COALESCE(p.caja_master, 0),
            COALESCE(p.precio_base, 0),
            COALESCE(p.precio_minimo_venta, 0),
            COALESCE(p.es_alta_rotacion, 0),
            COALESCE(NULLIF(i.precio_distribuidor, 0), p.precio_distribuidor_con_iva),
            COALESCE(NULLIF(i.precio_mayoreo, 0), p.precio_mayoreo_con_iva),
            COALESCE(p.precio_publico_con_iva, 0),
            COALESCE(NULLIF(i.precio_medio_mayoreo, 0), p.precio_medio_mayoreo_con_iva),
            COALESCE(p.precio_distribuidor_sin_iva, 0),
            COALESCE(p.precio_mayoreo_sin_iva, 0),
            COALESCE(p.precio_publico_sin_iva, 0),
            COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
            TRIM(COALESCE(p.familia_codigo, '')),
            TRIM(COALESCE(p.familia_descripcion, '')),
            COALESCE(p.peso_kg, 0),
            COALESCE(p.volumen_cm3, 0),
            COALESCE(p.marca_id, ''),
            COALESCE(p.categoria_id, ''),
            COALESCE(p.unidad_id, ''),
            COALESCE(i.tiene_caducidad, 0),
            i.ultima_fecha_ingreso,
            i.fecha_caducidad,
            COALESCE(i.precio_distribuidor, 0),
            COALESCE(i.precio_mayoreo, 0),
            COALESCE(i.precio_medio_mayoreo, 0)
        FROM productos p
            LEFT JOIN inventario_sucursal i ON i.producto_id = p.id AND i.sucursal_id = ?1 AND i.eliminado = 0
            LEFT JOIN marcas m ON m.id = p.marca_id
            LEFT JOIN categorias c ON c.id = p.categoria_id
            LEFT JOIN unidades u ON u.id = p.unidad_id
            WHERE p.eliminado = 0
              AND (
                p.codigo_barras = ?2
                OR p.id = ?2
                OR p.codigo_proveedor = ?2
                OR p.clave_producto = ?2
                OR p.codigo_barras LIKE ?3 COLLATE NOCASE
                OR p.id LIKE ?3 COLLATE NOCASE
                OR p.codigo_proveedor LIKE ?3 COLLATE NOCASE
                OR p.clave_producto LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?3 COLLATE NOCASE
                OR m.nombre LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?4 COLLATE NOCASE
              ){proveedor_filter}
            ORDER BY
                CASE
                    WHEN p.codigo_barras = ?2 THEN 0
                    WHEN p.id = ?2 THEN 1
                    WHEN p.codigo_proveedor = ?2 THEN 2
                    WHEN p.clave_producto = ?2 THEN 3
                    WHEN p.codigo_barras LIKE ?3 COLLATE NOCASE THEN 4
                    WHEN p.id LIKE ?3 COLLATE NOCASE THEN 5
                    WHEN p.codigo_proveedor LIKE ?3 COLLATE NOCASE THEN 6
                    WHEN p.clave_producto LIKE ?3 COLLATE NOCASE THEN 7
                    WHEN p.descripcion LIKE ?3 COLLATE NOCASE THEN 8
                    WHEN m.nombre LIKE ?3 COLLATE NOCASE THEN 9
                    ELSE 10
                END,
                p.descripcion COLLATE NOCASE
            LIMIT 10
        ",
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = if proveedor_filter.is_empty() {
        stmt.query_map(
            params![sucursal_id, exact_query, prefix_pattern, contains_pattern],
            map_producto_con_stock,
        )
    } else {
        let pid = proveedor_id.unwrap_or_default();
        stmt.query_map(
            params![sucursal_id, exact_query, prefix_pattern, contains_pattern, pid],
            map_producto_con_stock,
        )
    }
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut productos = Vec::new();
    for item in iter {
        productos.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(productos)
}

#[tauri::command]
async fn buscar_productos_por_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
    query: String,
) -> AppResult<Vec<ProductoConStock>> {
    let actor = current_session_user(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La búsqueda de productos por sucursal", move || {
        buscar_productos_por_sucursal_blocking(pool, sucursal_id, query)
    })
    .await
}

fn buscar_productos_por_sucursal_blocking(
    pool: DbPool,
    sucursal_id: String,
    exact_query: String,
) -> AppResult<Vec<ProductoConStock>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let prefix_pattern = format!("{}%", exact_query);
    let contains_pattern = format!("%{}%", exact_query);

    let mut stmt = conn
        .prepare(
            "
            SELECT
                p.id,
                TRIM(COALESCE(p.codigo_barras, '')),
                TRIM(COALESCE(p.codigo_proveedor, '')),
                TRIM(COALESCE(p.proveedor_id, '')),
                TRIM(COALESCE(p.clave_producto, '')),
                TRIM(COALESCE(p.descripcion, '')),
                COALESCE(m.nombre, ''),
                COALESCE(c.nombre, ''),
                COALESCE(u.nombre, ''),
                COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS precio_costo_local,
                COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS costo_promedio,
                COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta) AS precio_venta_local,
                TRIM(COALESCE(p.sat_clave_prod_serv, '')),
                TRIM(COALESCE(p.sat_clave_unidad, '')),
                i.sucursal_id,
                i.stock,
                i.stock_minimo,
                COALESCE(p.mayoreo_apartir, 0),
                COALESCE(p.a_granel, 0),
                COALESCE(p.no_en_catalogo, 0),
                COALESCE(p.ventas_negativas, 0),
                COALESCE(p.requiere_trazabilidad, 0),
                p.caducidad,
                TRIM(COALESCE(p.descripcion_catalogo, '')),
                TRIM(COALESCE(p.unidad_compra, '')),
                TRIM(COALESCE(p.unidad_venta, '')),
                COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                TRIM(COALESCE(p.margen_mercado, '')),
                COALESCE(p.caja_inner, 0),
                COALESCE(p.caja_master, 0),
                COALESCE(p.precio_base, 0),
                COALESCE(p.precio_minimo_venta, 0),
                COALESCE(p.es_alta_rotacion, 0),
                COALESCE(NULLIF(i.precio_distribuidor, 0), p.precio_distribuidor_con_iva),
                COALESCE(NULLIF(i.precio_mayoreo, 0), p.precio_mayoreo_con_iva),
                COALESCE(p.precio_publico_con_iva, 0),
                COALESCE(NULLIF(i.precio_medio_mayoreo, 0), p.precio_medio_mayoreo_con_iva),
                COALESCE(p.precio_distribuidor_sin_iva, 0),
                COALESCE(p.precio_mayoreo_sin_iva, 0),
                COALESCE(p.precio_publico_sin_iva, 0),
                COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
                TRIM(COALESCE(p.familia_codigo, '')),
                TRIM(COALESCE(p.familia_descripcion, '')),
                COALESCE(p.peso_kg, 0),
                COALESCE(p.volumen_cm3, 0),
            COALESCE(p.marca_id, ''),
            COALESCE(p.categoria_id, ''),
            COALESCE(p.unidad_id, ''),
            COALESCE(i.tiene_caducidad, 0),
            i.ultima_fecha_ingreso,
            i.fecha_caducidad,
            COALESCE(i.precio_distribuidor, 0),
            COALESCE(i.precio_mayoreo, 0),
            COALESCE(i.precio_medio_mayoreo, 0)
        FROM productos p
        INNER JOIN inventario_sucursal i ON i.producto_id = p.id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE i.sucursal_id = ?1
          AND p.eliminado = 0
          AND i.eliminado = 0
          AND (
                p.codigo_barras = ?2
                OR p.codigo_proveedor = ?2
                OR p.clave_producto = ?2
                OR p.codigo_barras LIKE ?3 COLLATE NOCASE
                OR p.codigo_proveedor LIKE ?3 COLLATE NOCASE
                OR p.clave_producto LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?3 COLLATE NOCASE
                OR m.nombre LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?4 COLLATE NOCASE
              )
            ORDER BY
                CASE
                    WHEN p.codigo_barras = ?2 THEN 0
                    WHEN p.codigo_proveedor = ?2 THEN 1
                    WHEN p.clave_producto = ?2 THEN 2
                    WHEN p.codigo_barras LIKE ?3 COLLATE NOCASE THEN 3
                    WHEN p.codigo_proveedor LIKE ?3 COLLATE NOCASE THEN 4
                    WHEN p.clave_producto LIKE ?3 COLLATE NOCASE THEN 5
                    WHEN p.descripcion LIKE ?3 COLLATE NOCASE THEN 6
                    WHEN m.nombre LIKE ?3 COLLATE NOCASE THEN 7
                    ELSE 8
                END,
                p.descripcion COLLATE NOCASE
            LIMIT 10
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map(
            params![sucursal_id, exact_query, prefix_pattern, contains_pattern],
            map_producto_con_stock,
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut productos = Vec::new();
    for item in iter {
        let mut product = item.map_err(AppError::from).map_err(to_command_error)?;
        apply_active_promotion(&conn, &mut product).map_err(to_command_error)?;
        productos.push(product);
    }

    Ok(productos)
}

#[tauri::command]
async fn get_productos_por_sucursal_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
    query: String,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoInventarioPage> {
    let actor = current_session_user(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let (page, page_size) = normalize_page_args(page, page_size);
    let query = query.trim().to_string();
    let pool = state_db.0.clone();
    run_blocking_task(
        "La consulta paginada de inventario por sucursal",
        move || get_productos_por_sucursal_page_blocking(pool, sucursal_id, query, page, page_size),
    )
    .await
}

fn get_productos_por_sucursal_page_blocking(
    pool: DbPool,
    sucursal_id: String,
    query: String,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoInventarioPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let offset = page * page_size;
    let exact_query = query;
    let prefix_pattern = format!("{}%", exact_query);
    let contains_pattern = format!("%{}%", exact_query);

    let total: i64 = if exact_query.is_empty() {
        conn.query_row(
            "
            SELECT COUNT(*)
            FROM productos p
            INNER JOIN inventario_sucursal i ON i.producto_id = p.id
            WHERE i.sucursal_id = ?1
              AND p.eliminado = 0
              AND i.eliminado = 0
            ",
            [&sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?
    } else {
        conn.query_row(
            "
            SELECT COUNT(*)
            FROM productos p
            INNER JOIN inventario_sucursal i ON i.producto_id = p.id
            LEFT JOIN marcas m ON m.id = p.marca_id
            LEFT JOIN categorias c ON c.id = p.categoria_id
            LEFT JOIN unidades u ON u.id = p.unidad_id
            WHERE i.sucursal_id = ?1
              AND p.eliminado = 0
              AND i.eliminado = 0
              AND (
                p.codigo_barras = ?2
                OR p.id = ?2
                OR p.codigo_proveedor = ?2
                OR p.clave_producto = ?2
                OR p.codigo_barras LIKE ?3 COLLATE NOCASE
                OR p.id LIKE ?3 COLLATE NOCASE
                OR p.codigo_proveedor LIKE ?3 COLLATE NOCASE
                OR p.clave_producto LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?3 COLLATE NOCASE
                OR m.nombre LIKE ?3 COLLATE NOCASE
                OR c.nombre LIKE ?3 COLLATE NOCASE
                OR u.nombre LIKE ?3 COLLATE NOCASE
                OR p.descripcion LIKE ?4 COLLATE NOCASE
              )
            ",
            params![sucursal_id, exact_query, prefix_pattern, contains_pattern],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?
    };

    let sql = if exact_query.is_empty() {
        "
        SELECT
            p.id,
            TRIM(COALESCE(p.codigo_barras, '')),
            TRIM(COALESCE(p.codigo_proveedor, '')),
            TRIM(COALESCE(p.proveedor_id, '')),
            TRIM(COALESCE(p.clave_producto, '')),
            TRIM(COALESCE(p.descripcion, '')),
            COALESCE(m.nombre, ''),
            COALESCE(c.nombre, ''),
            COALESCE(u.nombre, ''),
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS precio_costo_local,
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS costo_promedio,
            COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta) AS precio_venta_local,
            TRIM(COALESCE(p.sat_clave_prod_serv, '')),
            TRIM(COALESCE(p.sat_clave_unidad, '')),
            i.sucursal_id,
            i.stock,
            i.stock_minimo,
            COALESCE(p.mayoreo_apartir, 0),
            COALESCE(p.a_granel, 0),
            COALESCE(p.no_en_catalogo, 0),
            COALESCE(p.ventas_negativas, 0),
            COALESCE(p.requiere_trazabilidad, 0),
            p.caducidad,
            TRIM(COALESCE(p.descripcion_catalogo, '')),
            TRIM(COALESCE(p.unidad_compra, '')),
            TRIM(COALESCE(p.unidad_venta, '')),
            COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
            TRIM(COALESCE(p.margen_mercado, '')),
            COALESCE(p.caja_inner, 0),
            COALESCE(p.caja_master, 0),
            COALESCE(p.precio_base, 0),
            COALESCE(p.precio_minimo_venta, 0),
            COALESCE(p.es_alta_rotacion, 0),
            COALESCE(NULLIF(i.precio_distribuidor, 0), p.precio_distribuidor_con_iva),
            COALESCE(NULLIF(i.precio_mayoreo, 0), p.precio_mayoreo_con_iva),
            COALESCE(p.precio_publico_con_iva, 0),
            COALESCE(NULLIF(i.precio_medio_mayoreo, 0), p.precio_medio_mayoreo_con_iva),
            COALESCE(p.precio_distribuidor_sin_iva, 0),
            COALESCE(p.precio_mayoreo_sin_iva, 0),
            COALESCE(p.precio_publico_sin_iva, 0),
            COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
            COALESCE(p.familia_codigo, ''),
            COALESCE(p.familia_descripcion, ''),
            COALESCE(p.peso_kg, 0),
            COALESCE(p.volumen_cm3, 0),
            COALESCE(p.marca_id, ''),
            COALESCE(p.categoria_id, ''),
            COALESCE(p.unidad_id, ''),
            COALESCE(i.tiene_caducidad, 0),
            i.ultima_fecha_ingreso,
            i.fecha_caducidad,
            COALESCE(i.precio_distribuidor, 0),
            COALESCE(i.precio_mayoreo, 0),
            COALESCE(i.precio_medio_mayoreo, 0)
        FROM productos p
        INNER JOIN inventario_sucursal i ON i.producto_id = p.id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE i.sucursal_id = ?1
          AND p.eliminado = 0
          AND i.eliminado = 0
        ORDER BY p.descripcion COLLATE NOCASE
        LIMIT ?2 OFFSET ?3
        "
    } else {
        "
        SELECT
            p.id,
            TRIM(COALESCE(p.codigo_barras, '')),
            TRIM(COALESCE(p.codigo_proveedor, '')),
            TRIM(COALESCE(p.proveedor_id, '')),
            TRIM(COALESCE(p.clave_producto, '')),
            TRIM(COALESCE(p.descripcion, '')),
            COALESCE(m.nombre, ''),
            COALESCE(c.nombre, ''),
            COALESCE(u.nombre, ''),
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS precio_costo_local,
            COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS costo_promedio,
            COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta) AS precio_venta_local,
            TRIM(COALESCE(p.sat_clave_prod_serv, '')),
            TRIM(COALESCE(p.sat_clave_unidad, '')),
            i.sucursal_id,
            i.stock,
            i.stock_minimo,
            COALESCE(p.mayoreo_apartir, 0),
            COALESCE(p.a_granel, 0),
            COALESCE(p.no_en_catalogo, 0),
            COALESCE(p.ventas_negativas, 0),
            COALESCE(p.requiere_trazabilidad, 0),
            p.caducidad,
            TRIM(COALESCE(p.descripcion_catalogo, '')),
            TRIM(COALESCE(p.unidad_compra, '')),
            TRIM(COALESCE(p.unidad_venta, '')),
            COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
            TRIM(COALESCE(p.margen_mercado, '')),
            COALESCE(p.caja_inner, 0),
            COALESCE(p.caja_master, 0),
            COALESCE(p.precio_base, 0),
            COALESCE(p.precio_minimo_venta, 0),
            COALESCE(p.es_alta_rotacion, 0),
            COALESCE(NULLIF(i.precio_distribuidor, 0), p.precio_distribuidor_con_iva),
            COALESCE(NULLIF(i.precio_mayoreo, 0), p.precio_mayoreo_con_iva),
            COALESCE(p.precio_publico_con_iva, 0),
            COALESCE(NULLIF(i.precio_medio_mayoreo, 0), p.precio_medio_mayoreo_con_iva),
            COALESCE(p.precio_distribuidor_sin_iva, 0),
            COALESCE(p.precio_mayoreo_sin_iva, 0),
            COALESCE(p.precio_publico_sin_iva, 0),
            COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
            COALESCE(p.familia_codigo, ''),
            COALESCE(p.familia_descripcion, ''),
            COALESCE(p.peso_kg, 0),
            COALESCE(p.volumen_cm3, 0),
            COALESCE(p.marca_id, ''),
            COALESCE(p.categoria_id, ''),
            COALESCE(p.unidad_id, ''),
            COALESCE(i.tiene_caducidad, 0),
            i.ultima_fecha_ingreso,
            i.fecha_caducidad,
            COALESCE(i.precio_distribuidor, 0),
            COALESCE(i.precio_mayoreo, 0),
            COALESCE(i.precio_medio_mayoreo, 0)
        FROM productos p
        INNER JOIN inventario_sucursal i ON i.producto_id = p.id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE i.sucursal_id = ?1
          AND p.eliminado = 0
          AND i.eliminado = 0
          AND (
            p.codigo_barras = ?2
            OR p.codigo_proveedor = ?2
                OR p.clave_producto = ?2
                OR p.id = ?2
                OR p.codigo_barras LIKE ?3 COLLATE NOCASE
            OR p.codigo_proveedor LIKE ?3 COLLATE NOCASE
            OR p.clave_producto LIKE ?3 COLLATE NOCASE
            OR p.descripcion LIKE ?3 COLLATE NOCASE
            OR m.nombre LIKE ?3 COLLATE NOCASE
            OR c.nombre LIKE ?3 COLLATE NOCASE
            OR u.nombre LIKE ?3 COLLATE NOCASE
            OR p.descripcion LIKE ?4 COLLATE NOCASE
          )
        ORDER BY
            CASE
                    WHEN p.codigo_barras = ?2 THEN 0
                    WHEN p.id = ?2 THEN 1
                    WHEN p.codigo_proveedor = ?2 THEN 2
                    WHEN p.clave_producto = ?2 THEN 3
                    WHEN p.codigo_barras LIKE ?3 COLLATE NOCASE THEN 4
                    WHEN p.id LIKE ?3 COLLATE NOCASE THEN 5
                    WHEN p.codigo_proveedor LIKE ?3 COLLATE NOCASE THEN 6
                    WHEN p.clave_producto LIKE ?3 COLLATE NOCASE THEN 7
                    WHEN p.descripcion LIKE ?3 COLLATE NOCASE THEN 8
                    WHEN m.nombre LIKE ?3 COLLATE NOCASE THEN 9
                    ELSE 10
            END,
            p.descripcion COLLATE NOCASE
        LIMIT ?5 OFFSET ?6
        "
    };

    let mut stmt = conn
        .prepare(sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = if exact_query.is_empty() {
        stmt.query_map(
            params![sucursal_id, page_size, offset],
            map_producto_con_stock,
        )
    } else {
        stmt.query_map(
            params![
                sucursal_id,
                exact_query,
                prefix_pattern,
                contains_pattern,
                page_size,
                offset
            ],
            map_producto_con_stock,
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        let mut product = item.map_err(AppError::from).map_err(to_command_error)?;
        apply_active_promotion(&conn, &mut product).map_err(to_command_error)?;
        rows.push(product);
    }

    Ok(ProductoInventarioPage { rows, total })
}

#[tauri::command]
async fn asegurar_producto_venta_diversa(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
) -> AppResult<ProductoConStock> {
    let user = current_session_user(&state_sesion)?;
    if !is_superadmin(&user) && user.sucursal_id != sucursal_id {
        return Err("No puedes crear venta rápida para otra sucursal.".to_string());
    }
    let effective_sucursal_id = if is_superadmin(&user) {
        sucursal_id
    } else {
        user.sucursal_id.clone()
    };
    let pool2 = state_db.0.clone();
    run_blocking_task("La preparación del producto de venta diversa", move || {
        asegurar_producto_venta_diversa_blocking(pool2, effective_sucursal_id)
    })
    .await
}

fn asegurar_producto_venta_diversa_blocking(
    pool: DbPool,
    sucursal_id: String,
) -> AppResult<ProductoConStock> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    // Verificar que la sucursal existe antes de iniciar la transacción
    let s_exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
        [&sucursal_id],
        |row| row.get(0),
    ).map_err(AppError::from).map_err(to_command_error)?;
    if s_exists == 0 {
        let debug = format!("sucursal_id='{}' (len={}) no existe en sucursales", sucursal_id, sucursal_id.len());
        return Err(format!("Error de FK: {}. Cierra sesión y vuelve a iniciar para actualizar.", debug));
    }

    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    tx.execute(
        "
        INSERT INTO proveedores (
            id, nombre, contacto_nombre, telefono, email, direccion, eliminado, sincronizado, updated_at
        ) VALUES (
            'PROVEEDOR-VENTA-DIVERSA', 'Proveedor interno venta diversa', '', '', '', '',
            0, 0, datetime('now')
        )
        ON CONFLICT(id) DO UPDATE SET
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "proveedor interno"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO marcas (id, nombre, sincronizado, updated_at, eliminado)
        VALUES (
            'MARCA-VENTA-DIVERSA', 'Sin marca', 0, datetime('now'), 0
        )
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "marca interna"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO categorias (id, nombre, sincronizado, updated_at, eliminado)
        VALUES (
            'CATEGORIA-VENTA-DIVERSA', 'Venta rápida', 0, datetime('now'), 0
        )
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "categoría interna"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO unidades (id, nombre, clave_sat, sincronizado, updated_at, eliminado)
        VALUES (
            'UNIDAD-VENTA-DIVERSA', 'Pieza', 'H87', 0, datetime('now'), 0
        )
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            clave_sat = excluded.clave_sat,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "unidad interna"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO productos (
            id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto, descripcion,
            marca_id, categoria_id, unidad_id, precio_costo, costo_promedio, precio_venta,
            sat_clave_prod_serv, sat_clave_unidad, a_granel, no_en_catalogo,
            ventas_negativas, requiere_trazabilidad, eliminado, sincronizado, updated_at
        ) VALUES (
            'VENTA-DIVERSA', 'VENTA-DIVERSA', 'VENTA-DIVERSA', 'PROVEEDOR-VENTA-DIVERSA',
            'VENTA_DIVERSA', 'Artículo diverso', 'MARCA-VENTA-DIVERSA', 'CATEGORIA-VENTA-DIVERSA', 'UNIDAD-VENTA-DIVERSA',
            0, 0, 0, '01010101', 'H87', 1, 1, 1, 0, 0, 0, datetime('now')
        )
        ON CONFLICT(id) DO UPDATE SET
            marca_id = 'MARCA-VENTA-DIVERSA',
            categoria_id = 'CATEGORIA-VENTA-DIVERSA',
            unidad_id = 'UNIDAD-VENTA-DIVERSA',
            a_granel = 1,
            no_en_catalogo = 1,
            ventas_negativas = 1,
            requiere_trazabilidad = 0,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "producto de venta diversa"))
    .map_err(to_command_error)?;
    let stock_minimo_default =
        get_stock_minimo_default(&tx, &sucursal_id).map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO inventario_sucursal (
            producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
            precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
            eliminado, sincronizado, updated_at
        ) VALUES (
            'VENTA-DIVERSA', ?1, 1000000, ?2, 0, 0, 0.0, 0.0, 0.0, 0, 0, datetime('now')
        )
        ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
            stock = CASE WHEN inventario_sucursal.stock < 100000 THEN 1000000 ELSE inventario_sucursal.stock END,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        params![&sucursal_id, stock_minimo_default],
    )
    .map_err(|error| map_write_error(error, "inventario de venta diversa"))
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    Ok(ProductoConStock {
        id: "VENTA-DIVERSA".to_string(),
        codigo_barras: "VENTA-DIVERSA".to_string(),
        codigo_proveedor: "VENTA-DIVERSA".to_string(),
        proveedor_id: "PROVEEDOR-VENTA-DIVERSA".to_string(),
        clave_producto: "VENTA_DIVERSA".to_string(),
        descripcion: "Artículo diverso".to_string(),
        marca: "Sin marca".to_string(),
        categoria: "Venta rápida".to_string(),
        unidad: "Pieza".to_string(),
        marca_id: "MARCA-VENTA-DIVERSA".to_string(),
        categoria_id: "CATEGORIA-VENTA-DIVERSA".to_string(),
        unidad_id: "UNIDAD-VENTA-DIVERSA".to_string(),
        precio_costo: 0.0,
        costo_promedio: 0.0,
        precio_venta: 0.0,
        sat_clave_prod_serv: "01010101".to_string(),
        sat_clave_unidad: "H87".to_string(),
        sucursal_id,
        stock: 1000000.0,
        stock_minimo: stock_minimo_default,
        requiere_trazabilidad: false,
        precio_original: None,
        precio_descontado: None,
        nombre_promo: None,
        promocion_id: None,
        promo_tipo_descuento: None,
        promo_valor: None,
        promociones_activas: Vec::new(),
        promociones_aplicadas: Vec::new(),
        mayoreo_apartir: 0.0,
        a_granel: true,
        no_en_catalogo: true,
        ventas_negativas: true,
        caducidad: None,
        descripcion_catalogo: String::new(),
        unidad_compra: String::new(),
        unidad_venta: String::new(),
        factor_conversion: 1.0,
        margen_mercado: String::new(),
        caja_inner: 0.0,
        caja_master: 0.0,
        precio_base: 0.0,
        precio_minimo_venta: 0.0,
        es_alta_rotacion: false,
        precio_distribuidor_con_iva: 0.0,
        precio_mayoreo_con_iva: 0.0,
        precio_publico_con_iva: 0.0,
        precio_medio_mayoreo_con_iva: 0.0,
        precio_distribuidor: 0.0,
        precio_mayoreo: 0.0,
        precio_medio_mayoreo: 0.0,
        precio_distribuidor_sin_iva: 0.0,
        precio_mayoreo_sin_iva: 0.0,
        precio_publico_sin_iva: 0.0,
        precio_medio_mayoreo_sin_iva: 0.0,
        familia_codigo: String::new(),
        familia_descripcion: String::new(),
        peso_kg: 0.0,
        volumen_cm3: 0.0,
        tiene_caducidad: false,
        ultima_fecha_ingreso: None,
        fecha_caducidad: None,
    })
}

fn normalize_promocion_input(input: PromocionInput) -> PromocionInput {
    PromocionInput {
        id: input.id.trim().to_string(),
        nombre: input.nombre.trim().to_string(),
        tipo_descuento: input.tipo_descuento.trim().to_uppercase(),
        valor: input.valor,
        fecha_inicio: input.fecha_inicio.trim().to_string(),
        fecha_fin: input.fecha_fin.trim().to_string(),
        activo: input.activo,
        producto_id: input
            .producto_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string),
        categoria_id: input
            .categoria_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string),
        marca: input
            .marca
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string),
        sucursal_ids: input
            .sucursal_ids
            .into_iter()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect(),
    }
}

fn validate_promocion_input(input: &PromocionInput) -> AppResult<()> {
    if input.id.is_empty() || input.nombre.is_empty() {
        return Err("La promoción necesita identificador y nombre.".to_string());
    }
    if !matches!(input.tipo_descuento.as_str(), "PORCENTAJE" | "MONTO_FIJO") {
        return Err("El tipo de descuento debe ser PORCENTAJE o MONTO_FIJO.".to_string());
    }
    if !input.valor.is_finite() || input.valor <= 0.0 {
        return Err("El valor del descuento debe ser mayor que cero.".to_string());
    }
    if input.tipo_descuento == "PORCENTAJE" && input.valor > 100.0 {
        return Err("El porcentaje de descuento no puede ser mayor a 100%.".to_string());
    }
    if input.fecha_inicio.is_empty() || input.fecha_fin.is_empty() {
        return Err("La promoción necesita fecha de inicio y fecha fin.".to_string());
    }
    if !input.fecha_inicio.contains('T') || !input.fecha_fin.contains('T') {
        return Err("Las fechas de la promoción deben incluir fecha y hora.".to_string());
    }
    if input.fecha_fin <= input.fecha_inicio {
        return Err(
            "La fecha fin de la promoción debe ser posterior a la fecha de inicio.".to_string(),
        );
    }

    let has_producto = input.producto_id.is_some();
    let has_categoria = input.categoria_id.is_some();
    let has_marca = input.marca.is_some();

    if !has_producto && !has_categoria && !has_marca {
        return Err(
            "Selecciona un producto, una categoría o una marca para la promoción.".to_string(),
        );
    }

    let active_targets = [has_producto, has_categoria, has_marca]
        .iter()
        .filter(|&&b| b)
        .count();
    if active_targets > 1 {
        return Err(
            "La promoción debe aplicar a producto, categoría o marca, pero solo a uno a la vez."
                .to_string(),
        );
    }

    if input.sucursal_ids.is_empty() {
        return Err("Selecciona al menos una sucursal para la promoción.".to_string());
    }
    Ok(())
}

fn scoped_promocion_sucursales(actor: &Usuario, requested: &[String]) -> Vec<String> {
    if is_superadmin(actor) {
        requested.to_vec()
    } else {
        vec![actor.sucursal_id.clone()]
    }
}

fn ensure_sucursales_exist(conn: &Connection, sucursal_ids: &[String]) -> AppResult<()> {
    for sucursal_id in sucursal_ids {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
                [sucursal_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        if exists == 0 {
            return Err(format!(
                "La sucursal {sucursal_id} no existe o está eliminada."
            ));
        }
    }
    Ok(())
}

fn validate_promocion_no_loss(
    conn: &Connection,
    input: &PromocionInput,
    sucursal_ids: &[String],
) -> AppResult<()> {
    let placeholders = vec!["?"; sucursal_ids.len()].join(", ");
    let target_filter = if input.producto_id.is_some() {
        "p.id = ?"
    } else if input.categoria_id.is_some() {
        "p.categoria_id = ?"
    } else {
        "p.marca_id = ?"
    };
    let sql = format!(
        "
        SELECT p.descripcion, s.nombre,
               COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta) AS precio,
               COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo) AS costo,
               COALESCE(p.precio_minimo_venta, 0) AS precio_minimo
        FROM productos p
        INNER JOIN inventario_sucursal i ON i.producto_id = p.id
        INNER JOIN sucursales s ON s.id = i.sucursal_id
        WHERE p.eliminado = 0
          AND i.eliminado = 0
          AND i.sucursal_id IN ({placeholders})
          AND {target_filter}
        "
    );
    let mut values: Vec<Value> = sucursal_ids.iter().cloned().map(Value::Text).collect();
    values.push(Value::Text(
        input
            .producto_id
            .clone()
            .or_else(|| input.categoria_id.clone())
            .or_else(|| input.marca.clone())
            .unwrap_or_default(),
    ));

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = stmt
        .query(params_from_iter(values.iter()))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut checked = 0;
    while let Some(row) = rows
        .next()
        .map_err(AppError::from)
        .map_err(to_command_error)?
    {
        checked += 1;
        let descripcion: String = row
            .get(0)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let sucursal: String = row
            .get(1)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let precio: f64 = row
            .get(2)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let costo: f64 = row
            .get(3)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let precio_minimo: f64 = row
            .get(4)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let precio_final = discounted_price(precio, &input.tipo_descuento, input.valor);
        if precio_final + 0.0001 < costo {
            return Err(format!(
                "Promoción rechazada: '{}' en '{}' quedaría en ${:.2}, por debajo de su costo ${:.2}.",
                descripcion, sucursal, precio_final, costo
            ));
        }
        if precio_minimo > 0.0 && precio_final + 0.0001 < precio_minimo {
            return Err(format!(
                "Promoción rechazada: '{}' en '{}' quedaría en ${:.2}, por debajo del precio mínimo ${:.2}.",
                descripcion, sucursal, precio_final, precio_minimo
            ));
        }
    }

    if checked == 0 {
        return Err(
            "La promoción no coincide con productos activos en las sucursales seleccionadas."
                .to_string(),
        );
    }
    Ok(())
}

fn get_promocion_sucursal_ids(conn: &Connection, promocion_id: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn
        .prepare("SELECT sucursal_id FROM promocion_sucursales WHERE promocion_id = ?1 AND eliminado = 0 ORDER BY sucursal_id")
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map([promocion_id], |row| row.get::<_, String>(0))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut ids = Vec::new();
    for item in iter {
        ids.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(ids)
}

#[tauri::command]
async fn get_promociones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Promocion>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de promociones", move || {
        get_promociones_blocking(pool, actor)
    })
    .await
}

fn get_promociones_blocking(pool: DbPool, actor: Usuario) -> AppResult<Vec<Promocion>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
        SELECT DISTINCT pr.id, pr.nombre, pr.tipo_descuento, pr.valor, pr.fecha_inicio, pr.fecha_fin,
               pr.activo, pr.producto_id, pr.categoria_id, pr.marca, pr.eliminado, pr.updated_at
        FROM promociones pr
        INNER JOIN promocion_sucursales ps ON ps.promocion_id = pr.id
        WHERE pr.eliminado = 0
          AND ps.eliminado = 0
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if !is_superadmin(&actor) {
        sql.push_str(" AND ps.sucursal_id = ?1");
        params_vec.push(actor.sucursal_id.clone());
    }
    sql.push_str(" ORDER BY pr.fecha_inicio DESC, pr.nombre");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            let activo_int: i64 = row.get(6)?;
            let eliminado_int: i64 = row.get(10)?;
            Ok(Promocion {
                id: row.get(0)?,
                nombre: row.get(1)?,
                tipo_descuento: row.get(2)?,
                valor: row.get(3)?,
                fecha_inicio: row.get(4)?,
                fecha_fin: row.get(5)?,
                activo: activo_int == 1,
                producto_id: row.get(7)?,
                categoria_id: row.get(8)?,
                marca: row.get(9)?,
                eliminado: eliminado_int == 1,
                updated_at: row.get(11)?,
                sucursal_ids: Vec::new(),
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut promociones = Vec::new();
    for item in iter {
        promociones.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    drop(stmt);

    let mut sucursales_por_promocion = std::collections::HashMap::<String, Vec<String>>::new();
    let mut relation_sql = String::from(
        "
        SELECT ps.promocion_id, ps.sucursal_id
        FROM promocion_sucursales ps
        INNER JOIN promociones pr ON pr.id = ps.promocion_id
        WHERE ps.eliminado = 0
          AND pr.eliminado = 0
        ",
    );
    let mut relation_params: Vec<String> = Vec::new();
    if !is_superadmin(&actor) {
        relation_sql.push_str(" AND ps.sucursal_id = ?1");
        relation_params.push(actor.sucursal_id);
    }
    relation_sql.push_str(" ORDER BY ps.promocion_id, ps.sucursal_id");
    let mut relation_stmt = conn
        .prepare(&relation_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let relation_iter = relation_stmt
        .query_map(params_from_iter(relation_params.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    for relation in relation_iter {
        let (promocion_id, sucursal_id) =
            relation.map_err(AppError::from).map_err(to_command_error)?;
        sucursales_por_promocion
            .entry(promocion_id)
            .or_default()
            .push(sucursal_id);
    }
    for promocion in &mut promociones {
        promocion.sucursal_ids = sucursales_por_promocion
            .remove(&promocion.id)
            .unwrap_or_default();
    }
    Ok(promociones)
}

#[tauri::command]
async fn get_productos_para_promociones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_ids: Vec<String>,
) -> AppResult<Vec<ProductoPromocionPrecio>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de productos para promociones", move || {
        get_productos_para_promociones_blocking(pool, actor, sucursal_ids)
    })
    .await
}

fn get_productos_para_promociones_blocking(
    pool: DbPool,
    actor: Usuario,
    sucursal_ids: Vec<String>,
) -> AppResult<Vec<ProductoPromocionPrecio>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let scoped_ids = if is_superadmin(&actor) {
        if sucursal_ids.is_empty() {
            let mut stmt = conn
                .prepare("SELECT id FROM sucursales WHERE eliminado = 0 ORDER BY nombre")
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let iter = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let mut ids = Vec::new();
            for item in iter {
                ids.push(item.map_err(AppError::from).map_err(to_command_error)?);
            }
            ids
        } else {
            sucursal_ids
        }
    } else {
        vec![actor.sucursal_id]
    };

    if scoped_ids.is_empty() {
        return Ok(Vec::new());
    }
    ensure_sucursales_exist(&conn, &scoped_ids)?;

    let placeholders = vec!["?"; scoped_ids.len()].join(", ");
    let sql = format!(
        "
        SELECT
            p.id,
            TRIM(COALESCE(p.codigo_barras, '')),
            TRIM(COALESCE(p.codigo_proveedor, '')),
            TRIM(COALESCE(p.clave_producto, '')),
            p.descripcion,
            COALESCE(m.nombre, ''),
            COALESCE(c.nombre, ''),
            COALESCE(u.nombre, ''),
            MIN(COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo)) AS precio_costo_min,
            MAX(COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo)) AS precio_costo_max,
            MIN(COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta)) AS precio_venta_min,
            MAX(COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta)) AS precio_venta_max,
            COUNT(DISTINCT i.sucursal_id) AS sucursales_con_precio,
            COALESCE(p.precio_minimo_venta, 0) AS precio_minimo_venta,
            COALESCE(p.marca_id, ''),
            COALESCE(p.categoria_id, ''),
            COALESCE(p.unidad_id, '')
        FROM productos p
        INNER JOIN inventario_sucursal i ON i.producto_id = p.id
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE p.eliminado = 0
          AND i.eliminado = 0
          AND i.sucursal_id IN ({placeholders})
        GROUP BY p.id, p.codigo_barras, p.codigo_proveedor, p.clave_producto,
                 p.descripcion, m.nombre, c.nombre, u.nombre, p.precio_minimo_venta
        ORDER BY p.descripcion COLLATE NOCASE
        "
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(scoped_ids.iter()), |row| {
            let precio_costo_min: f64 = row.get(8)?;
            let precio_costo_max: f64 = row.get(9)?;
            let precio_venta_min: f64 = row.get(10)?;
            let precio_venta_max: f64 = row.get(11)?;
            Ok(ProductoPromocionPrecio {
                id: row.get(0)?,
                codigo_barras: row.get(1)?,
                codigo_proveedor: row.get(2)?,
                clave_producto: row.get(3)?,
                descripcion: row.get(4)?,
                marca: row.get(5)?,
                categoria: row.get(6)?,
                unidad: row.get(7)?,
                precio_costo: precio_costo_max,
                precio_venta: precio_venta_min,
                precio_costo_min,
                precio_costo_max,
                precio_venta_min,
                precio_venta_max,
                sucursales_con_precio: row.get(12)?,
                precio_minimo_venta: row.get(13)?,
                marca_id: row.get(14)?,
                categoria_id: row.get(15)?,
                unidad_id: row.get(16)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut productos = Vec::new();
    for item in iter {
        productos.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(productos)
}

#[tauri::command]
async fn guardar_promocion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    promocion: PromocionInput,
) -> AppResult<()> {
    let promocion = normalize_promocion_input(promocion);
    validate_promocion_input(&promocion)?;
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_ids = scoped_promocion_sucursales(&actor, &promocion.sucursal_ids);
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de promoción", move || {
        guardar_promocion_blocking(pool, actor, promocion, sucursal_ids)
    })
    .await
}

fn guardar_promocion_blocking(
    pool: DbPool,
    actor: Usuario,
    promocion: PromocionInput,
    sucursal_ids: Vec<String>,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_sucursales_exist(&tx, &sucursal_ids)?;
    validate_promocion_no_loss(&tx, &promocion, &sucursal_ids)?;
    if !is_superadmin(&actor) {
        let current_ids = get_promocion_sucursal_ids(&tx, &promocion.id)?;
        if !current_ids.is_empty() && !current_ids.iter().all(|id| id == &actor.sucursal_id) {
            return Err("Operación inválida: un administrador solo puede modificar promociones de su sucursal.".to_string());
        }
    }

    tx.execute(
        "
        INSERT INTO promociones (
            id, nombre, tipo_descuento, valor, fecha_inicio, fecha_fin, activo,
            producto_id, categoria_id, marca, eliminado, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, 0, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            tipo_descuento = excluded.tipo_descuento,
            valor = excluded.valor,
            fecha_inicio = excluded.fecha_inicio,
            fecha_fin = excluded.fecha_fin,
            activo = excluded.activo,
            producto_id = excluded.producto_id,
            categoria_id = excluded.categoria_id,
            marca = excluded.marca,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        params![
            promocion.id,
            promocion.nombre,
            promocion.tipo_descuento,
            promocion.valor,
            promocion.fecha_inicio,
            promocion.fecha_fin,
            if promocion.activo { 1 } else { 0 },
            promocion.producto_id,
            promocion.categoria_id,
            promocion.marca
        ],
    )
    .map_err(|error| map_write_error(error, "promoción"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        UPDATE promocion_sucursales
        SET eliminado = 1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE promocion_id = ?1
        ",
        [&promocion.id],
    )
    .map_err(|error| map_write_error(error, "sucursales de promoción"))
    .map_err(to_command_error)?;
    for sucursal_id in sucursal_ids {
        tx.execute(
            "
            INSERT INTO promocion_sucursales (promocion_id, sucursal_id, eliminado, sincronizado, updated_at)
            VALUES (?1, ?2, 0, 0, datetime('now'))
            ON CONFLICT(promocion_id, sucursal_id) DO UPDATE SET
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![promocion.id, sucursal_id],
        )
        .map_err(|error| map_write_error(error, "sucursales de promoción"))
        .map_err(to_command_error)?;
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn eliminar_promocion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de promoción", move || {
        eliminar_promocion_blocking(pool, actor, id)
    })
    .await
}

fn eliminar_promocion_blocking(pool: DbPool, actor: Usuario, id: String) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if !is_superadmin(&actor) {
        let current_ids = get_promocion_sucursal_ids(&tx, &id)?;
        if current_ids.is_empty()
            || !current_ids
                .iter()
                .all(|sucursal_id| sucursal_id == &actor.sucursal_id)
        {
            return Err("Operación inválida: un administrador solo puede eliminar promociones de su sucursal.".to_string());
        }
    }
    let affected = tx
        .execute(
            "UPDATE promociones SET eliminado = 1, activo = 0, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [&id],
        )
        .map_err(|error| map_write_error(error, "promoción"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró la promoción indicada.".to_string());
    }
    tx.execute(
        "
        UPDATE promocion_sucursales
        SET eliminado = 1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE promocion_id = ?1
          AND eliminado = 0
        ",
        [&id],
    )
    .map_err(|error| map_write_error(error, "sucursales de promoción"))
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn importar_catalogo_truper(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    ruta_catalogo: String,
    ruta_catalogo_dun: Option<String>,
    sucursal_id: String,
) -> AppResult<ImportarCatalogoResult> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let pool = state_db.0.clone();
    run_blocking_task("La importación del catálogo Truper", move || {
        importar_catalogo_truper_blocking(pool, ruta_catalogo, ruta_catalogo_dun, sucursal_id)
    })
    .await
}

fn importar_catalogo_truper_blocking(
    pool: DbPool,
    ruta_catalogo: String,
    ruta_catalogo_dun: Option<String>,
    sucursal_id: String,
) -> AppResult<ImportarCatalogoResult> {
    use std::collections::HashMap;
    let inicio = std::time::Instant::now();

    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let catalogo_content = read_csv_file_to_utf8(&ruta_catalogo)
        .map_err(|e| format!("{e}"))?;
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .delimiter(b',')
        .from_reader(catalogo_content.as_bytes());

    let headers: Vec<String> = reader
        .headers()
        .map_err(|e| format!("No se pudieron leer encabezados: {e}"))?
        .iter()
        .map(|h| h.trim().to_string())
        .collect();

    let col: HashMap<String, usize> = headers.iter().enumerate().map(|(i, h)| (h.clone(), i)).collect();

    for required in &["código", "descripción"] {
        if !col.contains_key(*required) {
            return Err(format!(
                "Columna requerida '{}' no encontrada en catalogo.csv. Encabezados: {:?}",
                required, headers
            ));
        }
    }

    let tx = conn.transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let branch_exists: i64 = tx.query_row(
        "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
        [&sucursal_id],
        |row| row.get(0),
    ).map_err(AppError::from).map_err(to_command_error)?;
    if branch_exists == 0 {
        return Err("La sucursal seleccionada no existe o está eliminada.".to_string());
    }

    let truper_provider_id = ensure_import_catalog(&tx, "proveedores", "PROV", "Truper")
        .map_err(|e| format!("No se pudo asegurar el proveedor Truper: {e}"))?;

    let mut prod_stmt = tx.prepare(
        "INSERT INTO productos (
            id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
            descripcion, marca_id, categoria_id, unidad_id, precio_costo, costo_promedio,
            precio_venta, mayoreo_apartir,
            unidad_compra, unidad_venta, factor_conversion,
            margen_mercado, caja_inner, caja_master, precio_base, precio_minimo_venta, es_alta_rotacion,
            precio_distribuidor_con_iva, precio_mayoreo_con_iva, precio_publico_con_iva, precio_medio_mayoreo_con_iva,
            precio_distribuidor_sin_iva, precio_mayoreo_sin_iva, precio_publico_sin_iva, precio_medio_mayoreo_sin_iva,
            familia_codigo, familia_descripcion, peso_kg, volumen_cm3,
            sat_clave_prod_serv, sat_clave_unidad,
            requiere_trazabilidad, descripcion_catalogo, sincronizado, updated_at, eliminado
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
            ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29,
            ?30, ?31, ?32, ?33, ?34, ?35, ?36, 0, ?37, 0, datetime('now'), 0
        ) ON CONFLICT(id) DO UPDATE SET
            codigo_barras = excluded.codigo_barras,
            codigo_proveedor = excluded.codigo_proveedor,
            proveedor_id = excluded.proveedor_id,
            clave_producto = excluded.clave_producto,
            descripcion = excluded.descripcion,
            marca_id = excluded.marca_id,
            categoria_id = excluded.categoria_id,
            unidad_id = excluded.unidad_id,
            precio_costo = excluded.precio_costo,
            costo_promedio = excluded.costo_promedio,
            precio_venta = excluded.precio_venta,
            mayoreo_apartir = excluded.mayoreo_apartir,
            margen_mercado = excluded.margen_mercado,
            caja_inner = excluded.caja_inner,
            caja_master = excluded.caja_master,
            precio_base = excluded.precio_base,
            precio_minimo_venta = excluded.precio_minimo_venta,
            es_alta_rotacion = excluded.es_alta_rotacion,
            precio_distribuidor_con_iva = excluded.precio_distribuidor_con_iva,
            precio_mayoreo_con_iva = excluded.precio_mayoreo_con_iva,
            precio_publico_con_iva = excluded.precio_publico_con_iva,
            precio_medio_mayoreo_con_iva = excluded.precio_medio_mayoreo_con_iva,
            precio_distribuidor_sin_iva = excluded.precio_distribuidor_sin_iva,
            precio_mayoreo_sin_iva = excluded.precio_mayoreo_sin_iva,
            precio_publico_sin_iva = excluded.precio_publico_sin_iva,
            precio_medio_mayoreo_sin_iva = excluded.precio_medio_mayoreo_sin_iva,
            familia_codigo = excluded.familia_codigo,
            familia_descripcion = excluded.familia_descripcion,
            peso_kg = excluded.peso_kg,
            volumen_cm3 = excluded.volumen_cm3,
            sat_clave_prod_serv = excluded.sat_clave_prod_serv,
            sat_clave_unidad = excluded.sat_clave_unidad,
            requiere_trazabilidad = excluded.requiere_trazabilidad,
            descripcion_catalogo = excluded.descripcion_catalogo,
            eliminado = 0, sincronizado = 0, updated_at = datetime('now')"
    ).map_err(AppError::from).map_err(to_command_error)?;

    let mut total_leidos = 0usize;
    let mut insertados = 0usize;
    let mut actualizados = 0usize;
    let mut errores: Vec<String> = Vec::new();

    for result in reader.records() {
        total_leidos += 1;
        let record = match result {
            Ok(r) => r,
            Err(e) => {
                errores.push(format!("Fila {}: error de lectura: {e}", total_leidos + 1));
                continue;
            }
        };

        let codigo = csv_value(&record, &col, "código");
        if codigo.is_empty() {
            errores.push(format!("Fila {}: código vacío", total_leidos + 1));
            continue;
        }

        let descripcion = csv_value(&record, &col, "descripción");
        if descripcion.is_empty() {
            errores.push(format!("Fila {} ({}): descripción vacía", total_leidos + 1, codigo));
            continue;
        }

        let c_val = |field: &str| -> f64 {
            col.get(field)
                .and_then(|&i| record.get(i))
                .and_then(|v| {
                    let t = v.trim();
                    if t.is_empty() { None } else { t.replace(',', ".").parse::<f64>().ok() }
                })
                .unwrap_or(0.0)
        };

        let s_val = |field: &str| -> String {
            col.get(field)
                .and_then(|&i| record.get(i))
                .map(|v| v.trim().to_string())
                .unwrap_or_default()
        };

        let i_val = |field: &str| -> i64 {
            let v = s_val(field);
            v.parse::<i64>().unwrap_or(0)
        };

        let marca_name = s_val("Marca");
        let categoria_name = s_val("Descripción Familia");
        let unidad_name = s_val("unidad");
        let marca_id = ensure_import_catalog(&tx, "marcas", "IMPORT-MARCA", &marca_name)
            .map_err(|e| errores.push(format!("Marca ({marca_name}): {e}")))
            .unwrap_or_default();
        let categoria_id = ensure_import_catalog(&tx, "categorias", "IMPORT-CAT", &categoria_name)
            .map_err(|e| errores.push(format!("Categoría ({categoria_name}): {e}")))
            .unwrap_or_default();
        let unidad_id = ensure_import_catalog(&tx, "unidades", "IMPORT-UNI", &unidad_name)
            .map_err(|e| errores.push(format!("Unidad ({unidad_name}): {e}")))
            .unwrap_or_default();
        let unidad_sat = if unidad_id.is_empty() {
            "H87".to_string()
        } else {
            tx.query_row(
                "SELECT clave_sat FROM unidades WHERE id = ?1 AND eliminado = 0",
                [&unidad_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(AppError::from)
            .map_err(to_command_error)?
            .filter(|v| v.len() == 3)
            .unwrap_or_else(|| "H87".to_string())
        };

        let producto_id = catalog_id("CSV-PROD", &codigo);
        let precio_dci = c_val("precio distribuidor con IVA");
        let precio_pci = c_val("precio público con IVA");
        let mayoreo_apartir_val = 0.0;
        let unidad_compra_val = unidad_name.clone();
        let factor_conversion_val = 1.0;
        let prod_res = prod_stmt.execute(params![
            producto_id,
            if s_val("ean").is_empty() { None::<String> } else { Some(s_val("ean")) },
            codigo.as_str(),
            truper_provider_id.as_str(),
            s_val("clave"),
            descripcion.as_str(),
            marca_id,
            categoria_id,
            unidad_id,
            precio_dci,
            precio_dci,
            precio_pci,
            mayoreo_apartir_val,
            unidad_compra_val,
            unidad_name.clone(),
            factor_conversion_val,
            s_val("margen de mercado"),
            c_val("caja"),
            c_val("master"),
            c_val("precio"),
            c_val("precio mínimo de venta"),
            i_val("alta rotación"),
            c_val("precio distribuidor con IVA"),
            c_val("precio mayoreo con IVA"),
            c_val("precio público con IVA"),
            c_val("Precio Medio Mayoreo con IVA"),
            c_val("precio distribuidor sin IVA"),
            c_val("precio mayoreo sin IVA"),
            c_val("precio público sin IVA"),
            c_val("Precio Medio Mayoreo sin IVA"),
            s_val("Familia"),
            s_val("Descripción Familia"),
            c_val("Peso[Kg]"),
            c_val("Volumen[cm3]"),
            s_val("Codigo SAT"),
            unidad_sat,
            s_val("Descripcion SAT"),
        ])
        .map_err(|e| errores.push(format!("Producto {}: error BD: {e}", codigo)));
        match prod_res {
            Ok(1) => insertados += 1,
            Ok(_) => actualizados += 1,
            Err(_) => {}
        }
    }

    drop(prod_stmt);

    let mut dun_insertados = 0usize;
    let mut dun_actualizados = 0usize;

    if let Some(ref dun_path) = ruta_catalogo_dun {
        let dun_content = read_csv_file_to_utf8(dun_path)
            .map_err(|e| format!("{e}"))?;
        let mut dun_reader = csv::ReaderBuilder::new()
            .flexible(true)
            .delimiter(b',')
            .from_reader(dun_content.as_bytes());

        let dun_headers: Vec<String> = dun_reader
            .headers()
            .map_err(|e| format!("Error leyendo encabezados catalogoDun.csv: {e}"))?
            .iter()
            .map(|h| h.trim().to_string())
            .collect();

        let dun_cols: HashMap<String, usize> = dun_headers.iter().enumerate().map(|(i, h)| (h.clone(), i)).collect();

        if dun_cols.contains_key("codigo") || dun_cols.contains_key("Código") {
            let mut dun_stmt = tx.prepare(
                "INSERT INTO catalogo_dun (codigo, dun14_inner, dun14_master,
                    sincronizado, updated_at, eliminado
                ) VALUES (?1, ?2, ?3, 0, datetime('now'), 0)
                ON CONFLICT(codigo) DO UPDATE SET
                    dun14_inner = excluded.dun14_inner,
                    dun14_master = excluded.dun14_master,
                    eliminado = 0, sincronizado = 0, updated_at = datetime('now')"
            ).map_err(AppError::from).map_err(to_command_error)?;

            let mut check_stmt = tx.prepare(
                "SELECT 1 FROM catalogo_dun WHERE codigo = ?1"
            ).map_err(AppError::from).map_err(to_command_error)?;

            for result in dun_reader.records() {
                let record = match result {
                    Ok(r) => r,
                    Err(_) => continue,
                };
                let codigo = csv_value(&record, &dun_cols, "codigo");
                let (code, inner, master) = if codigo.is_empty() {
                    let codigo_alt = csv_value(&record, &dun_cols, "Código");
                    if codigo_alt.is_empty() { continue; }
                    (codigo_alt,
                        csv_value(&record, &dun_cols, "DUN-14 Inner"),
                        csv_value(&record, &dun_cols, "DUN-14 Master"))
                } else {
                    (codigo,
                        csv_value(&record, &dun_cols, "DUN-14 Inner"),
                        csv_value(&record, &dun_cols, "DUN-14 Master"))
                };
                let exists = check_stmt.query_row(params![&code], |_| Ok(()),).is_ok();
                if let Err(e) = dun_stmt.execute(params![&code, inner, master]) {
                    eprintln!("[sync-worker] error guardando DUN: {e}");
                }
                if exists {
                    dun_actualizados += 1;
                } else {
                    dun_insertados += 1;
                }
            }
            drop(dun_stmt);
            drop(check_stmt);
        }
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let duracion_ms = inicio.elapsed().as_millis() as u64;

    Ok(ImportarCatalogoResult {
        total_leidos,
        insertados,
        actualizados,
        dun_insertados,
        dun_actualizados,
        errores,
        duracion_ms,
    })
}

#[tauri::command]
async fn importar_datos_universal_visual(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    payload: ImportarDatosUniversalInput,
) -> AppResult<ImportarDatosUniversalResult> {
    require_admin_or_superadmin(&state_sesion)?;
    if payload.rows.is_empty() {
        return Err("No hay filas para importar.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La importación de datos", move || {
        importar_datos_universal_visual_blocking(pool, payload)
    })
    .await
}

fn importar_datos_universal_visual_blocking(
    pool: DbPool,
    payload: ImportarDatosUniversalInput,
) -> AppResult<ImportarDatosUniversalResult> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    import_universal(&mut conn, payload).map_err(to_command_error)
}

#[tauri::command]
async fn seleccionar_archivo_csv_importacion(
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Option<CsvArchivoSeleccionado>> {
    require_admin_or_superadmin(&state_sesion)?;
    run_blocking_task("La selección del archivo CSV", move || {
        let Some(path) = rfd::FileDialog::new()
            .set_title("Seleccionar CSV para importar")
            .add_filter("CSV", &["csv"])
            .pick_file()
        else {
            return Ok(None);
        };
        inspect_csv_file(&path).map(Some).map_err(to_command_error)
    })
    .await
}

#[tauri::command]
async fn importar_articulos_legacy_visual(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    payload: ImportarArticulosLegacyInput,
) -> AppResult<ImportarArticulosLegacyResult> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = payload.sucursal_id.trim().to_string();
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if payload.rows.is_empty() {
        return Err("No hay filas para importar.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La importación de artículos legacy", move || {
        importar_articulos_legacy_visual_blocking(pool, payload)
    })
    .await
}

fn importar_articulos_legacy_visual_blocking(
    pool: DbPool,
    payload: ImportarArticulosLegacyInput,
) -> AppResult<ImportarArticulosLegacyResult> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    return import_legacy_articles(&mut conn, payload).map_err(to_command_error);
    /*
    let mut proveedor_default_id = payload.proveedor_default_id.trim().to_string();
    if proveedor_default_id.is_empty() {
        proveedor_default_id = "PROV-SIN-ASIGNAR".to_string();
    }

    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn.transaction().map_err(AppError::from).map_err(to_command_error)?;

    let sucursal_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_exists == 0 {
        return Err("La sucursal seleccionada no existe o está eliminada.".to_string());
    }

    tx.execute(
        "
        INSERT INTO proveedores (id, nombre, contacto_nombre, telefono, email, direccion, sincronizado, updated_at, eliminado)
        VALUES (?1, 'PROVEEDOR SIN ASIGNAR', '', '', '', '', 0, datetime('now'), 0)
        ON CONFLICT(id) DO UPDATE SET
            nombre = excluded.nombre,
            eliminado = 0,
            sincronizado = 0,
            updated_at = datetime('now')
        ",
        [&proveedor_default_id],
    )
    .map_err(|error| map_write_error(error, "proveedor"))
    .map_err(to_command_error)?;

    ensure_legacy_metadata_schema(&tx).map_err(to_command_error)?;

    let mut productos_upsertados = 0usize;
    let mut inventario_upsertado = 0usize;
    let mut catalogos_actualizados = 0usize;

    for (index, row) in payload.rows.iter().enumerate() {
        let descripcion = row
            .descripcion_articulo
            .as_ref()
            .map(|v| normalize_title_trim(v))
            .unwrap_or_default();
        if descripcion.is_empty() {
            continue;
        }

        let producto_id = if let Some(legacy_id) = row.id {
            format!("LEGACY-ART-{legacy_id}")
        } else if let Some(clave) = &row.clave {
            let clean = clave.trim();
            if clean.is_empty() {
                format!("LEGACY-ART-AUTO-{}", index + 1)
            } else {
                legacy_catalog_id("LEGACY-ART", clean)
            }
        } else {
            format!("LEGACY-ART-AUTO-{}", index + 1)
        };

        let proveedor_id = if let Some(proveedor_nombre) = optional_normalized_name(row.proveedor_nombre.as_ref()) {
            let prov_id = row
                .provedor
                .map(|proveedor_legacy| format!("LEGACY-PROV-{proveedor_legacy}"))
                .unwrap_or_else(|| legacy_catalog_id("LEGACY-PROV", &proveedor_nombre));
            tx.execute(
                "
                INSERT INTO proveedores (id, nombre, contacto_nombre, telefono, email, direccion, sincronizado, updated_at, eliminado)
                VALUES (?1, ?2, '', '', '', '', 0, datetime('now'), 0)
                ON CONFLICT(id) DO UPDATE SET
                    nombre = excluded.nombre,
                    eliminado = 0,
                    sincronizado = 0,
                    updated_at = datetime('now')
                ",
                params![prov_id, proveedor_nombre],
            )
            .map_err(|error| map_write_error(error, "proveedor"))
            .map_err(to_command_error)?;
            catalogos_actualizados += 1;
            prov_id
        } else if let Some(proveedor_legacy) = row.provedor {
            if let Some(existing_id) = find_proveedor_id_by_legacy_id(
                &tx,
                &["IMPORT-PROV", "LEGACY-PROV", "PROV", "PROVEEDOR"],
                proveedor_legacy,
            )
            .map_err(to_command_error)?
            {
                existing_id
            } else {
                let prov_id = format!("LEGACY-PROV-{proveedor_legacy}");
                tx.execute(
                    "
                    INSERT INTO proveedores (id, nombre, contacto_nombre, telefono, email, direccion, sincronizado, updated_at, eliminado)
                    VALUES (?1, ?2, '', '', '', '', 0, datetime('now'), 0)
                    ON CONFLICT(id) DO UPDATE SET
                        nombre = excluded.nombre,
                        eliminado = 0,
                        sincronizado = 0,
                        updated_at = datetime('now')
                    ",
                    params![prov_id, format!("PROVEEDOR LEGACY #{proveedor_legacy}")],
                )
                .map_err(|error| map_write_error(error, "proveedor"))
                .map_err(to_command_error)?;
                catalogos_actualizados += 1;
                prov_id
            }
        } else {
            proveedor_default_id.clone()
        };

        let marca_resuelta = if let Some(marca_nombre) = optional_normalized_name(row.marca_nombre.as_ref()) {
            let marca_id = row
                .marca
                .map(|marca_legacy| format!("LEGACY-MARCA-{marca_legacy}"))
                .unwrap_or_else(|| legacy_catalog_id("LEGACY-MARCA", &marca_nombre));
            (marca_id, marca_nombre)
        } else if let Some(marca_legacy) = row.marca {
            find_catalog_by_legacy_id(
                &tx,
                "marcas",
                &["IMPORT-MARCA", "LEGACY-MARCA", "MARCA"],
                marca_legacy,
            )
            .map_err(to_command_error)?
            .unwrap_or_else(|| ("LEGACY-MARCA-SIN_MARCA".to_string(), "SIN MARCA".to_string()))
        } else {
            ("LEGACY-MARCA-SIN_MARCA".to_string(), "SIN MARCA".to_string())
        };
        let (marca_id, marca_nombre) = marca_resuelta;
        tx.execute(
            "
            INSERT INTO marcas (id, nombre, sincronizado, updated_at, eliminado)
            VALUES (?1, ?2, 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                nombre = excluded.nombre,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![marca_id, marca_nombre],
        )
        .map_err(|error| map_write_error(error, "marca"))
        .map_err(to_command_error)?;

        let categoria_nombre = row
            .categoria
            .as_ref()
            .map(|v| normalize_title_trim(v))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "GENERAL".to_string());
        let categoria_id = legacy_catalog_id("LEGACY-CAT", &categoria_nombre);
        tx.execute(
            "
            INSERT INTO categorias (id, nombre, sincronizado, updated_at, eliminado)
            VALUES (?1, ?2, 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                nombre = excluded.nombre,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![categoria_id, categoria_nombre],
        )
        .map_err(|error| map_write_error(error, "categoría"))
        .map_err(to_command_error)?;

        let unidad_nombre = row
            .unidad
            .as_ref()
            .map(|v| normalize_title_trim(v))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "PIEZA".to_string());
        let unidad_id = legacy_catalog_id("LEGACY-UNI", &unidad_nombre);
        tx.execute(
            "
            INSERT INTO unidades (id, nombre, clave_sat, sincronizado, updated_at, eliminado)
            VALUES (?1, ?2, 'H87', 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                nombre = excluded.nombre,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![unidad_id, unidad_nombre],
        )
        .map_err(|error| map_write_error(error, "unidad"))
        .map_err(to_command_error)?;

        catalogos_actualizados += 3;

        let precio_costo = round_money(row.precio_compra.unwrap_or(0.0).max(0.0));
        let precio_venta = round_money(
            row.precio_venta
                .filter(|v| *v > 0.0)
                .or(row.precio_1.filter(|v| *v > 0.0))
                .or(row.precio_2.filter(|v| *v > 0.0))
                .or(row.precio_3.filter(|v| *v > 0.0))
                .or(row.precio_4.filter(|v| *v > 0.0))
                .unwrap_or(0.0),
        );
        let codigo_proveedor = row
            .clave
            .as_ref()
            .map(|v| normalize_upper_trim(v))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| format!("LEGACY-COD-{}", index + 1));
        let clave_producto = codigo_proveedor.clone();

        tx.execute(
            "
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto, descripcion,
            marca_id, categoria_id, unidad_id, precio_costo, costo_promedio, precio_venta,
                sat_clave_prod_serv, sat_clave_unidad, precio_1, precio_2, precio_3, precio_4,
                mayoreo_apartir, a_granel, no_en_catalogo, ventas_negativas, requiere_trazabilidad, caducidad,
                descripcion_catalogo, sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '01010101', 'H87',
                    ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, 0, datetime('now'), 0)
            ON CONFLICT(id) DO UPDATE SET
                codigo_barras = excluded.codigo_barras,
                codigo_proveedor = excluded.codigo_proveedor,
                proveedor_id = excluded.proveedor_id,
                clave_producto = excluded.clave_producto,
                descripcion = excluded.descripcion,
                precio_costo = excluded.precio_costo,
                costo_promedio = excluded.costo_promedio,
                precio_venta = excluded.precio_venta,
                sat_clave_prod_serv = excluded.sat_clave_prod_serv,
                sat_clave_unidad = excluded.sat_clave_unidad,
                precio_1 = excluded.precio_1,
                precio_2 = excluded.precio_2,
                precio_3 = excluded.precio_3,
                precio_4 = excluded.precio_4,
                mayoreo_apartir = excluded.mayoreo_apartir,
                a_granel = excluded.a_granel,
                no_en_catalogo = excluded.no_en_catalogo,
                ventas_negativas = excluded.ventas_negativas,
                caducidad = excluded.caducidad,
                descripcion_catalogo = excluded.descripcion_catalogo,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                producto_id,
                row.codigo_barra
                    .as_ref()
                    .map(|v| normalize_upper_trim(v))
                    .filter(|v| !v.is_empty()),
                codigo_proveedor,
                proveedor_id,
                clave_producto,
                descripcion,
                precio_costo,
                precio_costo,
                precio_venta,
                row.precio_1.unwrap_or(0.0).max(0.0),
                row.precio_2.unwrap_or(0.0).max(0.0),
                row.precio_3.unwrap_or(0.0).max(0.0),
                row.precio_4.unwrap_or(0.0).max(0.0),
                row.mayoreo_apartir.unwrap_or(0.0).max(0.0),
                legacy_truthy(row.a_granel.as_ref()),
                legacy_truthy(row.no_en_catalogo.as_ref()),
                legacy_truthy(row.ventas_negativas.as_ref()),
                0,
                row.caducidad.as_ref().map(|v| normalize_plain_trim(v)).filter(|v| !v.is_empty()),
                row.descripcion_catalogo.as_ref().map(|v| normalize_title_trim(v)).filter(|v| !v.is_empty())
            ],
        )
        .map_err(|error| map_write_error(error, "producto"))
        .map_err(to_command_error)?;
        productos_upsertados += 1;

        tx.execute(
            "
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
                precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                0, datetime('now'), 0)
            ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
                stock = excluded.stock,
                stock_minimo = excluded.stock_minimo,
                costo_promedio = excluded.costo_promedio,
                precio_venta = excluded.precio_venta,
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                producto_id,
                sucursal_id,
                row.existencia_stock.unwrap_or(0.0).max(0.0),
                row.cant_min_stock.unwrap_or(0.0).max(0.0),
                precio_costo,
                precio_venta
            ],
        )
        .map_err(|error| map_write_error(error, "inventario"))
        .map_err(to_command_error)?;
        inventario_upsertado += 1;

        tx.execute(
            "
            INSERT INTO productos_legacy_meta (
                producto_id, legacy_id, caducidad, descripcion_catalogo, mayoreo_apartir,
                a_granel, no_en_catalogo, ventas_negativas, requiere_trazabilidad,
                created_at_legacy, updated_at_legacy,
                sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, datetime('now'), 0)
            ON CONFLICT(producto_id) DO UPDATE SET
                legacy_id = excluded.legacy_id,
                caducidad = excluded.caducidad,
                descripcion_catalogo = excluded.descripcion_catalogo,
                mayoreo_apartir = excluded.mayoreo_apartir,
                a_granel = excluded.a_granel,
                no_en_catalogo = excluded.no_en_catalogo,
                ventas_negativas = excluded.ventas_negativas,
                requiere_trazabilidad = excluded.requiere_trazabilidad,
                created_at_legacy = excluded.created_at_legacy,
                updated_at_legacy = excluded.updated_at_legacy,
                sincronizado = 0,
                updated_at = datetime('now'),
                eliminado = 0
            ",
            params![
                producto_id,
                row.id,
                row.caducidad.as_ref().map(|v| v.trim().to_string()),
                row.descripcion_catalogo.as_ref().map(|v| normalize_title_trim(v)),
                row.mayoreo_apartir,
                row.a_granel.as_ref().map(|v| normalize_title_trim(v)),
                row.no_en_catalogo.as_ref().map(|v| normalize_title_trim(v)),
                row.ventas_negativas.as_ref().map(|v| normalize_title_trim(v)),
                0,
                row.created_at.as_ref().map(|v| normalize_plain_trim(v)),
                row.updated_at.as_ref().map(|v| normalize_plain_trim(v))
            ],
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    }

    tx.commit().map_err(AppError::from).map_err(to_command_error)?;
    Ok(ImportarArticulosLegacyResult {
        total_leidos: payload.rows.len(),
        productos_upsertados,
        inventario_upsertado,
        catalogos_actualizados,
    })
    */
}

#[tauri::command]
async fn get_productos_catalogo_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    query: String,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoCatalogoPage> {
    require_admin_or_superadmin(&state_sesion)?;
    let (page, page_size) = normalize_page_args(page, page_size);
    let query = query.trim().to_string();
    let pool = state_db.0.clone();
    run_blocking_task("La consulta paginada de catalogo de productos", move || {
        get_productos_catalogo_page_blocking(pool, query, page, page_size)
    })
    .await
}

fn get_productos_catalogo_page_blocking(
    pool: DbPool,
    query: String,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoCatalogoPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let offset = page * page_size;
    let pattern = format!("%{}%", query);

    let total: i64 = if query.is_empty() {
        conn.query_row(
            "SELECT COUNT(*) FROM productos WHERE eliminado = 0",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?
    } else {
        conn.query_row(
            "
            SELECT COUNT(*)
            FROM productos p
            LEFT JOIN marcas m ON m.id = p.marca_id
            LEFT JOIN categorias c ON c.id = p.categoria_id
            LEFT JOIN unidades u ON u.id = p.unidad_id
            WHERE p.eliminado = 0
              AND (
                p.codigo_barras LIKE ?1 COLLATE NOCASE
                OR p.codigo_proveedor LIKE ?1 COLLATE NOCASE
                OR p.clave_producto LIKE ?1 COLLATE NOCASE
                OR p.descripcion LIKE ?1 COLLATE NOCASE
                OR m.nombre LIKE ?1 COLLATE NOCASE
                OR c.nombre LIKE ?1 COLLATE NOCASE
                OR u.nombre LIKE ?1 COLLATE NOCASE
              )
            ",
            [&pattern],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?
    };

    let sql = if query.is_empty() {
        "
        SELECT p.id, TRIM(COALESCE(p.codigo_barras, '')), TRIM(COALESCE(p.codigo_proveedor, '')),
               TRIM(COALESCE(p.proveedor_id, '')), TRIM(COALESCE(p.clave_producto, '')),
               TRIM(COALESCE(p.descripcion, '')), COALESCE(m.nombre, ''),
               COALESCE(c.nombre, ''), COALESCE(u.nombre, ''),
               p.precio_costo, p.costo_promedio, p.precio_venta,
               TRIM(COALESCE(p.sat_clave_prod_serv, '')), TRIM(COALESCE(p.sat_clave_unidad, '')),

                 COALESCE(p.mayoreo_apartir, 0), COALESCE(p.a_granel, 0), COALESCE(p.no_en_catalogo, 0),
                  COALESCE(p.ventas_negativas, 0), COALESCE(p.requiere_trazabilidad, 0), p.caducidad,
                  TRIM(COALESCE(p.descripcion_catalogo, '')),
                TRIM(COALESCE(p.unidad_compra, '')),
                TRIM(COALESCE(p.unidad_venta, '')),
                COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                TRIM(COALESCE(p.margen_mercado, '')),
                COALESCE(p.caja_inner, 0),
                COALESCE(p.caja_master, 0),
                COALESCE(p.precio_base, 0),
                COALESCE(p.precio_minimo_venta, 0),
                COALESCE(p.es_alta_rotacion, 0),
                COALESCE(p.precio_distribuidor_con_iva, 0),
                COALESCE(p.precio_mayoreo_con_iva, 0),
                COALESCE(p.precio_publico_con_iva, 0),
                COALESCE(p.precio_medio_mayoreo_con_iva, 0),
                COALESCE(p.precio_distribuidor_sin_iva, 0),
                COALESCE(p.precio_mayoreo_sin_iva, 0),
                COALESCE(p.precio_publico_sin_iva, 0),
                COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
                TRIM(COALESCE(p.familia_codigo, '')),
                TRIM(COALESCE(p.familia_descripcion, '')),
                COALESCE(p.peso_kg, 0),
                COALESCE(p.volumen_cm3, 0),
                COALESCE(p.marca_id, ''),
                COALESCE(p.categoria_id, ''),
                COALESCE(p.unidad_id, '')
        FROM productos p
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE p.eliminado = 0
        ORDER BY TRIM(p.descripcion)
        LIMIT ?1 OFFSET ?2
        "
    } else {
        "
        SELECT p.id, TRIM(COALESCE(p.codigo_barras, '')), TRIM(COALESCE(p.codigo_proveedor, '')),
               TRIM(COALESCE(p.proveedor_id, '')), TRIM(COALESCE(p.clave_producto, '')),
               TRIM(COALESCE(p.descripcion, '')), COALESCE(m.nombre, ''),
               COALESCE(c.nombre, ''), COALESCE(u.nombre, ''),
               p.precio_costo, p.costo_promedio, p.precio_venta,
               TRIM(COALESCE(p.sat_clave_prod_serv, '')), TRIM(COALESCE(p.sat_clave_unidad, '')),

                COALESCE(p.mayoreo_apartir, 0), COALESCE(p.a_granel, 0), COALESCE(p.no_en_catalogo, 0),
                 COALESCE(p.ventas_negativas, 0), COALESCE(p.requiere_trazabilidad, 0), p.caducidad,
                 TRIM(COALESCE(p.descripcion_catalogo, '')),
                  TRIM(COALESCE(p.unidad_compra, '')),
                  TRIM(COALESCE(p.unidad_venta, '')),
                  COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                  TRIM(COALESCE(p.margen_mercado, '')),
                  COALESCE(p.caja_inner, 0),
                  COALESCE(p.caja_master, 0),
                  COALESCE(p.precio_base, 0),
                  COALESCE(p.precio_minimo_venta, 0),
                  COALESCE(p.es_alta_rotacion, 0),
                  COALESCE(p.precio_distribuidor_con_iva, 0),
                  COALESCE(p.precio_mayoreo_con_iva, 0),
                  COALESCE(p.precio_publico_con_iva, 0),
                  COALESCE(p.precio_medio_mayoreo_con_iva, 0),
                  COALESCE(p.precio_distribuidor_sin_iva, 0),
                  COALESCE(p.precio_mayoreo_sin_iva, 0),
                  COALESCE(p.precio_publico_sin_iva, 0),
                  COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
                  TRIM(COALESCE(p.familia_codigo, '')),
                  TRIM(COALESCE(p.familia_descripcion, '')),
                  COALESCE(p.peso_kg, 0),
                  COALESCE(p.volumen_cm3, 0),
                COALESCE(p.marca_id, ''),
                COALESCE(p.categoria_id, ''),
                COALESCE(p.unidad_id, '')
        FROM productos p
        LEFT JOIN marcas m ON m.id = p.marca_id
        LEFT JOIN categorias c ON c.id = p.categoria_id
        LEFT JOIN unidades u ON u.id = p.unidad_id
        WHERE p.eliminado = 0
          AND (
            p.codigo_barras LIKE ?1 COLLATE NOCASE
            OR p.codigo_proveedor LIKE ?1 COLLATE NOCASE
            OR p.clave_producto LIKE ?1 COLLATE NOCASE
            OR p.descripcion LIKE ?1 COLLATE NOCASE
            OR m.nombre LIKE ?1 COLLATE NOCASE
            OR c.nombre LIKE ?1 COLLATE NOCASE
            OR u.nombre LIKE ?1 COLLATE NOCASE
          )
        ORDER BY TRIM(p.descripcion)
        LIMIT ?2 OFFSET ?3
        "
    };
    let mut stmt = conn
        .prepare(sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = if query.is_empty() {
        stmt.query_map(params![page_size, offset], map_producto_catalogo)
    } else {
        stmt.query_map(params![pattern, page_size, offset], map_producto_catalogo)
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(ProductoCatalogoPage { rows, total })
}

#[tauri::command]
async fn get_productos_catalogo(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<Producto>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de catalogo de productos", move || {
        get_productos_catalogo_blocking(pool)
    })
    .await
}

fn get_productos_catalogo_blocking(pool: DbPool) -> AppResult<Vec<Producto>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut stmt = conn
        .prepare(
            "
            SELECT p.id, TRIM(COALESCE(p.codigo_barras, '')), TRIM(COALESCE(p.codigo_proveedor, '')),
                   TRIM(COALESCE(p.proveedor_id, '')), TRIM(COALESCE(p.clave_producto, '')),
                   TRIM(COALESCE(p.descripcion, '')), COALESCE(m.nombre, ''),
                   COALESCE(c.nombre, ''), COALESCE(u.nombre, ''),
                   p.precio_costo, p.costo_promedio, p.precio_venta,
                   TRIM(COALESCE(p.sat_clave_prod_serv, '')), TRIM(COALESCE(p.sat_clave_unidad, '')),

                   COALESCE(p.mayoreo_apartir, 0), COALESCE(p.a_granel, 0), COALESCE(p.no_en_catalogo, 0),
                   COALESCE(p.ventas_negativas, 0), COALESCE(p.requiere_trazabilidad, 0), p.caducidad,
                   TRIM(COALESCE(p.descripcion_catalogo, '')),
                   TRIM(COALESCE(p.unidad_compra, '')),
                   TRIM(COALESCE(p.unidad_venta, '')),
                   COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                   TRIM(COALESCE(p.margen_mercado, '')),
                   COALESCE(p.caja_inner, 0),
                   COALESCE(p.caja_master, 0),
                   COALESCE(p.precio_base, 0),
                   COALESCE(p.precio_minimo_venta, 0),
                   COALESCE(p.es_alta_rotacion, 0),
                   COALESCE(p.precio_distribuidor_con_iva, 0),
                   COALESCE(p.precio_mayoreo_con_iva, 0),
                   COALESCE(p.precio_publico_con_iva, 0),
                   COALESCE(p.precio_medio_mayoreo_con_iva, 0),
                   COALESCE(p.precio_distribuidor_sin_iva, 0),
                   COALESCE(p.precio_mayoreo_sin_iva, 0),
                   COALESCE(p.precio_publico_sin_iva, 0),
                   COALESCE(p.precio_medio_mayoreo_sin_iva, 0),
                   TRIM(COALESCE(p.familia_codigo, '')),
                   TRIM(COALESCE(p.familia_descripcion, '')),
                   COALESCE(p.peso_kg, 0),
                   COALESCE(p.volumen_cm3, 0),
                   COALESCE(p.marca_id, ''),
                   COALESCE(p.categoria_id, ''),
                   COALESCE(p.unidad_id, '')
              FROM productos p
              LEFT JOIN marcas m ON m.id = p.marca_id
              LEFT JOIN categorias c ON c.id = p.categoria_id
              LEFT JOIN unidades u ON u.id = p.unidad_id
             WHERE p.eliminado = 0
             ORDER BY TRIM(p.descripcion)
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map([], map_producto_catalogo)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut productos = Vec::new();
    for item in iter {
        productos.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(productos)
}

fn map_producto_catalogo(row: &rusqlite::Row<'_>) -> rusqlite::Result<Producto> {
    Ok(Producto {
        id: row.get(0)?,
        codigo_barras: row.get(1)?,
        codigo_proveedor: row.get(2)?,
        proveedor_id: row.get(3)?,
        clave_producto: row.get(4)?,
        descripcion: row.get(5)?,
        marca: row.get(6)?,
        categoria: row.get(7)?,
        unidad: row.get(8)?,
        precio_costo: row.get(9)?,
        costo_promedio: row.get(10)?,
        precio_venta: row.get(11)?,
        sat_clave_prod_serv: row.get(12)?,
        sat_clave_unidad: row.get(13)?,
        mayoreo_apartir: row.get(14)?,
        a_granel: row.get::<_, i64>(15)? == 1,
        no_en_catalogo: row.get::<_, i64>(16)? == 1,
        ventas_negativas: row.get::<_, i64>(17)? == 1,
        requiere_trazabilidad: row.get::<_, i64>(18)? == 1,
        caducidad: row.get(19)?,
        descripcion_catalogo: row.get(20)?,
        unidad_compra: row.get(21)?,
        unidad_venta: row.get(22)?,
        factor_conversion: row.get(23)?,
        margen_mercado: row.get(24)?,
        caja_inner: row.get(25)?,
        caja_master: row.get(26)?,
        precio_base: row.get(27)?,
        precio_minimo_venta: row.get(28)?,
        es_alta_rotacion: row.get::<_, i64>(29)? == 1,
        precio_distribuidor_con_iva: row.get(30)?,
        precio_mayoreo_con_iva: row.get(31)?,
        precio_publico_con_iva: row.get(32)?,
        precio_medio_mayoreo_con_iva: row.get(33)?,
        precio_distribuidor_sin_iva: row.get(34)?,
        precio_mayoreo_sin_iva: row.get(35)?,
        precio_publico_sin_iva: row.get(36)?,
        precio_medio_mayoreo_sin_iva: row.get(37)?,
        familia_codigo: row.get(38)?,
        familia_descripcion: row.get(39)?,
        peso_kg: row.get(40)?,
        volumen_cm3: row.get(41)?,
        marca_id: row.get(42)?,
        categoria_id: row.get(43)?,
        unidad_id: row.get(44)?,
    })
}

#[tauri::command]
async fn create_producto_catalogo(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto: Producto,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let mut producto = sanitize_producto(producto);
    producto.precio_costo = 0.0;
    producto.costo_promedio = 0.0;
    producto.precio_venta = 0.0;
    validate_producto(&producto).map_err(to_command_error)?;
    if producto.ventas_negativas && !is_superadmin(&actor) {
        return Err(
            "Solo un SUPERADMIN puede activar ventas negativas en un producto.".to_string(),
        );
    }
    let pool = state_db.0.clone();
    run_blocking_task("La creación de producto de catálogo", move || {
        create_producto_catalogo_blocking(pool, producto)
    })
    .await
}

fn create_producto_catalogo_blocking(pool: DbPool, producto: Producto) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let proveedor_id = resolve_valid_producto_proveedor_id(&tx, &producto.proveedor_id)
        .map_err(to_command_error)?;
    let marca = ensure_catalog_value_exists(&tx, "marcas", "marca", &producto.marca)
        .map_err(to_command_error)?;
    let categoria =
        ensure_catalog_value_exists(&tx, "categorias", "categoría", &producto.categoria)
            .map_err(to_command_error)?;
    let unidad = ensure_catalog_value_exists(&tx, "unidades", "unidad", &producto.unidad)
        .map_err(to_command_error)?;
    let _unidad_venta = ensure_catalog_value_exists(
        &tx,
        "unidades",
        "unidad de venta",
        &producto.unidad_venta,
    )
    .map_err(to_command_error)?;
    tx.execute(
        "
        INSERT INTO productos (
            id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto, descripcion,
            marca_id, categoria_id, unidad_id, precio_costo, costo_promedio, precio_venta,
            sat_clave_prod_serv, sat_clave_unidad,
            mayoreo_apartir, a_granel, no_en_catalogo, ventas_negativas, requiere_trazabilidad, caducidad,
            descripcion_catalogo,
            unidad_compra, unidad_venta, factor_conversion,
            margen_mercado, caja_inner, caja_master, precio_base, precio_minimo_venta, es_alta_rotacion,
            precio_distribuidor_con_iva, precio_mayoreo_con_iva, precio_publico_con_iva, precio_medio_mayoreo_con_iva,
            precio_distribuidor_sin_iva, precio_mayoreo_sin_iva, precio_publico_sin_iva, precio_medio_mayoreo_sin_iva,
            familia_codigo, familia_descripcion, peso_kg, volumen_cm3,
            sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, 0, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, 0, datetime('now'), 0)
        ",
        params![
            producto.id,
            if producto.codigo_barras.trim().is_empty() {
                None::<String>
            } else {
                Some(producto.codigo_barras)
            },
            producto.codigo_proveedor,
            proveedor_id,
            producto.clave_producto,
            producto.descripcion,
            marca,
            categoria,
            unidad,
            producto.precio_costo,
            producto.costo_promedio,
            producto.precio_venta,
            producto.mayoreo_apartir,
            if producto.a_granel { 1 } else { 0 },
            if producto.no_en_catalogo { 1 } else { 0 },
            if producto.ventas_negativas { 1 } else { 0 },
            if producto.requiere_trazabilidad { 1 } else { 0 },
            producto.caducidad,
            producto.descripcion_catalogo,
            producto.unidad_compra,
            producto.unidad_venta,
            producto.factor_conversion,
            producto.margen_mercado,
            producto.caja_inner,
            producto.caja_master,
            producto.precio_base,
            producto.precio_minimo_venta,
            if producto.es_alta_rotacion { 1 } else { 0 },
            producto.precio_distribuidor_con_iva,
            producto.precio_mayoreo_con_iva,
            producto.precio_publico_con_iva,
            producto.precio_medio_mayoreo_con_iva,
            producto.precio_distribuidor_sin_iva,
            producto.precio_mayoreo_sin_iva,
            producto.precio_publico_sin_iva,
            producto.precio_medio_mayoreo_sin_iva,
            producto.familia_codigo,
            producto.familia_descripcion,
            producto.peso_kg,
            producto.volumen_cm3
        ],
    )
    .map_err(|error| map_write_error(error, "producto"))
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn update_producto_catalogo(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto_id: String,
    producto: Producto,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let mut producto = sanitize_producto(producto);
    producto.precio_costo = 0.0;
    producto.costo_promedio = 0.0;
    producto.precio_venta = 0.0;
    validate_producto(&producto).map_err(to_command_error)?;
    if producto.ventas_negativas && !is_superadmin(&actor) {
        return Err(
            "Solo un SUPERADMIN puede activar ventas negativas en un producto.".to_string(),
        );
    }
    if producto_id.trim().is_empty() {
        return Err("Falta el identificador del producto a actualizar.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de producto de catálogo", move || {
        update_producto_catalogo_blocking(pool, producto_id, producto)
    })
    .await
}

fn update_producto_catalogo_blocking(
    pool: DbPool,
    producto_id: String,
    producto: Producto,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let proveedor_id = resolve_valid_producto_proveedor_id(&tx, &producto.proveedor_id)
        .map_err(to_command_error)?;
    let marca = ensure_catalog_value_exists(&tx, "marcas", "marca", &producto.marca)
        .map_err(to_command_error)?;
    let categoria =
        ensure_catalog_value_exists(&tx, "categorias", "categoría", &producto.categoria)
            .map_err(to_command_error)?;
    let unidad = ensure_catalog_value_exists(&tx, "unidades", "unidad", &producto.unidad)
        .map_err(to_command_error)?;
    let _unidad_venta = ensure_catalog_value_exists(
        &tx,
        "unidades",
        "unidad de venta",
        &producto.unidad_venta,
    )
    .map_err(to_command_error)?;
    let affected = tx
        .execute(
            "
            UPDATE productos
            SET codigo_barras = ?1,
                codigo_proveedor = ?2,
                proveedor_id = ?3,
                clave_producto = ?4,
                descripcion = ?5,
                marca_id = ?6,
                categoria_id = ?7,
                unidad_id = ?8,
                sat_clave_prod_serv = ?9,
                sat_clave_unidad = ?10,
            mayoreo_apartir = ?11,
            a_granel = ?12,
            no_en_catalogo = ?13,
            ventas_negativas = ?14,
            requiere_trazabilidad = ?15,
            caducidad = ?16,
            descripcion_catalogo = ?17,
            unidad_compra = ?18,
            unidad_venta = ?19,
            factor_conversion = ?20,
            margen_mercado = ?21,
            caja_inner = ?22,
            caja_master = ?23,
            precio_base = ?24,
            precio_minimo_venta = ?25,
            es_alta_rotacion = ?26,
            precio_distribuidor_con_iva = ?27,
            precio_mayoreo_con_iva = ?28,
            precio_publico_con_iva = ?29,
            precio_medio_mayoreo_con_iva = ?30,
            precio_distribuidor_sin_iva = ?31,
            precio_mayoreo_sin_iva = ?32,
            precio_publico_sin_iva = ?33,
            precio_medio_mayoreo_sin_iva = ?34,
            familia_codigo = ?35,
            familia_descripcion = ?36,
            peso_kg = ?37,
            volumen_cm3 = ?38,
            sincronizado = 0,
            updated_at = datetime('now')
            WHERE id = ?39 AND eliminado = 0
            ",
            params![
                if producto.codigo_barras.trim().is_empty() {
                    None::<String>
                } else {
                    Some(producto.codigo_barras)
                },
                producto.codigo_proveedor,
                proveedor_id,
                producto.clave_producto,
                producto.descripcion,
                marca,
                categoria,
                unidad,
                producto.sat_clave_prod_serv,
                producto.sat_clave_unidad,
                producto.mayoreo_apartir,
                if producto.a_granel { 1 } else { 0 },
                if producto.no_en_catalogo { 1 } else { 0 },
                if producto.ventas_negativas { 1 } else { 0 },
                if producto.requiere_trazabilidad { 1 } else { 0 },
                producto.caducidad,
                producto.descripcion_catalogo,
                producto.unidad_compra,
                producto.unidad_venta,
                producto.factor_conversion,
                producto.margen_mercado,
                producto.caja_inner,
                producto.caja_master,
                producto.precio_base,
                producto.precio_minimo_venta,
                if producto.es_alta_rotacion { 1 } else { 0 },
                producto.precio_distribuidor_con_iva,
                producto.precio_mayoreo_con_iva,
                producto.precio_publico_con_iva,
                producto.precio_medio_mayoreo_con_iva,
                producto.precio_distribuidor_sin_iva,
                producto.precio_mayoreo_sin_iva,
                producto.precio_publico_sin_iva,
                producto.precio_medio_mayoreo_sin_iva,
                producto.familia_codigo,
                producto.familia_descripcion,
                producto.peso_kg,
                producto.volumen_cm3,
                producto_id
            ],
        )
        .map_err(|error| map_write_error(error, "producto"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró el producto que intentas actualizar.".to_string());
    }
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn guardar_inventario_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto_id: String,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &inventario.sucursal_id)?;
    if producto_id.trim().is_empty() {
        return Err("Selecciona un producto válido.".to_string());
    }
    validate_inventario_input(&inventario).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de inventario por sucursal", move || {
        guardar_inventario_sucursal_blocking(pool, actor, producto_id, inventario)
    })
    .await
}

fn guardar_inventario_sucursal_blocking(
    pool: DbPool,
    actor: Usuario,
    producto_id: String,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let producto_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM productos WHERE id = ?1 AND eliminado = 0",
            [&producto_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if producto_exists == 0 {
        return Err("El producto seleccionado no existe.".to_string());
    }

    let sucursal_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&inventario.sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_exists == 0 {
        return Err("La sucursal seleccionada no existe.".to_string());
    }

    let stock_anterior: f64 = tx
        .query_row(
            "SELECT stock FROM inventario_sucursal WHERE producto_id = ?1 AND sucursal_id = ?2",
            params![&producto_id, &inventario.sucursal_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?
        .unwrap_or(0.0);

    tx.execute(
        "
        INSERT INTO inventario_sucursal (
            producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
            precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
            tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
            sincronizado, updated_at
        )
        VALUES (?1, ?2, COALESCE((SELECT stock FROM inventario_sucursal WHERE producto_id = ?1 AND sucursal_id = ?2), 0), ?3, ?4, ?5, ?6, ?7, ?8, COALESCE(?9, 0), ?10, ?11, 0, datetime('now'))
        ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
          stock_minimo = excluded.stock_minimo,
          costo_promedio = excluded.costo_promedio,
          precio_venta = excluded.precio_venta,
          tiene_caducidad = COALESCE(excluded.tiene_caducidad, 0),
          ultima_fecha_ingreso = COALESCE(excluded.ultima_fecha_ingreso, inventario_sucursal.ultima_fecha_ingreso),
          fecha_caducidad = COALESCE(excluded.fecha_caducidad, inventario_sucursal.fecha_caducidad),
          eliminado = 0,
          sincronizado = 0,
          updated_at = datetime('now')
        ",
        params![
            &producto_id,
            &inventario.sucursal_id,
            inventario.stock_minimo,
            inventario.costo_promedio,
            inventario.precio_venta,
            inventario.precio_distribuidor,
            inventario.precio_mayoreo,
            inventario.precio_medio_mayoreo,
            inventario.tiene_caducidad as i64,
            inventario.ultima_fecha_ingreso,
            inventario.fecha_caducidad
        ],
    )
    .map_err(|error| map_write_error(error, "inventario"))
    .map_err(to_command_error)?;

    let diferencia = ((inventario.stock - stock_anterior) * 1000.0).round() / 1000.0;
    if diferencia.abs() > f64::EPSILON {
        let tipo = if diferencia > 0.0 {
            "AJUSTE_ENTRADA"
        } else {
            "AJUSTE_SALIDA"
        };
        let fecha_movimiento: String = tx
            .query_row("SELECT datetime('now')", [], |row| row.get(0))
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        insertar_movimiento_inventario(
            &tx,
            &producto_id,
            &inventario.sucursal_id,
            tipo,
            "INVENTARIO",
            &format!("AJUSTE-STOCK-{}", current_timestamp_string()),
            diferencia,
            Some(inventario.costo_promedio),
            Some(&actor.id),
            &fecha_movimiento,
        )
        .map_err(to_command_error)?;
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn eliminar_inventario_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto_id: String,
    sucursal_id: String,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if producto_id.trim().is_empty() || sucursal_id.trim().is_empty() {
        return Err("Falta el producto o la sucursal a eliminar del inventario.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de inventario por sucursal", move || {
        eliminar_inventario_sucursal_blocking(pool, producto_id, sucursal_id)
    })
    .await
}

fn eliminar_inventario_sucursal_blocking(
    pool: DbPool,
    producto_id: String,
    sucursal_id: String,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let stock_actual: Option<f64> = tx
        .query_row(
            "
            SELECT stock
            FROM inventario_sucursal
            WHERE producto_id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
            params![&producto_id, &sucursal_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let Some(stock_actual) = stock_actual else {
        return Err("No se encontró el producto en el inventario de esta sucursal.".to_string());
    };

    if stock_actual.abs() > f64::EPSILON {
        return Err("No puedes eliminar este producto del inventario porque todavía tiene stock. Ajusta, traspasa o merma la existencia antes de eliminarlo.".to_string());
    }

    let affected = tx
        .execute(
            "
            UPDATE inventario_sucursal
            SET eliminado = 1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE producto_id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
            params![producto_id, sucursal_id],
        )
        .map_err(|error| map_write_error(error, "inventario"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el producto en el inventario de esta sucursal.".to_string());
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn create_producto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto: Producto,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &inventario.sucursal_id)?;
    let producto = sanitize_producto(producto);
    validate_producto(&producto).map_err(to_command_error)?;
    validate_inventario_input(&inventario).map_err(to_command_error)?;
    if producto.ventas_negativas && !is_superadmin(&actor) {
        return Err(
            "Solo un SUPERADMIN puede activar ventas negativas en un producto.".to_string(),
        );
    }
    let pool = state_db.0.clone();
    run_blocking_task("La creación heredada de producto", move || {
        create_producto_blocking(pool, actor, producto, inventario)
    })
    .await
}

fn create_producto_blocking(
    pool: DbPool,
    actor: Usuario,
    producto: Producto,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let proveedor_id = resolve_valid_producto_proveedor_id(&tx, &producto.proveedor_id)
        .map_err(to_command_error)?;
    let marca = ensure_catalog_value_exists(&tx, "marcas", "marca", &producto.marca)
        .map_err(to_command_error)?;
    let categoria =
        ensure_catalog_value_exists(&tx, "categorias", "categoría", &producto.categoria)
            .map_err(to_command_error)?;
    let unidad = ensure_catalog_value_exists(&tx, "unidades", "unidad", &producto.unidad)
        .map_err(to_command_error)?;
    let _unidad_venta = ensure_catalog_value_exists(
        &tx,
        "unidades",
        "unidad de venta",
        &producto.unidad_venta,
    )
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO productos (
            id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto, descripcion,
            marca_id, categoria_id, unidad_id, precio_costo, costo_promedio, precio_venta,
            sat_clave_prod_serv, sat_clave_unidad,
            mayoreo_apartir, a_granel, no_en_catalogo, ventas_negativas, requiere_trazabilidad, caducidad,
            descripcion_catalogo, unidad_compra, unidad_venta, factor_conversion,
            sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, 0, datetime('now'), 0)
        ",
        params![
            producto.id,
            if producto.codigo_barras.trim().is_empty() {
                None::<String>
            } else {
                Some(producto.codigo_barras)
            },
            producto.codigo_proveedor,
            proveedor_id,
            producto.clave_producto,
            producto.descripcion,
            marca,
            categoria,
            unidad,
            producto.precio_costo,
            if producto.costo_promedio > 0.0 { producto.costo_promedio } else { producto.precio_costo },
            producto.precio_venta,
            producto.sat_clave_prod_serv,
            producto.sat_clave_unidad,
            producto.mayoreo_apartir,
            if producto.a_granel { 1 } else { 0 },
            if producto.no_en_catalogo { 1 } else { 0 },
            if producto.ventas_negativas { 1 } else { 0 },
            if producto.requiere_trazabilidad { 1 } else { 0 },
            producto.caducidad,
            producto.descripcion_catalogo,
            producto.unidad_compra,
            producto.unidad_venta,
            producto.factor_conversion
        ],
    )
    .map_err(|error| map_write_error(error, "producto"))
    .map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO inventario_sucursal (
            producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
            precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
            tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
            sincronizado, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6,
            COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
            COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
            COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
            COALESCE(?7, 0), ?8, ?9, 0, datetime('now'))
        ",
        params![
            producto.id,
            inventario.sucursal_id,
            inventario.stock,
            inventario.stock_minimo,
            if inventario.costo_promedio > 0.0 {
                inventario.costo_promedio
            } else if producto.costo_promedio > 0.0 {
                producto.costo_promedio
            } else {
                producto.precio_costo
            },
            if inventario.precio_venta > 0.0 {
                inventario.precio_venta
            } else {
                producto.precio_venta
            },
            inventario.tiene_caducidad as i64,
            inventario.ultima_fecha_ingreso,
            inventario.fecha_caducidad
        ],
    )
    .map_err(|error| map_write_error(error, "inventario"))
    .map_err(to_command_error)?;

    if inventario.stock > 0.0 {
        let fecha_movimiento: String = tx
            .query_row("SELECT datetime('now')", [], |row| row.get(0))
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        insertar_movimiento_inventario(
            &tx,
            &producto.id,
            &inventario.sucursal_id,
            "ALTA_INICIAL",
            "PRODUCTO",
            &producto.id,
            inventario.stock,
            Some(if inventario.costo_promedio > 0.0 {
                inventario.costo_promedio
            } else if producto.costo_promedio > 0.0 {
                producto.costo_promedio
            } else {
                producto.precio_costo
            }),
            Some(&actor.id),
            &fecha_movimiento,
        )
        .map_err(to_command_error)?;
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn update_producto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    producto_id: String,
    producto: Producto,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &inventario.sucursal_id)?;
    let producto = sanitize_producto(producto);
    validate_producto(&producto).map_err(to_command_error)?;
    validate_inventario_input(&inventario).map_err(to_command_error)?;
    if producto.ventas_negativas && !is_superadmin(&actor) {
        return Err(
            "Solo un SUPERADMIN puede activar ventas negativas en un producto.".to_string(),
        );
    }

    if producto_id.trim().is_empty() {
        return Err("Falta el identificador del producto a actualizar.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La actualización heredada de producto", move || {
        update_producto_blocking(pool, actor, producto_id, producto, inventario)
    })
    .await
}

fn update_producto_blocking(
    pool: DbPool,
    actor: Usuario,
    producto_id: String,
    producto: Producto,
    inventario: InventarioSucursalInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let proveedor_id = resolve_valid_producto_proveedor_id(&tx, &producto.proveedor_id)
        .map_err(to_command_error)?;
    let marca = ensure_catalog_value_exists(&tx, "marcas", "marca", &producto.marca)
        .map_err(to_command_error)?;
    let categoria =
        ensure_catalog_value_exists(&tx, "categorias", "categoría", &producto.categoria)
            .map_err(to_command_error)?;
    let unidad = ensure_catalog_value_exists(&tx, "unidades", "unidad", &producto.unidad)
        .map_err(to_command_error)?;
    let _unidad_venta = ensure_catalog_value_exists(
        &tx,
        "unidades",
        "unidad de venta",
        &producto.unidad_venta,
    )
    .map_err(to_command_error)?;
    let stock_anterior: f64 = tx
        .query_row(
            "SELECT stock FROM inventario_sucursal WHERE producto_id = ?1 AND sucursal_id = ?2 AND eliminado = 0",
            params![&producto_id, &inventario.sucursal_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?
        .unwrap_or(0.0);
    let affected = tx
        .execute(
            "
        UPDATE productos
        SET codigo_barras = ?1,
            codigo_proveedor = ?2,
            proveedor_id = ?3,
            clave_producto = ?4,
            descripcion = ?5,
            marca_id = ?6,
            categoria_id = ?7,
            unidad_id = ?8,
            precio_costo = ?9,
            costo_promedio = CASE WHEN ?10 > 0 THEN ?10 ELSE costo_promedio END,
            precio_venta = ?11,
            sat_clave_prod_serv = ?12,
            sat_clave_unidad = ?13,
            mayoreo_apartir = ?14,
            a_granel = ?15,
            no_en_catalogo = ?16,
            ventas_negativas = ?17,
            requiere_trazabilidad = ?18,
            caducidad = ?19,
            descripcion_catalogo = ?20,
            unidad_compra = ?21,
            unidad_venta = ?22,
            factor_conversion = ?23,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?24 AND eliminado = 0
        ",
        params![
            if producto.codigo_barras.trim().is_empty() {
                None::<String>
                } else {
                    Some(producto.codigo_barras)
                },
                producto.codigo_proveedor,
                proveedor_id,
                producto.clave_producto,
                producto.descripcion,
                marca,
                categoria,
                unidad,
                producto.precio_costo,
                producto.costo_promedio,
                producto.precio_venta,
                producto.sat_clave_prod_serv,
                producto.sat_clave_unidad,
                producto.mayoreo_apartir,
                if producto.a_granel { 1 } else { 0 },
                if producto.no_en_catalogo { 1 } else { 0 },
                if producto.ventas_negativas { 1 } else { 0 },
                if producto.requiere_trazabilidad { 1 } else { 0 },
                producto.caducidad,
                producto.descripcion_catalogo,
                producto.unidad_compra,
                producto.unidad_venta,
                producto.factor_conversion,
                &producto_id
            ],
        )
        .map_err(|error| map_write_error(error, "producto"))
        .map_err(to_command_error)?;
    if affected == 0 {
        return Err("No se encontró el producto que intentas actualizar.".to_string());
    }

    tx.execute(
        "
        INSERT INTO inventario_sucursal (
            producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
            precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
            sincronizado, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6,
            COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
            COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
            COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
            0, datetime('now'))
        ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
          stock = excluded.stock,
          stock_minimo = excluded.stock_minimo,
          costo_promedio = CASE WHEN excluded.costo_promedio > 0 THEN excluded.costo_promedio ELSE inventario_sucursal.costo_promedio END,
          precio_venta = CASE WHEN excluded.precio_venta > 0 THEN excluded.precio_venta ELSE inventario_sucursal.precio_venta END,
          sincronizado = 0,
          updated_at = datetime('now')
        ",
        params![
            &producto_id,
            &inventario.sucursal_id,
            inventario.stock,
            inventario.stock_minimo,
            if inventario.costo_promedio > 0.0 { inventario.costo_promedio } else { producto.costo_promedio },
            if inventario.precio_venta > 0.0 { inventario.precio_venta } else { producto.precio_venta }
        ],
    )
    .map_err(|error| map_write_error(error, "inventario"))
    .map_err(to_command_error)?;

    let diferencia = ((inventario.stock - stock_anterior) * 1000.0).round() / 1000.0;
    if diferencia.abs() > f64::EPSILON {
        let fecha_movimiento: String = tx
            .query_row("SELECT datetime('now')", [], |row| row.get(0))
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        insertar_movimiento_inventario(
            &tx,
            &producto_id,
            &inventario.sucursal_id,
            if diferencia > 0.0 {
                "AJUSTE_ENTRADA"
            } else {
                "AJUSTE_SALIDA"
            },
            "PRODUCTO",
            &producto_id,
            diferencia,
            Some(if inventario.costo_promedio > 0.0 {
                inventario.costo_promedio
            } else {
                producto.costo_promedio
            }),
            Some(&actor.id),
            &fecha_movimiento,
        )
        .map_err(to_command_error)?;
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn delete_producto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    if id.trim().is_empty() {
        return Err("Falta el identificador del producto.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de producto", move || {
        delete_producto_blocking(pool, id)
    })
    .await
}

fn delete_producto_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let total_stock_activo: f64 = tx
        .query_row(
            "
            SELECT COALESCE(SUM(stock), 0)
            FROM inventario_sucursal
            WHERE producto_id = ?1
              AND eliminado = 0
            ",
            [&id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if total_stock_activo.abs() > f64::EPSILON {
        return Err("No puedes eliminar el producto porque todavía tiene stock activo en una o más sucursales. Ajusta, traspasa o merma las existencias antes de eliminarlo.".to_string());
    }

    let affected = tx
        .execute(
            "
            UPDATE productos
            SET eliminado = 1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?1 AND eliminado = 0
            ",
            [&id],
        )
        .map_err(|error| map_write_error(error, "producto"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró el producto que intentas eliminar.".to_string());
    }

    tx.execute(
        "
        UPDATE inventario_sucursal
        SET eliminado = 1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE producto_id = ?1
          AND eliminado = 0
        ",
        [&id],
    )
    .map_err(|error| map_write_error(error, "inventario"))
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn registrar_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    mut compra: RegistrarCompraInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &compra.sucursal_id)?;
    validate_purchase(&compra).map_err(to_command_error)?;
    compra.detalles = consolidate_purchase_lines(&compra.detalles).map_err(to_command_error)?;

    let pool = state_db.0.clone();
    run_blocking_task("El registro de compra", move || {
        registrar_compra_blocking(pool, actor, compra)
    })
    .await
}

fn registrar_compra_blocking(
    pool: DbPool,
    actor: Usuario,
    compra: RegistrarCompraInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    validate_purchase_order_reception_tx(&tx, &compra)?;
    let result = post_purchase(
        &tx,
        &compra,
        PurchasePosting {
            actor_id: &actor.id,
            movement_reference_type: if compra
                .orden_compra_id
                .as_deref()
                .is_some_and(|value| !value.trim().is_empty())
            {
                "ORDEN_COMPRA"
            } else {
                "COMPRA"
            },
            movement_reference_id: compra
                .orden_compra_id
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(&compra.id),
            enforce_product_supplier: false,
        },
    )
    .map_err(to_command_error)?;

    let linked_order_id = compra
        .orden_compra_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(order_id) = linked_order_id {
        actualizar_estado_recepcion_orden_tx(&tx, &actor.id, &compra, order_id)?;
    }

    registrar_bitacora_tx(
        &tx,
        "COMPRA",
        &compra.id,
        "REGISTRAR",
        if linked_order_id.is_some() {
            "Se registró una recepción de mercancía desde una orden de reabasto."
        } else {
            "Se registró una entrada de almacén por compra."
        },
        &actor.id,
        Some(&compra.sucursal_id),
        &format!(
            "{{\"proveedor_id\":\"{}\",\"total\":{:.2},\"productos\":{},\"orden_compra_id\":\"{}\"}}",
            compra.proveedor_id.trim(),
            result.total,
            result.line_count,
            linked_order_id.unwrap_or("")
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn registrar_cotizacion_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    mut compra: RegistrarCompraInput,
) -> AppResult<String> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &compra.sucursal_id)?;
    validate_purchase(&compra).map_err(to_command_error)?;
    compra.detalles = consolidate_purchase_lines(&compra.detalles).map_err(to_command_error)?;

    let pool = state_db.0.clone();
    run_blocking_task("El registro de cotizacion de compra", move || {
        registrar_cotizacion_compra_blocking(pool, actor, compra)
    })
    .await
}

fn registrar_cotizacion_compra_blocking(
    pool: DbPool,
    actor: Usuario,
    compra: RegistrarCompraInput,
) -> AppResult<String> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let proveedor_activo: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM proveedores WHERE id = ?1 AND eliminado = 0",
            [&compra.proveedor_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if proveedor_activo == 0 {
        return Err("El proveedor seleccionado no existe o ya no está activo.".to_string());
    }

    let sucursal_activa: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&compra.sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_activa == 0 {
        return Err("La sucursal seleccionada no existe o ya no está activa.".to_string());
    }

    let total_centavos = compra.detalles.iter().try_fold(0_i64, |total, detalle| {
        let line_total = detalle.cantidad * detalle.precio_costo_pactado;
        if !line_total.is_finite() || line_total <= 0.0 {
            return Err("La cotizacion contiene importes invalidos.".to_string());
        }
        total
            .checked_add(money_to_cents(line_total))
            .ok_or_else(|| "El total de la cotizacion excede el monto permitido.".to_string())
    })?;
    let total = cents_to_money(total_centavos);
    let condicion = compra.condicion_pago.trim().to_uppercase();
    let vencimiento_custom = compra
        .fecha_vencimiento_personalizada
        .as_deref()
        .unwrap_or("");

    tx.execute(
        "
        INSERT INTO compras (
            id, proveedor_id, sucursal_id, fecha, total,
            condicion_pago, fecha_vencimiento, estado_pago,
            proyecto_id, sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6,
          CASE
            WHEN ?6 = 'CREDITO_15' THEN datetime(?4, '+15 days')
            WHEN ?6 = 'CREDITO_30' THEN datetime(?4, '+30 days')
            WHEN ?6 = 'CREDITO_60' THEN datetime(?4, '+60 days')
            WHEN ?6 = 'CREDITO_90' THEN datetime(?4, '+90 days')
            WHEN ?6 = 'CREDITO_PERSONALIZADO' AND ?9 != '' THEN ?9
            ELSE NULL
          END,
          'COTIZACION',
          ?7, ?8, 0, datetime('now'))
        ",
        params![
            compra.id.trim(),
            compra.proveedor_id.trim(),
            compra.sucursal_id.trim(),
            compra.fecha.trim(),
            total,
            condicion,
            compra.proyecto_id.as_deref(),
            generate_uuid_like(),
            vencimiento_custom,
        ],
    )
    .map_err(|error| map_write_error(error, "cotizacion de compra"))
    .map_err(to_command_error)?;

    for detalle in &compra.detalles {
        tx.execute(
            "
            INSERT INTO detalle_compras (
                id, compra_id, producto_id, cantidad, precio_costo_pactado,
                costo_promedio_resultante, sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, 0, datetime('now'))
            ",
            params![
                detalle.id.trim(),
                compra.id.trim(),
                detalle.producto_id.trim(),
                detalle.cantidad,
                round_money(detalle.precio_costo_pactado),
                generate_uuid_like(),
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de cotizacion de compra"))
        .map_err(to_command_error)?;
    }

    registrar_bitacora_tx(
        &tx,
        "COMPRA_COTIZACION",
        compra.id.trim(),
        "REGISTRAR",
        "Se registró una cotización de compra sin afectar inventario.",
        &actor.id,
        Some(&compra.sucursal_id),
        &format!(
            "{{\"proveedor_id\":\"{}\",\"total\":{:.2},\"productos\":{}}}",
            compra.proveedor_id.trim(),
            total,
            compra.detalles.len()
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    Ok(compra.id.trim().to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompraPendiente {
    id: String,
    proveedor_nombre: String,
    fecha: String,
    condicion_pago: String,
    estado_pago: String,
    fecha_vencimiento: Option<String>,
    total: f64,
    total_pagado: f64,
    saldo_pendiente: f64,
    dias_vencido: i64,
    origen: String,
    referencia_origen: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PagoCompraInput {
    compra_id: String,
    monto: f64,
    metodo_pago: String,
    afecta_caja: bool,
}

#[tauri::command]
async fn listar_compras_pendientes(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
) -> AppResult<Vec<CompraPendiente>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let pool = state_db.0.clone();
    run_blocking_task("El listado de compras pendientes", move || {
        listar_compras_pendientes_blocking(pool, sucursal_id)
    })
    .await
}

fn listar_compras_pendientes_blocking(pool: DbPool, sucursal_id: String) -> AppResult<Vec<CompraPendiente>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let total_pagado_expr = "
        CASE
            WHEN COALESCE((SELECT SUM(pg.monto) FROM pagos_compras pg WHERE pg.compra_id = c.id AND pg.eliminado = 0), 0) > 0
            THEN COALESCE((SELECT SUM(pg.monto) FROM pagos_compras pg WHERE pg.compra_id = c.id AND pg.eliminado = 0), 0)
            WHEN c.condicion_pago = 'CONTADO' AND c.estado_pago = 'PAGADO'
            THEN c.total
            ELSE 0
        END
    ";
    let mut stmt = conn.prepare(
        &format!(
            "SELECT c.id, COALESCE(pv.nombre, ''), c.fecha, c.condicion_pago, c.fecha_vencimiento, c.total,
                {total_pagado_expr} AS total_pagado,
                c.estado_pago,
                CASE
                    WHEN c.fecha_vencimiento IS NOT NULL
                         AND {total_pagado_expr} < c.total
                         AND julianday('now') > julianday(c.fecha_vencimiento)
                    THEN CAST(julianday('now') - julianday(c.fecha_vencimiento) AS INTEGER)
                    ELSE 0
                END AS dias_vencido,
                CASE
                    WHEN c.id LIKE 'COMPRA-OC-%' OR c.id LIKE 'COMPRA-REABASTO-%' THEN 'REABASTO'
                    ELSE 'DIRECTA'
                END AS origen,
                CASE
                    WHEN c.id LIKE 'COMPRA-OC-%' THEN substr(
                        c.id,
                        length('COMPRA-OC-') + 1,
                        instr(substr(c.id, length('COMPRA-OC-') + 1), '-') - 1
                    )
                    WHEN c.id LIKE 'COMPRA-REABASTO-%' THEN substr(c.id, length('COMPRA-REABASTO-') + 1)
                    ELSE NULL
                END AS referencia_origen
         FROM compras c
         LEFT JOIN proveedores pv ON pv.id = c.proveedor_id
         WHERE c.sucursal_id = ?1
           AND COALESCE(c.eliminado, 0) = 0
           AND c.estado_pago <> 'COTIZACION'
         ORDER BY
             CASE c.estado_pago
                 WHEN 'PENDIENTE' THEN 0
                 WHEN 'PARCIAL' THEN 1
                 ELSE 2
             END,
             CASE WHEN c.fecha_vencimiento IS NULL THEN 1 ELSE 0 END,
             c.fecha_vencimiento ASC,
             c.fecha DESC"
        )
    ).map_err(AppError::from).map_err(to_command_error)?;

    let iter = stmt.query_map([&sucursal_id], |row| {
        let total: f64 = row.get(5)?;
        let total_pagado: f64 = row.get(6)?;
        Ok(CompraPendiente {
            id: row.get(0)?,
            proveedor_nombre: row.get(1)?,
            fecha: row.get(2)?,
            condicion_pago: row.get(3)?,
            estado_pago: row.get(7)?,
            fecha_vencimiento: row.get(4)?,
            total,
            total_pagado,
            saldo_pendiente: (total - total_pagado).max(0.0),
            dias_vencido: row.get(8)?,
            origen: row.get(9)?,
            referencia_origen: row.get(10)?,
        })
    }).map_err(AppError::from).map_err(to_command_error)?;

    let mut pendientes = Vec::new();
    for item in iter {
        pendientes.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(pendientes)
}

#[tauri::command]
async fn registrar_pago_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: PagoCompraInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de pago de compra", move || {
        registrar_pago_compra_blocking(pool, input, &actor)
    })
    .await
}

fn registrar_pago_compra_blocking(pool: DbPool, input: PagoCompraInput, _actor: &Usuario) -> AppResult<()> {
    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let fecha = current_timestamp_string();

    let (sucursal_id, proveedor_nombre, total, condicion_pago): (String, String, f64, String) = tx.query_row(
        "SELECT c.sucursal_id, COALESCE(pv.nombre, ''), c.total, c.condicion_pago FROM compras c LEFT JOIN proveedores pv ON pv.id = c.proveedor_id WHERE c.id = ?1",
        [&input.compra_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).map_err(AppError::from).map_err(to_command_error)?;

    let total_pagado: f64 = tx.query_row(
        "SELECT COALESCE(SUM(monto), 0) FROM pagos_compras WHERE compra_id = ?1 AND eliminado = 0",
        [&input.compra_id],
        |row| row.get(0),
    ).map_err(AppError::from).map_err(to_command_error)?;

    let pendiente = (total - total_pagado).max(0.0);
    if pendiente <= 0.001 {
        return Err("La compra ya está liquidada. No hay saldo pendiente por pagar.".to_string());
    }
    if input.monto <= 0.0 || input.monto > pendiente {
        return Err(format!("Monto de pago inválido. Máximo permitido: {:.2}", pendiente));
    }

    let pago_id = generate_uuid_like();
    let metodo = if input.metodo_pago.trim().is_empty() { "EFECTIVO".to_string() } else { input.metodo_pago.trim().to_string() };

    tx.execute(
        "INSERT INTO pagos_compras (id, compra_id, monto, fecha, metodo_pago, afecta_caja, sync_uuid, sincronizado, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, datetime('now'))",
        params![pago_id, input.compra_id, input.monto, fecha, metodo, input.afecta_caja as i64, generate_uuid_like()],
    ).map_err(AppError::from).map_err(to_command_error)?;

    if input.afecta_caja {
        let sesion_id: Option<String> = tx.query_row(
            "SELECT id FROM cajas_sesiones WHERE sucursal_id = ?1 AND estado = 'ABIERTA' ORDER BY fecha_apertura DESC LIMIT 1",
            [&sucursal_id],
            |row| row.get(0),
        ).optional().map_err(AppError::from).map_err(to_command_error)?
        .filter(|s: &String| !s.is_empty());

        let sesion_id = sesion_id.ok_or_else(|| {
            "No hay caja abierta en esta sucursal. Abre caja primero o selecciona 'Pago externo'.".to_string()
        })?;

        let movimiento_id = generate_uuid_like();
        let motivo = format!("Pago a proveedor {} - {}", proveedor_nombre, condicion_pago);
        tx.execute(
            "INSERT INTO caja_movimientos (id, sesion_id, tipo, monto, motivo, afecta_efectivo, sync_uuid, sincronizado, updated_at)
             VALUES (?1, ?2, 'EGRESO', ?3, ?4, 1, ?5, 0, datetime('now'))",
            params![movimiento_id, sesion_id, input.monto, motivo, generate_uuid_like()],
        ).map_err(AppError::from).map_err(to_command_error)?;

        tx.execute(
            "UPDATE cajas_sesiones SET monto_esperado = ROUND(monto_esperado - ?1, 2), sincronizado = 0, updated_at = datetime('now') WHERE id = ?2 AND estado = 'ABIERTA'",
            params![input.monto, sesion_id],
        ).map_err(AppError::from).map_err(to_command_error)?;
    }

    let saldo_restante = pendiente - input.monto;
    if saldo_restante <= 0.001 {
        tx.execute(
            "UPDATE compras SET estado_pago = 'PAGADO', sincronizado = 0, updated_at = datetime('now') WHERE id = ?1",
            [&input.compra_id],
        ).map_err(AppError::from).map_err(to_command_error)?;
    } else {
        tx.execute(
            "UPDATE compras SET estado_pago = 'PARCIAL', sincronizado = 0, updated_at = datetime('now') WHERE id = ?1",
            [&input.compra_id],
        ).map_err(AppError::from).map_err(to_command_error)?;
    }

    tx.commit().map_err(AppError::from).map_err(to_command_error)?;

    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AlternativaSugerida {
    id: String,
    descripcion: String,
    marca: String,
    stock: f64,
    precio_venta: f64,
    codigo_proveedor: String,
    caja_inner: f64,
    caja_master: f64,
    unidad: String,
}

#[tauri::command]
async fn sugerir_alternativos(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
    producto_id: String,
    categoria_id: String,
    limite: Option<i64>,
) -> AppResult<Vec<AlternativaSugerida>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let limite = limite.unwrap_or(6).clamp(1, 20);
    let pool = state_db.0.clone();
    run_blocking_task("La sugerencia de productos alternativos", move || {
        sugerir_alternativos_blocking(pool, sucursal_id, producto_id, categoria_id, limite)
    })
    .await
}

fn sugerir_alternativos_blocking(
    pool: DbPool,
    sucursal_id: String,
    producto_id: String,
    categoria_id: String,
    limite: i64,
) -> AppResult<Vec<AlternativaSugerida>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn.prepare(
        "SELECT p.id, TRIM(COALESCE(p.descripcion, '')), COALESCE(m.nombre, ''),
                COALESCE(i.stock, 0), p.precio_venta, COALESCE(p.codigo_proveedor, ''),
                COALESCE(p.caja_inner, 0), COALESCE(p.caja_master, 0), COALESCE(u.nombre, '')
         FROM productos p
         LEFT JOIN marcas m ON m.id = p.marca_id
         LEFT JOIN unidades u ON u.id = p.unidad_id
         LEFT JOIN inventario_sucursal i ON i.producto_id = p.id AND i.sucursal_id = ?1 AND i.eliminado = 0
         WHERE p.categoria_id = ?2
           AND p.id != ?3
           AND p.eliminado = 0
           AND COALESCE(i.stock, 0) > 0
         ORDER BY
           CASE WHEN p.marca_id = (SELECT marca_id FROM productos WHERE id = ?3) THEN 0 ELSE 1 END,
           i.stock DESC,
           p.descripcion
         LIMIT ?4"
    ).map_err(AppError::from).map_err(to_command_error)?;

    let iter = stmt.query_map(
        params![sucursal_id, categoria_id, producto_id, limite],
        |row| Ok(AlternativaSugerida {
            id: row.get(0)?,
            descripcion: row.get(1)?,
            marca: row.get(2)?,
            stock: row.get(3)?,
            precio_venta: row.get(4)?,
            codigo_proveedor: row.get(5)?,
            caja_inner: row.get(6)?,
            caja_master: row.get(7)?,
            unidad: row.get(8)?,
        }),
    ).map_err(AppError::from).map_err(to_command_error)?;

    let mut sugerencias = Vec::new();
    for item in iter {
        sugerencias.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(sugerencias)
}

#[tauri::command]
async fn get_caja_actual(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    usuario_id: String,
    sucursal_id: String,
) -> AppResult<Option<CajaEstado>> {
    let actor = current_session_user(&state_sesion)?;
    if actor.id != usuario_id || actor.sucursal_id != sucursal_id {
        return Err("No puedes consultar la caja de otro usuario o sucursal.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de caja actual", move || {
        get_caja_actual_blocking(pool, usuario_id, sucursal_id)
    })
    .await
}

fn get_caja_actual_blocking(
    pool: DbPool,
    usuario_id: String,
    sucursal_id: String,
) -> AppResult<Option<CajaEstado>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    get_open_cash_state(&conn, &usuario_id, &sucursal_id).map_err(to_command_error)
}

#[tauri::command]
async fn get_turnos_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<TurnosFiltro>,
    page: i64,
    page_size: i64,
) -> AppResult<TurnosPage> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let fecha_inicio = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_inicio))
        .unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
    let fecha_fin = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_fin))
        .unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());
    let sucursal_id = scoped_sucursal_for_read(
        &actor,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let usuario_id = filtro_ref.and_then(|f| normalize_filter(&f.usuario_id));
    let estado = filtro_ref
        .and_then(|f| normalize_filter(&f.estado))
        .map(|value| value.to_ascii_uppercase())
        .filter(|value| matches!(value.as_str(), "ABIERTA" | "CERRADA"));
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de turnos", move || {
        get_turnos_page_blocking(
            pool,
            fecha_inicio,
            fecha_fin,
            sucursal_id,
            usuario_id,
            estado,
            page_size,
            offset,
        )
    })
    .await
}

fn get_turnos_page_blocking(
    pool: DbPool,
    fecha_inicio: String,
    fecha_fin: String,
    sucursal_id: Option<String>,
    usuario_id: Option<String>,
    estado: Option<String>,
    page_size: i64,
    offset: i64,
) -> AppResult<TurnosPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut where_sql = String::from(" WHERE cs.fecha_apertura BETWEEN ? AND ?");
    let mut params_vec = vec![fecha_inicio, fecha_fin];

    if let Some(value) = sucursal_id {
        where_sql.push_str(" AND cs.sucursal_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = usuario_id {
        where_sql.push_str(" AND cs.usuario_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = estado {
        where_sql.push_str(" AND cs.estado = ?");
        params_vec.push(value);
    }

    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM cajas_sesiones cs
        INNER JOIN usuarios u ON u.id = cs.usuario_id
        INNER JOIN sucursales s ON s.id = cs.sucursal_id
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut page_params = params_vec.clone();
    page_params.push(page_size.to_string());
    page_params.push(offset.to_string());

    let sql = format!(
        "
        SELECT
          cs.id,
          cs.usuario_id,
          u.nombre,
          cs.sucursal_id,
          s.nombre,
          cs.fecha_apertura,
          cs.fecha_cierre,
          cs.monto_inicial,
          COALESCE((
            SELECT SUM(v.total)
            FROM ventas v
            WHERE v.usuario_id = cs.usuario_id
              AND v.sucursal_id = cs.sucursal_id
              AND v.metodo_pago = 'EFECTIVO'
              AND v.estado = 'COMPLETADA'
              AND v.fecha >= cs.fecha_apertura
              AND (cs.fecha_cierre IS NULL OR v.fecha <= cs.fecha_cierre)
          ), 0) AS ventas_efectivo,
          COALESCE((
            SELECT SUM(cm.monto)
            FROM caja_movimientos cm
            WHERE cm.sesion_id = cs.id
              AND cm.tipo = 'INGRESO'
              AND COALESCE(cm.afecta_efectivo, 1) = 1
          ), 0) AS ingresos,
          COALESCE((
            SELECT SUM(cm.monto)
            FROM caja_movimientos cm
            WHERE cm.sesion_id = cs.id
              AND cm.tipo = 'EGRESO'
              AND COALESCE(cm.afecta_efectivo, 1) = 1
          ), 0) AS egresos,
          cs.monto_final_real,
          cs.estado
        FROM cajas_sesiones cs
        INNER JOIN usuarios u ON u.id = cs.usuario_id
        INNER JOIN sucursales s ON s.id = cs.sucursal_id
        {where_sql}
        ORDER BY cs.fecha_apertura DESC
        LIMIT ? OFFSET ?
        "
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows_iter = stmt
        .query(params_from_iter(page_params.iter()))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();

    while let Some(row) = rows_iter
        .next()
        .map_err(AppError::from)
        .map_err(to_command_error)?
    {
        let monto_inicial: f64 = row
            .get(7)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let ventas_efectivo: f64 = row
            .get(8)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let ingresos: f64 = row
            .get(9)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let egresos: f64 = row
            .get(10)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let monto_final_real: Option<f64> = row
            .get(11)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let monto_esperado =
            expected_cash_amount(monto_inicial, ventas_efectivo, ingresos, egresos);
        let diferencia = monto_final_real
            .map(|value| cents_to_money(money_to_cents(value) - money_to_cents(monto_esperado)));

        rows.push(TurnoResumen {
            id: row
                .get(0)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_id: row
                .get(1)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_nombre: row
                .get(2)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_id: row
                .get(3)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_nombre: row
                .get(4)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            fecha_apertura: row
                .get(5)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            fecha_cierre: row
                .get(6)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            monto_inicial,
            ventas_efectivo,
            ingresos,
            egresos,
            monto_esperado,
            monto_final_real,
            diferencia,
            estado: row
                .get(12)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
        });
    }

    Ok(TurnosPage { rows, total })
}

#[tauri::command]
async fn abrir_caja(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    apertura: AbrirCajaInput,
) -> AppResult<CajaEstado> {
    let actor = current_session_user(&state_sesion)?;
    if actor.id != apertura.usuario_id || actor.sucursal_id != apertura.sucursal_id {
        return Err("No puedes abrir caja para otro usuario o sucursal.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La apertura de caja", move || {
        abrir_caja_blocking(pool, actor, apertura)
    })
    .await
}

fn abrir_caja_blocking(
    pool: DbPool,
    actor: Usuario,
    apertura: AbrirCajaInput,
) -> AppResult<CajaEstado> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let cash_actor = CashActor {
        id: actor.id,
        branch_id: actor.sucursal_id,
    };
    open_cash_transaction(&mut conn, &cash_actor, apertura).map_err(to_command_error)
}

#[tauri::command]
async fn registrar_movimiento_caja(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    movimiento: MovimientoCajaInput,
) -> AppResult<CajaEstado> {
    let actor = current_session_user(&state_sesion)?;

    let pool = state_db.0.clone();
    run_blocking_task("El movimiento de caja", move || {
        registrar_movimiento_caja_blocking(pool, actor, movimiento)
    })
    .await
}

fn registrar_movimiento_caja_blocking(
    pool: DbPool,
    actor: Usuario,
    movimiento: MovimientoCajaInput,
) -> AppResult<CajaEstado> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let cash_actor = CashActor {
        id: actor.id,
        branch_id: actor.sucursal_id,
    };
    register_cash_movement_transaction(&mut conn, &cash_actor, movimiento).map_err(to_command_error)
}

#[tauri::command]
async fn cerrar_caja(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    cierre: CerrarCajaInput,
) -> AppResult<CajaEstado> {
    let actor = current_session_user(&state_sesion)?;

    let pool = state_db.0.clone();
    run_blocking_task("El cierre de caja", move || {
        cerrar_caja_blocking(pool, actor, cierre)
    })
    .await
}

fn cerrar_caja_blocking(
    pool: DbPool,
    actor: Usuario,
    cierre: CerrarCajaInput,
) -> AppResult<CajaEstado> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let cash_actor = CashActor {
        id: actor.id,
        branch_id: actor.sucursal_id,
    };
    close_cash_transaction(&mut conn, &cash_actor, cierre).map_err(to_command_error)
}

fn system_printers() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    let raw = run_command_output(
        Command::new("powershell").args([
            "-NoProfile",
            "-Command",
            "Get-Printer | Select-Object -ExpandProperty Name",
        ]),
        Duration::from_secs(8),
    )
    .or_else(|_| {
        run_command_output(
            Command::new("wmic").args(["printer", "get", "name"]),
            Duration::from_secs(8),
        )
    })?;

    #[cfg(not(target_os = "windows"))]
    let raw = run_command_output(Command::new("lpstat").arg("-a"), Duration::from_secs(8))?;

    let mut printers: Vec<String> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.eq_ignore_ascii_case("Name"))
        .map(|line| {
            #[cfg(not(target_os = "windows"))]
            {
                line.split_whitespace().next().unwrap_or(line).to_string()
            }
            #[cfg(target_os = "windows")]
            {
                line.to_string()
            }
        })
        .collect();
    printers.sort();
    printers.dedup();
    Ok(printers)
}

#[cfg(target_os = "windows")]
fn wide_null(value: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(value)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct DocInfo1W {
    p_doc_name: *mut u16,
    p_output_file: *mut u16,
    p_datatype: *mut u16,
}

#[cfg(target_os = "windows")]
#[link(name = "Winspool")]
extern "system" {
    fn OpenPrinterW(
        p_printer_name: *mut u16,
        ph_printer: *mut *mut std::ffi::c_void,
        p_default: *mut std::ffi::c_void,
    ) -> i32;
    fn ClosePrinter(h_printer: *mut std::ffi::c_void) -> i32;
    fn StartDocPrinterW(
        h_printer: *mut std::ffi::c_void,
        level: u32,
        p_doc_info: *mut std::ffi::c_void,
    ) -> u32;
    fn EndDocPrinter(h_printer: *mut std::ffi::c_void) -> i32;
    fn StartPagePrinter(h_printer: *mut std::ffi::c_void) -> i32;
    fn EndPagePrinter(h_printer: *mut std::ffi::c_void) -> i32;
    fn WritePrinter(
        h_printer: *mut std::ffi::c_void,
        p_buf: *mut std::ffi::c_void,
        cb_buf: u32,
        pc_written: *mut u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
fn send_raw_to_windows_printer(printer_name: &str, data: &[u8]) -> Result<(), String> {
    if data.is_empty() {
        return Err("No hay contenido RAW para imprimir.".to_string());
    }
    if data.len() > u32::MAX as usize {
        return Err("El contenido RAW excede el límite admitido por Windows.".to_string());
    }

    let mut printer = wide_null(printer_name);
    let mut doc_name = wide_null("Ferre-POS Ticket");
    let mut datatype = wide_null("RAW");
    let mut handle: *mut std::ffi::c_void = std::ptr::null_mut();

    unsafe {
        if OpenPrinterW(printer.as_mut_ptr(), &mut handle, std::ptr::null_mut()) == 0
            || handle.is_null()
        {
            return Err(format!(
                "La impresora {printer_name} no está conectada o no se encuentra disponible."
            ));
        }

        let mut doc_info = DocInfo1W {
            p_doc_name: doc_name.as_mut_ptr(),
            p_output_file: std::ptr::null_mut(),
            p_datatype: datatype.as_mut_ptr(),
        };

        let doc_started =
            StartDocPrinterW(handle, 1, &mut doc_info as *mut _ as *mut std::ffi::c_void);
        if doc_started == 0 {
            ClosePrinter(handle);
            return Err("Windows rechazó el documento RAW de impresión.".to_string());
        }

        if StartPagePrinter(handle) == 0 {
            EndDocPrinter(handle);
            ClosePrinter(handle);
            return Err("Windows no pudo iniciar la página RAW de impresión.".to_string());
        }

        let mut written = 0u32;
        let ok = WritePrinter(
            handle,
            data.as_ptr() as *mut std::ffi::c_void,
            data.len() as u32,
            &mut written,
        );
        EndPagePrinter(handle);
        EndDocPrinter(handle);
        ClosePrinter(handle);

        if ok == 0 || written != data.len() as u32 {
            return Err("Windows no pudo enviar todos los bytes RAW a la impresora.".to_string());
        }
    }

    Ok(())
}

fn validate_printer_name(printer_name: &str) -> Result<&str, String> {
    let printer_name = printer_name.trim();
    if printer_name.is_empty() {
        return Err("Debes indicar el nombre de la impresora.".to_string());
    }
    if printer_name.chars().count() > 512
        || printer_name
            .chars()
            .any(|character| matches!(character, '\0' | '\r' | '\n'))
    {
        return Err("El nombre de la impresora contiene caracteres inválidos.".to_string());
    }
    Ok(printer_name)
}

fn cleanup_temp_print_file(path: &std::path::Path) {
    if let Err(error) = fs::remove_file(path) {
        eprintln!(
            "[printing] no se pudo eliminar el archivo temporal {}: {error}",
            path.display()
        );
    }
}

fn send_raw_to_printer(printer_name: &str, data: &[u8]) -> Result<(), String> {
    let printer_name = validate_printer_name(printer_name)?;

    #[cfg(target_os = "windows")]
    {
        send_raw_to_windows_printer(printer_name, data)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let millis = unix_millis();
        let mut path = std::env::temp_dir();
        path.push(format!("ferre_pos_ticket_{millis}.bin"));
        {
            let mut file = File::create(&path).map_err(|error| {
                format!("No se pudo crear el archivo temporal del ticket: {error}")
            })?;
            file.write_all(data)
                .map_err(|error| format!("No se pudo escribir el ticket temporal: {error}"))?;
        }

        let output = run_command_with_timeout(
            Command::new("lp")
                .args(["-d", printer_name, "-o", "raw"])
                .arg(&path),
            Duration::from_secs(12),
            "la impresion RAW",
        );

        cleanup_temp_print_file(&path);

        let output = output
            .map_err(|error| format!("No se pudo invocar el spooler de impresión: {error}"))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            Err(format!(
                "La impresora rechazó el ticket. {}{}",
                stdout,
                if stderr.is_empty() {
                    String::new()
                } else {
                    format!(" {stderr}")
                }
            ))
        }
    }
}

fn send_text_to_system_printer(printer_name: &str, contenido: &str) -> Result<(), String> {
    let printer_name = validate_printer_name(printer_name)?;
    if contenido.trim().is_empty() {
        return Err("No hay contenido para imprimir.".to_string());
    }

    let millis = unix_millis();
    let mut path = std::env::temp_dir();
    path.push(format!("ferre_pos_print_{millis}.txt"));
    {
        let mut file = File::create(&path).map_err(|error| {
            format!("No se pudo crear el archivo temporal de impresión: {error}")
        })?;
        file.write_all(contenido.as_bytes()).map_err(|error| {
            format!("No se pudo escribir el archivo temporal de impresión: {error}")
        })?;
    }

    #[cfg(target_os = "windows")]
    let output = run_command_with_timeout(
        Command::new("powershell").args([
            "-NoProfile",
            "-Command",
            &format!(
                "Get-Content -Raw -LiteralPath '{}' | Out-Printer -Name '{}'",
                escape_powershell_single(&path.to_string_lossy()),
                escape_powershell_single(printer_name)
            ),
        ]),
        Duration::from_secs(12),
        "la impresion silenciosa",
    );

    #[cfg(not(target_os = "windows"))]
    let output = run_command_with_timeout(
        Command::new("lp").args(["-d", printer_name]).arg(&path),
        Duration::from_secs(12),
        "la impresion silenciosa",
    );

    cleanup_temp_print_file(&path);

    let output =
        output.map_err(|error| format!("No se pudo invocar el spooler de impresión: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Err(format!(
            "La impresora {printer_name} no está conectada o no se encuentra disponible. {}{}",
            stdout,
            if stderr.is_empty() {
                String::new()
            } else {
                format!(" {stderr}")
            }
        ))
    }
}

#[tauri::command]
async fn get_system_printers(
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<String>> {
    require_superadmin(&state_sesion)?;
    run_blocking_task("La consulta de impresoras", system_printers).await
}

fn read_perifericos_config(conn: &Connection) -> AppResult<PerifericosConfig> {
    let config = conn
        .query_row(
            "
            SELECT impresora_tickets, impresora_etiquetas,
                   COALESCE(etiqueta_modo, 'TEXTO'),
                   COALESCE(etiqueta_ancho_mm, 50),
                   COALESCE(etiqueta_alto_mm, 30),
                   COALESCE(etiqueta_gap_mm, 2),
                   ticket_paper_width, ticket_density,
                   ticket_logo_width_dots, mostrar_subtotal_iva, updated_at
            FROM perifericos_config
            WHERE id = 1
            ",
            [],
            |row| {
                Ok(PerifericosConfig {
                    impresora_tickets: row.get(0)?,
                    impresora_etiquetas: row.get(1)?,
                    etiqueta_modo: row.get(2)?,
                    etiqueta_ancho_mm: row.get(3)?,
                    etiqueta_alto_mm: row.get(4)?,
                    etiqueta_gap_mm: row.get(5)?,
                    ticket_paper_width: row.get(6)?,
                    ticket_density: row.get(7)?,
                    ticket_logo_width_dots: row.get(8)?,
                    mostrar_subtotal_iva: row.get::<_, i32>(9)? != 0,
                    updated_at: row.get(10)?,
                })
            },
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    Ok(config.unwrap_or(PerifericosConfig {
        impresora_tickets: String::new(),
        impresora_etiquetas: String::new(),
        etiqueta_modo: "TEXTO".to_string(),
        etiqueta_ancho_mm: 50,
        etiqueta_alto_mm: 30,
        etiqueta_gap_mm: 2,
        ticket_paper_width: 42,
        ticket_density: 2,
        ticket_logo_width_dots: 384,
        mostrar_subtotal_iva: true,
        updated_at: String::new(),
    }))
}

#[tauri::command]
async fn get_perifericos_config(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<PerifericosConfig> {
    current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de configuración de periféricos", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        read_perifericos_config(&conn)
    })
    .await
}

#[tauri::command]
async fn guardar_perifericos_config(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    config: PerifericosConfigInput,
) -> AppResult<PerifericosConfig> {
    require_superadmin(&state_sesion)?;
    let impresora_tickets = config.impresora_tickets.trim().to_string();
    let impresora_etiquetas = config.impresora_etiquetas.trim().to_string();
    let etiqueta_modo = normalize_label_mode(
        config
            .etiqueta_modo
            .as_deref()
            .unwrap_or("TEXTO"),
    )
    .to_string();
    let etiqueta_ancho_mm =
        normalize_label_dimension_mm(config.etiqueta_ancho_mm.unwrap_or(50), 50);
    let etiqueta_alto_mm =
        normalize_label_dimension_mm(config.etiqueta_alto_mm.unwrap_or(30), 30);
    let etiqueta_gap_mm = normalize_label_gap_mm(config.etiqueta_gap_mm.unwrap_or(2));
    let ticket_paper_width =
        normalize_ticket_paper_width(config.ticket_paper_width.unwrap_or(42) as i64) as i64;
    let ticket_density = normalize_ticket_density(config.ticket_density.unwrap_or(2)) as i64;
    let ticket_logo_width_dots =
        normalize_logo_width_dots(config.ticket_logo_width_dots.unwrap_or(384));
    let mostrar_subtotal_iva = config.mostrar_subtotal_iva.unwrap_or(true);
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de configuración de periféricos", move || {
        if !impresora_tickets.is_empty() || !impresora_etiquetas.is_empty() {
            let installed = system_printers()?;
            for (label, printer) in [
                ("tickets", impresora_tickets.as_str()),
                ("etiquetas", impresora_etiquetas.as_str()),
            ] {
                if !printer.is_empty() && !installed.iter().any(|item| item == printer) {
                    return Err(format!(
                        "La impresora de {label} '{printer}' no está instalada o ya no está disponible."
                    ));
                }
            }
        }

        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        conn.execute(
            "
            INSERT INTO perifericos_config (
                id, impresora_tickets, impresora_etiquetas,
                etiqueta_modo, etiqueta_ancho_mm, etiqueta_alto_mm, etiqueta_gap_mm,
                ticket_paper_width, ticket_density, ticket_logo_width_dots,
                mostrar_subtotal_iva, updated_at
            )
            VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                impresora_tickets = excluded.impresora_tickets,
                impresora_etiquetas = excluded.impresora_etiquetas,
                etiqueta_modo = excluded.etiqueta_modo,
                etiqueta_ancho_mm = excluded.etiqueta_ancho_mm,
                etiqueta_alto_mm = excluded.etiqueta_alto_mm,
                etiqueta_gap_mm = excluded.etiqueta_gap_mm,
                ticket_paper_width = excluded.ticket_paper_width,
                ticket_density = excluded.ticket_density,
                ticket_logo_width_dots = excluded.ticket_logo_width_dots,
                mostrar_subtotal_iva = excluded.mostrar_subtotal_iva,
                updated_at = datetime('now')
            ",
            params![
                impresora_tickets,
                impresora_etiquetas,
                etiqueta_modo,
                etiqueta_ancho_mm,
                etiqueta_alto_mm,
                etiqueta_gap_mm,
                ticket_paper_width,
                ticket_density,
                ticket_logo_width_dots,
                mostrar_subtotal_iva as i32
            ],
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
        read_perifericos_config(&conn)
    })
    .await
}

#[tauri::command]
async fn get_configuracion_general(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
) -> AppResult<ConfiguracionGeneral> {
    let actor = current_session_user(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de configuración general", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let config = conn
            .query_row(
                "
                SELECT sucursal_id, mayoreo_global,
                       COALESCE(stock_minimo_default, 5),
                       COALESCE(articulo_diverso_tope_linea, 0),
                       COALESCE(articulo_diverso_tope_venta, 0),
                       COALESCE(promociones_acumulables, 0),
COALESCE(smtp_host, 'smtp.gmail.com'), COALESCE(smtp_port, ''), COALESCE(smtp_usuario, ''), COALESCE(smtp_password, ''), COALESCE(email_origen, ''), COALESCE(email_nombre_remitente, ''), updated_at
                 FROM configuracion_general
                 WHERE sucursal_id = ?1
                ",
                [&sucursal_id],
                |row| {
                    Ok(ConfiguracionGeneral {
                        sucursal_id: row.get(0)?,
                        mayoreo_global: row.get(1)?,
                        stock_minimo_default: row.get(2)?,
                        articulo_diverso_tope_linea: row.get(3)?,
                        articulo_diverso_tope_venta: row.get(4)?,
                        promociones_acumulables: row.get::<_, i64>(5)? == 1,
                        smtp_host: row.get(6)?,
                        smtp_port: row.get(7)?,
                        smtp_usuario: row.get(8)?,
                        smtp_password: row.get(9)?,
                        email_origen: row.get(10)?,
                        email_nombre_remitente: row.get(11)?,
                        updated_at: row.get(12)?,
                    })
                },
            )
            .optional()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        Ok(config.unwrap_or(ConfiguracionGeneral {
            sucursal_id: sucursal_id.clone(),
            mayoreo_global: 0,
            stock_minimo_default: DEFAULT_STOCK_MINIMO_INICIAL,
            articulo_diverso_tope_linea: 0.0,
            articulo_diverso_tope_venta: 0.0,
            promociones_acumulables: false,
            smtp_host: String::new(),
            smtp_port: String::new(),
            smtp_usuario: String::new(),
            smtp_password: String::new(),
            email_origen: String::new(),
            email_nombre_remitente: String::new(),
            updated_at: String::new(),
        }))
    })
    .await
}

#[tauri::command]
async fn guardar_configuracion_general(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    config: ConfiguracionGeneralInput,
) -> AppResult<ConfiguracionGeneral> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if !is_superadmin(&actor) && actor.sucursal_id != config.sucursal_id {
        return Err("No tienes permiso para configurar esta sucursal.".to_string());
    }
    let mayoreo_global = config.mayoreo_global.unwrap_or(0).max(0);
    let stock_minimo_default = config
        .stock_minimo_default
        .unwrap_or(DEFAULT_STOCK_MINIMO_INICIAL)
        .max(0.0);
    let articulo_diverso_tope_linea = config.articulo_diverso_tope_linea.unwrap_or(0.0).max(0.0);
    let articulo_diverso_tope_venta = config.articulo_diverso_tope_venta.unwrap_or(0.0).max(0.0);
    let promociones_acumulables = config.promociones_acumulables.unwrap_or(false);
    let smtp_host = config.smtp_host.unwrap_or_default();
    let smtp_port = config.smtp_port.unwrap_or_default();
    let smtp_usuario = config.smtp_usuario.unwrap_or_default();
    let smtp_password = config.smtp_password.unwrap_or_default();
    let email_origen = config.email_origen.unwrap_or_default();
    let email_nombre_remitente = config.email_nombre_remitente.unwrap_or_default();
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de configuración general", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        conn.execute(
            "
            INSERT INTO configuracion_general (
                sucursal_id, mayoreo_global, stock_minimo_default,
                articulo_diverso_tope_linea, articulo_diverso_tope_venta,
                promociones_acumulables,
                smtp_host, smtp_port, smtp_usuario, smtp_password,
                email_origen, email_nombre_remitente, sincronizado, updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, datetime('now'))
            ON CONFLICT(sucursal_id) DO UPDATE SET
                mayoreo_global = excluded.mayoreo_global,
                stock_minimo_default = excluded.stock_minimo_default,
                articulo_diverso_tope_linea = excluded.articulo_diverso_tope_linea,
                articulo_diverso_tope_venta = excluded.articulo_diverso_tope_venta,
                promociones_acumulables = excluded.promociones_acumulables,
                smtp_host = excluded.smtp_host,
                smtp_port = excluded.smtp_port,
                smtp_usuario = excluded.smtp_usuario,
                smtp_password = excluded.smtp_password,
                email_origen = excluded.email_origen,
                email_nombre_remitente = excluded.email_nombre_remitente,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                config.sucursal_id,
                mayoreo_global,
                stock_minimo_default,
                articulo_diverso_tope_linea,
                articulo_diverso_tope_venta,
                if promociones_acumulables { 1 } else { 0 },
                smtp_host,
                smtp_port,
                smtp_usuario,
                smtp_password,
                email_origen,
                email_nombre_remitente
            ],
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
        let updated = conn
            .query_row(
                "SELECT sucursal_id, mayoreo_global, COALESCE(stock_minimo_default, 5), COALESCE(articulo_diverso_tope_linea, 0), COALESCE(articulo_diverso_tope_venta, 0), COALESCE(promociones_acumulables, 0), COALESCE(smtp_host, 'smtp.gmail.com'), COALESCE(smtp_port, ''), COALESCE(smtp_usuario, ''), COALESCE(smtp_password, ''), COALESCE(email_origen, ''), COALESCE(email_nombre_remitente, ''), updated_at FROM configuracion_general WHERE sucursal_id = ?1",
                [&config.sucursal_id],
                |row| {
                    Ok(ConfiguracionGeneral {
                        sucursal_id: row.get(0)?,
                        mayoreo_global: row.get(1)?,
                        stock_minimo_default: row.get(2)?,
                        articulo_diverso_tope_linea: row.get(3)?,
                        articulo_diverso_tope_venta: row.get(4)?,
                        promociones_acumulables: row.get::<_, i64>(5)? == 1,
                        smtp_host: row.get(6)?,
                        smtp_port: row.get(7)?,
                        smtp_usuario: row.get(8)?,
                        smtp_password: row.get(9)?,
                        email_origen: row.get(10)?,
                        email_nombre_remitente: row.get(11)?,
                        updated_at: row.get(12)?,
                    })
                },
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        Ok(updated)
    })
    .await
}

#[tauri::command]
async fn probar_conexion_smtp(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<String> {
    let _actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La prueba de conexión de email", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let (origen, nombre): (String, String) = conn.query_row(
            "SELECT COALESCE(smtp_usuario, ''), COALESCE(email_nombre_remitente, '') FROM configuracion_general WHERE smtp_host != '' LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).map_err(AppError::from).map_err(to_command_error)?;
        if origen.is_empty() {
            return Err("Configura SMTP en Ajustes antes de probar.".to_string());
        }
        crate::email::enviar_email(&conn, &origen, "Ferre-POS - Prueba de conexión", &crate::email::build_email_html("¡Conexión exitosa!", "Ferre-POS configuró correctamente el envío de correos.", None, &nombre))?;
        Ok(format!("Conexión exitosa. Se envió un correo de prueba a {origen}."))
    })
    .await
}

#[tauri::command]
async fn verificar_smtp_configurado(
    state_db: tauri::State<'_, DbState>,
) -> AppResult<bool> {
    let pool = state_db.0.clone();
    run_blocking_task("La verificación de conexión de email", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let config: Option<(String, String)> = conn.query_row(
            "SELECT COALESCE(smtp_host, 'smtp.gmail.com'), COALESCE(smtp_port, '587') FROM configuracion_general WHERE smtp_host != '' AND smtp_usuario != '' AND smtp_password != '' LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

        let Some((host, port)) = config else {
            return Ok(false);
        };

        if host.is_empty() {
            return Ok(false);
        }

        let port: u16 = port.trim().parse().unwrap_or(587);
        let addr = (host.as_str(), port).to_socket_addrs().map_err(|_| "Error al resolver el servidor SMTP".to_string())?.next().ok_or("No se pudo resolver el servidor SMTP")?;
        match std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(3)) {
            Ok(_) => Ok(true),
            Err(_) => Ok(false),
        }
    })
    .await
}

#[tauri::command]
async fn verificar_conexion_internet() -> Result<bool, String> {
    let addr = "8.8.8.8:53"
        .to_socket_addrs()
        .map_err(|e| format!("Error al resolver dirección: {e}"))?
        .next()
        .ok_or_else(|| "No se pudo resolver 8.8.8.8".to_string())?;
    match std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(3)) {
        Ok(_) => Ok(true),
        Err(_) => Ok(false),
    }
}

fn generar_codigo() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    format!("{:06}", ms % 1_000_000)
}

#[tauri::command]
async fn enviar_codigo_verificacion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    email: String,
) -> AppResult<String> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El envío de código de verificación", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let nombre: String = conn.query_row(
            "SELECT COALESCE(email_nombre_remitente, '') FROM configuracion_general WHERE smtp_host != '' LIMIT 1",
            [],
            |row| row.get(0),
        ).unwrap_or_default();
        let codigo = generar_codigo();
        conn.execute(
            "INSERT INTO codigos_verificacion (id, email, codigo, tipo, expira_en) VALUES (?1, ?2, ?3, 'VERIFICACION', datetime('now', '+15 minutes'))",
            params![generate_uuid_like(), email.trim(), codigo],
        ).map_err(AppError::from).map_err(to_command_error)?;
        crate::email::enviar_email(
            &conn,
            &email.trim(),
            "Ferre-POS - Verificación de correo",
            &crate::email::build_email_html("Verifica tu correo", "Ingresa el código de verificación para confirmar tu dirección de correo electrónico.", Some(&codigo), &nombre),
        )?;
        Ok("Código de verificación enviado.".to_string())
    })
    .await
}

#[tauri::command]
async fn verificar_codigo(
    state_db: tauri::State<'_, DbState>,
    email: String,
    codigo: String,
) -> AppResult<String> {
    let pool = state_db.0.clone();
    run_blocking_task("La verificación del código", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let email = email.trim().to_string();
        let codigo = codigo.trim().to_string();
        let valido: bool = conn.query_row(
            "SELECT expira_en > datetime('now') FROM codigos_verificacion WHERE email = ?1 AND codigo = ?2 AND tipo = 'VERIFICACION' AND usado = 0 ORDER BY created_at DESC LIMIT 1",
            params![email, codigo],
            |row| row.get(0),
        ).optional().map_err(AppError::from).map_err(to_command_error)?
        .unwrap_or(false);
        if !valido {
            return Err("Código inválido o expirado.".to_string());
        }
        conn.execute(
            "UPDATE codigos_verificacion SET usado = 1 WHERE email = ?1 AND codigo = ?2",
            params![email, codigo],
        ).map_err(AppError::from).map_err(to_command_error)?;
        conn.execute(
            "UPDATE usuarios SET email_verificado = 1 WHERE email = ?1",
            [&email],
        ).map_err(AppError::from).map_err(to_command_error)?;
        Ok("Correo verificado exitosamente.".to_string())
    })
    .await
}

#[tauri::command]
async fn solicitar_recuperacion(
    state_db: tauri::State<'_, DbState>,
    email: String,
) -> AppResult<String> {
    let pool = state_db.0.clone();
    run_blocking_task("La solicitud de recuperación", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let nombre: String = conn.query_row(
            "SELECT COALESCE(email_nombre_remitente, '') FROM configuracion_general WHERE smtp_host != '' LIMIT 1",
            [],
            |row| row.get(0),
        ).unwrap_or_default();
        let email = email.trim().to_lowercase();
        let existe: bool = conn.query_row(
            "SELECT email_verificado = 1 FROM usuarios WHERE email = ?1 AND eliminado = 0",
            [&email],
            |row| row.get(0),
        ).optional().map_err(AppError::from).map_err(to_command_error)?
        .unwrap_or(false);
        if !existe {
            return Err("El correo no está registrado o no está verificado.".to_string());
        }
        let codigo = generar_codigo();
        conn.execute(
            "INSERT INTO codigos_verificacion (id, email, codigo, tipo, expira_en) VALUES (?1, ?2, ?3, 'RECUPERACION', datetime('now', '+15 minutes'))",
            params![generate_uuid_like(), email, codigo],
        ).map_err(AppError::from).map_err(to_command_error)?;
        crate::email::enviar_email(
            &conn,
            &email,
            "Ferre-POS - Recuperación de contraseña",
            &crate::email::build_email_html("Recupera tu contraseña", "Ingresa el código de recuperación para restablecer tu contraseña.", Some(&codigo), &nombre),
        )?;
        Ok("Código de recuperación enviado.".to_string())
    })
    .await
}

#[tauri::command]
async fn validar_codigo_recuperacion(
    state_db: tauri::State<'_, DbState>,
    email: String,
    codigo: String,
) -> AppResult<String> {
    let pool = state_db.0.clone();
    run_blocking_task("La validación de código de recuperación", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let email = email.trim().to_lowercase();
        let codigo = codigo.trim().to_string();
        let valido: bool = conn.query_row(
            "SELECT expira_en > datetime('now') FROM codigos_verificacion WHERE email = ?1 AND codigo = ?2 AND tipo = 'RECUPERACION' AND usado = 0 ORDER BY created_at DESC LIMIT 1",
            params![email, codigo],
            |row| row.get(0),
        ).optional().map_err(AppError::from).map_err(to_command_error)?
        .unwrap_or(false);
        if !valido {
            return Err("Código inválido o expirado.".to_string());
        }
        conn.execute(
            "UPDATE codigos_verificacion SET usado = 1 WHERE email = ?1 AND codigo = ?2",
            params![email, codigo],
        ).map_err(AppError::from).map_err(to_command_error)?;
        let token = generate_uuid_like();
        conn.execute(
            "INSERT INTO tokens_recuperacion (id, email, token) VALUES (?1, ?2, ?3)",
            params![generate_uuid_like(), email, token],
        ).map_err(AppError::from).map_err(to_command_error)?;
        Ok(token)
    })
    .await
}

#[tauri::command]
async fn cambiar_password_con_token(
    state_db: tauri::State<'_, DbState>,
    token: String,
    nueva_password: String,
) -> AppResult<String> {
    let pool = state_db.0.clone();
    run_blocking_task("El cambio de contraseña con token", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let token = token.trim().to_string();
        if nueva_password.trim().len() < 6 {
            return Err("La contraseña debe tener al menos 6 caracteres.".to_string());
        }
        let email: String = conn.query_row(
            "SELECT email FROM tokens_recuperacion WHERE token = ?1 AND usado = 0 AND expira_en > datetime('now')",
            [&token],
            |row| row.get(0),
        ).map_err(|_| to_command_error(AppError::Auth("Token inválido o expirado.".to_string())))?;
        let password_hash = hash(nueva_password.trim(), DEFAULT_COST)
            .map_err(|e| format!("Error al generar hash: {e}"))?;
        conn.execute(
            "UPDATE usuarios SET password_hash = ?1 WHERE email = ?2",
            params![password_hash, email],
        ).map_err(AppError::from).map_err(to_command_error)?;
        conn.execute(
            "UPDATE tokens_recuperacion SET usado = 1 WHERE token = ?1",
            [&token],
        ).map_err(AppError::from).map_err(to_command_error)?;
        Ok("Contraseña actualizada exitosamente.".to_string())
    })
    .await
}

#[tauri::command]
async fn imprimir_silencioso(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: SilentPrintInput,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let printer_name = input.printer_name.trim().to_string();
    let contenido = input.contenido;
    if printer_name.is_empty() {
        return Err("No hay impresora de etiquetas configurada.".to_string());
    }
    if contenido.len() > 1024 * 1024 {
        return Err("El contenido de impresión excede el límite de 1 MB.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La impresion silenciosa", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let configured_printer: Option<String> = conn
            .query_row(
                "SELECT impresora_etiquetas FROM perifericos_config WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let configured_printer = configured_printer.unwrap_or_default().trim().to_string();
        if configured_printer.is_empty() || configured_printer != printer_name {
            return Err(
                "La impresora solicitada no coincide con la impresora de etiquetas configurada."
                    .to_string(),
            );
        }
        drop(conn);
        send_text_to_system_printer(&printer_name, &contenido)
    })
    .await
}

#[tauri::command]
async fn imprimir_etiquetas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    payload: LabelPrintPayloadInput,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La impresion de etiquetas", move || {
        if payload.productos.is_empty() {
            return Err("No hay productos para imprimir.".to_string());
        }
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let config = read_perifericos_config(&conn)?;
        drop(conn);
        let printer_name = config.impresora_etiquetas.trim().to_string();
        if printer_name.is_empty() {
            return Err("No hay impresora de etiquetas configurada.".to_string());
        }
        match normalize_label_mode(&config.etiqueta_modo) {
            "TSPL" => {
                let bytes = build_label_tspl(
                    &payload,
                    config.etiqueta_ancho_mm,
                    config.etiqueta_alto_mm,
                    config.etiqueta_gap_mm,
                )?;
                send_raw_to_printer(&printer_name, &bytes)
            }
            _ => {
                let contenido = build_label_plain_text(&payload)?;
                send_text_to_system_printer(&printer_name, &contenido)
            }
        }
    })
    .await
}

#[tauri::command]
async fn imprimir_ticket_y_abrir_caja(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    printer_name: String,
    paper_width: Option<usize>,
    ticket_density: Option<i64>,
    abrir_cajon: Option<bool>,
    ticket: TicketPayloadInput,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    let printer_name = printer_name.trim().to_string();
    if printer_name.is_empty() {
        return Err("No hay impresora de tickets configurada.".to_string());
    }
    let width = normalize_ticket_paper_width(paper_width.unwrap_or(42) as i64);
    let ticket_density = normalize_ticket_density(ticket_density.unwrap_or(2));
    let abrir_cajon = abrir_cajon.unwrap_or(true);
    let pool = state_db.0.clone();
    run_blocking_task("La impresion del ticket", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let config = read_perifericos_config(&conn)?;
        let configured_printer = config.impresora_tickets.trim().to_string();
        if configured_printer.is_empty() || configured_printer != printer_name {
            return Err(
                "La impresora solicitada no coincide con la impresora de tickets configurada."
                    .to_string(),
            );
        }
        if abrir_cajon {
            let caja_abierta: i64 = conn
                .query_row(
                    "
                    SELECT COUNT(*)
                    FROM cajas_sesiones
                    WHERE usuario_id = ?1
                      AND sucursal_id = ?2
                      AND estado = 'ABIERTA'
                    ",
                    params![actor.id, actor.sucursal_id],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            if caja_abierta == 0 {
                return Err(
                    "No se puede abrir el cajón porque el usuario no tiene una caja ABIERTA."
                        .to_string(),
                );
            }
        }
        drop(conn);
        let bytes = build_ticket_escpos(&ticket, width, abrir_cajon, ticket_density)?;
        send_raw_to_printer(&printer_name, &bytes)
    })
    .await
}

#[tauri::command]
async fn imprimir_ticket_prueba(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;

    let ticket = TicketPayloadInput {
        titulo_documento: None,
        folio: "PRUEBA".to_string(),
        fecha: current_timestamp_string(),
        cajero: "Ferre-POS".to_string(),
        sucursal: "Prueba de mostrador".to_string(),
        logo_bytes: None,
        empresa_nombre: Some("FERRE-POS".to_string()),
        rfc: Some("XAXX010101000".to_string()),
        regimen_fiscal: Some("601".to_string()),
        codigo_postal: Some("00000".to_string()),
        metodo_pago: "EFECTIVO".to_string(),
        estado: Some("PRUEBA".to_string()),
        productos: vec![
            TicketProductoInput {
                descripcion: "Prueba acentos: tornillo, pinza, nino".to_string(),
                marca: Some("ESC/POS CP850".to_string()),
                cantidad: 1.0,
                precio_unitario: 12.50,
                importe: 12.50,
            },
            TicketProductoInput {
                descripcion: "Prueba ancho de papel y densidad".to_string(),
                marca: None,
                cantidad: 2.0,
                precio_unitario: 8.25,
                importe: 16.50,
            },
        ],
        subtotal: 25.00,
        descuento: 0.0,
        total: 29.00,
        recibido: Some(50.0),
        cambio: Some(21.0),
        mensaje: Some("Ticket de prueba".to_string()),
        mostrar_subtotal_iva: None,
    };

    let pool = state_db.0.clone();
    run_blocking_task("La impresion del ticket de prueba", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let config = read_perifericos_config(&conn)?;
        drop(conn);
        let printer_name = config.impresora_tickets.trim().to_string();
        if printer_name.is_empty() {
            return Err("No hay impresora de tickets configurada.".to_string());
        }
        let paper_width = normalize_ticket_paper_width(config.ticket_paper_width);
        let ticket_density = normalize_ticket_density(config.ticket_density);
        let mut ticket = ticket;
        ticket.mostrar_subtotal_iva = Some(config.mostrar_subtotal_iva);
        let bytes = build_ticket_escpos(&ticket, paper_width, false, ticket_density)?;
        send_raw_to_printer(&printer_name, &bytes)
    })
    .await
}

#[tauri::command]
async fn imprimir_etiqueta_prueba(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La impresion de etiqueta de prueba", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let config = read_perifericos_config(&conn)?;
        drop(conn);
        let printer_name = config.impresora_etiquetas.trim().to_string();
        if printer_name.is_empty() {
            return Err("No hay impresora de etiquetas configurada.".to_string());
        }
        let payload = LabelPrintPayloadInput {
            negocio: "FERRE-POS".to_string(),
            cantidad_por_producto: 1,
            options: printing::LabelOptionsInput {
                mostrar_negocio: true,
                mostrar_descripcion: true,
                mostrar_codigo_barras: true,
                mostrar_clave: true,
                mostrar_precio: true,
            },
            productos: vec![printing::LabelItemInput {
                descripcion: "Etiqueta de prueba".to_string(),
                codigo_barras: Some("7500000000000".to_string()),
                codigo_proveedor: Some("PRUEBA-001".to_string()),
                clave_producto: Some("PRUEBA-001".to_string()),
                precio_venta: 99.0,
            }],
        };
        match normalize_label_mode(&config.etiqueta_modo) {
            "TSPL" => {
                let bytes = build_label_tspl(
                    &payload,
                    config.etiqueta_ancho_mm,
                    config.etiqueta_alto_mm,
                    config.etiqueta_gap_mm,
                )?;
                send_raw_to_printer(&printer_name, &bytes)
            }
            _ => {
                let contenido = build_label_plain_text(&payload)?;
                send_text_to_system_printer(&printer_name, &contenido)
            }
        }
    })
    .await
}

#[tauri::command]
async fn get_dashboard_stats(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<DashboardStats> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let sucursal_id = scoped_sucursal_for_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let fecha_inicio = filtro_ref.and_then(|f| normalize_filter(&f.fecha_inicio));
    let fecha_fin = filtro_ref.and_then(|f| normalize_filter(&f.fecha_fin));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de dashboard", move || {
        get_dashboard_stats_blocking(pool, sucursal_id, fecha_inicio, fecha_fin)
    })
    .await
}

fn get_dashboard_stats_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    fecha_inicio: Option<String>,
    fecha_fin: Option<String>,
) -> AppResult<DashboardStats> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (total_vendido, utilidad_neta, transacciones) = if sucursal_id.is_none()
        && fecha_inicio.is_none()
        && fecha_fin.is_none()
    {
        let total: f64 = conn
            .query_row(
                "SELECT COALESCE(SUM(total), 0) FROM ventas WHERE estado = 'COMPLETADA' AND DATE(fecha) = DATE('now', 'localtime')",
                [],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        let utilidad: f64 = conn
            .query_row(
                "
                SELECT COALESCE(SUM((dv.precio_venta_pactado - COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)) * dv.cantidad), 0)
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                LEFT JOIN productos p ON p.id = dv.producto_id AND p.eliminado = 0
                WHERE v.estado = 'COMPLETADA' AND DATE(v.fecha) = DATE('now', 'localtime')
                ",
                [],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        let trx: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND DATE(fecha) = DATE('now', 'localtime')",
                [],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        (total, utilidad, trx)
    } else if sucursal_id.is_some() && fecha_inicio.is_none() && fecha_fin.is_none() {
        let sid = sucursal_id.clone().unwrap_or_default();
        let total: f64 = conn
            .query_row(
                "SELECT COALESCE(SUM(total), 0) FROM ventas WHERE estado = 'COMPLETADA' AND sucursal_id = ?1 AND DATE(fecha) = DATE('now', 'localtime')",
                [&sid],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let utilidad: f64 = conn
            .query_row(
                "
                SELECT COALESCE(SUM((dv.precio_venta_pactado - COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)) * dv.cantidad), 0)
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                LEFT JOIN productos p ON p.id = dv.producto_id AND p.eliminado = 0
                WHERE v.estado = 'COMPLETADA' AND v.sucursal_id = ?1 AND DATE(v.fecha) = DATE('now', 'localtime')
                ",
                [&sid],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let trx: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND sucursal_id = ?1 AND DATE(fecha) = DATE('now', 'localtime')",
                [&sid],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        (total, utilidad, trx)
    } else {
        let sid = sucursal_id.unwrap_or_default();
        let fi = fecha_inicio.unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
        let ff = fecha_fin.unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());

        if sid.is_empty() {
            let total: f64 = conn
                .query_row(
                    "SELECT COALESCE(SUM(total), 0) FROM ventas WHERE estado = 'COMPLETADA' AND fecha >= ?1 AND fecha <= ?2",
                    params![fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let utilidad: f64 = conn
                .query_row(
                    "
                    SELECT COALESCE(SUM((dv.precio_venta_pactado - COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)) * dv.cantidad), 0)
                    FROM detalle_ventas dv
                    INNER JOIN ventas v ON v.id = dv.venta_id
                    LEFT JOIN productos p ON p.id = dv.producto_id AND p.eliminado = 0
                    WHERE v.estado = 'COMPLETADA' AND v.fecha >= ?1 AND v.fecha <= ?2
                    ",
                    params![fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let trx: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND fecha >= ?1 AND fecha <= ?2",
                    params![fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            (total, utilidad, trx)
        } else {
            let total: f64 = conn
                .query_row(
                    "SELECT COALESCE(SUM(total), 0) FROM ventas WHERE estado = 'COMPLETADA' AND sucursal_id = ?1 AND fecha >= ?2 AND fecha <= ?3",
                    params![sid, fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let utilidad: f64 = conn
                .query_row(
                    "
                    SELECT COALESCE(SUM((dv.precio_venta_pactado - COALESCE(NULLIF(dv.costo_unitario_pactado, 0), p.precio_costo, 0)) * dv.cantidad), 0)
                    FROM detalle_ventas dv
                    INNER JOIN ventas v ON v.id = dv.venta_id
                    LEFT JOIN productos p ON p.id = dv.producto_id AND p.eliminado = 0
                    WHERE v.estado = 'COMPLETADA' AND v.sucursal_id = ?1 AND v.fecha >= ?2 AND v.fecha <= ?3
                    ",
                    params![sid, fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            let trx: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND sucursal_id = ?1 AND fecha >= ?2 AND fecha <= ?3",
                    params![sid, fi, ff],
                    |row| row.get(0),
                )
                .map_err(AppError::from)
                .map_err(to_command_error)?;
            (total, utilidad, trx)
        }
    };

    let ticket_promedio = if transacciones > 0 {
        round_money(total_vendido / transacciones as f64)
    } else {
        0.0
    };
    let margen_porcentaje = if total_vendido > 0.0 {
        round_money((utilidad_neta / total_vendido) * 100.0)
    } else {
        0.0
    };

    Ok(DashboardStats {
        total_vendido: round_money(total_vendido),
        utilidad_neta: round_money(utilidad_neta),
        transacciones,
        ticket_promedio,
        margen_porcentaje,
    })
}

#[tauri::command]
async fn get_productos_bajo_stock(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<ProductoBajoStock>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let sucursal_filter = normalize_filter(&sucursal_id);
    run_blocking_task("La consulta de productos bajo stock", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let page = query_productos_bajo_stock(&conn, &user, sucursal_filter, 0, 50)?;
        Ok(page.rows)
    })
    .await
}

#[tauri::command]
async fn get_productos_bajo_stock_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<ProductosBajoStockPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let sucursal_filter = normalize_filter(&sucursal_id);
    run_blocking_task("La consulta paginada de productos bajo stock", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_productos_bajo_stock(&conn, &user, sucursal_filter, page, page_size)
    })
    .await
}

#[tauri::command]
async fn get_reabasto_sugerido(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<ReabastoSugeridoPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let sucursal_filter = normalize_filter(&sucursal_id);
    run_blocking_task("La consulta de reabasto sugerido", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_reabasto_sugerido(&conn, &user, sucursal_filter, page, page_size)
    })
    .await
}

#[tauri::command]
async fn get_ordenes_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<OrdenCompraSugeridaPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let sucursal_filter = normalize_filter(&sucursal_id);
    run_blocking_task("La consulta de ordenes de compra", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_ordenes_compra_sugeridas(&conn, &user, sucursal_filter, page, page_size)
    })
    .await
}

#[tauri::command]
async fn crear_orden_compra_sugerida(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    orden: CrearOrdenCompraSugeridaInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creacion de orden de compra sugerida", move || {
        crear_orden_compra_sugerida_blocking(pool, actor, orden)
    })
    .await
}

fn crear_orden_compra_sugerida_blocking(
    pool: DbPool,
    actor: Usuario,
    orden: CrearOrdenCompraSugeridaInput,
) -> AppResult<()> {
    if !is_superadmin(&actor) && actor.sucursal_id != orden.sucursal_id {
        return Err("Solo puedes administrar órdenes de compra de tu sucursal.".to_string());
    }
    if orden.id.trim().is_empty()
        || orden.sucursal_id.trim().is_empty()
        || orden.proveedor_id.trim().is_empty()
    {
        return Err(
            "La orden de compra sugerida requiere sucursal y proveedor válidos.".to_string(),
        );
    }
    if orden.fecha.trim().is_empty() {
        return Err("La orden de compra sugerida requiere fecha.".to_string());
    }
    if orden.detalles.is_empty() {
        return Err("Selecciona al menos un producto para generar la orden.".to_string());
    }

    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;

    let sucursal_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&orden.sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_exists == 0 {
        return Err("La sucursal seleccionada ya no existe.".to_string());
    }

    let proveedor_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM proveedores WHERE id = ?1 AND eliminado = 0",
            [&orden.proveedor_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if proveedor_exists == 0 {
        return Err("El proveedor seleccionado ya no existe.".to_string());
    }

    let mut total_estimado_centavos = 0_i64;
    let mut productos_en_orden = HashSet::new();

    tx.execute(
        "
        INSERT INTO ordenes_compra_sugeridas (
            id, sucursal_id, proveedor_id, usuario_id, fecha, estado, observaciones,
            total_estimado, sync_uuid, sincronizado, updated_at, eliminado
        )
        VALUES (?1, ?2, ?3, ?4, ?5, 'CONFIRMADA', ?6, 0, ?7, 0, datetime('now'), 0)
        ",
        params![
            orden.id,
            orden.sucursal_id,
            orden.proveedor_id,
            actor.id,
            orden.fecha,
            orden.observaciones,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "orden de compra sugerida"))
    .map_err(to_command_error)?;

    for detalle in &orden.detalles {
        if detalle.id.trim().is_empty() || detalle.producto_id.trim().is_empty() {
            return Err("La orden contiene un renglón incompleto.".to_string());
        }
        if !productos_en_orden.insert(detalle.producto_id.trim().to_string()) {
            return Err(
                "La orden contiene productos duplicados. Agrúpalos en una sola línea.".to_string(),
            );
        }
        let cantidad_confirmada = if detalle.cantidad_confirmada > 0.0 {
            detalle.cantidad_confirmada
        } else {
            detalle.cantidad_sugerida
        };
        if !detalle.cantidad_sugerida.is_finite()
            || !detalle.cantidad_confirmada.is_finite()
            || !cantidad_confirmada.is_finite()
            || cantidad_confirmada <= 0.0
        {
            return Err("Cada detalle de la orden requiere una cantidad mayor a cero.".to_string());
        }
        if !detalle.precio_costo_sugerido.is_finite() || detalle.precio_costo_sugerido <= 0.0 {
            return Err("Cada detalle de la orden requiere un costo sugerido válido.".to_string());
        }
        if !detalle.costo_promedio_sugerido.is_finite() || detalle.costo_promedio_sugerido < 0.0 {
            return Err("La orden contiene un costo promedio sugerido inválido.".to_string());
        }
        if !detalle.ventas_30_dias.is_finite() || detalle.ventas_30_dias < 0.0 {
            return Err("La orden contiene ventas recientes inválidas.".to_string());
        }

        let producto: (String, String) = tx
            .query_row(
                "
                SELECT p.proveedor_id, p.descripcion
                FROM productos p
                WHERE p.id = ?1 AND p.eliminado = 0
                ",
                [&detalle.producto_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|_| format!("El producto {} ya no existe.", detalle.producto_id))?;

        if producto.0 != orden.proveedor_id {
            return Err(format!(
                "El producto {} pertenece a otro proveedor y no puede mezclarse en la misma orden.",
                detalle.producto_id
            ));
        }

        let detalle_centavos =
            money_to_cents(cantidad_confirmada * round_money(detalle.precio_costo_sugerido));
        total_estimado_centavos = total_estimado_centavos
            .checked_add(detalle_centavos)
            .ok_or_else(|| {
                "El total de la orden de compra excede el monto permitido.".to_string()
            })?;

        tx.execute(
            "
            INSERT INTO detalle_ordenes_compra_sugeridas (
                id, orden_id, producto_id, sucursal_id, cantidad_sugerida, cantidad_confirmada,
                precio_costo_sugerido, costo_promedio_sugerido, ventas_30_dias,
                sync_uuid, sincronizado, updated_at, eliminado
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, datetime('now'), 0)
            ",
            params![
                detalle.id,
                orden.id,
                detalle.producto_id,
                orden.sucursal_id,
                detalle.cantidad_sugerida,
                cantidad_confirmada,
                detalle.precio_costo_sugerido,
                detalle.costo_promedio_sugerido,
                detalle.ventas_30_dias,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de orden de compra sugerida"))
        .map_err(to_command_error)?;
    }

    let total_estimado = cents_to_money(total_estimado_centavos);
    if !total_estimado.is_finite() || total_estimado <= 0.0 {
        return Err("La orden de compra sugerida tiene un total inválido.".to_string());
    }

    let affected = tx
        .execute(
            "
        UPDATE ordenes_compra_sugeridas
        SET total_estimado = ?1,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?2
        ",
            params![round_money(total_estimado), orden.id],
        )
        .map_err(|error| map_write_error(error, "orden de compra sugerida"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err("No se pudo actualizar el total de la orden de compra sugerida.".to_string());
    }

    let metadata = serde_json::json!({
        "proveedorId": orden.proveedor_id,
        "totalEstimado": total_estimado,
    })
    .to_string();

    registrar_bitacora_tx(
        &tx,
        "ORDEN_COMPRA",
        &orden.id,
        "CREAR",
        &format!(
            "Se generó la orden de compra sugerida con {} producto(s).",
            orden.detalles.len()
        ),
        &actor.id,
        Some(&orden.sucursal_id),
        &metadata,
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn actualizar_estado_orden_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    orden: ActualizarOrdenCompraSugeridaInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualizacion de orden de compra", move || {
        actualizar_estado_orden_compra_blocking(pool, actor, orden)
    })
    .await
}

fn actualizar_estado_orden_compra_blocking(
    pool: DbPool,
    actor: Usuario,
    orden: ActualizarOrdenCompraSugeridaInput,
) -> AppResult<()> {
    if orden.id.trim().is_empty() || orden.sucursal_id.trim().is_empty() {
        return Err("Selecciona una orden de compra válida.".to_string());
    }
    if !is_superadmin(&actor) && actor.sucursal_id != orden.sucursal_id {
        return Err("Solo puedes actualizar órdenes de compra de tu sucursal.".to_string());
    }

    let estado = orden.estado.trim().to_uppercase();
    if !matches!(
        estado.as_str(),
        "SUGERIDA" | "CONFIRMADA" | "RECIBIDA" | "CANCELADA"
    ) {
        return Err("Estado de orden no válido.".to_string());
    }

    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let (estado_actual, proveedor_id): (String, String) = tx
        .query_row(
            "
            SELECT estado, proveedor_id
            FROM ordenes_compra_sugeridas
            WHERE id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
            params![orden.id, orden.sucursal_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| "No se encontró la orden de compra a actualizar.".to_string())?;

    if estado_actual == "RECIBIDA" {
        return Err("La orden de compra ya fue recibida previamente.".to_string());
    }
    if estado_actual == "CANCELADA" {
        return Err("No puedes actualizar una orden de compra cancelada.".to_string());
    }
    validate_purchase_order_transition(&estado_actual, &estado).map_err(to_command_error)?;

    if estado == "RECIBIDA" {
        let compra_id = format!("COMPRA-REABASTO-{}", orden.id);
        let compra_exists: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM compras WHERE id = ?1",
                [&compra_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        if compra_exists > 0 {
            return Err(
                "La orden ya tiene una compra generada. No se puede recibir dos veces.".to_string(),
            );
        }

        let mut stmt = tx
            .prepare(
                "
                SELECT id, producto_id, cantidad_sugerida, cantidad_confirmada,
                       precio_costo_sugerido, costo_promedio_sugerido, ventas_30_dias
                FROM detalle_ordenes_compra_sugeridas
                WHERE orden_id = ?1
                  AND sucursal_id = ?2
                  AND eliminado = 0
                ORDER BY id
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let detalles_iter = stmt
            .query_map(params![orden.id, orden.sucursal_id], |row| {
                Ok(ReabastoOrdenDetalleInput {
                    id: row.get(0)?,
                    producto_id: row.get(1)?,
                    cantidad_sugerida: row.get(2)?,
                    cantidad_confirmada: row.get(3)?,
                    precio_costo_sugerido: row.get(4)?,
                    costo_promedio_sugerido: row.get(5)?,
                    ventas_30_dias: row.get(6)?,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let mut detalles = Vec::new();
        for detalle in detalles_iter {
            detalles.push(detalle.map_err(AppError::from).map_err(to_command_error)?);
        }
        drop(stmt);

        if detalles.is_empty() {
            return Err("La orden no tiene productos para recibir.".to_string());
        }

        let mut productos_en_recepcion = HashSet::new();
        let mut compra_detalles = Vec::with_capacity(detalles.len());
        for detalle in &detalles {
            if detalle.id.trim().is_empty() || detalle.producto_id.trim().is_empty() {
                return Err("La orden contiene un renglón incompleto para recibir.".to_string());
            }
            if !productos_en_recepcion.insert(detalle.producto_id.trim().to_string()) {
                return Err(
                    "La orden contiene productos duplicados y no puede recibirse de forma segura."
                        .to_string(),
                );
            }
            let cantidad = if detalle.cantidad_confirmada > 0.0 {
                detalle.cantidad_confirmada
            } else {
                detalle.cantidad_sugerida
            };
            if !detalle.cantidad_sugerida.is_finite()
                || !detalle.cantidad_confirmada.is_finite()
                || !cantidad.is_finite()
                || cantidad <= 0.0
            {
                return Err("La orden contiene una cantidad recibida inválida.".to_string());
            }
            if !detalle.precio_costo_sugerido.is_finite() || detalle.precio_costo_sugerido <= 0.0 {
                return Err("La orden contiene un costo recibido inválido.".to_string());
            }
            compra_detalles.push(CompraDetalleInput {
                id: format!("DET-{compra_id}-{}", detalle.id.trim()),
                producto_id: detalle.producto_id.trim().to_string(),
                cantidad,
                precio_costo_pactado: round_money(detalle.precio_costo_sugerido),
                tiene_caducidad: false,
                ultima_fecha_ingreso: None,
                fecha_caducidad: None,
            });
        }
        let fecha_compra = current_timestamp_string();
        let compra_reabasto = RegistrarCompraInput {
            id: compra_id,
            proveedor_id,
            sucursal_id: orden.sucursal_id.clone(),
            fecha: fecha_compra,
            condicion_pago: "CONTADO".to_string(),
            detalles: compra_detalles,
            proyecto_id: None,
            fecha_vencimiento_personalizada: None,
            orden_compra_id: Some(orden.id.clone()),
        };
        post_purchase(
            &tx,
            &compra_reabasto,
            PurchasePosting {
                actor_id: &actor.id,
                movement_reference_type: "ORDEN_COMPRA",
                movement_reference_id: &orden.id,
                enforce_product_supplier: true,
            },
        )
        .map_err(to_command_error)?;
    }

    let affected = tx
        .execute(
            "
            UPDATE ordenes_compra_sugeridas
            SET estado = ?1,
                observaciones = COALESCE(?2, observaciones),
                total_estimado = CASE WHEN ?1 = 'RECIBIDA' THEN COALESCE((SELECT total FROM compras WHERE id = 'COMPRA-REABASTO-' || ordenes_compra_sugeridas.id), total_estimado) ELSE total_estimado END,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?3
              AND sucursal_id = ?4
              AND eliminado = 0
              AND estado NOT IN ('RECIBIDA', 'CANCELADA')
            ",
            params![estado, orden.observaciones.unwrap_or_default(), orden.id, orden.sucursal_id],
        )
        .map_err(|error| map_write_error(error, "orden de compra sugerida"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró la orden de compra a actualizar.".to_string());
    }

    let metadata = serde_json::json!({ "estado": estado }).to_string();

    registrar_bitacora_tx(
        &tx,
        "ORDEN_COMPRA",
        &orden.id,
        "ACTUALIZAR_ESTADO",
        &format!("La orden de compra cambió a estado {estado}."),
        &actor.id,
        Some(&orden.sucursal_id),
        &metadata,
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)
}

#[tauri::command]
async fn get_orden_compra_detalle(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    orden_id: String,
) -> AppResult<Vec<OrdenCompraDetalleRow>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let oid = orden_id.trim().to_string();
    run_blocking_task("La consulta de detalle de orden de compra", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let mut stmt = conn.prepare(
            "SELECT d.producto_id, COALESCE(p.descripcion, ''), COALESCE(p.codigo_barras, ''), \
             COALESCE(m.nombre, ''), COALESCE(u.nombre, ''), \
             COALESCE(d.cantidad_sugerida, 0), COALESCE(d.cantidad_confirmada, 0), \
             COALESCE(d.precio_costo_sugerido, 0) \
             FROM detalle_ordenes_compra_sugeridas d \
             JOIN productos p ON d.producto_id = p.id \
             LEFT JOIN marcas m ON p.marca_id = m.id \
             LEFT JOIN unidades u ON p.unidad_id = u.id \
             WHERE d.orden_id = ?1 AND d.eliminado = 0 \
             ORDER BY d.id"
        ).map_err(AppError::from).map_err(to_command_error)?;
        let rows = stmt.query_map([&oid], |row| {
            Ok(OrdenCompraDetalleRow {
                producto_id: row.get(0)?,
                descripcion: row.get(1)?,
                codigo_barras: row.get(2)?,
                marca: row.get(3)?,
                unidad: row.get(4)?,
                cantidad_sugerida: row.get(5)?,
                cantidad_confirmada: row.get(6)?,
                precio_costo_sugerido: row.get(7)?,
            })
        }).map_err(AppError::from).map_err(to_command_error)?;
        let mut result = Vec::new();
        for row in rows {
            result.push(row.map_err(AppError::from).map_err(to_command_error)?);
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
async fn get_bitacora_auditoria(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<BitacoraAuditoriaFiltro>,
    page: i64,
    page_size: i64,
) -> AppResult<BitacoraAuditoriaPage> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let filtro = filtro.unwrap_or(BitacoraAuditoriaFiltro {
        fecha_inicio: None,
        fecha_fin: None,
        sucursal_id: None,
        usuario_id: None,
        entidad_tipo: None,
        accion: None,
        busqueda: None,
    });
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de bitacora de auditoria", move || {
        get_bitacora_auditoria_blocking(pool, actor, filtro, page_size, offset)
    })
    .await
}

fn get_bitacora_auditoria_blocking(
    pool: DbPool,
    actor: Usuario,
    filtro: BitacoraAuditoriaFiltro,
    page_size: i64,
    offset: i64,
) -> AppResult<BitacoraAuditoriaPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut conditions = vec!["b.eliminado = 0".to_string()];
    let mut params_vec: Vec<Value> = Vec::new();

    if is_superadmin(&actor) {
        if let Some(sucursal_id) = normalize_filter(&filtro.sucursal_id) {
            conditions.push("b.sucursal_id = ?".to_string());
            params_vec.push(Value::Text(sucursal_id));
        }
    } else {
        conditions.push("b.sucursal_id = ?".to_string());
        params_vec.push(Value::Text(actor.sucursal_id.clone()));
    }
    if let Some(value) = normalize_filter(&filtro.fecha_inicio) {
        conditions.push("date(b.fecha) >= date(?)".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.fecha_fin) {
        conditions.push("date(b.fecha) <= date(?)".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.usuario_id) {
        conditions.push("b.usuario_id = ?".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.entidad_tipo) {
        conditions.push("b.entidad_tipo = ?".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.accion) {
        conditions.push("b.accion = ?".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.busqueda) {
        conditions.push(
            "(b.descripcion LIKE ? OR b.entidad_id LIKE ? OR b.metadata_json LIKE ?)".to_string(),
        );
        let pattern = format!("%{}%", value);
        params_vec.push(Value::Text(pattern.clone()));
        params_vec.push(Value::Text(pattern.clone()));
        params_vec.push(Value::Text(pattern));
    }

    let where_sql = format!("WHERE {}", conditions.join(" AND "));
    let count_sql = format!("SELECT COUNT(*) FROM bitacora_auditoria b {where_sql}");
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec;
    select_params.push(Value::Integer(page_size));
    select_params.push(Value::Integer(offset));
    let select_sql = format!(
        "
        SELECT b.id, b.entidad_tipo, b.entidad_id, b.accion, b.descripcion,
               b.usuario_id, COALESCE(u.nombre, 'Sistema'), b.sucursal_id,
               s.nombre, b.fecha, COALESCE(b.metadata_json, '{{}}')
        FROM bitacora_auditoria b
        LEFT JOIN usuarios u ON u.id = b.usuario_id
        LEFT JOIN sucursales s ON s.id = b.sucursal_id
        {where_sql}
        ORDER BY datetime(b.fecha) DESC, b.updated_at DESC
        LIMIT ? OFFSET ?
        "
    );
    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows_iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            Ok(BitacoraAuditoriaItem {
                id: row.get(0)?,
                entidad_tipo: row.get(1)?,
                entidad_id: row.get(2)?,
                accion: row.get(3)?,
                descripcion: row.get(4)?,
                usuario_id: row.get(5)?,
                usuario_nombre: row.get(6)?,
                sucursal_id: row.get(7)?,
                sucursal_nombre: row.get(8)?,
                fecha: row.get(9)?,
                metadata_json: row.get(10)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in rows_iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(BitacoraAuditoriaPage { rows, total })
}

fn normalize_trazabilidad_tipo(value: &str) -> AppResult<String> {
    let tipo = value.trim().to_uppercase();
    if !matches!(tipo.as_str(), "SERIAL" | "LOTE") {
        return Err("El tipo de trazabilidad debe ser SERIAL o LOTE.".to_string());
    }
    Ok(tipo)
}

fn normalize_trazabilidad_estado(value: &str) -> AppResult<String> {
    let estado = value.trim().to_uppercase();
    if !matches!(
        estado.as_str(),
        "DISPONIBLE" | "VENDIDO" | "DEVUELTO" | "GARANTIA" | "BAJA"
    ) {
        return Err("El estado de trazabilidad no es válido.".to_string());
    }
    Ok(estado)
}

fn producto_requiere_trazabilidad(
    tx: &Transaction<'_>,
    producto_id: &str,
) -> Result<bool, AppError> {
    let requiere = tx
        .query_row(
            "SELECT COALESCE(requiere_trazabilidad, 0) FROM productos WHERE id = ?1 AND eliminado = 0",
            [producto_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or(0);
    Ok(requiere != 0)
}

fn actualizar_trazabilidad_devolucion(
    tx: &Transaction<'_>,
    producto_id: &str,
    sucursal_id: &str,
    cantidad: f64,
    venta_id: &str,
    usuario_id: &str,
    estado_final: &str,
    referencia_tipo_final: Option<&str>,
    referencia_id_final: Option<&str>,
) -> Result<(), AppError> {
    traceability::restore_from_sale(
        tx,
        producto_id,
        sucursal_id,
        cantidad,
        venta_id,
        usuario_id,
        estado_final,
        referencia_tipo_final,
        referencia_id_final,
    )
}

#[tauri::command]
async fn get_producto_trazabilidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<ProductoTrazabilidadFiltro>,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoTrazabilidadPage> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de trazabilidad de producto", move || {
        get_producto_trazabilidad_blocking(pool, actor, filtro, page, page_size)
    })
    .await
}

fn get_producto_trazabilidad_blocking(
    pool: DbPool,
    actor: Usuario,
    filtro: Option<ProductoTrazabilidadFiltro>,
    page: i64,
    page_size: i64,
) -> AppResult<ProductoTrazabilidadPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let filtro = filtro.unwrap_or(ProductoTrazabilidadFiltro {
        sucursal_id: None,
        producto_id: None,
        tipo: None,
        estado: None,
        busqueda: None,
    });
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;
    let mut conditions = vec!["pt.eliminado = 0".to_string()];
    let mut params_vec: Vec<Value> = Vec::new();

    if is_superadmin(&actor) {
        if let Some(value) = normalize_filter(&filtro.sucursal_id) {
            conditions.push("pt.sucursal_id = ?".to_string());
            params_vec.push(Value::Text(value));
        }
    } else {
        conditions.push("pt.sucursal_id = ?".to_string());
        params_vec.push(Value::Text(actor.sucursal_id.clone()));
    }
    if let Some(value) = normalize_filter(&filtro.producto_id) {
        conditions.push("pt.producto_id = ?".to_string());
        params_vec.push(Value::Text(value));
    }
    if let Some(value) = normalize_filter(&filtro.tipo) {
        conditions.push("pt.tipo = ?".to_string());
        params_vec.push(Value::Text(normalize_trazabilidad_tipo(&value)?));
    }
    if let Some(value) = normalize_filter(&filtro.estado) {
        conditions.push("pt.estado = ?".to_string());
        params_vec.push(Value::Text(normalize_trazabilidad_estado(&value)?));
    }
    if let Some(value) = normalize_filter(&filtro.busqueda) {
        conditions.push(
            "(pt.identificador LIKE ? OR p.descripcion LIKE ? OR pt.observaciones LIKE ?)"
                .to_string(),
        );
        let pattern = format!("%{}%", value);
        params_vec.push(Value::Text(pattern.clone()));
        params_vec.push(Value::Text(pattern.clone()));
        params_vec.push(Value::Text(pattern));
    }

    let where_sql = format!("WHERE {}", conditions.join(" AND "));
    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM producto_trazabilidad pt
        INNER JOIN productos p ON p.id = pt.producto_id
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec;
    select_params.push(Value::Integer(page_size));
    select_params.push(Value::Integer(offset));
    let select_sql = format!(
        "
        SELECT pt.id, pt.producto_id, p.descripcion, pt.sucursal_id, s.nombre,
               pt.tipo, pt.identificador, pt.cantidad, pt.estado,
               pt.referencia_tipo, pt.referencia_id, pt.usuario_id, u.nombre,
               pt.fecha, pt.observaciones
        FROM producto_trazabilidad pt
        INNER JOIN productos p ON p.id = pt.producto_id
        INNER JOIN sucursales s ON s.id = pt.sucursal_id
        LEFT JOIN usuarios u ON u.id = pt.usuario_id
        {where_sql}
        ORDER BY datetime(pt.fecha) DESC, pt.updated_at DESC
        LIMIT ? OFFSET ?
        "
    );
    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows_iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            Ok(ProductoTrazabilidadItem {
                id: row.get(0)?,
                producto_id: row.get(1)?,
                producto_descripcion: row.get(2)?,
                sucursal_id: row.get(3)?,
                sucursal_nombre: row.get(4)?,
                tipo: row.get(5)?,
                identificador: row.get(6)?,
                cantidad: row.get(7)?,
                estado: row.get(8)?,
                referencia_tipo: row.get(9)?,
                referencia_id: row.get(10)?,
                usuario_id: row.get(11)?,
                usuario_nombre: row.get(12)?,
                fecha: row.get(13)?,
                observaciones: row.get(14)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in rows_iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(ProductoTrazabilidadPage { rows, total })
}

#[tauri::command]
async fn registrar_producto_trazabilidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: RegistrarProductoTrazabilidadInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de trazabilidad de producto", move || {
        registrar_producto_trazabilidad_blocking(pool, actor, input)
    })
    .await
}

fn registrar_producto_trazabilidad_blocking(
    pool: DbPool,
    actor: Usuario,
    input: RegistrarProductoTrazabilidadInput,
) -> AppResult<()> {
    let id = input.id.trim().to_string();
    let producto_id = input.producto_id.trim().to_string();
    let sucursal_id = input.sucursal_id.trim().to_string();
    let usuario_id = input.usuario_id.trim().to_string();
    let fecha = input.fecha.trim().to_string();
    if actor.id != usuario_id {
        return Err("No puedes registrar trazabilidad a nombre de otro usuario.".to_string());
    }
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let tipo = normalize_trazabilidad_tipo(&input.tipo)?;
    let estado = normalize_trazabilidad_estado(&input.estado)?;
    let identificador = input.identificador.trim().to_uppercase();
    if id.is_empty()
        || producto_id.is_empty()
        || sucursal_id.is_empty()
        || identificador.is_empty()
        || fecha.is_empty()
    {
        return Err("Completa producto, sucursal, identificador y fecha.".to_string());
    }
    let cantidad = if tipo == "SERIAL" {
        1.0
    } else {
        input.cantidad
    };
    if !cantidad.is_finite() || cantidad <= 0.0 {
        return Err("La cantidad de trazabilidad debe ser mayor a cero.".to_string());
    }
    let referencia_tipo = input
        .referencia_tipo
        .as_ref()
        .map(|value| value.trim().to_uppercase())
        .filter(|value| !value.is_empty())
        .unwrap_or_default();
    let referencia_id = input
        .referencia_id
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_default();
    let observaciones = input
        .observaciones
        .as_ref()
        .map(|value| value.trim().to_string())
        .unwrap_or_default();

    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let exists: i64 = tx
        .query_row(
            "
            SELECT COUNT(*)
            FROM inventario_sucursal i
            INNER JOIN productos p ON p.id = i.producto_id
            WHERE i.producto_id = ?1
              AND i.sucursal_id = ?2
              AND p.eliminado = 0
              AND i.eliminado = 0
            ",
            params![producto_id, sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if exists == 0 {
        return Err(
            "El producto no está activo en el inventario de la sucursal seleccionada.".to_string(),
        );
    }
    if !producto_requiere_trazabilidad(&tx, &producto_id).map_err(to_command_error)? {
        return Err(
            "Activa trazabilidad en el producto antes de registrar seriales o lotes.".to_string(),
        );
    }
    if estado == "DISPONIBLE" {
        traceability::ensure_available_capacity(&tx, &producto_id, &sucursal_id, cantidad, None)
            .map_err(to_command_error)?;
    }
    let duplicate: i64 = tx
        .query_row(
            "
            SELECT COUNT(*)
            FROM producto_trazabilidad
            WHERE producto_id = ?1
              AND sucursal_id = ?2
              AND tipo = ?3
              AND identificador = ?4
              AND eliminado = 0
            ",
            params![producto_id, sucursal_id, tipo, identificador],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if duplicate > 0 {
        return Err("Ya existe un serial o lote activo con ese identificador para este producto y sucursal.".to_string());
    }

    tx.execute(
        "
        INSERT INTO producto_trazabilidad (
            id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
            referencia_tipo, referencia_id, usuario_id, fecha, observaciones,
            sync_uuid, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0, datetime('now'), 0)
        ",
        params![
            id,
            producto_id,
            sucursal_id,
            tipo,
            identificador,
            cantidad,
            estado,
            referencia_tipo,
            referencia_id,
            usuario_id,
            fecha,
            observaciones,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "trazabilidad de producto"))
    .map_err(to_command_error)?;

    registrar_bitacora_tx(
        &tx,
        "TRAZABILIDAD",
        &id,
        "REGISTRAR",
        "Se registró trazabilidad de producto.",
        &actor.id,
        Some(&sucursal_id),
        "{}",
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn actualizar_estado_trazabilidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: ActualizarProductoTrazabilidadInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de trazabilidad de producto", move || {
        actualizar_estado_trazabilidad_blocking(pool, actor, input)
    })
    .await
}

fn actualizar_estado_trazabilidad_blocking(
    pool: DbPool,
    actor: Usuario,
    input: ActualizarProductoTrazabilidadInput,
) -> AppResult<()> {
    let id = input.id.trim().to_string();
    let sucursal_id = input.sucursal_id.trim().to_string();
    let usuario_id = input.usuario_id.trim().to_string();
    if id.is_empty() || sucursal_id.is_empty() || usuario_id.is_empty() {
        return Err(
            "Completa el registro, la sucursal y el usuario para actualizar trazabilidad."
                .to_string(),
        );
    }
    if actor.id != usuario_id {
        return Err("No puedes actualizar trazabilidad a nombre de otro usuario.".to_string());
    }
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let estado = normalize_trazabilidad_estado(&input.estado)?;
    let referencia_tipo = input
        .referencia_tipo
        .as_ref()
        .map(|value| value.trim().to_uppercase())
        .filter(|value| !value.is_empty());
    let referencia_id = input
        .referencia_id
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let observaciones = input
        .observaciones
        .as_ref()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let trace_data: Option<(String, f64)> = tx
        .query_row(
            "
            SELECT producto_id, cantidad
            FROM producto_trazabilidad
            WHERE id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
            params![id, sucursal_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (producto_id, cantidad_actual) = trace_data.ok_or_else(|| {
        "No se encontró el registro de trazabilidad que intentas actualizar.".to_string()
    })?;
    if estado == "DISPONIBLE" {
        traceability::ensure_available_capacity(
            &tx,
            &producto_id,
            &sucursal_id,
            cantidad_actual,
            Some(&id),
        )
        .map_err(to_command_error)?;
    }
    let affected = tx
        .execute(
            "
            UPDATE producto_trazabilidad
            SET estado = ?1,
                referencia_tipo = COALESCE(?2, referencia_tipo),
                referencia_id = COALESCE(?3, referencia_id),
                observaciones = COALESCE(?4, observaciones),
                usuario_id = ?5,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?6
              AND sucursal_id = ?7
              AND eliminado = 0
            ",
            params![
                estado,
                referencia_tipo,
                referencia_id,
                observaciones,
                usuario_id,
                id,
                sucursal_id
            ],
        )
        .map_err(|error| map_write_error(error, "trazabilidad de producto"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err(
            "No se encontró el registro de trazabilidad que intentas actualizar.".to_string(),
        );
    }

    registrar_bitacora_tx(
        &tx,
        "TRAZABILIDAD",
        &id,
        "CAMBIAR_ESTADO",
        "Se actualizó el estado de trazabilidad.",
        &actor.id,
        Some(&sucursal_id),
        "{}",
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_productos_mas_vendidos(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<Vec<ProductoMasVendido>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let sucursal_id = scoped_sucursal_for_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let fecha_inicio = filtro_ref.and_then(|f| normalize_filter(&f.fecha_inicio));
    let fecha_fin = filtro_ref.and_then(|f| normalize_filter(&f.fecha_fin));
    let fi = fecha_inicio.unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
    let ff = fecha_fin.unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de productos mas vendidos", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        query_productos_mas_vendidos(&conn, sucursal_id, fi, ff, None, None)
    })
    .await
}

#[tauri::command]
async fn get_ordenes_compra_pendientes_recepcion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<OrdenCompraRecepcionOption>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de órdenes pendientes de recepción", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let sid = scoped_sucursal_for_read(&actor, sucursal_id);
        let mut sql = String::from(
            "
            SELECT
                o.id,
                o.sucursal_id,
                s.nombre,
                o.proveedor_id,
                COALESCE(pr.nombre, ''),
                o.fecha,
                o.estado,
                COALESCE((
                    SELECT COUNT(*)
                    FROM detalle_ordenes_compra_sugeridas d
                    WHERE d.orden_id = o.id
                      AND d.sucursal_id = o.sucursal_id
                      AND d.eliminado = 0
                ), 0),
                COALESCE(o.total_estimado, 0),
                COALESCE((
                    SELECT COUNT(*)
                    FROM compras c
                    WHERE c.id = 'COMPRA-REABASTO-' || o.id
                       OR c.id LIKE 'COMPRA-OC-' || o.id || '-%'
                ), 0)
            FROM ordenes_compra_sugeridas o
            INNER JOIN sucursales s ON s.id = o.sucursal_id
            LEFT JOIN proveedores pr ON pr.id = o.proveedor_id
            WHERE o.eliminado = 0
              AND o.estado IN ('CONFIRMADA', 'PARCIAL')
            ",
        );
        let mut params_vec: Vec<String> = Vec::new();
        if let Some(value) = sid {
            sql.push_str(" AND o.sucursal_id = ?");
            params_vec.push(value);
        }
        sql.push_str(" ORDER BY datetime(o.fecha) DESC, o.updated_at DESC, o.id DESC");

        let mut stmt = conn
            .prepare(&sql)
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let rows = stmt
            .query_map(params_from_iter(params_vec.iter()), |row| {
                Ok(OrdenCompraRecepcionOption {
                    id: row.get(0)?,
                    sucursal_id: row.get(1)?,
                    sucursal_nombre: row.get(2)?,
                    proveedor_id: row.get(3)?,
                    proveedor_nombre: row.get(4)?,
                    fecha: row.get(5)?,
                    estado: row.get(6)?,
                    total_items: row.get(7)?,
                    total_estimado: row.get(8)?,
                    compras_generadas: row.get(9)?,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        let mut result = Vec::new();
        for row in rows {
            result.push(row.map_err(AppError::from).map_err(to_command_error)?);
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
async fn get_orden_compra_para_compra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    orden_id: String,
) -> AppResult<OrdenCompraRecepcionPayload> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let orden_id = orden_id.trim().to_string();
    run_blocking_task("La consulta de orden de compra para recepción", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let header: (String, String, String, String, String, String, String, String, f64) = conn
            .query_row(
                "
                SELECT
                    o.id,
                    o.sucursal_id,
                    s.nombre,
                    o.proveedor_id,
                    COALESCE(pr.nombre, ''),
                    o.fecha,
                    o.estado,
                    COALESCE(o.observaciones, ''),
                    COALESCE(o.total_estimado, 0)
                FROM ordenes_compra_sugeridas o
                INNER JOIN sucursales s ON s.id = o.sucursal_id
                LEFT JOIN proveedores pr ON pr.id = o.proveedor_id
                WHERE o.id = ?1
                  AND o.eliminado = 0
                ",
                [&orden_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                    ))
                },
            )
            .map_err(|_| "La orden de reabasto ya no existe.".to_string())?;

        ensure_can_read_sucursal(&actor, &header.1)?;

        if header.6 == "CANCELADA" {
            return Err("La orden fue cancelada y ya no puede recibirse.".to_string());
        }

        let mut stmt = conn
            .prepare(
                "
                SELECT
                    d.producto_id,
                    COALESCE(p.codigo_proveedor, ''),
                    COALESCE(p.descripcion, ''),
                    COALESCE(m.nombre, ''),
                    COALESCE(p.marca_id, ''),
                    COALESCE(c.nombre, ''),
                    COALESCE(p.categoria_id, ''),
                    COALESCE(u.nombre, ''),
                    COALESCE(p.unidad_id, ''),
                    COALESCE(d.cantidad_confirmada, d.cantidad_sugerida, 0),
                    COALESCE((
                        SELECT SUM(mi.cantidad)
                        FROM movimientos_inventario mi
                        WHERE mi.referencia_tipo = 'ORDEN_COMPRA'
                          AND mi.referencia_id = d.orden_id
                          AND mi.producto_id = d.producto_id
                          AND mi.sucursal_id = d.sucursal_id
                          AND mi.tipo = 'COMPRA'
                    ), 0),
                    COALESCE(d.precio_costo_sugerido, 0),
                    COALESCE(d.costo_promedio_sugerido, 0),
                    CAST(COALESCE(NULLIF(p.caja_inner, 0), 0) AS INTEGER),
                    CAST(COALESCE(NULLIF(p.caja_master, 0), 0) AS INTEGER)
                FROM detalle_ordenes_compra_sugeridas d
                INNER JOIN productos p ON p.id = d.producto_id
                LEFT JOIN marcas m ON m.id = p.marca_id
                LEFT JOIN categorias c ON c.id = p.categoria_id
                LEFT JOIN unidades u ON u.id = p.unidad_id
                WHERE d.orden_id = ?1
                  AND d.eliminado = 0
                ORDER BY p.descripcion, d.id
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        let rows = stmt
            .query_map([&orden_id], |row| {
                let cantidad_confirmada: f64 = row.get(9)?;
                let cantidad_recibida: f64 = row.get(10)?;
                let cantidad_pendiente = (cantidad_confirmada - cantidad_recibida).max(0.0);
                Ok(OrdenCompraRecepcionDetalle {
                    producto_id: row.get(0)?,
                    codigo_proveedor: row.get(1)?,
                    descripcion: row.get(2)?,
                    marca: row.get(3)?,
                    marca_id: row.get(4)?,
                    categoria: row.get(5)?,
                    categoria_id: row.get(6)?,
                    unidad: row.get(7)?,
                    unidad_id: row.get(8)?,
                    cantidad_confirmada,
                    cantidad_recibida,
                    cantidad_pendiente,
                    precio_costo_sugerido: row.get(11)?,
                    costo_promedio_sugerido: row.get(12)?,
                    caja_inner: row.get(13)?,
                    caja_master: row.get(14)?,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        let mut detalles = Vec::new();
        for row in rows {
            let row = row.map_err(AppError::from).map_err(to_command_error)?;
            if row.cantidad_pendiente > 0.0001 {
                detalles.push(row);
            }
        }

        if detalles.is_empty() {
            return Err("La orden ya no tiene cantidades pendientes por recibir.".to_string());
        }

        Ok(OrdenCompraRecepcionPayload {
            id: header.0,
            sucursal_id: header.1,
            sucursal_nombre: header.2,
            proveedor_id: header.3,
            proveedor_nombre: header.4,
            fecha: header.5,
            estado: header.6,
            observaciones: header.7,
            total_estimado: header.8,
            detalles,
        })
    })
    .await
}

fn query_productos_mas_vendidos(
    conn: &Connection,
    sucursal_id: Option<String>,
    fi: String,
    ff: String,
    metodo_pago: Option<String>,
    usuario_id: Option<String>,
) -> AppResult<Vec<ProductoMasVendido>> {
    let mut resultados = Vec::new();
    if let Some(sid) = sucursal_id {
        let mut stmt = conn
            .prepare(
                "
                SELECT p.id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''), COALESCE(SUM(dv.cantidad), 0) AS unidades
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                INNER JOIN productos p ON p.id = dv.producto_id
                LEFT JOIN marcas m ON m.id = p.marca_id
                WHERE v.estado = 'COMPLETADA' AND v.sucursal_id = ?1 AND v.fecha >= ?2 AND v.fecha <= ?3
                  AND (?4 IS NULL OR v.metodo_pago = ?4)
                  AND (?5 IS NULL OR v.usuario_id = ?5)
                GROUP BY p.id, p.codigo_proveedor, p.descripcion, p.marca_id
                ORDER BY unidades DESC
                LIMIT 5
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let iter = stmt
            .query_map(params![sid, fi, ff, metodo_pago, usuario_id], |row| {
                Ok(ProductoMasVendido {
                    producto_id: row.get(0)?,
                    codigo_proveedor: row.get(1)?,
                    descripcion: row.get(2)?,
                    marca: row.get(3)?,
                    unidades_vendidas: row.get(4)?,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            resultados.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "
                SELECT p.id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''), COALESCE(SUM(dv.cantidad), 0) AS unidades
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                INNER JOIN productos p ON p.id = dv.producto_id
                LEFT JOIN marcas m ON m.id = p.marca_id
                WHERE v.estado = 'COMPLETADA' AND v.fecha >= ?1 AND v.fecha <= ?2
                  AND (?3 IS NULL OR v.metodo_pago = ?3)
                  AND (?4 IS NULL OR v.usuario_id = ?4)
                GROUP BY p.id, p.codigo_proveedor, p.descripcion, p.marca_id
                ORDER BY unidades DESC
                LIMIT 5
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let iter = stmt
            .query_map(params![fi, ff, metodo_pago, usuario_id], |row| {
                Ok(ProductoMasVendido {
                    producto_id: row.get(0)?,
                    codigo_proveedor: row.get(1)?,
                    descripcion: row.get(2)?,
                    marca: row.get(3)?,
                    unidades_vendidas: row.get(4)?,
                })
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            resultados.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    }

    Ok(resultados)
}

fn indicador_scope(
    state_sesion: &tauri::State<SesionActual>,
    filtro: Option<&DashboardFiltroInput>,
) -> Result<(Option<String>, String, String), String> {
    let user = require_admin_or_superadmin(state_sesion)?;
    let sucursal_id =
        scoped_sucursal_for_read(&user, filtro.and_then(|f| normalize_filter(&f.sucursal_id)));
    let fecha_inicio = filtro
        .and_then(|f| normalize_filter(&f.fecha_inicio))
        .unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
    let fecha_fin = filtro
        .and_then(|f| normalize_filter(&f.fecha_fin))
        .unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());
    Ok((sucursal_id, fecha_inicio, fecha_fin))
}

#[tauri::command]
async fn get_rentabilidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<RentabilidadResumen> {
    let (sucursal_id, fi, ff) = indicador_scope(&state_sesion, filtro.as_ref())?;
    let filtro_ref = filtro.as_ref();
    let marca = filtro_ref.and_then(|f| normalize_filter(&f.marca));
    let categoria = filtro_ref.and_then(|f| normalize_filter(&f.categoria));
    let proveedor_id = filtro_ref.and_then(|f| normalize_filter(&f.proveedor_id));
    let metodo_pago = filtro_ref.and_then(|f| normalize_filter(&f.metodo_pago));
    let usuario_id = filtro_ref.and_then(|f| normalize_filter(&f.usuario_id));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de rentabilidad", move || {
        get_rentabilidad_blocking(
            pool,
            sucursal_id,
            fi,
            ff,
            marca,
            categoria,
            proveedor_id,
            metodo_pago,
            usuario_id,
        )
    })
    .await
}

fn get_rentabilidad_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    fi: String,
    ff: String,
    marca: Option<String>,
    categoria: Option<String>,
    proveedor_id: Option<String>,
    metodo_pago: Option<String>,
    usuario_id: Option<String>,
) -> AppResult<RentabilidadResumen> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (venta_total, costo_total): (f64, f64) = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "
            SELECT COALESCE(SUM(dv.cantidad * dv.precio_venta_pactado), 0),
                   COALESCE(SUM(dv.cantidad * dv.costo_unitario_pactado), 0)
            FROM detalle_ventas dv
            INNER JOIN ventas v ON v.id = dv.venta_id
            INNER JOIN productos p ON p.id = dv.producto_id
            WHERE v.estado = 'COMPLETADA' AND v.sucursal_id = ?1 AND v.fecha >= ?2 AND v.fecha <= ?3
              AND (?4 IS NULL OR p.marca_id = ?4)
              AND (?5 IS NULL OR p.categoria_id = ?5)
              AND (?6 IS NULL OR p.proveedor_id = ?6)
              AND (?7 IS NULL OR v.metodo_pago = ?7)
              AND (?8 IS NULL OR v.usuario_id = ?8)
            ",
            params![
                sid,
                fi,
                ff,
                marca,
                categoria,
                proveedor_id,
                metodo_pago,
                usuario_id
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
    } else {
        conn.query_row(
            "
            SELECT COALESCE(SUM(dv.cantidad * dv.precio_venta_pactado), 0),
                   COALESCE(SUM(dv.cantidad * dv.costo_unitario_pactado), 0)
            FROM detalle_ventas dv
            INNER JOIN ventas v ON v.id = dv.venta_id
            INNER JOIN productos p ON p.id = dv.producto_id
            WHERE v.estado = 'COMPLETADA' AND v.fecha >= ?1 AND v.fecha <= ?2
              AND (?3 IS NULL OR p.marca_id = ?3)
              AND (?4 IS NULL OR p.categoria_id = ?4)
              AND (?5 IS NULL OR p.proveedor_id = ?5)
              AND (?6 IS NULL OR v.metodo_pago = ?6)
              AND (?7 IS NULL OR v.usuario_id = ?7)
            ",
            params![
                fi,
                ff,
                marca,
                categoria,
                proveedor_id,
                metodo_pago,
                usuario_id
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let utilidad = round_money(venta_total - costo_total);
    let margen = if venta_total > 0.0 {
        round_money((utilidad / venta_total) * 100.0)
    } else {
        0.0
    };

    let mut productos = Vec::new();
    if let Some(sid) = sucursal_id {
        let mut stmt = conn
            .prepare(
                "
                SELECT p.id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''),
                       COALESCE(SUM(dv.cantidad), 0) AS unidades,
                       COALESCE(SUM(dv.cantidad * dv.precio_venta_pactado), 0) AS venta,
                       COALESCE(SUM(dv.cantidad * dv.costo_unitario_pactado), 0) AS costo
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                INNER JOIN productos p ON p.id = dv.producto_id
                LEFT JOIN marcas m ON m.id = p.marca_id
                WHERE v.estado = 'COMPLETADA' AND v.sucursal_id = ?1 AND v.fecha >= ?2 AND v.fecha <= ?3
                  AND (?4 IS NULL OR p.marca_id = ?4)
                  AND (?5 IS NULL OR p.categoria_id = ?5)
                  AND (?6 IS NULL OR p.proveedor_id = ?6)
                  AND (?7 IS NULL OR v.metodo_pago = ?7)
                  AND (?8 IS NULL OR v.usuario_id = ?8)
                GROUP BY p.id, p.codigo_proveedor, p.descripcion, p.marca_id
                ORDER BY (venta - costo) DESC
                LIMIT 50
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let iter = stmt
            .query_map(
                params![
                    sid,
                    fi,
                    ff,
                    marca,
                    categoria,
                    proveedor_id,
                    metodo_pago,
                    usuario_id
                ],
                map_rentabilidad_producto,
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            productos.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "
                SELECT p.id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''),
                       COALESCE(SUM(dv.cantidad), 0) AS unidades,
                       COALESCE(SUM(dv.cantidad * dv.precio_venta_pactado), 0) AS venta,
                       COALESCE(SUM(dv.cantidad * dv.costo_unitario_pactado), 0) AS costo
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                INNER JOIN productos p ON p.id = dv.producto_id
                LEFT JOIN marcas m ON m.id = p.marca_id
                WHERE v.estado = 'COMPLETADA' AND v.fecha >= ?1 AND v.fecha <= ?2
                  AND (?3 IS NULL OR p.marca_id = ?3)
                  AND (?4 IS NULL OR p.categoria_id = ?4)
                  AND (?5 IS NULL OR p.proveedor_id = ?5)
                  AND (?6 IS NULL OR v.metodo_pago = ?6)
                  AND (?7 IS NULL OR v.usuario_id = ?7)
                GROUP BY p.id, p.codigo_proveedor, p.descripcion, p.marca_id
                ORDER BY (venta - costo) DESC
                LIMIT 50
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let iter = stmt
            .query_map(
                params![
                    fi,
                    ff,
                    marca,
                    categoria,
                    proveedor_id,
                    metodo_pago,
                    usuario_id
                ],
                map_rentabilidad_producto,
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            productos.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    }

    Ok(RentabilidadResumen {
        venta_total: round_money(venta_total),
        costo_total: round_money(costo_total),
        utilidad_bruta: utilidad,
        margen_porcentaje: margen,
        productos,
    })
}

fn map_rentabilidad_producto(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProductoRentabilidad> {
    let venta: f64 = row.get(5)?;
    let costo: f64 = row.get(6)?;
    let utilidad = round_money(venta - costo);
    let margen = if venta > 0.0 {
        round_money((utilidad / venta) * 100.0)
    } else {
        0.0
    };
    Ok(ProductoRentabilidad {
        producto_id: row.get(0)?,
        codigo_proveedor: row.get(1)?,
        descripcion: row.get(2)?,
        marca: row.get(3)?,
        unidades: row.get(4)?,
        venta_total: round_money(venta),
        costo_total: round_money(costo),
        utilidad,
        margen_porcentaje: margen,
    })
}

#[tauri::command]
async fn get_indicador_ventas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<IndicadorVentasResumen> {
    let (sucursal_id, fi, ff) = indicador_scope(&state_sesion, filtro.as_ref())?;
    let filtro_ref = filtro.as_ref();
    let metodo_pago = filtro_ref.and_then(|f| normalize_filter(&f.metodo_pago));
    let usuario_id = filtro_ref.and_then(|f| normalize_filter(&f.usuario_id));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de indicador de ventas", move || {
        get_indicador_ventas_blocking(pool, sucursal_id, fi, ff, metodo_pago, usuario_id)
    })
    .await
}

fn get_indicador_ventas_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    fi: String,
    ff: String,
    metodo_pago: Option<String>,
    usuario_id: Option<String>,
) -> AppResult<IndicadorVentasResumen> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (total_vendido, transacciones, canceladas, ventas_credito): (f64, i64, i64, f64) = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "
            SELECT COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' THEN total ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'CANCELADA' THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' AND metodo_pago = 'CREDITO' THEN total ELSE 0 END), 0)
            FROM ventas
            WHERE sucursal_id = ?1 AND fecha >= ?2 AND fecha <= ?3
              AND (?4 IS NULL OR metodo_pago = ?4)
              AND (?5 IS NULL OR usuario_id = ?5)
            ",
            params![sid, fi, ff, metodo_pago, usuario_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
    } else {
        conn.query_row(
            "
            SELECT COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' THEN total ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'CANCELADA' THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN estado = 'COMPLETADA' AND metodo_pago = 'CREDITO' THEN total ELSE 0 END), 0)
            FROM ventas
            WHERE fecha >= ?1 AND fecha <= ?2
              AND (?3 IS NULL OR metodo_pago = ?3)
              AND (?4 IS NULL OR usuario_id = ?4)
            ",
            params![fi, ff, metodo_pago, usuario_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let mut metodos = Vec::new();
    if let Some(sid) = sucursal_id.clone() {
        let mut stmt = conn.prepare(
            "SELECT metodo_pago, COALESCE(SUM(total), 0), COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND sucursal_id = ?1 AND fecha >= ?2 AND fecha <= ?3 AND (?4 IS NULL OR metodo_pago = ?4) AND (?5 IS NULL OR usuario_id = ?5) GROUP BY metodo_pago ORDER BY 2 DESC",
        ).map_err(AppError::from).map_err(to_command_error)?;
        let iter = stmt
            .query_map(
                params![sid, fi.clone(), ff.clone(), metodo_pago, usuario_id],
                |row| {
                    Ok(MetodoPagoResumen {
                        metodo_pago: row.get(0)?,
                        total: round_money(row.get(1)?),
                        transacciones: row.get(2)?,
                    })
                },
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            metodos.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT metodo_pago, COALESCE(SUM(total), 0), COUNT(*) FROM ventas WHERE estado = 'COMPLETADA' AND fecha >= ?1 AND fecha <= ?2 AND (?3 IS NULL OR metodo_pago = ?3) AND (?4 IS NULL OR usuario_id = ?4) GROUP BY metodo_pago ORDER BY 2 DESC",
        ).map_err(AppError::from).map_err(to_command_error)?;
        let iter = stmt
            .query_map(
                params![fi.clone(), ff.clone(), metodo_pago, usuario_id],
                |row| {
                    Ok(MetodoPagoResumen {
                        metodo_pago: row.get(0)?,
                        total: round_money(row.get(1)?),
                        transacciones: row.get(2)?,
                    })
                },
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        for item in iter {
            metodos.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
    }

    let productos_mas_vendidos = query_productos_mas_vendidos(
        &conn,
        sucursal_id,
        fi.clone(),
        ff.clone(),
        metodo_pago.clone(),
        usuario_id.clone(),
    )?;
    Ok(IndicadorVentasResumen {
        total_vendido: round_money(total_vendido),
        transacciones,
        ticket_promedio: if transacciones > 0 {
            round_money(total_vendido / transacciones as f64)
        } else {
            0.0
        },
        ventas_canceladas: canceladas,
        ventas_credito: round_money(ventas_credito),
        ventas_contado: round_money(total_vendido - ventas_credito),
        metodos,
        productos_mas_vendidos,
    })
}

#[tauri::command]
async fn get_indicador_inventario(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<IndicadorInventarioResumen> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let sid = scoped_sucursal_for_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let marca = filtro_ref.and_then(|f| normalize_filter(&f.marca));
    let categoria = filtro_ref.and_then(|f| normalize_filter(&f.categoria));
    let proveedor_id = filtro_ref.and_then(|f| normalize_filter(&f.proveedor_id));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de indicador de inventario", move || {
        get_indicador_inventario_blocking(pool, user, sid, marca, categoria, proveedor_id)
    })
    .await
}

fn get_indicador_inventario_blocking(
    pool: DbPool,
    user: Usuario,
    sid: Option<String>,
    marca: Option<String>,
    categoria: Option<String>,
    proveedor_id: Option<String>,
) -> AppResult<IndicadorInventarioResumen> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (productos, valor, stock, bajo, sin_stock, sobre): (i64, f64, f64, i64, i64, i64) = if let Some(sucursal) = sid.clone() {
        conn.query_row(
            "
            SELECT COUNT(*),
                   COALESCE(SUM(i.stock * COALESCE(NULLIF(i.costo_promedio, 0), p.precio_costo, 0)), 0),
                   COALESCE(SUM(i.stock), 0),
                   COALESCE(SUM(CASE WHEN i.stock_minimo > 0 AND i.stock > 0 AND i.stock <= i.stock_minimo THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN i.stock <= 0 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN i.stock_minimo > 0 AND i.stock >= i.stock_minimo * 3 THEN 1 ELSE 0 END), 0)
            FROM inventario_sucursal i
            INNER JOIN productos p ON p.id = i.producto_id
            WHERE i.eliminado = 0 AND p.eliminado = 0 AND i.sucursal_id = ?1
              AND (?2 IS NULL OR p.marca_id = ?2)
              AND (?3 IS NULL OR p.categoria_id = ?3)
              AND (?4 IS NULL OR p.proveedor_id = ?4)
            ",
            params![sucursal, marca, categoria, proveedor_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
        )
    } else {
        conn.query_row(
            "
            SELECT COUNT(*),
                   COALESCE(SUM(i.stock * COALESCE(NULLIF(i.costo_promedio, 0), p.precio_costo, 0)), 0),
                   COALESCE(SUM(i.stock), 0),
                   COALESCE(SUM(CASE WHEN i.stock_minimo > 0 AND i.stock > 0 AND i.stock <= i.stock_minimo THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN i.stock <= 0 THEN 1 ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN i.stock_minimo > 0 AND i.stock >= i.stock_minimo * 3 THEN 1 ELSE 0 END), 0)
            FROM inventario_sucursal i
            INNER JOIN productos p ON p.id = i.producto_id
            WHERE i.eliminado = 0 AND p.eliminado = 0
              AND (?1 IS NULL OR p.marca_id = ?1)
              AND (?2 IS NULL OR p.categoria_id = ?2)
              AND (?3 IS NULL OR p.proveedor_id = ?3)
            ",
            params![marca, categoria, proveedor_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let bajo_stock = query_productos_bajo_stock(&conn, &user, sid, 0, 50)?.rows;
    Ok(IndicadorInventarioResumen {
        productos_en_inventario: productos,
        valor_inventario: round_money(valor),
        stock_total: round_money(stock),
        stock_bajo: bajo,
        sin_stock,
        sobre_stock: sobre,
        bajo_stock,
    })
}

#[tauri::command]
async fn get_indicador_financiero(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<DashboardFiltroInput>,
) -> AppResult<IndicadorFinancieroResumen> {
    let (sucursal_id, fi, ff) = indicador_scope(&state_sesion, filtro.as_ref())?;
    let filtro_ref = filtro.as_ref();
    let metodo_pago_filter = filtro_ref.and_then(|f| normalize_filter(&f.metodo_pago));
    let usuario_id_filter = filtro_ref.and_then(|f| normalize_filter(&f.usuario_id));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de indicador financiero", move || {
        get_indicador_financiero_blocking(
            pool,
            sucursal_id,
            fi,
            ff,
            metodo_pago_filter,
            usuario_id_filter,
        )
    })
    .await
}

fn get_indicador_financiero_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    fi: String,
    ff: String,
    metodo_pago_filter: Option<String>,
    usuario_id_filter: Option<String>,
) -> AppResult<IndicadorFinancieroResumen> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let venta_por_metodo = |metodo: &str| -> Result<f64, String> {
        if metodo_pago_filter
            .as_deref()
            .is_some_and(|selected| selected != metodo)
        {
            return Ok(0.0);
        }
        let value: f64 = if let Some(sid) = sucursal_id.clone() {
            conn.query_row(
                "
                SELECT COALESCE(SUM(total), 0)
                FROM ventas
                WHERE estado = 'COMPLETADA'
                  AND metodo_pago = ?1
                  AND sucursal_id = ?2
                  AND fecha >= ?3
                  AND fecha <= ?4
                  AND (?5 IS NULL OR usuario_id = ?5)
                ",
                params![metodo, sid, fi, ff, usuario_id_filter],
                |row| row.get(0),
            )
        } else {
            conn.query_row(
                "
                SELECT COALESCE(SUM(total), 0)
                FROM ventas
                WHERE estado = 'COMPLETADA'
                  AND metodo_pago = ?1
                  AND fecha >= ?2
                  AND fecha <= ?3
                  AND (?4 IS NULL OR usuario_id = ?4)
                ",
                params![metodo, fi, ff, usuario_id_filter],
                |row| row.get(0),
            )
        }
        .map_err(AppError::from)
        .map_err(to_command_error)?;
        Ok(round_money(value))
    };

    let compras: f64 = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "SELECT COALESCE(SUM(total), 0) FROM compras WHERE sucursal_id = ?1 AND fecha >= ?2 AND fecha <= ?3 AND estado_pago <> 'COTIZACION'",
            params![sid, fi, ff],
            |row| row.get(0),
        )
    } else {
        conn.query_row(
            "SELECT COALESCE(SUM(total), 0) FROM compras WHERE fecha >= ?1 AND fecha <= ?2 AND estado_pago <> 'COTIZACION'",
            params![fi, ff],
            |row| row.get(0),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let (ingresos_caja, egresos_caja): (f64, f64) = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "
            SELECT COALESCE(SUM(CASE WHEN cm.tipo = 'INGRESO' AND COALESCE(cm.afecta_efectivo, 1) = 1 THEN cm.monto ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN cm.tipo = 'EGRESO' AND COALESCE(cm.afecta_efectivo, 1) = 1 THEN cm.monto ELSE 0 END), 0)
            FROM caja_movimientos cm
            INNER JOIN cajas_sesiones cs ON cs.id = cm.sesion_id
            WHERE cs.sucursal_id = ?1 AND cm.updated_at >= ?2 AND cm.updated_at <= ?3
              AND (?4 IS NULL OR cs.usuario_id = ?4)
            ",
            params![sid, fi, ff, usuario_id_filter],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
    } else {
        conn.query_row(
            "
            SELECT COALESCE(SUM(CASE WHEN cm.tipo = 'INGRESO' AND COALESCE(cm.afecta_efectivo, 1) = 1 THEN cm.monto ELSE 0 END), 0),
                   COALESCE(SUM(CASE WHEN cm.tipo = 'EGRESO' AND COALESCE(cm.afecta_efectivo, 1) = 1 THEN cm.monto ELSE 0 END), 0)
            FROM caja_movimientos cm
            INNER JOIN cajas_sesiones cs ON cs.id = cm.sesion_id
            WHERE cm.updated_at >= ?1 AND cm.updated_at <= ?2
              AND (?3 IS NULL OR cs.usuario_id = ?3)
            ",
            params![fi, ff, usuario_id_filter],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let cuentas_por_cobrar: f64 = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "
            SELECT COALESCE(SUM(
                c.saldo_deudor * CASE
                    WHEN tc.total_credito_global > 0
                    THEN (sc.total_credito_sucursal / tc.total_credito_global)
                    ELSE 0
                END
            ), 0)
            FROM clientes c
            INNER JOIN (
                SELECT cliente_id, COALESCE(SUM(total), 0) AS total_credito_sucursal
                FROM ventas
                WHERE estado = 'COMPLETADA'
                  AND metodo_pago = 'CREDITO'
                  AND cliente_id IS NOT NULL
                  AND sucursal_id = ?1
                GROUP BY cliente_id
            ) sc ON sc.cliente_id = c.id
            INNER JOIN (
                SELECT cliente_id, COALESCE(SUM(total), 0) AS total_credito_global
                FROM ventas
                WHERE estado = 'COMPLETADA'
                  AND metodo_pago = 'CREDITO'
                  AND cliente_id IS NOT NULL
                GROUP BY cliente_id
            ) tc ON tc.cliente_id = c.id
            WHERE c.eliminado = 0
              AND c.saldo_deudor > 0
            ",
            params![sid],
            |row| row.get(0),
        )
    } else {
        conn.query_row(
            "SELECT COALESCE(SUM(saldo_deudor), 0) FROM clientes WHERE eliminado = 0",
            [],
            |row| row.get(0),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let cuentas_por_pagar: f64 = if let Some(sid) = sucursal_id.clone() {
        conn.query_row(
            "SELECT COALESCE(SUM(total), 0) FROM compras WHERE estado_pago = 'PENDIENTE' AND sucursal_id = ?1",
            [&sid],
            |row| row.get(0),
        )
    } else {
        conn.query_row(
            "SELECT COALESCE(SUM(total), 0) FROM compras WHERE estado_pago = 'PENDIENTE'",
            [],
            |row| row.get(0),
        )
    }
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let ventas_efectivo = venta_por_metodo("EFECTIVO")?;
    let ventas_tarjeta = venta_por_metodo("TARJETA")?;
    let ventas_transferencia = venta_por_metodo("TRANSFERENCIA")?;
    let ventas_credito = venta_por_metodo("CREDITO")?;
    Ok(IndicadorFinancieroResumen {
        ingresos_caja: round_money(ingresos_caja),
        egresos_caja: round_money(egresos_caja),
        ventas_efectivo,
        ventas_tarjeta,
        ventas_transferencia,
        ventas_credito,
        compras: round_money(compras),
        cuentas_por_cobrar: round_money(cuentas_por_cobrar),
        cuentas_por_pagar: round_money(cuentas_por_pagar),
        flujo_neto_estimado: cents_to_money(
            money_to_cents(ventas_efectivo)
                + money_to_cents(ventas_tarjeta)
                + money_to_cents(ventas_transferencia)
                + money_to_cents(ingresos_caja)
                - money_to_cents(egresos_caja)
                - money_to_cents(compras),
        ),
    })
}

#[tauri::command]
async fn get_ar_aging(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<ArAgingRow>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de antigüedad de saldos", move || {
        get_ar_aging_blocking(pool, sucursal_id)
    })
    .await
}

fn get_ar_aging_blocking(pool: DbPool, sucursal_id: Option<String>) -> AppResult<Vec<ArAgingRow>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn
        .prepare(
            "
            SELECT
                c.id,
                c.nombre,
                COALESCE(SUM(v.total), 0) AS total_deuda,
                COALESCE(SUM(CASE WHEN v.fecha_vencimiento IS NULL OR v.fecha_vencimiento >= datetime('now') THEN v.total ELSE 0 END), 0) AS deuda_0_30,
                COALESCE(SUM(CASE WHEN v.fecha_vencimiento < datetime('now') AND v.fecha_vencimiento >= datetime('now', '-30 days') THEN v.total ELSE 0 END), 0) AS deuda_31_60,
                COALESCE(SUM(CASE WHEN v.fecha_vencimiento < datetime('now', '-30 days') AND v.fecha_vencimiento >= datetime('now', '-60 days') THEN v.total ELSE 0 END), 0) AS deuda_61_90,
                COALESCE(SUM(CASE WHEN v.fecha_vencimiento < datetime('now', '-60 days') THEN v.total ELSE 0 END), 0) AS deuda_90_plus,
                c.limite_credito
            FROM clientes c
            INNER JOIN ventas v ON v.cliente_id = c.id
            WHERE v.estado = 'COMPLETADA'
              AND v.metodo_pago = 'CREDITO'
              AND c.eliminado = 0
              AND c.saldo_deudor > 0
              AND (?1 IS NULL OR v.sucursal_id = ?1)
            GROUP BY c.id, c.nombre, c.limite_credito
            ORDER BY total_deuda DESC
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params![sucursal_id], |row| {
            Ok(ArAgingRow {
                cliente_id: row.get(0)?,
                cliente_nombre: row.get(1)?,
                total_deuda: row.get(2)?,
                deuda_0_30: row.get(3)?,
                deuda_31_60: row.get(4)?,
                deuda_61_90: row.get(5)?,
                deuda_90_plus: row.get(6)?,
                limite_credito: row.get(7)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn get_cxp_aging(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<CxPAgingRow>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de cuentas por pagar", move || {
        get_cxp_aging_blocking(pool, sucursal_id)
    })
    .await
}

fn get_cxp_aging_blocking(pool: DbPool, sucursal_id: Option<String>) -> AppResult<Vec<CxPAgingRow>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn
        .prepare(
            "
            SELECT
                p.id,
                p.nombre,
                COALESCE(SUM(c.total), 0) AS total_deuda,
                COALESCE(SUM(CASE WHEN c.fecha_vencimiento IS NULL OR c.fecha_vencimiento >= datetime('now') THEN c.total ELSE 0 END), 0) AS deuda_0_30,
                COALESCE(SUM(CASE WHEN c.fecha_vencimiento < datetime('now') AND c.fecha_vencimiento >= datetime('now', '-30 days') THEN c.total ELSE 0 END), 0) AS deuda_31_60,
                COALESCE(SUM(CASE WHEN c.fecha_vencimiento < datetime('now', '-30 days') AND c.fecha_vencimiento >= datetime('now', '-60 days') THEN c.total ELSE 0 END), 0) AS deuda_61_90,
                COALESCE(SUM(CASE WHEN c.fecha_vencimiento < datetime('now', '-60 days') THEN c.total ELSE 0 END), 0) AS deuda_90_plus,
                COUNT(DISTINCT c.id) AS compras_pendientes
            FROM proveedores p
            INNER JOIN compras c ON c.proveedor_id = p.id
            WHERE c.estado_pago = 'PENDIENTE'
              AND p.eliminado = 0
              AND (?1 IS NULL OR c.sucursal_id = ?1)
            GROUP BY p.id, p.nombre
            ORDER BY total_deuda DESC
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params![sucursal_id], |row| {
            Ok(CxPAgingRow {
                proveedor_id: row.get(0)?,
                proveedor_nombre: row.get(1)?,
                total_deuda: row.get(2)?,
                deuda_0_30: row.get(3)?,
                deuda_31_60: row.get(4)?,
                deuda_61_90: row.get(5)?,
                deuda_90_plus: row.get(6)?,
                compras_pendientes: row.get(7)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn create_proyecto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    proyecto: ProyectoInput,
) -> AppResult<Proyecto> {
    require_admin_or_superadmin(&state_sesion)?;
    let new_id = proyecto
        .id
        .clone()
        .unwrap_or_else(|| generate_uuid_like())
        .trim()
        .to_string();
    let nombre = normalize_title_trim(&proyecto.nombre);
    let pool = state_db.0.clone();
    run_blocking_task("La creación de proyecto", move || {
        create_proyecto_blocking(pool, new_id, proyecto, nombre)
    })
    .await
}

fn create_proyecto_blocking(pool: DbPool, id: String, proyecto: ProyectoInput, nombre: String) -> AppResult<Proyecto> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO proyectos (
            id, cliente_id, nombre, descripcion, ubicacion,
            fecha_inicio, fecha_fin_estimada, presupuesto_total, estado,
            sync_uuid, sincronizado, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, datetime('now'), datetime('now'))
        ",
        params![
            id,
            proyecto.cliente_id.trim(),
            nombre,
            proyecto.descripcion.unwrap_or_default().trim(),
            proyecto.ubicacion.unwrap_or_default().trim(),
            proyecto.fecha_inicio.as_deref(),
            proyecto.fecha_fin_estimada.as_deref(),
            proyecto.presupuesto_total.unwrap_or(0.0),
            proyecto.estado.as_deref().unwrap_or("ACTIVO"),
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "proyecto"))
    .map_err(to_command_error)?;

    conn.query_row(
        "SELECT id, cliente_id, nombre, descripcion, ubicacion, fecha_inicio, fecha_fin_estimada, presupuesto_total, estado, sync_uuid, CAST(sincronizado AS INTEGER), created_at, updated_at FROM proyectos WHERE id = ?1 AND eliminado = 0",
        [&id],
        |row| {
            Ok(Proyecto {
                id: row.get(0)?,
                cliente_id: row.get(1)?,
                nombre: row.get(2)?,
                descripcion: row.get(3)?,
                ubicacion: row.get(4)?,
                fecha_inicio: row.get(5)?,
                fecha_fin_estimada: row.get(6)?,
                presupuesto_total: row.get(7)?,
                estado: row.get(8)?,
                sync_uuid: row.get(9)?,
                sincronizado: row.get::<_, i64>(10)? != 0,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[tauri::command]
async fn update_proyecto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    proyecto: ProyectoInput,
) -> AppResult<Proyecto> {
    require_admin_or_superadmin(&state_sesion)?;
    let id = id.trim().to_string();
    let nombre = normalize_title_trim(&proyecto.nombre);
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de proyecto", move || {
        update_proyecto_blocking(pool, id, proyecto, nombre)
    })
    .await
}

fn update_proyecto_blocking(pool: DbPool, id: String, proyecto: ProyectoInput, nombre: String) -> AppResult<Proyecto> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    conn.execute(
        "
        UPDATE proyectos SET
            cliente_id = ?1,
            nombre = ?2,
            descripcion = ?3,
            ubicacion = ?4,
            fecha_inicio = ?5,
            fecha_fin_estimada = ?6,
            presupuesto_total = ?7,
            estado = ?8,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?9 AND eliminado = 0
        ",
        params![
            proyecto.cliente_id.trim(),
            nombre,
            proyecto.descripcion.unwrap_or_default().trim(),
            proyecto.ubicacion.unwrap_or_default().trim(),
            proyecto.fecha_inicio.as_deref(),
            proyecto.fecha_fin_estimada.as_deref(),
            proyecto.presupuesto_total.unwrap_or(0.0),
            proyecto.estado.as_deref().unwrap_or("ACTIVO"),
            id
        ],
    )
    .map_err(|error| map_write_error(error, "proyecto"))
    .map_err(to_command_error)?;

    conn.query_row(
        "SELECT id, cliente_id, nombre, descripcion, ubicacion, fecha_inicio, fecha_fin_estimada, presupuesto_total, estado, sync_uuid, CAST(sincronizado AS INTEGER), created_at, updated_at FROM proyectos WHERE id = ?1 AND eliminado = 0",
        [&id],
        |row| {
            Ok(Proyecto {
                id: row.get(0)?,
                cliente_id: row.get(1)?,
                nombre: row.get(2)?,
                descripcion: row.get(3)?,
                ubicacion: row.get(4)?,
                fecha_inicio: row.get(5)?,
                fecha_fin_estimada: row.get(6)?,
                presupuesto_total: row.get(7)?,
                estado: row.get(8)?,
                sync_uuid: row.get(9)?,
                sincronizado: row.get::<_, i64>(10)? != 0,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[tauri::command]
async fn get_proyectos(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    cliente_id: Option<String>,
    filtro: Option<String>,
) -> AppResult<Vec<Proyecto>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de proyectos", move || {
        get_proyectos_blocking(pool, cliente_id, filtro)
    })
    .await
}

fn get_proyectos_blocking(pool: DbPool, cliente_id: Option<String>, filtro: Option<String>) -> AppResult<Vec<Proyecto>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut sql = "SELECT p.id, p.cliente_id, p.nombre, p.descripcion, p.ubicacion, p.fecha_inicio, p.fecha_fin_estimada, p.presupuesto_total, p.estado, p.sync_uuid, CAST(p.sincronizado AS INTEGER), p.created_at, p.updated_at FROM proyectos p LEFT JOIN clientes c ON p.cliente_id = c.id".to_string();
    let mut condiciones: Vec<String> = vec!["p.eliminado = 0".to_string()];
    let mut params: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();

    if let Some(cid) = cliente_id.filter(|value| !value.trim().is_empty()) {
        condiciones.push(format!("p.cliente_id = ?{}", params.len() + 1));
        params.push(Box::new(cid.trim().to_string()));
    }

    let filtro_activo = filtro.as_ref().map(|value| value.trim().len() >= 2).unwrap_or(false);
    if let Some(busqueda) = filtro.as_ref().filter(|value| value.trim().len() >= 2) {
        let indice = params.len() + 1;
        let patron = format!("%{}%", busqueda.trim().to_lowercase());
        condiciones.push(format!(
            "(LOWER(p.nombre) LIKE ?{idx} OR LOWER(p.id) LIKE ?{idx} OR LOWER(COALESCE(c.nombre, '')) LIKE ?{idx})",
            idx = indice
        ));
        params.push(Box::new(patron));
    }

    if !condiciones.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&condiciones.join(" AND "));
    }

    sql.push_str(" ORDER BY p.estado, p.nombre");
    if filtro_activo {
        sql.push_str(" LIMIT 50");
    }

    let mut stmt = conn.prepare(&sql).map_err(AppError::from).map_err(to_command_error)?;
    let param_refs: Vec<&dyn rusqlite::types::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    let iter = stmt
        .query_map(param_refs.as_slice(), |row| {
            Ok(Proyecto {
                id: row.get(0)?,
                cliente_id: row.get(1)?,
                nombre: row.get(2)?,
                descripcion: row.get(3)?,
                ubicacion: row.get(4)?,
                fecha_inicio: row.get(5)?,
                fecha_fin_estimada: row.get(6)?,
                presupuesto_total: row.get(7)?,
                estado: row.get(8)?,
                sync_uuid: row.get(9)?,
                sincronizado: row.get::<_, i64>(10)? != 0,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn delete_proyecto(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de proyecto", move || {
        delete_proyecto_blocking(pool, id)
    })
    .await
}

fn delete_proyecto_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn.transaction().map_err(AppError::from).map_err(to_command_error)?;
    tx.execute(
        "UPDATE presupuestos_obra SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE proyecto_id = ?1 AND eliminado = 0",
        [id.trim()],
    )
    .map_err(|error| map_write_error(error, "partidas del proyecto"))
    .map_err(to_command_error)?;
    let rows = tx
        .execute(
            "UPDATE proyectos SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [id.trim()],
        )
        .map_err(|error| map_write_error(error, "proyecto"))
        .map_err(to_command_error)?;
    if rows == 0 {
        return Err(to_command_error(AppError::Validation(
            "Proyecto no encontrado".to_string(),
        )));
    }
    tx.commit().map_err(AppError::from).map_err(to_command_error)?;
    Ok(())
}

fn validate_purchase_order_reception_tx(
    tx: &Transaction<'_>,
    compra: &RegistrarCompraInput,
) -> AppResult<()> {
    let Some(order_id) = compra
        .orden_compra_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(());
    };

    let (order_branch_id, order_provider_id, order_state): (String, String, String) = tx
        .query_row(
            "
            SELECT sucursal_id, proveedor_id, estado
            FROM ordenes_compra_sugeridas
            WHERE id = ?1
              AND eliminado = 0
            ",
            [order_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| "La orden de reabasto seleccionada ya no existe.".to_string())?;

    if order_state == "CANCELADA" {
        return Err("La orden de reabasto fue cancelada y ya no puede recibirse.".to_string());
    }
    if order_state == "RECIBIDA" {
        return Err("La orden de reabasto ya fue recibida por completo.".to_string());
    }
    if order_branch_id.trim() != compra.sucursal_id.trim() {
        return Err("La orden seleccionada pertenece a otra sucursal.".to_string());
    }
    if order_provider_id.trim() != compra.proveedor_id.trim() {
        return Err("La compra debe mantenerse con el mismo proveedor de la orden.".to_string());
    }

    let mut order_stmt = tx
        .prepare(
            "
            SELECT producto_id, COALESCE(cantidad_confirmada, cantidad_sugerida, 0)
            FROM detalle_ordenes_compra_sugeridas
            WHERE orden_id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let order_iter = order_stmt
        .query_map(params![order_id, compra.sucursal_id.trim()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut ordered_map = HashMap::<String, f64>::new();
    for row in order_iter {
        let (product_id, ordered_qty) = row.map_err(AppError::from).map_err(to_command_error)?;
        ordered_map.insert(product_id, ordered_qty);
    }

    let mut received_stmt = tx
        .prepare(
            "
            SELECT producto_id, COALESCE(SUM(cantidad), 0)
            FROM movimientos_inventario
            WHERE referencia_tipo = 'ORDEN_COMPRA'
              AND referencia_id = ?1
              AND sucursal_id = ?2
              AND tipo = 'COMPRA'
            GROUP BY producto_id
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let received_iter = received_stmt
        .query_map(params![order_id, compra.sucursal_id.trim()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut already_received_map = HashMap::<String, f64>::new();
    for row in received_iter {
        let (product_id, qty) = row.map_err(AppError::from).map_err(to_command_error)?;
        already_received_map.insert(product_id, qty);
    }

    let details = consolidate_purchase_lines(&compra.detalles).map_err(to_command_error)?;
    if details.is_empty() {
        return Err("La recepción de la orden no contiene productos.".to_string());
    }

    for detail in &details {
        let ordered_qty = ordered_map.get(detail.producto_id.trim()).copied().ok_or_else(|| {
            format!(
                "El producto {} no pertenece a la orden de reabasto seleccionada.",
                detail.producto_id.trim()
            )
        })?;
        let already_received = already_received_map
            .get(detail.producto_id.trim())
            .copied()
            .unwrap_or(0.0);
        let pending_qty = (ordered_qty - already_received).max(0.0);
        if pending_qty <= 0.0001 {
            return Err(format!(
                "El producto {} ya fue recibido por completo en esta orden.",
                detail.producto_id.trim()
            ));
        }
        if detail.cantidad - pending_qty > 0.0001 {
            return Err(format!(
                "La cantidad recibida para el producto {} excede lo pendiente de la orden.",
                detail.producto_id.trim()
            ));
        }
    }

    Ok(())
}

fn actualizar_estado_recepcion_orden_tx(
    tx: &Transaction<'_>,
    actor_id: &str,
    compra: &RegistrarCompraInput,
    order_id: &str,
) -> AppResult<()> {
    let mut ordered_stmt = tx
        .prepare(
            "
            SELECT producto_id, COALESCE(cantidad_confirmada, cantidad_sugerida, 0)
            FROM detalle_ordenes_compra_sugeridas
            WHERE orden_id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let ordered_iter = ordered_stmt
        .query_map(params![order_id, compra.sucursal_id.trim()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut ordered_map = HashMap::<String, f64>::new();
    for row in ordered_iter {
        let (product_id, qty) = row.map_err(AppError::from).map_err(to_command_error)?;
        ordered_map.insert(product_id, qty);
    }

    let mut received_stmt = tx
        .prepare(
            "
            SELECT producto_id, COALESCE(SUM(cantidad), 0)
            FROM movimientos_inventario
            WHERE referencia_tipo = 'ORDEN_COMPRA'
              AND referencia_id = ?1
              AND sucursal_id = ?2
              AND tipo = 'COMPRA'
            GROUP BY producto_id
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let received_iter = received_stmt
        .query_map(params![order_id, compra.sucursal_id.trim()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut received_map = HashMap::<String, f64>::new();
    for row in received_iter {
        let (product_id, qty) = row.map_err(AppError::from).map_err(to_command_error)?;
        received_map.insert(product_id, qty);
    }

    let mut fully_received = true;
    let mut has_receipts = false;
    for (product_id, ordered_qty) in &ordered_map {
        let received_qty = received_map.get(product_id).copied().unwrap_or(0.0);
        if received_qty > 0.0001 {
            has_receipts = true;
        }
        if ordered_qty - received_qty > 0.0001 {
            fully_received = false;
        }
    }
    let next_state = if fully_received && has_receipts {
        "RECIBIDA"
    } else if has_receipts {
        "PARCIAL"
    } else {
        "CONFIRMADA"
    };

    let total_real: f64 = tx
        .query_row(
            "SELECT COALESCE(SUM(total), 0) FROM compras WHERE id LIKE ?1",
            [format!("COMPRA-OC-{order_id}-%")],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let affected = tx
        .execute(
            "
            UPDATE ordenes_compra_sugeridas
            SET estado = ?1,
                total_estimado = CASE WHEN ?2 > 0 THEN ?2 ELSE total_estimado END,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?3
              AND sucursal_id = ?4
              AND eliminado = 0
            ",
            params![next_state, total_real, order_id, compra.sucursal_id.trim()],
        )
        .map_err(|error| map_write_error(error, "orden de compra sugerida"))
        .map_err(to_command_error)?;

    if affected != 1 {
        return Err("No se pudo actualizar el estado de la orden recibida.".to_string());
    }

    registrar_bitacora_tx(
        tx,
        "ORDEN_COMPRA",
        order_id,
        "RECIBIR_EN_COMPRAS",
        &format!(
            "La orden de reabasto se actualizó a estado {} mediante la compra {}.",
            next_state,
            compra.id.trim()
        ),
        actor_id,
        Some(compra.sucursal_id.trim()),
        &format!(
            "{{\"compra_id\":\"{}\",\"estado\":\"{}\",\"total_real\":{:.2}}}",
            compra.id.trim(),
            next_state,
            total_real
        ),
    )
    .map_err(to_command_error)?;

    Ok(())
}

#[tauri::command]
async fn create_presupuesto_obra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: PresupuestoObraInput,
) -> AppResult<PresupuestoObra> {
    require_admin_or_superadmin(&state_sesion)?;
    let new_id = input
        .id
        .clone()
        .unwrap_or_else(|| generate_uuid_like())
        .trim()
        .to_string();
    let pool = state_db.0.clone();
    run_blocking_task("La creación de presupuesto de obra", move || {
        create_presupuesto_obra_blocking(pool, new_id, input)
    })
    .await
}

fn create_presupuesto_obra_blocking(pool: DbPool, id: String, input: PresupuestoObraInput) -> AppResult<PresupuestoObra> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO presupuestos_obra (
            id, proyecto_id, concepto, categoria, monto_presupuestado, monto_real,
            sync_uuid, sincronizado, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, 0, datetime('now'), datetime('now'))
        ",
        params![
            id,
            input.proyecto_id.trim(),
            input.concepto.trim(),
            input.categoria.as_deref().unwrap_or("MATERIALES"),
            input.monto_presupuestado,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "presupuesto de obra"))
    .map_err(to_command_error)?;

    conn.query_row(
        "SELECT id, proyecto_id, concepto, categoria, monto_presupuestado, monto_real, sync_uuid, CAST(sincronizado AS INTEGER), created_at, updated_at FROM presupuestos_obra WHERE id = ?1 AND eliminado = 0",
        [&id],
        |row| {
            Ok(PresupuestoObra {
                id: row.get(0)?,
                proyecto_id: row.get(1)?,
                concepto: row.get(2)?,
                categoria: row.get(3)?,
                monto_presupuestado: row.get(4)?,
                monto_real: row.get(5)?,
                sync_uuid: row.get(6)?,
                sincronizado: row.get::<_, i64>(7)? != 0,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[tauri::command]
async fn update_presupuesto_obra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    input: PresupuestoObraInput,
) -> AppResult<PresupuestoObra> {
    require_admin_or_superadmin(&state_sesion)?;
    let id = id.trim().to_string();
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de presupuesto de obra", move || {
        update_presupuesto_obra_blocking(pool, id, input)
    })
    .await
}

fn update_presupuesto_obra_blocking(pool: DbPool, id: String, input: PresupuestoObraInput) -> AppResult<PresupuestoObra> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    conn.execute(
        "
        UPDATE presupuestos_obra SET
            proyecto_id = ?1,
            concepto = ?2,
            categoria = ?3,
            monto_presupuestado = ?4,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?5 AND eliminado = 0
        ",
        params![
            input.proyecto_id.trim(),
            input.concepto.trim(),
            input.categoria.as_deref().unwrap_or("MATERIALES"),
            input.monto_presupuestado,
            id
        ],
    )
    .map_err(|error| map_write_error(error, "presupuesto de obra"))
    .map_err(to_command_error)?;

    conn.query_row(
        "SELECT id, proyecto_id, concepto, categoria, monto_presupuestado, monto_real, sync_uuid, CAST(sincronizado AS INTEGER), created_at, updated_at FROM presupuestos_obra WHERE id = ?1 AND eliminado = 0",
        [&id],
        |row| {
            Ok(PresupuestoObra {
                id: row.get(0)?,
                proyecto_id: row.get(1)?,
                concepto: row.get(2)?,
                categoria: row.get(3)?,
                monto_presupuestado: row.get(4)?,
                monto_real: row.get(5)?,
                sync_uuid: row.get(6)?,
                sincronizado: row.get::<_, i64>(7)? != 0,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[tauri::command]
async fn get_presupuestos_obra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    proyecto_id: String,
) -> AppResult<Vec<PresupuestoObra>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de presupuestos de obra", move || {
        get_presupuestos_obra_blocking(pool, proyecto_id)
    })
    .await
}

fn get_presupuestos_obra_blocking(pool: DbPool, proyecto_id: String) -> AppResult<Vec<PresupuestoObra>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, proyecto_id, concepto, categoria, monto_presupuestado, monto_real, sync_uuid, CAST(sincronizado AS INTEGER), created_at, updated_at FROM presupuestos_obra WHERE proyecto_id = ?1 AND eliminado = 0 ORDER BY categoria, concepto",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map([proyecto_id.trim()], |row| {
            Ok(PresupuestoObra {
                id: row.get(0)?,
                proyecto_id: row.get(1)?,
                concepto: row.get(2)?,
                categoria: row.get(3)?,
                monto_presupuestado: row.get(4)?,
                monto_real: row.get(5)?,
                sync_uuid: row.get(6)?,
                sincronizado: row.get::<_, i64>(7)? != 0,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn delete_presupuesto_obra(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de presupuesto de obra", move || {
        delete_presupuesto_obra_blocking(pool, id)
    })
    .await
}

fn delete_presupuesto_obra_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let rows = conn
        .execute(
            "UPDATE presupuestos_obra SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [id.trim()],
        )
        .map_err(|error| map_write_error(error, "presupuesto de obra"))
        .map_err(to_command_error)?;
    if rows == 0 {
        return Err(to_command_error(AppError::Validation(
            "Partida no encontrada".to_string(),
        )));
    }
    Ok(())
}

#[tauri::command]
async fn get_proyecto_rentabilidad(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    proyecto_id: String,
) -> AppResult<ProyectoRentabilidad> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    let pid = proyecto_id.trim().to_string();
    run_blocking_task("La consulta de rentabilidad de proyecto", move || {
        get_proyecto_rentabilidad_blocking(pool, pid)
    })
    .await
}

fn get_proyecto_rentabilidad_blocking(pool: DbPool, proyecto_id: String) -> AppResult<ProyectoRentabilidad> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;

    let resumen = conn.query_row(
        "
        SELECT
            p.id,
            p.nombre,
            COALESCE(c.nombre, ''),
            p.presupuesto_total,
            COALESCE(vt.total_ventas, 0),
            COALESCE(ct.total_compras, 0),
            COALESCE(mt.costo_materiales, 0),
            COALESCE(vt.total_ventas, 0) - COALESCE(ct.total_compras, 0),
            CASE WHEN p.presupuesto_total > 0
                THEN ROUND((COALESCE(vt.total_ventas, 0) / p.presupuesto_total) * 100, 1)
                ELSE 0
            END,
            p.estado
        FROM proyectos p
        LEFT JOIN clientes c ON p.cliente_id = c.id
        LEFT JOIN (
            SELECT proyecto_id, SUM(total) AS total_ventas
            FROM ventas
            WHERE estado = 'COMPLETADA'
            GROUP BY proyecto_id
        ) vt ON vt.proyecto_id = p.id
        LEFT JOIN (
            SELECT proyecto_id, SUM(total) AS total_compras
            FROM compras
            WHERE estado_pago <> 'COTIZACION'
            GROUP BY proyecto_id
        ) ct ON ct.proyecto_id = p.id
        LEFT JOIN (
            SELECT proyecto_id, SUM(monto_presupuestado) AS costo_materiales
            FROM presupuestos_obra
            WHERE categoria = 'MATERIALES' AND eliminado = 0
            GROUP BY proyecto_id
        ) mt ON mt.proyecto_id = p.id
        WHERE p.id = ?1 AND p.eliminado = 0
        ",
        [&proyecto_id],
        |row| {
            Ok(ProyectoRentabilidadRow {
                proyecto_id: row.get(0)?,
                nombre_proyecto: row.get(1)?,
                cliente_nombre: row.get(2)?,
                presupuesto_total: row.get(3)?,
                total_ventas: row.get(4)?,
                total_compras: row.get(5)?,
                costo_materiales: row.get(6)?,
                margen_bruto: row.get(7)?,
                porcentaje_avance: row.get(8)?,
                estado: row.get(9)?,
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)?;

    let partidas = get_presupuestos_obra_blocking(pool, proyecto_id)?;

    Ok(ProyectoRentabilidad { resumen, partidas })
}

#[tauri::command]
async fn create_requisicion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: RequisicionInput,
) -> AppResult<Requisicion> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if !is_superadmin(&actor) && actor.sucursal_id != input.sucursal_id.trim() {
        return Err("Solo puedes crear requisiciones para tu propia sucursal.".to_string());
    }
    let pool = state_db.0.clone();
    run_blocking_task("La creación de requisición", move || {
        create_requisicion_blocking(pool, input, actor.id)
    })
    .await
}

fn create_requisicion_blocking(pool: DbPool, input: RequisicionInput, usuario_id: String) -> AppResult<Requisicion> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let req_id = input.id.unwrap_or_else(|| generate_uuid_like()).trim().to_string();

    conn.execute(
        "INSERT INTO requisiciones (id, sucursal_id, sucursal_bodega_id, usuario_id, fecha, observaciones, sync_uuid, sincronizado, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, datetime('now'), datetime('now'))",
        params![req_id, input.sucursal_id.trim(), input.sucursal_bodega_id.trim(), usuario_id.trim(), input.fecha.trim(), input.observaciones.unwrap_or_default().trim(), generate_uuid_like()],
    )
    .map_err(|error| map_write_error(error, "requisición"))
    .map_err(to_command_error)?;

    for det in &input.detalles {
        conn.execute(
            "INSERT INTO requisicion_detalles (id, requisicion_id, producto_id, cantidad_solicitada, cantidad_despachada, sync_uuid, sincronizado, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, 0, datetime('now'), datetime('now'))",
            params![det.id.clone().unwrap_or_else(|| generate_uuid_like()), req_id, det.producto_id.trim(), det.cantidad_solicitada, generate_uuid_like()],
        )
        .map_err(|error| map_write_error(error, "detalle de requisición"))
        .map_err(to_command_error)?;
    }

    load_requisicion(&conn, &req_id)
}

#[tauri::command]
async fn get_requisiciones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<Requisicion>> {
    require_admin_or_superadmin(&state_sesion)?;
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let target_branch = sucursal_id.unwrap_or(user.sucursal_id);
    run_blocking_task("La consulta de requisiciones", move || {
        get_requisiciones_blocking(pool, target_branch)
    })
    .await
}

fn get_requisiciones_blocking(pool: DbPool, sucursal_id: String) -> AppResult<Vec<Requisicion>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, r.sucursal_id, COALESCE(s1.nombre, ''), r.sucursal_bodega_id, COALESCE(s2.nombre, ''), r.usuario_id, COALESCE(u.nombre, ''), r.fecha, r.estado, r.observaciones, r.traspaso_id FROM requisiciones r LEFT JOIN sucursales s1 ON r.sucursal_id = s1.id LEFT JOIN sucursales s2 ON r.sucursal_bodega_id = s2.id LEFT JOIN usuarios u ON r.usuario_id = u.id WHERE (r.sucursal_id = ?1 OR r.sucursal_bodega_id = ?1) ORDER BY r.created_at DESC",
    ).map_err(AppError::from).map_err(to_command_error)?;

    let iter = stmt.query_map([&sucursal_id], |row| {
        let req_id: String = row.get(0)?;
        Ok(Requisicion {
            id: req_id,
            sucursal_id: row.get(1)?,
            sucursal_nombre: row.get(2)?,
            sucursal_bodega_id: row.get(3)?,
            sucursal_bodega_nombre: row.get(4)?,
            usuario_id: row.get(5)?,
            usuario_nombre: row.get(6)?,
            fecha: row.get(7)?,
            estado: row.get(8)?,
            observaciones: row.get(9)?,
            traspaso_id: row.get(10)?,
            detalles: vec![],
        })
    }).map_err(AppError::from).map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn get_requisicion_detalle(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<Requisicion> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de requisición", move || {
        load_requisicion_full(pool, id)
    })
    .await
}

fn load_requisicion(conn: &Connection, id: &str) -> AppResult<Requisicion> {
    conn.query_row(
        "SELECT r.id, r.sucursal_id, COALESCE(s1.nombre, ''), r.sucursal_bodega_id, COALESCE(s2.nombre, ''), r.usuario_id, COALESCE(u.nombre, ''), r.fecha, r.estado, r.observaciones, r.traspaso_id FROM requisiciones r LEFT JOIN sucursales s1 ON r.sucursal_id = s1.id LEFT JOIN sucursales s2 ON r.sucursal_bodega_id = s2.id LEFT JOIN usuarios u ON r.usuario_id = u.id WHERE r.id = ?1",
        [id],
        |row| {
            Ok(Requisicion {
                id: row.get(0)?,
                sucursal_id: row.get(1)?,
                sucursal_nombre: row.get(2)?,
                sucursal_bodega_id: row.get(3)?,
                sucursal_bodega_nombre: row.get(4)?,
                usuario_id: row.get(5)?,
                usuario_nombre: row.get(6)?,
                fecha: row.get(7)?,
                estado: row.get(8)?,
                observaciones: row.get(9)?,
                traspaso_id: row.get(10)?,
                detalles: vec![],
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

fn load_requisicion_full(pool: DbPool, id: String) -> AppResult<Requisicion> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut req = load_requisicion(&conn, &id)?;
    let mut stmt = conn.prepare(
        "SELECT d.id, d.requisicion_id, d.producto_id, COALESCE(p.descripcion, ''), d.cantidad_solicitada, d.cantidad_despachada FROM requisicion_detalles d LEFT JOIN productos p ON d.producto_id = p.id WHERE d.requisicion_id = ?1 ORDER BY d.id",
    ).map_err(AppError::from).map_err(to_command_error)?;
    let iter = stmt.query_map([&id], |row| {
        Ok(RequisicionDetalleRow {
            id: row.get(0)?,
            requisicion_id: row.get(1)?,
            producto_id: row.get(2)?,
            producto_descripcion: row.get(3)?,
            cantidad_solicitada: row.get(4)?,
            cantidad_despachada: row.get(5)?,
        })
    }).map_err(AppError::from).map_err(to_command_error)?;
    for item in iter {
        req.detalles.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(req)
}

#[tauri::command]
async fn update_requisicion_estado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    estado: String,
    observaciones: Option<String>,
) -> AppResult<()> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de requisición", move || {
        update_requisicion_estado_blocking(pool, id, estado, observaciones)
    })
    .await
}

fn update_requisicion_estado_blocking(pool: DbPool, id: String, estado: String, observaciones: Option<String>) -> AppResult<()> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let valid = matches!(estado.as_str(), "PENDIENTE" | "APROBADA" | "DESPACHADA" | "RECIBIDA" | "CANCELADA" | "DEVUELTA");
    if !valid {
        return Err(to_command_error(AppError::Validation("Estado no válido".to_string())));
    }
    let obs = observaciones.unwrap_or_default().trim().to_string();
    let rows = conn.execute(
        "UPDATE requisiciones SET estado = ?1, observaciones = CASE WHEN ?2 = '' THEN observaciones ELSE ?2 END, updated_at = datetime('now') WHERE id = ?3",
        params![estado, obs, id.trim()],
    ).map_err(|error| map_write_error(error, "requisición")).map_err(to_command_error)?;
    if rows == 0 {
        return Err(to_command_error(AppError::Validation("Requisición no encontrada".to_string())));
    }
    Ok(())
}

#[tauri::command]
async fn despachar_requisicion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let is_su = is_superadmin(&actor);
    let pool = state_db.0.clone();
    run_blocking_task("El despacho de requisición", move || {
        despachar_requisicion_blocking(pool, id, actor.id, actor.sucursal_id, is_su)
    })
    .await
}

fn despachar_requisicion_blocking(pool: DbPool, req_id: String, usuario_id: String, usuario_sucursal: String, is_super: bool) -> AppResult<()> {
    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn.transaction().map_err(AppError::from).map_err(to_command_error)?;

    let (orig_id, dest_id): (String, String) = tx.query_row(
        "SELECT sucursal_bodega_id, sucursal_id FROM requisiciones WHERE id = ?1 AND estado = 'APROBADA'",
        [req_id.trim()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).map_err(|_| to_command_error(AppError::Validation("La requisición no está en estado APROBADA o no existe".to_string())))?;

    if !is_super && usuario_sucursal != orig_id.trim() {
        return Err(to_command_error(AppError::Auth(
            "Solo puedes despachar requisiciones desde tu propia sucursal.".to_string(),
        )));
    }

    let traspaso_id = generate_uuid_like();
    let fecha = current_timestamp_string();

    tx.execute(
        "INSERT INTO traspasos (id, sucursal_origen_id, sucursal_destino_id, usuario_id, fecha, estado, requisicion_id, sync_uuid, sincronizado, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 'EN_TRANSITO', ?6, ?7, 0, datetime('now'))",
        params![traspaso_id, orig_id.trim(), dest_id.trim(), usuario_id.trim(), fecha, req_id.trim(), generate_uuid_like()],
    ).map_err(|error| map_write_error(error, "traspaso")).map_err(to_command_error)?;

    let mut stmt = tx.prepare("SELECT rd.id, rd.producto_id, rd.cantidad_solicitada, COALESCE(NULLIF(p.factor_conversion, 0), 1.0) FROM requisicion_detalles rd INNER JOIN productos p ON p.id = rd.producto_id WHERE rd.requisicion_id = ?1").map_err(AppError::from).map_err(to_command_error)?;
    let detalles: Vec<(String, String, f64, f64)> = stmt.query_map([req_id.trim()], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
    }).map_err(AppError::from).map_err(to_command_error)?
        .filter_map(Result::ok)
        .collect();
    drop(stmt);

    for (_det_id, producto_id, cantidad, factor_conversion) in &detalles {
        let stock_qty = if *factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(cantidad * factor_conversion)
        } else {
            round_quantity(*cantidad)
        };
        tx.execute(
            "INSERT INTO detalle_traspasos (id, traspaso_id, producto_id, cantidad) VALUES (?1, ?2, ?3, ?4)",
            params![generate_uuid_like(), traspaso_id, producto_id.trim(), cantidad],
        ).map_err(|error| map_write_error(error, "detalle de traspaso")).map_err(to_command_error)?;

        let affected = tx.execute(
            "UPDATE inventario_sucursal SET stock = stock - ?1 WHERE producto_id = ?2 AND sucursal_id = ?3 AND stock >= ?1",
            params![stock_qty, producto_id.trim(), orig_id.trim()],
        ).map_err(|error| map_write_error(error, "inventario")).map_err(to_command_error)?;

        if affected != 1 {
            return Err(to_command_error(AppError::Validation(format!("Stock insuficiente para producto {} en la bodega origen.", producto_id))));
        }

        insertar_movimiento_inventario(
            &tx,
            producto_id.trim(),
            orig_id.trim(),
            "TRASPASO_SALIDA",
            "TRASPASO",
            &traspaso_id,
            -stock_qty,
            None,
            Some(usuario_id.trim()),
            &fecha,
        ).map_err(to_command_error)?;

        tx.execute(
            "UPDATE requisicion_detalles SET cantidad_despachada = cantidad_despachada + ?1, updated_at = datetime('now') WHERE producto_id = ?2 AND requisicion_id = ?3",
            params![cantidad, producto_id.trim(), req_id.trim()],
        ).map_err(|error| map_write_error(error, "detalle de requisición")).map_err(to_command_error)?;
    }

    tx.execute(
        "UPDATE requisiciones SET estado = 'DESPACHADA', traspaso_id = ?1, updated_at = datetime('now') WHERE id = ?2",
        params![traspaso_id, req_id.trim()],
    ).map_err(|error| map_write_error(error, "requisición")).map_err(to_command_error)?;

    tx.commit().map_err(AppError::from).map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_inventario_consolidado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    search: Option<String>,
) -> AppResult<Vec<InventarioConsolidadoRow>> {
    require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de inventario consolidado", move || {
        get_inventario_consolidado_blocking(pool, search)
    })
    .await
}

fn get_inventario_consolidado_blocking(pool: DbPool, search: Option<String>) -> AppResult<Vec<InventarioConsolidadoRow>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let query_term = search.unwrap_or_default().trim().to_string();
    let like = format!("%{}%", query_term);

    let mut stmt = conn.prepare(
        "SELECT i.producto_id, p.descripcion, COALESCE(m.nombre, ''), COALESCE(c.nombre, ''), COALESCE(u.nombre, ''), SUM(i.stock) AS stock_total, SUM(i.stock_minimo) AS stock_minimo_total, AVG(i.costo_promedio) AS precio_costo FROM inventario_sucursal i INNER JOIN productos p ON i.producto_id = p.id LEFT JOIN marcas m ON m.id = p.marca_id LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN unidades u ON u.id = p.unidad_id WHERE p.eliminado = 0 AND i.eliminado = 0 AND (p.descripcion LIKE ?1 OR p.codigo_barras LIKE ?1 OR p.clave_producto LIKE ?1) GROUP BY i.producto_id ORDER BY stock_total ASC LIMIT 100"
    ).map_err(AppError::from).map_err(to_command_error)?;
    let iter = stmt.query_map(params![like], |row| {
        let producto_id: String = row.get(0)?;
        Ok((producto_id, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, f64>(5)?, row.get::<_, f64>(6)?, row.get::<_, f64>(7)?))
    }).map_err(AppError::from).map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        let (producto_id, descripcion, marca, categoria, unidad, stock_total, stock_minimo_total, precio_costo) = item.map_err(AppError::from).map_err(to_command_error)?;

        let mut stmt2 = conn.prepare(
            "SELECT s.id, s.nombre, COALESCE(i2.stock, 0), COALESCE(i2.stock_minimo, 0) FROM sucursales s LEFT JOIN inventario_sucursal i2 ON s.id = i2.sucursal_id AND i2.producto_id = ?1 WHERE s.eliminado = 0 ORDER BY s.nombre"
        ).map_err(AppError::from).map_err(to_command_error)?;

        let iter2 = stmt2.query_map([&producto_id], |row| {
            Ok(StockPorSucursal {
                sucursal_id: row.get(0)?,
                sucursal_nombre: row.get(1)?,
                stock: row.get(2)?,
                stock_minimo: row.get(3)?,
            })
        }).map_err(AppError::from).map_err(to_command_error)?;

        let mut sucursales = Vec::new();
        for s in iter2 {
            sucursales.push(s.map_err(AppError::from).map_err(to_command_error)?);
        }

        rows.push(InventarioConsolidadoRow {
            producto_id,
            descripcion,
            marca,
            categoria,
            unidad,
            stock_total,
            stock_minimo_total,
            precio_costo,
            sucursales,
        });
    }
    Ok(rows)
}

#[tauri::command]
async fn get_stock_critico_sucursales(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<ProductoBajoStock>> {
    require_admin_or_superadmin(&state_sesion)?;
    let user = current_session_user(&state_sesion)?;
    let target_branch = sucursal_id.unwrap_or(user.sucursal_id);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de stock crítico", move || {
        get_stock_critico_blocking(pool, target_branch)
    })
    .await
}

fn get_stock_critico_blocking(pool: DbPool, sucursal_id: String) -> AppResult<Vec<ProductoBajoStock>> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let mut stmt = conn.prepare(
        "SELECT i.producto_id, COALESCE(p.codigo_proveedor, ''), p.descripcion, COALESCE(m.nombre, ''), i.sucursal_id, s.nombre, i.stock, i.stock_minimo, COALESCE(u.nombre, '') FROM inventario_sucursal i INNER JOIN productos p ON i.producto_id = p.id INNER JOIN sucursales s ON i.sucursal_id = s.id LEFT JOIN marcas m ON m.id = p.marca_id LEFT JOIN unidades u ON u.id = p.unidad_id WHERE i.sucursal_id = ?1 AND i.stock_minimo > 0 AND i.stock <= i.stock_minimo AND i.eliminado = 0 AND p.eliminado = 0 ORDER BY (i.stock - i.stock_minimo) ASC LIMIT 50",
    ).map_err(AppError::from).map_err(to_command_error)?;

    let iter = stmt.query_map([&sucursal_id], |row| {
        Ok(ProductoBajoStock {
            producto_id: row.get(0)?,
            codigo_proveedor: row.get(1)?,
            descripcion: row.get(2)?,
            marca: row.get(3)?,
            sucursal_id: row.get(4)?,
            sucursal_nombre: row.get(5)?,
            stock: row.get(6)?,
            stock_minimo: row.get(7)?,
            unidad: row.get(8)?,
        })
    }).map_err(AppError::from).map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(rows)
}

#[tauri::command]
async fn create_cotizacion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: CotizacionInput,
) -> AppResult<Cotizacion> {
    require_admin_or_superadmin(&state_sesion)?;
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de cotización", move || {
        create_cotizacion_blocking(pool, input, user)
    })
    .await
}

fn ensure_cotizacion_cliente_publico(tx: &Transaction<'_>) -> AppResult<String> {
    let cliente_id = "CLIENTE-MOSTRADOR".to_string();
    tx.execute(
        "
        INSERT INTO clientes (
            id, nombre, nombres, apellido_paterno, apellido_materno, telefono, direccion,
            limite_credito, saldo_deudor, tipo_cliente, dias_credito
        ) VALUES (?1, 'PUBLICO GENERAL', 'PUBLICO', 'GENERAL', '', '', '', 0, 0, 'CONSUMIDOR', 0)
        ON CONFLICT(id) DO UPDATE SET
            nombre = 'PUBLICO GENERAL',
            nombres = 'PUBLICO',
            apellido_paterno = 'GENERAL',
            apellido_materno = '',
            telefono = '',
            direccion = '',
            limite_credito = 0,
            tipo_cliente = 'CONSUMIDOR',
            dias_credito = 0
        ",
        params![cliente_id.as_str()],
    )
    .map_err(|error| map_write_error(error, "cliente público"))
    .map_err(to_command_error)?;

    tx.execute(
        "UPDATE clientes SET eliminado = 0, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1",
        params![cliente_id.as_str()],
    )
    .map_err(|e| { eprintln!("error reactivando cliente: {e}"); e }).ok();

    Ok(cliente_id)
}

fn resolve_cotizacion_cliente_id(tx: &Transaction<'_>, cliente_id: Option<String>) -> AppResult<String> {
    let cliente_id = cliente_id.unwrap_or_default().trim().to_string();
    if cliente_id.is_empty() {
        return ensure_cotizacion_cliente_publico(tx);
    }

    let exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM clientes WHERE id = ?1 AND COALESCE(eliminado, 0) = 0",
            params![cliente_id.as_str()],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if exists == 0 {
        return Err("Selecciona un cliente válido para la cotización.".to_string());
    }

    Ok(cliente_id)
}

fn generate_cotizacion_folio(tx: &Transaction<'_>, sucursal_id: &str) -> AppResult<String> {
    let count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM cotizaciones WHERE sucursal_id = ?1",
            [sucursal_id.trim()],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(format!("COT-{:03}-{}", (count + 1), sucursal_id.trim().chars().take(3).collect::<String>().to_uppercase()))
}

fn apply_cotizacion_promotion(
    tx: &Transaction<'_>,
    producto_id: &str,
    marca_id: &str,
    categoria_id: &str,
    sucursal_id: &str,
    precio_actual: f64,
    costo: f64,
    precio_minimo_venta: f64,
) -> AppResult<(f64, f64, String, String)> {
    let mut stmt = tx
        .prepare(
            "
            SELECT pr.id, pr.nombre, pr.tipo_descuento, pr.valor
            FROM promociones pr
            INNER JOIN promocion_sucursales ps ON ps.promocion_id = pr.id
            WHERE ps.sucursal_id = ?1
              AND ps.eliminado = 0
              AND pr.activo = 1
              AND pr.eliminado = 0
              AND datetime('now') >= datetime(pr.fecha_inicio)
              AND datetime('now') <= datetime(pr.fecha_fin)
              AND (
                  pr.producto_id = ?2
                  OR (
                    pr.producto_id IS NULL
                    AND COALESCE(NULLIF(pr.categoria_id, ''), '') = ?3
                  )
                  OR (
                    pr.producto_id IS NULL
                    AND pr.categoria_id IS NULL
                    AND COALESCE(NULLIF(pr.marca, ''), '') = ?4
                  )
              )
            ORDER BY pr.updated_at DESC
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let promos = stmt
        .query_map(
            params![sucursal_id.trim(), producto_id.trim(), categoria_id.trim(), marca_id.trim()],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, f64>(3)?,
                ))
            },
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let promociones_acumulables = tx
        .query_row(
            "SELECT COALESCE(promociones_acumulables, 0) FROM configuracion_general WHERE sucursal_id = ?1",
            [sucursal_id.trim()],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(AppError::from)
        .map_err(to_command_error)?
        .unwrap_or(0)
        == 1;

    let mut promos_validas: Vec<(String, String, String, f64, f64)> = Vec::new();

    for promo in promos {
        let (promo_id, promo_nombre, tipo_descuento, valor) =
            promo.map_err(AppError::from).map_err(to_command_error)?;
        let discounted = match tipo_descuento.as_str() {
            "PORCENTAJE" => round_money(precio_actual * (1.0 - (valor / 100.0))),
            "MONTO_FIJO" => round_money(precio_actual - valor),
            _ => precio_actual,
        }
        .max(0.0);

        if discounted >= precio_actual
            || discounted + 0.0001 < costo
            || (precio_minimo_venta > 0.0 && discounted + 0.0001 < precio_minimo_venta)
        {
            continue;
        }
        promos_validas.push((promo_id, promo_nombre, tipo_descuento, valor, discounted));
    }

    if promos_validas.is_empty() {
        return Ok((precio_actual, 0.0, String::new(), String::new()));
    }

    if promociones_acumulables {
        let mut precio_acumulado = precio_actual;
        let mut promos_aplicadas: Vec<(String, String, String, f64)> = Vec::new();
        for (promo_id, promo_nombre, tipo_descuento, valor, _) in promos_validas {
            let discounted = match tipo_descuento.as_str() {
                "PORCENTAJE" => round_money(precio_acumulado * (1.0 - (valor / 100.0))),
                "MONTO_FIJO" => round_money(precio_acumulado - valor),
                _ => precio_acumulado,
            }
            .max(0.0);
            if discounted >= precio_acumulado
                || discounted + 0.0001 < costo
                || (precio_minimo_venta > 0.0 && discounted + 0.0001 < precio_minimo_venta)
            {
                continue;
            }
            precio_acumulado = discounted;
            promos_aplicadas.push((promo_id, promo_nombre, tipo_descuento, valor));
        }

        if promos_aplicadas.is_empty() {
            return Ok((precio_actual, 0.0, String::new(), String::new()));
        }

        let descuento_total = round_money(precio_actual - precio_acumulado);
        let nombre_compuesto = promos_aplicadas
            .iter()
            .map(|(_, nombre, _, _)| nombre.as_str())
            .collect::<Vec<_>>()
            .join(" + ");
        let id_compuesto = promos_aplicadas
            .iter()
            .map(|(id, _, _, _)| id.as_str())
            .collect::<Vec<_>>()
            .join("|");
        return Ok((precio_actual, descuento_total, id_compuesto, nombre_compuesto));
    }

    let mut mejor_precio = precio_actual;
    let mut mejor_descuento = 0.0;
    let mut mejor_promocion_id = String::new();
    let mut mejor_promocion_nombre = String::new();
    for (promo_id, promo_nombre, _tipo_descuento, _valor, discounted) in promos_validas {
        if discounted + 0.0001 < mejor_precio {
            mejor_precio = discounted;
            mejor_descuento = round_money(precio_actual - discounted);
            mejor_promocion_id = promo_id;
            mejor_promocion_nombre = promo_nombre;
        }
    }

    Ok((
        precio_actual,
        mejor_descuento,
        mejor_promocion_id,
        mejor_promocion_nombre,
    ))
}

fn insert_cotizacion_with_details(
    tx: &Transaction<'_>,
    cot_id: &str,
    cliente_id: &str,
    sucursal_id: &str,
    usuario_id: &str,
    fecha: &str,
    vigencia: i64,
    observaciones: &str,
    detalles: &[CotizacionDetalleInput],
    nombre_referencia: &str,
    telefono_referencia: &str,
    origen: &str,
) -> AppResult<(f64, f64)> {
    if detalles.is_empty() {
        return Err("Agrega al menos un producto a la cotización.".to_string());
    }

    let folio = generate_cotizacion_folio(tx, sucursal_id)?;

    tx.execute(
        "INSERT INTO cotizaciones (id, cliente_id, sucursal_id, usuario_id, fecha, vigencia_dias, fecha_vencimiento, observaciones, folio, subtotal, total, origen, nombre_referencia, telefono_referencia, sync_uuid, sincronizado, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime(?5, '+' || ?6 || ' days'), ?7, ?8, 0, 0, ?9, ?10, ?11, ?12, 0, datetime('now'), datetime('now'))",
        params![cot_id, cliente_id.trim(), sucursal_id.trim(), usuario_id.trim(), fecha.trim(), vigencia, observaciones.trim(), folio, origen, nombre_referencia.trim(), telefono_referencia.trim(), generate_uuid_like()],
    )
    .map_err(|error| map_write_error(error, "cotización"))
    .map_err(to_command_error)?;

    let mut subtotal: f64 = 0.0;
    let mut total: f64 = 0.0;

    for det in detalles {
        let producto_id = det.producto_id.trim();
        if producto_id.is_empty() {
            return Err("Todos los renglones de la cotización necesitan un producto válido.".to_string());
        }
        if !det.cantidad.is_finite() || det.cantidad <= 0.0 {
            return Err(format!("La cantidad del producto {} debe ser mayor a cero.", producto_id));
        }
        if !det.precio_unitario.is_finite() || det.precio_unitario <= 0.0 {
            return Err(format!("El precio del producto {} debe ser mayor a cero.", producto_id));
        }

        let tipo_precio_norm = det.tipo_precio.trim().to_uppercase();

        let product = tx
            .query_row(
                "
                SELECT
                    p.id,
                    TRIM(COALESCE(p.codigo_barras, '')),
                    TRIM(COALESCE(p.descripcion, '')),
                    TRIM(COALESCE(p.clave_producto, '')),
                    COALESCE(m.nombre, ''),
                    COALESCE(u.nombre, ''),
                    p.precio_costo,
                    COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta),
                    COALESCE(p.a_granel, 0),
                    COALESCE(p.ventas_negativas, 0),
                    COALESCE(NULLIF(i.precio_distribuidor, 0), p.precio_distribuidor_con_iva),
                    COALESCE(NULLIF(i.precio_mayoreo, 0), p.precio_mayoreo_con_iva),
                    COALESCE(NULLIF(i.precio_medio_mayoreo, 0), p.precio_medio_mayoreo_con_iva),
                    COALESCE(p.precio_publico_con_iva, 0),
                    COALESCE(p.precio_minimo_venta, 0),
                    COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                    COALESCE(p.marca_id, ''),
                    COALESCE(p.categoria_id, ''),
                    COALESCE(p.unidad_id, ''),
                    i.sucursal_id
                FROM productos p
                LEFT JOIN marcas m ON m.id = p.marca_id
                LEFT JOIN unidades u ON u.id = p.unidad_id
                LEFT JOIN inventario_sucursal i ON i.producto_id = p.id AND i.sucursal_id = ?2
                WHERE p.id = ?1
                  AND p.eliminado = 0
                ",
                params![producto_id, sucursal_id.trim()],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, f64>(6)?,
                        row.get::<_, f64>(7)?,
                        row.get::<_, i64>(8)?,
                        row.get::<_, i64>(9)?,
                        row.get::<_, f64>(10)?,
                        row.get::<_, f64>(11)?,
                        row.get::<_, f64>(12)?,
                        row.get::<_, f64>(13)?,
                        row.get::<_, f64>(14)?,
                        row.get::<_, f64>(15)?,
                        row.get::<_, String>(16)?,
                        row.get::<_, String>(17)?,
                        row.get::<_, String>(18)?,
                        row.get::<_, String>(19)?,
                    ))
                },
            )
            .map_err(|_| {
                format!("El producto {} no existe en la sucursal.", producto_id)
            })?;

        let (product_id, codigo, descripcion, clave_producto, marca, unidad, costo, precio_venta,
             a_granel, _ventas_negativas,
             precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
             _precio_publico, precio_minimo_venta, _factor_conversion,
             marca_id, categoria_id, _unidad_id, _inv_sucursal_id) = product;

        let is_diverse_product = clave_producto.eq_ignore_ascii_case("VENTA_DIVERSA");
        let precio_base = if is_diverse_product {
            round_money(det.precio_unitario)
        } else {
            match tipo_precio_norm.as_str() {
                "MEDIO_MAYOREO" if precio_medio_mayoreo > 0.0 => precio_medio_mayoreo,
                "MAYOREO" if precio_mayoreo > 0.0 => precio_mayoreo,
                "DISTRIBUIDOR" if precio_distribuidor > 0.0 => precio_distribuidor,
                _ => precio_venta,
            }
        };
        let precio_base = round_money(precio_base);
        if precio_base <= 0.0 {
            return Err(format!("El producto {} no tiene precio configurado para la lista {}.", descripcion, tipo_precio_norm));
        }

        let descripcion_snapshot = if is_diverse_product {
            normalize_title_trim(det.producto_descripcion.as_deref().unwrap_or(&descripcion))
        } else {
            descripcion.clone()
        };
        if is_diverse_product && descripcion_snapshot.trim().is_empty() {
            return Err("El artículo diverso requiere una descripción específica para cotizar.".to_string());
        }

        let (precio_original, descuento_unitario, promocion_id, promocion_nombre) = if is_diverse_product {
            (precio_base, 0.0, String::new(), String::new())
        } else {
            apply_cotizacion_promotion(
                tx,
                &product_id,
                &marca_id,
                &categoria_id,
                sucursal_id.trim(),
                precio_base,
                costo,
                precio_minimo_venta,
            )?
        };

        let precio_minimo = if precio_minimo_venta > 0.0 { precio_minimo_venta } else { costo * 0.9 };
        let precio_minimo = round_money(precio_minimo);
        let precio_final = round_money(det.precio_unitario);

        if !is_diverse_product && precio_final < precio_minimo - 0.005 {
            return Err(format!(
                "El precio del producto {} (${:.2}) está por debajo del mínimo permitido (${:.2}).",
                descripcion, precio_final, precio_minimo
            ));
        }

        if a_granel == 0 && (det.cantidad - det.cantidad.round()).abs() > 0.000_001 {
            return Err(format!(
                "El producto {} no se vende a granel y requiere cantidad entera.",
                descripcion
            ));
        }

        let descuento_total = round_money(descuento_unitario * det.cantidad);
        subtotal += precio_original * det.cantidad;
        total += precio_final * det.cantidad;

        tx.execute(
            "INSERT INTO cotizacion_detalles (id, cotizacion_id, producto_id, cantidad, precio_unitario, tipo_precio, producto_codigo, producto_descripcion, producto_marca, producto_unidad, precio_original, descuento_unitario, descuento_total, promocion_id, promocion_nombre, sync_uuid, sincronizado, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, 0, datetime('now'), datetime('now'))",
            params![det.id.clone().unwrap_or_else(|| generate_uuid_like()), cot_id, producto_id, det.cantidad, precio_final, tipo_precio_norm, codigo, descripcion_snapshot, marca, unidad, precio_original, descuento_unitario, descuento_total, promocion_id, promocion_nombre, generate_uuid_like()],
        )
        .map_err(|error| map_write_error(error, "detalle de cotización"))
        .map_err(to_command_error)?;
    }

    let subtotal = round_money(subtotal);
    let total = round_money(total);

    tx.execute(
        "UPDATE cotizaciones SET subtotal = ?1, total = ?2, updated_at = datetime('now') WHERE id = ?3",
        params![subtotal, total, cot_id],
    )
    .map_err(|error| map_write_error(error, "cotización"))
    .map_err(to_command_error)?;

    Ok((subtotal, total))
}

fn create_cotizacion_blocking(pool: DbPool, input: CotizacionInput, user: Usuario) -> AppResult<Cotizacion> {
    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn.transaction().map_err(AppError::from).map_err(to_command_error)?;
    let cot_id = input.id.unwrap_or_else(|| generate_uuid_like()).trim().to_string();
    let vigencia = if input.vigencia_dias > 0 { input.vigencia_dias } else { 15 };
    let sucursal_id = user.sucursal_id.trim().to_string();
    let observaciones = input.observaciones.unwrap_or_default().trim().to_string();

    insert_cotizacion_with_details(
        &tx,
        &cot_id,
        input.cliente_id.trim(),
        &sucursal_id,
        user.id.trim(),
        input.fecha.trim(),
        vigencia,
        &observaciones,
        &input.detalles,
        "",
        "",
        "MODULO",
    )?;

    tx.commit().map_err(AppError::from).map_err(to_command_error)?;

    load_cotizacion(&conn, &cot_id)
}

#[tauri::command]
async fn registrar_cotizacion_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: PosCotizacionInput,
) -> AppResult<Cotizacion> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de cotización desde venta", move || {
        registrar_cotizacion_venta_blocking(pool, user, input)
    })
    .await
}

fn registrar_cotizacion_venta_blocking(pool: DbPool, user: Usuario, input: PosCotizacionInput) -> AppResult<Cotizacion> {
    let mut conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    let tx = conn.transaction().map_err(AppError::from).map_err(to_command_error)?;
    ensure_can_read_sucursal(&user, input.sucursal_id.trim())?;

    let cot_id = input.id.unwrap_or_else(|| generate_uuid_like()).trim().to_string();
    let vigencia = if input.vigencia_dias > 0 { input.vigencia_dias } else { 15 };
    let cliente_id = resolve_cotizacion_cliente_id(&tx, input.cliente_id)?;
    let observaciones = input.observaciones.unwrap_or_default().replace(['\r', '\n'], " ").trim().to_string();
    let nombre_referencia = input.nombre_referencia.unwrap_or_default().replace(['\r', '\n'], " ").trim().to_string();
    let telefono_referencia = input.telefono_referencia.unwrap_or_default().replace(['\r', '\n'], " ").trim().to_string();

    insert_cotizacion_with_details(
        &tx,
        &cot_id,
        &cliente_id,
        input.sucursal_id.trim(),
        user.id.trim(),
        input.fecha.trim(),
        vigencia,
        &observaciones,
        &input.detalles,
        &nombre_referencia,
        &telefono_referencia,
        "POS",
    )?;

    tx.commit().map_err(AppError::from).map_err(to_command_error)?;

    load_cotizacion(&conn, &cot_id)
}

#[tauri::command]
async fn get_cotizaciones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    cliente_id: Option<String>,
    sucursal_id: Option<String>,
    page: Option<usize>,
    page_size: Option<usize>,
) -> AppResult<CotizacionesPage> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let scoped_sucursal = scoped_sucursal_for_read(&user, sucursal_id);
    let page = page.unwrap_or(0);
    let page_size = page_size.unwrap_or(25).clamp(1, 100);
    run_blocking_task("La consulta de cotizaciones", move || {
        get_cotizaciones_blocking(pool, cliente_id, scoped_sucursal, page, page_size)
    })
    .await
}

fn get_cotizaciones_blocking(pool: DbPool, cliente_id: Option<String>, sucursal_id: Option<String>, page: usize, page_size: usize) -> AppResult<CotizacionesPage> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;

    conn.execute(
        "UPDATE cotizaciones SET estado = 'VENCIDA', updated_at = datetime('now') WHERE estado IN ('BORRADOR', 'ENVIADA') AND datetime(fecha_vencimiento) < datetime('now')",
        [],
    ).map_err(|error| map_write_error(error, "cotizaciones vencidas")).map_err(to_command_error)?;

    let mut conditions = Vec::new();
    let mut params_vec: Vec<String> = Vec::new();

    if let Some(ref cid) = cliente_id.filter(|c| !c.trim().is_empty()) {
        conditions.push(format!("c.cliente_id = ?{}", conditions.len() + 1));
        params_vec.push(cid.trim().to_string());
    }
    if let Some(ref sid) = sucursal_id.filter(|s| !s.trim().is_empty()) {
        conditions.push(format!("c.sucursal_id = ?{}", conditions.len() + 1));
        params_vec.push(sid.trim().to_string());
    }

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    let select_fields = "c.id, c.cliente_id, COALESCE(cl.nombre, ''), c.sucursal_id, COALESCE(s.nombre, ''), c.usuario_id, COALESCE(u.nombre, ''), c.fecha, c.vigencia_dias, c.fecha_vencimiento, c.estado, c.observaciones, c.venta_id, COALESCE(c.folio, ''), COALESCE(c.subtotal, 0), COALESCE(c.total, 0), COALESCE(c.origen, ''), COALESCE(c.nombre_referencia, ''), COALESCE(c.telefono_referencia, '')";

    let count_sql = format!("SELECT COUNT(*) FROM cotizaciones c {}", where_clause);
    let count: i64 = {
        let mut stmt = conn.prepare(&count_sql).map_err(AppError::from).map_err(to_command_error)?;
        stmt.query_row(params_from_iter(params_vec.iter()), |row| row.get(0))
            .map_err(AppError::from)
            .map_err(to_command_error)?
    };

    let offset = page * page_size;
    let data_sql = format!(
        "SELECT {} FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id = cl.id LEFT JOIN sucursales s ON c.sucursal_id = s.id LEFT JOIN usuarios u ON c.usuario_id = u.id {} ORDER BY c.created_at DESC LIMIT {} OFFSET {}",
        select_fields, where_clause, page_size, offset
    );

    let mut stmt = conn.prepare(&data_sql).map_err(AppError::from).map_err(to_command_error)?;
    let iter = stmt.query_map(params_from_iter(params_vec.iter()), |row| {
        Ok(CotizacionRow {
            id: row.get(0)?,
            cliente_id: row.get(1)?,
            cliente_nombre: row.get(2)?,
            sucursal_id: row.get(3)?,
            sucursal_nombre: row.get(4)?,
            usuario_id: row.get(5)?,
            usuario_nombre: row.get(6)?,
            fecha: row.get(7)?,
            vigencia_dias: row.get(8)?,
            fecha_vencimiento: row.get(9)?,
            estado: row.get(10)?,
            observaciones: row.get(11)?,
            venta_id: row.get(12)?,
            folio: row.get(13)?,
            subtotal: row.get(14)?,
            total_cotizacion: row.get(15)?,
            origen: row.get(16)?,
            nombre_referencia: row.get(17)?,
            telefono_referencia: row.get(18)?,
        })
    }).map_err(AppError::from).map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(CotizacionesPage { rows, total: count })
}

#[tauri::command]
async fn get_cotizacion_detalle(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<Cotizacion> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let cot_id = id.trim().to_string();
    let user_sucursal = user.sucursal_id.clone();
    let is_super = is_superadmin(&user);
    run_blocking_task("La consulta de cotización", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let cot_sucursal: String = conn.query_row(
            "SELECT sucursal_id FROM cotizaciones WHERE id = ?1",
            [&cot_id],
            |row| row.get(0),
        ).map_err(|_| to_command_error(AppError::Validation("Cotización no encontrada".to_string())))?;
        if !is_super && cot_sucursal != user_sucursal {
            return Err(to_command_error(AppError::Auth("No puedes consultar cotizaciones de otra sucursal.".to_string())));
        }
        load_cotizacion_full_conn(&conn, &cot_id)
    })
    .await
}

fn load_cotizacion_full_conn(conn: &Connection, id: &str) -> AppResult<Cotizacion> {
    let mut cot = load_cotizacion(conn, id)?;
    let mut stmt = conn.prepare(
        "SELECT d.id, d.cotizacion_id, d.producto_id, COALESCE(p.codigo_proveedor, ''), COALESCE(NULLIF(d.producto_descripcion, ''), COALESCE(p.descripcion, '')), d.cantidad, d.precio_unitario, d.tipo_precio, COALESCE(d.producto_codigo, ''), COALESCE(NULLIF(d.producto_marca, ''), COALESCE(m2.nombre, '')), COALESCE(NULLIF(d.producto_unidad, ''), COALESCE(u2.nombre, '')), COALESCE(d.precio_original, 0), COALESCE(d.descuento_unitario, 0), COALESCE(d.descuento_total, 0), COALESCE(d.promocion_id, ''), COALESCE(d.promocion_nombre, '') FROM cotizacion_detalles d LEFT JOIN productos p ON d.producto_id = p.id LEFT JOIN marcas m2 ON NULLIF(d.producto_marca, '') = '' AND p.marca_id = m2.id LEFT JOIN unidades u2 ON NULLIF(d.producto_unidad, '') = '' AND p.unidad_id = u2.id WHERE d.cotizacion_id = ?1 ORDER BY d.id",
    ).map_err(AppError::from).map_err(to_command_error)?;
    let iter = stmt.query_map([id], |row| {
        Ok(CotizacionDetalleRow {
            id: row.get(0)?,
            cotizacion_id: row.get(1)?,
            producto_id: row.get(2)?,
            codigo_proveedor: row.get(3)?,
            producto_descripcion: row.get(4)?,
            cantidad: row.get(5)?,
            precio_unitario: row.get(6)?,
            tipo_precio: row.get(7)?,
            producto_codigo: row.get(8)?,
            producto_marca: row.get(9)?,
            producto_unidad: row.get(10)?,
            precio_original: row.get(11)?,
            descuento_unitario: row.get(12)?,
            descuento_total: row.get(13)?,
            promocion_id: row.get(14)?,
            promocion_nombre: row.get(15)?,
        })
    }).map_err(AppError::from).map_err(to_command_error)?;
    for item in iter {
        cot.detalles.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(cot)
}

fn load_cotizacion(conn: &Connection, id: &str) -> AppResult<Cotizacion> {
    conn.query_row(
        "SELECT c.id, c.cliente_id, COALESCE(cl.nombre, ''), c.sucursal_id, COALESCE(s.nombre, ''), c.usuario_id, COALESCE(u.nombre, ''), c.fecha, c.vigencia_dias, c.fecha_vencimiento, c.estado, c.observaciones, c.venta_id, COALESCE(c.folio, ''), COALESCE(c.subtotal, 0), COALESCE(c.total, 0), COALESCE(c.origen, ''), COALESCE(c.nombre_referencia, ''), COALESCE(c.telefono_referencia, '') FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id = cl.id LEFT JOIN sucursales s ON c.sucursal_id = s.id LEFT JOIN usuarios u ON c.usuario_id = u.id WHERE c.id = ?1",
        [id],
        |row| {
            Ok(Cotizacion {
                id: row.get(0)?,
                cliente_id: row.get(1)?,
                cliente_nombre: row.get(2)?,
                sucursal_id: row.get(3)?,
                sucursal_nombre: row.get(4)?,
                usuario_id: row.get(5)?,
                usuario_nombre: row.get(6)?,
                fecha: row.get(7)?,
                vigencia_dias: row.get(8)?,
                fecha_vencimiento: row.get(9)?,
                estado: row.get(10)?,
                observaciones: row.get(11)?,
                venta_id: row.get(12)?,
                folio: row.get(13)?,
                subtotal: row.get(14)?,
                total_cotizacion: row.get(15)?,
                origen: row.get(16)?,
                nombre_referencia: row.get(17)?,
                telefono_referencia: row.get(18)?,
                detalles: vec![],
            })
        },
    )
    .map_err(AppError::from)
    .map_err(to_command_error)
}

#[allow(dead_code)]
fn load_cotizacion_full(pool: DbPool, id: String) -> AppResult<Cotizacion> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
    load_cotizacion_full_conn(&conn, &id)
}

#[tauri::command]
async fn update_cotizacion_estado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    estado: String,
    observaciones: Option<String>,
) -> AppResult<()> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de cotización", move || {
        update_cotizacion_estado_blocking(pool, id, estado, observaciones, user)
    })
    .await
}

fn allowed_cotizacion_transition(from: &str, to: &str, is_admin: bool) -> bool {
    if is_admin {
        matches!((from, to),
            ("BORRADOR", "ENVIADA") |
            ("BORRADOR", "CANCELADA") |
            ("BORRADOR", "VENCIDA") |
            ("ENVIADA", "ACEPTADA") |
            ("ENVIADA", "CANCELADA") |
            ("ENVIADA", "VENCIDA") |
            ("BORRADOR", "BORRADOR")
        )
    } else {
        matches!((from, to),
            ("BORRADOR", "CANCELADA") |
            ("ENVIADA", "CANCELADA")
        )
    }
}

fn update_cotizacion_estado_blocking(pool: DbPool, id: String, estado: String, observaciones: Option<String>, user: Usuario) -> AppResult<()> {
    let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;

    let valid = matches!(estado.as_str(), "BORRADOR" | "ENVIADA" | "ACEPTADA" | "VENCIDA" | "CANCELADA");
    if !valid {
        return Err(to_command_error(AppError::Validation("Estado no válido".to_string())));
    }

    let (current_estado, cot_sucursal, venta_id_opt): (String, String, Option<String>) = conn.query_row(
        "SELECT estado, sucursal_id, venta_id FROM cotizaciones WHERE id = ?1",
        [id.trim()],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).map_err(|_| to_command_error(AppError::Validation("Cotización no encontrada".to_string())))?;

    if !is_superadmin(&user) && cot_sucursal != user.sucursal_id {
        return Err(to_command_error(AppError::Auth("No puedes modificar cotizaciones de otra sucursal.".to_string())));
    }

    if current_estado == "ACEPTADA" || current_estado == "CANCELADA" || current_estado == "VENCIDA" {
        return Err(to_command_error(AppError::Validation(format!("La cotización ya está en estado final ({}) y no puede modificarse.", current_estado))));
    }

    if estado == "ACEPTADA" && venta_id_opt.is_none() {
        return Err(to_command_error(AppError::Validation("No se puede marcar como ACEPTADA una cotización sin venta asociada. Convierte desde el POS para generar la venta.".to_string())));
    }

    let is_admin = is_admin_role(&user.role);
    if !allowed_cotizacion_transition(&current_estado, &estado, is_admin) {
        return Err(to_command_error(AppError::Validation(format!("Transición de {} a {} no permitida.", current_estado, estado))));
    }

    let now = current_timestamp_string();
    let obs = observaciones.unwrap_or_default().trim().to_string();

    if estado == "CANCELADA" {
        conn.execute(
            "UPDATE cotizaciones SET estado = ?1, motivo_cancelacion = ?2, fecha_cancelacion = ?3, usuario_cancelo = ?4, observaciones = CASE WHEN ?5 = '' THEN observaciones ELSE ?5 END, updated_at = ?3 WHERE id = ?6",
            params![estado, obs, now, user.id, obs, id.trim()],
        ).map_err(|error| map_write_error(error, "cotización")).map_err(to_command_error)?;
    } else {
        conn.execute(
            "UPDATE cotizaciones SET estado = ?1, observaciones = CASE WHEN ?2 = '' THEN observaciones ELSE ?2 END, updated_at = datetime('now') WHERE id = ?3",
            params![estado, obs, id.trim()],
        ).map_err(|error| map_write_error(error, "cotización")).map_err(to_command_error)?;
    }

    Ok(())
}

#[tauri::command]
async fn precargar_cotizacion_en_pos(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<Cotizacion> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let user_sucursal = user.sucursal_id.clone();
    let is_super = is_superadmin(&user);
    let cot_id = id.trim().to_string();
    run_blocking_task("La precarga de cotización en POS", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;

        let (estado, sucursal_id, fecha_vencimiento): (String, String, String) = conn.query_row(
            "SELECT estado, sucursal_id, fecha_vencimiento FROM cotizaciones WHERE id = ?1",
            [&cot_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).map_err(|_| to_command_error(AppError::Validation("Cotización no encontrada".to_string())))?;

        if !is_super && sucursal_id != user_sucursal {
            return Err(to_command_error(AppError::Auth("No puedes cargar cotizaciones de otra sucursal.".to_string())));
        }

        if estado != "BORRADOR" && estado != "ENVIADA" {
            return Err(to_command_error(AppError::Validation("Solo se pueden convertir cotizaciones en estado BORRADOR o ENVIADA.".to_string())));
        }

        let now = current_timestamp_string();
        if fecha_vencimiento < now {
            return Err(to_command_error(AppError::Validation("La cotización está vencida. Crea una nueva cotización actualizada.".to_string())));
        }

        load_cotizacion_full_conn(&conn, &cot_id)
    })
    .await
}

#[tauri::command]
async fn vincular_cotizacion_con_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    cotizacion_id: String,
    venta_id: String,
) -> AppResult<()> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let user_sucursal = user.sucursal_id.clone();
    let is_super = is_superadmin(&user);
    let cot_id = cotizacion_id.trim().to_string();
    let ven_id = venta_id.trim().to_string();
    run_blocking_task("La vinculación de cotización con venta", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;

        let (estado, cot_sucursal): (String, String) = conn.query_row(
            "SELECT estado, sucursal_id FROM cotizaciones WHERE id = ?1",
            [&cot_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        ).map_err(|_| to_command_error(AppError::Validation("Cotización no encontrada".to_string())))?;

        if !is_super && cot_sucursal != user_sucursal {
            return Err(to_command_error(AppError::Auth("No puedes modificar cotizaciones de otra sucursal.".to_string())));
        }

        if estado != "BORRADOR" && estado != "ENVIADA" {
            return Err(to_command_error(AppError::Validation("Solo se pueden vincular cotizaciones en estado BORRADOR o ENVIADA.".to_string())));
        }

        let existe_venta: i64 = conn.query_row(
            "SELECT COUNT(*) FROM ventas WHERE id = ?1",
            [&ven_id],
            |row| row.get(0),
        ).map_err(AppError::from).map_err(to_command_error)?;
        if existe_venta == 0 {
            return Err(to_command_error(AppError::Validation("La venta no existe.".to_string())));
        }

        conn.execute(
            "UPDATE cotizaciones SET estado = 'ACEPTADA', venta_id = ?1, updated_at = datetime('now') WHERE id = ?2",
            params![ven_id, cot_id],
        ).map_err(|error| map_write_error(error, "cotización"))
         .map_err(to_command_error)?;

        Ok(())
    })
    .await
}

#[tauri::command]
async fn get_historial_ventas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<HistorialVentasFiltro>,
) -> AppResult<Vec<HistorialVenta>> {
    let user = current_session_user(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let fi = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_inicio))
        .unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
    let ff = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_fin))
        .unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());
    let sid = scoped_sucursal_for_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let uid = scoped_usuario_for_sales_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.usuario_id)),
    );
    let estado = filtro_ref.and_then(|f| normalize_filter(&f.estado));

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de historial de ventas", move || {
        get_historial_ventas_blocking(pool, fi, ff, sid, uid, estado)
    })
    .await
}

fn get_historial_ventas_blocking(
    pool: DbPool,
    fi: String,
    ff: String,
    sid: Option<String>,
    uid: Option<String>,
    estado: Option<String>,
) -> AppResult<Vec<HistorialVenta>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
        SELECT
          v.id, v.fecha, v.total, v.metodo_pago, v.efectivo_recibido, v.cambio_entregado, v.estado,
          s.id, s.nombre, u.id, u.nombre, c.id, c.nombre
        FROM ventas v
        INNER JOIN sucursales s ON s.id = v.sucursal_id
        INNER JOIN usuarios u ON u.id = v.usuario_id
        LEFT JOIN clientes c ON c.id = v.cliente_id
        WHERE v.fecha >= ? AND v.fecha <= ?
        ",
    );
    let mut params_vec: Vec<String> = vec![fi, ff];

    if let Some(value) = sid {
        sql.push_str(" AND v.sucursal_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = uid {
        sql.push_str(" AND v.usuario_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = estado {
        sql.push_str(" AND v.estado = ?");
        params_vec.push(value.to_ascii_uppercase());
    }

    sql.push_str(" ORDER BY v.fecha DESC");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut historial = Vec::new();
    let mut rows = stmt
        .query(rusqlite::params_from_iter(params_vec.iter()))
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    while let Some(row) = rows
        .next()
        .map_err(AppError::from)
        .map_err(to_command_error)?
    {
        historial.push(HistorialVenta {
            id: row
                .get(0)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            fecha: row
                .get(1)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            total: row
                .get(2)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            metodo_pago: row
                .get(3)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            efectivo_recibido: row
                .get(4)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cambio_entregado: row
                .get(5)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            estado: row
                .get(6)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_id: row
                .get(7)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_nombre: row
                .get(8)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_id: row
                .get(9)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_nombre: row
                .get(10)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cliente_id: row
                .get(11)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cliente_nombre: row
                .get(12)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
        });
    }

    Ok(historial)
}

#[tauri::command]
async fn get_historial_ventas_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    filtro: Option<HistorialVentasFiltro>,
    page: i64,
    page_size: i64,
) -> AppResult<HistorialVentasPage> {
    let user = current_session_user(&state_sesion)?;
    let filtro_ref = filtro.as_ref();
    let fi = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_inicio))
        .unwrap_or_else(|| "0001-01-01T00:00:00.000Z".to_string());
    let ff = filtro_ref
        .and_then(|f| normalize_filter(&f.fecha_fin))
        .unwrap_or_else(|| "9999-12-31T23:59:59.999Z".to_string());
    let sid = scoped_sucursal_for_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.sucursal_id)),
    );
    let uid = scoped_usuario_for_sales_read(
        &user,
        filtro_ref.and_then(|f| normalize_filter(&f.usuario_id)),
    );
    let folio = filtro_ref.and_then(|f| normalize_filter(&f.folio));
    let estado = filtro_ref.and_then(|f| normalize_filter(&f.estado));
    let (page, page_size) = normalize_page_args(page, page_size);
    let offset = page * page_size;

    let pool = state_db.0.clone();
    run_blocking_task("La consulta paginada de historial de ventas", move || {
        get_historial_ventas_page_blocking(pool, fi, ff, sid, uid, folio, estado, page_size, offset)
    })
    .await
}

fn get_historial_ventas_page_blocking(
    pool: DbPool,
    fi: String,
    ff: String,
    sid: Option<String>,
    uid: Option<String>,
    folio: Option<String>,
    estado: Option<String>,
    page_size: i64,
    offset: i64,
) -> AppResult<HistorialVentasPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut where_sql = String::from(" WHERE v.fecha >= ? AND v.fecha <= ?");
    let mut params_vec: Vec<String> = vec![fi, ff];

    if let Some(value) = sid {
        where_sql.push_str(" AND v.sucursal_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = uid {
        where_sql.push_str(" AND v.usuario_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = folio {
        where_sql.push_str(" AND v.id LIKE ? COLLATE NOCASE");
        params_vec.push(format!("%{}%", value.trim()));
    }
    if let Some(value) = estado {
        where_sql.push_str(" AND v.estado = ?");
        params_vec.push(value.to_ascii_uppercase());
    }

    let count_sql = format!(
        "
        SELECT COUNT(*)
        FROM ventas v
        INNER JOIN sucursales s ON s.id = v.sucursal_id
        INNER JOIN usuarios u ON u.id = v.usuario_id
        LEFT JOIN clientes c ON c.id = v.cliente_id
        {where_sql}
        "
    );
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());

    let select_sql = format!(
        "
        SELECT
          v.id, v.fecha, v.total, v.metodo_pago, v.efectivo_recibido, v.cambio_entregado, v.estado,
          s.id, s.nombre, u.id, u.nombre, c.id, c.nombre
        FROM ventas v
        INNER JOIN sucursales s ON s.id = v.sucursal_id
        INNER JOIN usuarios u ON u.id = v.usuario_id
        LEFT JOIN clientes c ON c.id = v.cliente_id
        {where_sql}
        ORDER BY v.fecha DESC
        LIMIT ? OFFSET ?
        "
    );

    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut rows = stmt
        .query(params_from_iter(select_params.iter()))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut historial = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(AppError::from)
        .map_err(to_command_error)?
    {
        historial.push(HistorialVenta {
            id: row
                .get(0)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            fecha: row
                .get(1)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            total: row
                .get(2)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            metodo_pago: row
                .get(3)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            efectivo_recibido: row
                .get(4)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cambio_entregado: row
                .get(5)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            estado: row
                .get(6)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_id: row
                .get(7)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            sucursal_nombre: row
                .get(8)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_id: row
                .get(9)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            usuario_nombre: row
                .get(10)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cliente_id: row
                .get(11)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
            cliente_nombre: row
                .get(12)
                .map_err(AppError::from)
                .map_err(to_command_error)?,
        });
    }

    Ok(HistorialVentasPage {
        rows: historial,
        total,
    })
}

#[tauri::command]
async fn get_detalle_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta_id: String,
) -> AppResult<Vec<HistorialVentaDetalle>> {
    let user = current_session_user(&state_sesion)?;

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de detalle de venta", move || {
        get_detalle_venta_blocking(pool, user, venta_id)
    })
    .await
}

fn get_detalle_venta_blocking(
    pool: DbPool,
    user: Usuario,
    venta_id: String,
) -> AppResult<Vec<HistorialVentaDetalle>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (venta_sucursal_id, venta_usuario_id): (String, String) = conn
        .query_row(
            "SELECT sucursal_id, usuario_id FROM ventas WHERE id = ?1",
            [&venta_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_can_read_venta(&user, &venta_sucursal_id, &venta_usuario_id)?;

    let mut stmt = conn
        .prepare(
            "
            SELECT dv.id, dv.venta_id, dv.producto_id,
                   COALESCE(NULLIF(dv.producto_descripcion, ''), p.descripcion),
                   COALESCE(m.nombre, ''),
                   dv.cantidad, dv.precio_venta_pactado, COALESCE(dv.descuento_aplicado, 0), dv.costo_unitario_pactado,
                   COALESCE((SELECT SUM(dd.cantidad) FROM detalle_devoluciones dd
                             INNER JOIN devoluciones d ON d.id = dd.devolucion_id
                             WHERE dd.detalle_venta_id = dv.id AND d.estado = 'REGISTRADA' AND dd.eliminado = 0), 0) AS cantidad_devuelta
            FROM detalle_ventas dv
            INNER JOIN productos p ON p.id = dv.producto_id
            LEFT JOIN marcas m ON m.id = p.marca_id
            WHERE dv.venta_id = ?1
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map([venta_id], |row| {
            Ok(HistorialVentaDetalle {
                id: row.get(0)?,
                venta_id: row.get(1)?,
                producto_id: row.get(2)?,
                descripcion: row.get(3)?,
                marca: row.get(4)?,
                cantidad: row.get(5)?,
                precio_venta_pactado: row.get(6)?,
                descuento_aplicado: row.get(7)?,
                costo_unitario_pactado: row.get(8)?,
                cantidad_devuelta: row.get::<_, f64>(9)?,
            })
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut detalle = Vec::new();
    for item in iter {
        detalle.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(detalle)
}

#[tauri::command]
async fn get_empresa_config(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Option<EmpresaConfigFiscal>> {
    current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de configuración fiscal", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        get_company_config(&conn).map_err(to_command_error)
    })
    .await
}

#[tauri::command]
async fn guardar_empresa_config(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    config: EmpresaConfigFiscal,
) -> AppResult<EmpresaConfigFiscal> {
    require_superadmin(&state_sesion)?;
    let config = normalize_company_config(config).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("El guardado de la configuración fiscal", move || {
        guardar_empresa_config_blocking(pool, config)
    })
    .await
}

fn guardar_empresa_config_blocking(
    pool: DbPool,
    config: EmpresaConfigFiscal,
) -> AppResult<EmpresaConfigFiscal> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    save_company_config(&conn, &config).map_err(to_command_error)
}

#[tauri::command]
async fn get_payload_factura(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta_id: String,
) -> AppResult<FacturaPayload> {
    let venta_id = venta_id.trim().to_string();
    if venta_id.is_empty() {
        return Err("Falta el identificador de la venta a facturar.".to_string());
    }

    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La preparación de la factura", move || {
        get_payload_factura_blocking(pool, user, venta_id)
    })
    .await
}

fn get_payload_factura_blocking(
    pool: DbPool,
    user: Usuario,
    venta_id: String,
) -> AppResult<FacturaPayload> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let branch_scope = scoped_sucursal_for_read(&user, None);
    build_invoice_payload(&mut conn, &venta_id, branch_scope.as_deref()).map_err(to_command_error)
}

#[tauri::command]
async fn actualizar_estado_factura(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: ActualizarEstadoFacturaInput,
) -> AppResult<()> {
    let factura_id = input.factura_id.trim().to_string();
    let uuid = normalize_upper_trim(&input.uuid);
    if factura_id.is_empty() || uuid.is_empty() {
        return Err("La factura y el UUID oficial son obligatorios.".to_string());
    }
    validate_uuid_sat_like(&uuid).map_err(to_command_error)?;

    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de la factura", move || {
        actualizar_estado_factura_blocking(
            pool,
            user,
            factura_id,
            uuid,
            input.pdf_path,
            input.xml_path,
        )
    })
    .await
}

fn actualizar_estado_factura_blocking(
    pool: DbPool,
    user: Usuario,
    factura_id: String,
    uuid: String,
    pdf_path: Option<String>,
    xml_path: Option<String>,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let branch_scope = scoped_sucursal_for_read(&user, None);
    mark_invoice_stamped(
        &mut conn,
        branch_scope.as_deref(),
        &factura_id,
        &uuid,
        pdf_path.as_deref(),
        xml_path.as_deref(),
    )
    .map_err(to_command_error)
}

#[tauri::command]
async fn get_facturas_emitidas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<FacturaEmitida>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de facturas emitidas", move || {
        get_facturas_emitidas_blocking(pool, sucursal_id)
    })
    .await
}

fn get_facturas_emitidas_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
) -> AppResult<Vec<FacturaEmitida>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    list_invoices(&conn, sucursal_id.as_deref()).map_err(to_command_error)
}

#[tauri::command]
async fn get_facturas_emitidas_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    page: i64,
    page_size: i64,
) -> AppResult<FacturasEmitidasPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let (page, page_size) = normalize_page_args(page, page_size);

    let pool = state_db.0.clone();
    run_blocking_task("La consulta paginada de facturas emitidas", move || {
        get_facturas_emitidas_page_blocking(pool, sucursal_id, page, page_size)
    })
    .await
}

fn get_facturas_emitidas_page_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<FacturasEmitidasPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    list_invoices_page(&conn, sucursal_id.as_deref(), page, page_size).map_err(to_command_error)
}

#[tauri::command]
async fn get_facturas_por_ventas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta_ids: Vec<String>,
) -> AppResult<Vec<FacturaEmitida>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let ids: Vec<String> = venta_ids
        .into_iter()
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty())
        .take(100)
        .collect();

    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La consulta de facturas por venta", move || {
        get_facturas_por_ventas_blocking(pool, sucursal_id, ids)
    })
    .await
}

fn get_facturas_por_ventas_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    ids: Vec<String>,
) -> AppResult<Vec<FacturaEmitida>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    list_invoices_by_sales(&conn, sucursal_id.as_deref(), &ids).map_err(to_command_error)
}

#[tauri::command]
async fn get_sync_migration_status(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<SyncMigrationStatus> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La revisión del esquema de sincronización", move || {
        get_sync_migration_status_blocking(pool)
    })
    .await
}

fn get_sync_migration_status_blocking(pool: DbPool) -> AppResult<SyncMigrationStatus> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut tablas = Vec::new();
    let mut tablas_con_uuid = Vec::new();
    let mut tablas_sin_columnas_sync = Vec::new();
    let mut tablas_sin_uuid_sync = Vec::new();
    let mut tablas_sin_soft_delete = Vec::new();

    let tablas_en_upload: Vec<String> = sync_upload_plans(None, false)
        .into_iter()
        .map(|(table, _, _)| table.to_string())
        .collect();
    let tablas_en_pull: Vec<String> = PULL_TABLES.iter().map(|table| (*table).to_string()).collect();

    for table in SYNC_TABLES {
        let has_sync = table_has_column(&conn, table, "sincronizado").map_err(to_command_error)?;
        let has_updated_at = table_has_column(&conn, table, "updated_at").map_err(to_command_error)?;
        if has_sync && has_updated_at {
            tablas.push((*table).to_string());
        } else {
            tablas_sin_columnas_sync.push((*table).to_string());
        }
    }

    for table in UUID_SYNC_TABLES {
        if table_has_column(&conn, table, "sync_uuid").map_err(to_command_error)? {
            tablas_con_uuid.push((*table).to_string());
        } else {
            tablas_sin_uuid_sync.push((*table).to_string());
        }
    }

    for table in SOFT_DELETE_TABLES {
        if !table_has_column(&conn, table, "eliminado").map_err(to_command_error)? {
            tablas_sin_soft_delete.push((*table).to_string());
        }
    }

    Ok(SyncMigrationStatus {
        tablas,
        tablas_con_uuid,
        tablas_sin_columnas_sync,
        tablas_sin_uuid_sync,
        tablas_sin_soft_delete,
        tablas_en_upload,
        tablas_en_pull,
    })
}

fn normalize_resync_tables(tables: Option<Vec<String>>) -> AppResult<Vec<String>> {
    let available: HashSet<&'static str> = SYNC_TABLES.iter().copied().collect();
    let normalized = tables
        .unwrap_or_default()
        .into_iter()
        .map(|table| table.trim().to_string())
        .filter(|table| !table.is_empty())
        .collect::<Vec<_>>();

    if normalized.is_empty() {
        return Ok(SYNC_TABLES.iter().map(|table| (*table).to_string()).collect());
    }

    for table in &normalized {
        if !available.contains(table.as_str()) {
            return Err(format!("La tabla \"{table}\" no forma parte del plan oficial de sincronización."));
        }
    }

    Ok(normalized)
}

fn mark_tables_for_resync_blocking(
    pool: DbPool,
    tables: Option<Vec<String>>,
) -> AppResult<ForceResyncResult> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_sync_uuids(&conn).map_err(to_command_error)?;
    let tables = normalize_resync_tables(tables)?;

    let mut total_registros = 0usize;
    let mut por_tabla = HashMap::new();
    let mut tablas_afectadas = Vec::new();

    for table in tables {
        if !table_has_column(&conn, &table, "sincronizado").map_err(to_command_error)? {
            continue;
        }

        let sql = if table_has_column(&conn, &table, "updated_at").map_err(to_command_error)? {
            format!("UPDATE {table} SET sincronizado = 0, updated_at = datetime('now')")
        } else {
            format!("UPDATE {table} SET sincronizado = 0")
        };

        let affected = conn
            .execute(&sql, [])
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        tablas_afectadas.push(table.clone());
        if affected > 0 {
            total_registros += affected;
            por_tabla.insert(table, affected);
        }
    }

    Ok(ForceResyncResult {
        total_registros,
        por_tabla,
        tablas_afectadas,
    })
}

#[tauri::command]
async fn forzar_resincronizacion_tablas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    tablas: Option<Vec<String>>,
) -> AppResult<ForceResyncResult> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La preparación de resincronización forzada", move || {
        mark_tables_for_resync_blocking(pool, tablas)
    })
    .await
}

#[tauri::command]
async fn get_sync_status(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<SyncStatus> {
    current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de estado de sincronización", move || {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        get_sync_status_from_conn(&conn, SYNC_TABLES).map_err(to_command_error)
    })
    .await
}

#[tauri::command]
async fn get_notificaciones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    solo_no_leidas: Option<bool>,
) -> AppResult<Vec<Notificacion>> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de notificaciones", move || {
        get_notificaciones_blocking(pool, user, solo_no_leidas)
    })
    .await
}

fn get_notificaciones_blocking(
    pool: DbPool,
    user: Usuario,
    solo_no_leidas: Option<bool>,
) -> AppResult<Vec<Notificacion>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    evaluate_business_notifications(&conn).map_err(to_command_error)?;
    let branch_id = (!is_superadmin(&user)).then_some(user.sucursal_id.as_str());
    list_notifications(&conn, branch_id, solo_no_leidas.unwrap_or(false)).map_err(to_command_error)
}

#[tauri::command]
async fn marcar_notificacion_leida(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    let id = id.trim().to_string();
    if id.is_empty() {
        return Err("La notificación seleccionada no es válida.".to_string());
    }
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de la notificación", move || {
        marcar_notificacion_leida_blocking(pool, user, id)
    })
    .await
}

fn marcar_notificacion_leida_blocking(pool: DbPool, user: Usuario, id: String) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let branch_id = (!is_superadmin(&user)).then_some(user.sucursal_id.as_str());
    if !mark_notification_read(&conn, &id, branch_id).map_err(to_command_error)? {
        return Err("No se encontró una notificación accesible con ese identificador.".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn marcar_todas_notificaciones_leidas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de las notificaciones", move || {
        marcar_todas_notificaciones_leidas_blocking(pool, user)
    })
    .await
}

fn marcar_todas_notificaciones_leidas_blocking(pool: DbPool, user: Usuario) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let branch_id = (!is_superadmin(&user)).then_some(user.sucursal_id.as_str());
    mark_all_notifications_read(&conn, branch_id).map_err(to_command_error)?;
    Ok(())
}

fn mark_table_ids_synced(
    conn: &Connection,
    table: &str,
    ids: &[String],
    synced_at: &str,
) -> Result<(), AppError> {
    if ids.is_empty() {
        return Ok(());
    }

    if table == "inventario_sucursal" {
        for id in ids {
            let Some((producto_id, sucursal_id)) = id.split_once('|') else {
                continue;
            };
            conn.execute(
                "
                UPDATE inventario_sucursal
                SET sincronizado = 1,
                    updated_at = ?1
                WHERE producto_id = ?2 AND sucursal_id = ?3
                ",
                params![synced_at, producto_id, sucursal_id],
            )?;
        }
        return Ok(());
    }
    if table == "promocion_sucursales" {
        for id in ids {
            let Some((promocion_id, sucursal_id)) = id.split_once('|') else {
                continue;
            };
            conn.execute(
                "
                UPDATE promocion_sucursales
                SET sincronizado = 1,
                    updated_at = ?1
                WHERE promocion_id = ?2 AND sucursal_id = ?3
                ",
                params![synced_at, promocion_id, sucursal_id],
            )?;
        }
        return Ok(());
    }
    if matches!(
        table,
        "ordenes_compra_sugeridas" | "detalle_ordenes_compra_sugeridas" | "producto_trazabilidad"
    ) {
        for id in ids {
            let Some((row_id, sucursal_id)) = id.split_once('|') else {
                continue;
            };
            conn.execute(
                &format!(
                    "
                    UPDATE {table}
                    SET sincronizado = 1,
                        updated_at = ?1
                    WHERE id = ?2 AND sucursal_id = ?3
                    "
                ),
                params![synced_at, row_id, sucursal_id],
            )?;
        }
        return Ok(());
    }

    let key_column = match table {
        "clientes_datos_fiscales" => "cliente_id",
        "empresa_config_fiscal" => "id",
        "configuracion_general" => "sucursal_id",
        "movimientos_inventario" => "uuid",
        "catalogo_dun" => "codigo",
        _ => "id",
    };
    let placeholders = vec!["?"; ids.len()].join(", ");
    let sql = format!(
        "UPDATE {table} SET sincronizado = 1, updated_at = ? WHERE {key_column} IN ({placeholders})"
    );
    let mut params_values: Vec<Value> = vec![Value::Text(synced_at.to_string())];
    params_values.extend(ids.iter().cloned().map(Value::Text));
    conn.execute(&sql, params_from_iter(params_values.iter()))?;
    Ok(())
}

fn url_encode_component(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        let ch = byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            encoded.push(ch);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn max_synced_updated_at(conn: &Connection, table: &str) -> Result<String, AppError> {
    conn.query_row(
        &format!(
            "SELECT COALESCE(MAX(updated_at), '1970-01-01') FROM {table} WHERE sincronizado = 1"
        ),
        [],
        |row| row.get(0),
    )
    .map_err(AppError::from)
}

fn pull_conflict_columns(table: &str) -> &'static [&'static str] {
    match table {
        "inventario_sucursal" => &["producto_id", "sucursal_id"],
        "promocion_sucursales" => &["promocion_id", "sucursal_id"],
        "clientes_datos_fiscales" => &["cliente_id"],
        "movimientos_inventario" => &["uuid"],
        "configuracion_general" => &["sucursal_id"],
        "ordenes_compra_sugeridas" => &["id", "sucursal_id"],
        "detalle_ordenes_compra_sugeridas" => &["id", "sucursal_id"],
        "producto_trazabilidad" => &["id", "sucursal_id"],
        "catalogo_dun" => &["codigo"],
        _ => &["id"],
    }
}

fn get_local_sucursal_ids(conn: &Connection) -> Result<Vec<String>, AppError> {
    let mut stmt = conn.prepare("SELECT id FROM sucursales WHERE eliminado = 0 ORDER BY id")?;
    let iter = stmt.query_map([], |row| row.get::<_, String>(0))?;
    let mut ids = Vec::new();
    for item in iter {
        ids.push(item?);
    }
    Ok(ids)
}

fn push_remote_row_value(
    table: &str,
    column: &str,
    value: &JsonValue,
    columns: &mut Vec<String>,
    values: &mut Vec<Value>,
    local_columns: &[String],
) -> Result<(), AppError> {
    let Some(local_column) = map_backup_column_to_local(table, column, true) else {
        return Ok(());
    };
    if !is_safe_identifier(&local_column) || !local_columns.contains(&local_column) {
        return Ok(());
    }
    columns.push(local_column);
    values.push(json_to_sql_value(value)?);
    Ok(())
}

fn json_updated_at(value: Option<&JsonValue>) -> String {
    value
        .and_then(JsonValue::as_str)
        .unwrap_or("1970-01-01")
        .to_string()
}

fn sync_key_from_values(conflict_columns: &[&str], columns: &[String], values: &[Value]) -> String {
    conflict_columns
        .iter()
        .filter_map(|key| {
            let position = columns.iter().position(|column| column == key)?;
            let value = match &values[position] {
                Value::Null => "NULL".to_string(),
                Value::Integer(value) => value.to_string(),
                Value::Real(value) => value.to_string(),
                Value::Text(value) => value.clone(),
                Value::Blob(value) => format!("{value:?}"),
            };
            Some(format!("{key}={value}"))
        })
        .collect::<Vec<_>>()
        .join("|")
}

fn should_apply_remote_row(
    tx: &Transaction<'_>,
    table: &str,
    conflict_columns: &[&str],
    columns: &[String],
    values: &[Value],
    remote_updated_at: &str,
) -> Result<bool, AppError> {
    let mut where_parts = Vec::new();
    let mut key_values = Vec::new();
    for key in conflict_columns {
        let Some(position) = columns.iter().position(|column| column == key) else {
            return Ok(false);
        };
        where_parts.push(format!("{key} = ?"));
        key_values.push(values[position].clone());
    }

    if where_parts.is_empty() {
        return Ok(false);
    }

    let sql = format!(
        "SELECT sincronizado, updated_at FROM {table} WHERE {}",
        where_parts.join(" AND ")
    );
    let local_state = tx
        .query_row(&sql, params_from_iter(key_values.iter()), |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .optional()?;

    let Some((sincronizado, local_updated_at)) = local_state else {
        return Ok(true);
    };

    let local_is_newer: i64 = tx
        .query_row(
            "SELECT CASE WHEN datetime(?1) > datetime(?2) THEN 1 ELSE 0 END",
            params![local_updated_at, remote_updated_at],
            |row| row.get(0),
        )
        .unwrap_or(0);

    if sincronizado == 0 && local_is_newer == 1 {
        return Ok(false);
    }

    Ok(true)
}

fn apply_remote_delta_rows(
    conn: &mut Connection,
    table: &str,
    rows: Vec<JsonValue>,
) -> Result<usize, AppError> {
    if rows.is_empty() {
        return Ok(0);
    }

    let local_columns = table_columns(conn, table)?;
    let conflict_columns = pull_conflict_columns(table);
    let tx = conn.transaction()?;
    let mut applied = 0;

    for row in rows {
        let JsonValue::Object(mut object) = row else {
            return Err(AppError::Validation(format!(
                "Supabase devolvió un renglón inválido para {table}."
            )));
        };

        if local_columns.contains(&"sincronizado".to_string()) {
            object.insert("sincronizado".to_string(), JsonValue::from(true));
        }

        let mut columns = Vec::new();
        let mut values = Vec::new();
        for (column, value) in &object {
            push_remote_row_value(
                table,
                column,
                value,
                &mut columns,
                &mut values,
                &local_columns,
            )?;
        }

        if columns.is_empty()
            || conflict_columns
                .iter()
                .any(|key| !columns.iter().any(|column| column == key))
        {
            continue;
        }

        let remote_updated_at = json_updated_at(object.get("updated_at"));
        if local_columns.contains(&"sincronizado".to_string())
            && local_columns.contains(&"updated_at".to_string())
            && !should_apply_remote_row(
                &tx,
                table,
                conflict_columns,
                &columns,
                &values,
                &remote_updated_at,
            )?
        {
            let sync_key = sync_key_from_values(conflict_columns, &columns, &values);
            upsert_notification(
                &tx,
                "SINCRONIZACION",
                "WARNING",
                "Conflicto de sincronización resuelto",
                &format!(
                    "Se conservó el cambio local pendiente en {table} ({sync_key}) porque es más reciente que la versión recibida de Supabase."
                ),
                Some(table),
                Some(&sync_key),
                &format!("sync:conflict:{table}:{sync_key}:{remote_updated_at}"),
            )?;
            continue;
        }

        let placeholders = vec!["?"; columns.len()].join(", ");
        let update_columns: Vec<String> = columns
            .iter()
            .filter(|column| !conflict_columns.iter().any(|key| key == &column.as_str()))
            .map(|column| format!("{column} = excluded.{column}"))
            .collect();
        let conflict_target = conflict_columns.join(", ");
        let sql = if update_columns.is_empty() {
            format!(
                "INSERT INTO {table} ({}) VALUES ({}) ON CONFLICT({conflict_target}) DO NOTHING",
                columns.join(", "),
                placeholders
            )
        } else {
            format!(
                "INSERT INTO {table} ({}) VALUES ({}) ON CONFLICT({conflict_target}) DO UPDATE SET {}",
                columns.join(", "),
                placeholders,
                update_columns.join(", ")
            )
        };
        tx.execute(&sql, params_from_iter(values.iter()))?;

        let mut where_parts = Vec::new();
        let mut key_values = Vec::new();
        for key in conflict_columns {
            let Some(position) = columns.iter().position(|column| column == key) else {
                continue;
            };
            where_parts.push(format!("{key} = ?"));
            key_values.push(values[position].clone());
        }

        if !where_parts.is_empty() && local_columns.contains(&"sincronizado".to_string()) {
            let mut sync_values = vec![Value::Integer(1)];
            if local_columns.contains(&"updated_at".to_string()) {
                sync_values.push(Value::Text(remote_updated_at));
                sync_values.extend(key_values);
                tx.execute(
                    &format!(
                        "UPDATE {table} SET sincronizado = ?, updated_at = ? WHERE {}",
                        where_parts.join(" AND ")
                    ),
                    params_from_iter(sync_values.iter()),
                )?;
            } else {
                sync_values.extend(key_values);
                tx.execute(
                    &format!(
                        "UPDATE {table} SET sincronizado = ? WHERE {}",
                        where_parts.join(" AND ")
                    ),
                    params_from_iter(sync_values.iter()),
                )?;
            }
        }

        applied += 1;
    }

    tx.commit()?;
    Ok(applied)
}

fn build_delta_pull_endpoint(
    config: &SupabaseConfig,
    table: &str,
    since: &str,
    sucursal_ids: &[String],
    limit: usize,
) -> String {
    let mut endpoint = format!(
        "{}/rest/v1/{}?select=*&updated_at={}&order=updated_at.asc&limit={limit}",
        config.url.trim_end_matches('/'),
        table,
        url_encode_component(&format!("gt.{since}")),
    );

    if !sucursal_ids.is_empty() {
        let ids_filter = format!("in.({})", sucursal_ids.join(","));
        match table {
            "inventario_sucursal"
            | "configuracion_general"
            | "usuarios"
            | "promocion_sucursales"
            | "compras"
            | "detalle_compras"
            | "ventas"
            | "detalle_ventas"
            | "creditos_abonos"
            | "cajas_sesiones"
            | "caja_movimientos"
            | "mermas_ajustes"
            | "movimientos_inventario"
            | "facturas_emitidas"
            | "devoluciones"
            | "detalle_devoluciones"
            | "garantias"
            | "bitacora_auditoria"
            | "apartados"
            | "detalle_apartados"
            | "apartados_pagos"
            | "ordenes_compra_sugeridas"
            | "detalle_ordenes_compra_sugeridas"
            | "producto_trazabilidad" => {
                endpoint.push_str("&sucursal_id=");
                endpoint.push_str(&url_encode_component(&ids_filter));
            }
            "traspasos" => {
                endpoint.push_str("&or=");
                endpoint.push_str(&url_encode_component(&format!(
                    "(sucursal_origen_id.{ids_filter},sucursal_destino_id.{ids_filter})"
                )));
            }
            // Supabase stores only sucursal_origen_id on detalle_traspasos. Filtering here
            // would let destination branches pull the transfer header but not its detail rows.
            "detalle_traspasos" => {}
            _ => {}
        }
    }

    endpoint
}

fn build_full_pull_endpoint(
    config: &SupabaseConfig,
    table: &str,
    sucursal_ids: &[String],
    limit: usize,
    offset: usize,
) -> String {
    let mut endpoint = format!(
        "{}/rest/v1/{}?select=*&order=updated_at.asc&limit={limit}&offset={offset}",
        config.url.trim_end_matches('/'),
        table,
    );

    if !sucursal_ids.is_empty() {
        let ids_filter = format!("in.({})", sucursal_ids.join(","));
        match table {
            "inventario_sucursal"
            | "configuracion_general"
            | "usuarios"
            | "promocion_sucursales"
            | "compras"
            | "detalle_compras"
            | "ventas"
            | "detalle_ventas"
            | "creditos_abonos"
            | "cajas_sesiones"
            | "caja_movimientos"
            | "mermas_ajustes"
            | "movimientos_inventario"
            | "facturas_emitidas"
            | "devoluciones"
            | "detalle_devoluciones"
            | "garantias"
            | "bitacora_auditoria"
            | "apartados"
            | "detalle_apartados"
            | "apartados_pagos"
            | "ordenes_compra_sugeridas"
            | "detalle_ordenes_compra_sugeridas"
            | "producto_trazabilidad" => {
                endpoint.push_str("&sucursal_id=");
                endpoint.push_str(&url_encode_component(&ids_filter));
            }
            "traspasos" => {
                endpoint.push_str("&or=");
                endpoint.push_str(&url_encode_component(&format!(
                    "(sucursal_origen_id.{ids_filter},sucursal_destino_id.{ids_filter})"
                )));
            }
            "detalle_traspasos" => {}
            _ => {}
        }
    }

    endpoint
}

fn sync_parent_dependencies(table: &str) -> &'static [&'static str] {
    match table {
        "configuracion_general" => &["sucursales"],
        "usuarios" => &["sucursales"],
        "productos" => &["proveedores", "marcas", "categorias", "unidades"],
        "inventario_sucursal" => &["productos", "sucursales"],
        "promocion_sucursales" => &["promociones", "sucursales"],
        "clientes_datos_fiscales" => &["clientes"],
        "compras" => &["proveedores", "sucursales"],
        "pagos_compras" => &["compras"],
        "detalle_compras" => &["productos", "compras"],
        "ventas" => &["usuarios", "sucursales", "clientes"],
        "detalle_ventas" => &["ventas", "productos"],
        "creditos_abonos" => &["clientes", "usuarios"],
        "cajas_sesiones" => &["usuarios", "sucursales"],
        "caja_movimientos" => &["cajas_sesiones"],
        "traspasos" => &["sucursales", "usuarios"],
        "detalle_traspasos" => &["traspasos", "productos"],
        "mermas_ajustes" => &["productos", "sucursales", "usuarios"],
        "movimientos_inventario" => &["productos", "sucursales", "usuarios"],
        "facturas_emitidas" => &["ventas"],
        "promociones" => &["productos"],
        "devoluciones" => &["ventas", "usuarios"],
        "detalle_devoluciones" => &["devoluciones", "detalle_ventas", "ventas", "productos"],
        "garantias" => &["ventas", "detalle_ventas", "productos", "sucursales", "clientes", "usuarios"],
        "bitacora_auditoria" => &["usuarios", "sucursales"],
        "apartados" => &["clientes", "sucursales", "usuarios"],
        "detalle_apartados" => &["apartados", "productos", "sucursales"],
        "apartados_pagos" => &["apartados", "caja_movimientos", "sucursales", "usuarios"],
        "ordenes_compra_sugeridas" => &["sucursales", "proveedores", "usuarios"],
        "detalle_ordenes_compra_sugeridas" => &["ordenes_compra_sugeridas", "productos", "sucursales"],
        "producto_trazabilidad" => &["productos", "sucursales", "usuarios"],
        "proyectos" => &["clientes"],
        "presupuestos_obra" => &["proyectos"],
        "cotizaciones" => &["clientes", "sucursales", "usuarios", "ventas"],
        "cotizacion_detalles" => &["cotizaciones", "productos"],
        _ => &[],
    }
}

fn is_foreign_key_pull_error(error: &AppError) -> bool {
    error
        .to_string()
        .to_ascii_uppercase()
        .contains("FOREIGN KEY CONSTRAINT FAILED")
}

fn is_foreign_key_sync_error_message(message: &str) -> bool {
    let normalized = message.to_ascii_lowercase();
    normalized.contains("23503")
        || normalized.contains("foreign key")
        || normalized.contains("violates foreign key constraint")
}

fn collect_sync_dependency_chain(
    table: &str,
    visited: &mut HashSet<&'static str>,
    ordered: &mut Vec<&'static str>,
) {
    for dependency in sync_parent_dependencies(table) {
        if visited.insert(dependency) {
            collect_sync_dependency_chain(dependency, visited, ordered);
            ordered.push(dependency);
        }
    }
}

fn sync_dependency_chain(table: &str) -> Vec<&'static str> {
    let mut visited = HashSet::new();
    let mut ordered = Vec::new();
    collect_sync_dependency_chain(table, &mut visited, &mut ordered);
    ordered
}

fn sync_upload_plan_for_table(
    table: &str,
    limit: Option<usize>,
    only_pending: bool,
) -> Option<(&'static str, &'static str, String)> {
    sync_upload_plans(limit, only_pending)
        .into_iter()
        .find(|(plan_table, _, _)| *plan_table == table)
}

fn repair_remote_parent_dependencies(
    conn: &Connection,
    client: &reqwest::blocking::Client,
    config: &SupabaseConfig,
    table: &str,
) -> AppResult<usize> {
    let dependencies = sync_dependency_chain(table);
    if dependencies.is_empty() {
        return Ok(0);
    }

    let mut repaired = 0usize;
    for dependency in dependencies {
        let Some((plan_table, conflict_target, sql)) =
            sync_upload_plan_for_table(dependency, None, false)
        else {
            continue;
        };
        repaired += upload_rows_batch_table(
            conn,
            client,
            config,
            plan_table,
            conflict_target,
            &sql,
            AUTO_SYNC_BATCH_SIZE,
            true,
        )?;
    }

    Ok(repaired)
}

fn build_blocking_http_client(timeout: Duration) -> AppResult<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .connect_timeout(Duration::from_secs(SYNC_HTTP_CONNECT_TIMEOUT_SECS))
        .pool_idle_timeout(Duration::from_secs(SYNC_HTTP_IDLE_POOL_TIMEOUT_SECS))
        .build()
        .map_err(|error| format!("No se pudo preparar la conexión HTTP: {error}"))
}

fn retry_delay(attempt: usize) -> Duration {
    Duration::from_millis(SYNC_RETRY_BASE_DELAY_MS * attempt.max(1) as u64)
}

fn is_retryable_transport_error(error: &reqwest::Error) -> bool {
    if error.is_timeout() || error.is_connect() || error.is_request() || error.is_body() {
        return true;
    }
    let message = error.to_string().to_ascii_lowercase();
    message.contains("connection")
        || message.contains("broken pipe")
        || message.contains("tls")
        || message.contains("channel closed")
        || message.contains("dns")
}

fn is_retryable_pull_status(status: reqwest::StatusCode, body: &str) -> bool {
    let normalized_body = body.to_ascii_lowercase();
    status.is_server_error()
        || matches!(
            status,
            reqwest::StatusCode::REQUEST_TIMEOUT
                | reqwest::StatusCode::TOO_MANY_REQUESTS
                | reqwest::StatusCode::BAD_GATEWAY
                | reqwest::StatusCode::SERVICE_UNAVAILABLE
                | reqwest::StatusCode::GATEWAY_TIMEOUT
        )
        || normalized_body.contains("timeout")
        || normalized_body.contains("temporarily unavailable")
}

fn is_sqlite_busy_message(message: &str) -> bool {
    let normalized = message.to_ascii_lowercase();
    normalized.contains("database is locked")
        || normalized.contains("database table is locked")
        || normalized.contains("database schema is locked")
        || normalized.contains("sqlstate[5]")
        || normalized.contains("busy")
}

fn with_sqlite_busy_retry<T, F>(context: &str, mut operation: F) -> AppResult<T>
where
    F: FnMut() -> AppResult<T>,
{
    let attempts = SYNC_SQLITE_BUSY_RETRY_ATTEMPTS.max(1);
    for attempt in 1..=attempts {
        match operation() {
            Ok(value) => return Ok(value),
            Err(error) if attempt < attempts && is_sqlite_busy_message(&error) => {
                eprintln!(
                    "[sync-worker] {context} encontró SQLite ocupado; reintentando ({attempt}/{attempts})..."
                );
                std::thread::sleep(retry_delay(attempt));
            }
            Err(error) => return Err(error),
        }
    }

    Err(format!(
        "{context} no se pudo completar porque SQLite siguió ocupado tras varios reintentos."
    ))
}

fn apply_remote_delta_rows_with_dependencies(
    conn: &mut Connection,
    client: &reqwest::blocking::Client,
    config: &SupabaseConfig,
    table: &str,
    rows: Vec<JsonValue>,
    sucursal_ids: &[String],
) -> AppResult<usize> {
    match apply_remote_delta_rows(conn, table, rows.clone()) {
        Ok(applied) => Ok(applied),
        Err(error) if is_foreign_key_pull_error(&error) => {
            let dependencies = sync_dependency_chain(table);
            if dependencies.is_empty() {
                return Err(to_command_error(error));
            }

            for dependency in dependencies {
                let parent_rows =
                    download_full_table_rows(client, config, dependency, sucursal_ids)?;
                apply_remote_delta_rows_with_dependencies(
                    conn,
                    client,
                    config,
                    dependency,
                    parent_rows,
                    sucursal_ids,
                )?;
            }

            apply_remote_delta_rows(conn, table, rows).map_err(to_command_error)
        }
        Err(error) => Err(to_command_error(error)),
    }
}

fn pull_delta_table(
    pool: &DbPool,
    client: &reqwest::blocking::Client,
    config: &SupabaseConfig,
    table: &str,
    sucursal_ids: &[String],
) -> AppResult<usize> {
    let since = {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        max_synced_updated_at(&conn, table).map_err(to_command_error)?
    };
    let endpoint =
        build_delta_pull_endpoint(config, table, &since, sucursal_ids, AUTO_SYNC_BATCH_SIZE);
    let attempts = SYNC_NETWORK_RETRY_ATTEMPTS.max(1);
    let mut last_error = None;

    for attempt in 1..=attempts {
        match supabase_request_builder(client, &endpoint, &config.anon_key).send() {
            Ok(response) => {
                if !response.status().is_success() {
                    let status = response.status();
                    let body = response.text().unwrap_or_default();
                    if attempt < attempts && is_retryable_pull_status(status, &body) {
                        eprintln!(
                            "[sync-worker] bajada incremental de {table} devolvió {status}; reintentando ({attempt}/{attempts})..."
                        );
                        std::thread::sleep(retry_delay(attempt));
                        continue;
                    }
                    return Err(format!(
                        "Supabase rechazó la descarga incremental de {table}. Código HTTP: {status}. {body}"
                    ));
                }

                let rows: Vec<JsonValue> = response.json().map_err(|error| {
                    format!("La respuesta incremental de {table} no es JSON válido: {error}")
                })?;

                return with_sqlite_busy_retry(
                    &format!("La bajada incremental de {table}"),
                    || {
                        let mut conn = pool
                            .get()
                            .map_err(AppError::from)
                            .map_err(to_command_error)?;
                        apply_remote_delta_rows_with_dependencies(
                            &mut conn,
                            client,
                            config,
                            table,
                            rows.clone(),
                            sucursal_ids,
                        )
                    },
                );
            }
            Err(error) => {
                if attempt < attempts && is_retryable_transport_error(&error) {
                    eprintln!(
                        "[sync-worker] bajada incremental de {table} falló por red/transporte; reintentando ({attempt}/{attempts}): {error}"
                    );
                    std::thread::sleep(retry_delay(attempt));
                    continue;
                }
                last_error = Some(error.to_string());
                break;
            }
        }
    }

    Err(format!(
        "No se pudo descargar cambios de {table}: {}",
        last_error.unwrap_or_else(|| "error de transporte desconocido".to_string())
    ))
}

fn download_full_table_rows(
    client: &reqwest::blocking::Client,
    config: &SupabaseConfig,
    table: &str,
    sucursal_ids: &[String],
) -> AppResult<Vec<JsonValue>> {
    const PAGE_SIZE: usize = 1000;
    let mut offset = 0;
    let mut all_rows = Vec::new();
    let attempts = SYNC_NETWORK_RETRY_ATTEMPTS.max(1);

    loop {
        let endpoint = build_full_pull_endpoint(config, table, sucursal_ids, PAGE_SIZE, offset);
        let rows: Vec<JsonValue> = {
            let mut last_error = None;
            let mut fetched = None;
            for attempt in 1..=attempts {
                match supabase_request_builder(client, &endpoint, &config.anon_key).send() {
                    Ok(response) => {
                        if !response.status().is_success() {
                            let status = response.status();
                            let body = response.text().unwrap_or_default();
                            if attempt < attempts && is_retryable_pull_status(status, &body) {
                                eprintln!(
                                    "[sync-worker] descarga completa de {table} devolvió {status}; reintentando ({attempt}/{attempts})..."
                                );
                                std::thread::sleep(retry_delay(attempt));
                                continue;
                            }
                            return Err(format!(
                                "Supabase rechazó la descarga de {table}. Código HTTP: {status}. {body}"
                            ));
                        }
                        fetched = Some(response.json().map_err(|error| {
                            format!(
                                "La respuesta de Supabase para {table} no es JSON válido: {error}"
                            )
                        })?);
                        break;
                    }
                    Err(error) => {
                        if attempt < attempts && is_retryable_transport_error(&error) {
                            eprintln!(
                                "[sync-worker] descarga completa de {table} falló por red/transporte; reintentando ({attempt}/{attempts}): {error}"
                            );
                            std::thread::sleep(retry_delay(attempt));
                            continue;
                        }
                        last_error = Some(error.to_string());
                        break;
                    }
                }
            }
            fetched.ok_or_else(|| {
                format!(
                    "No se pudo descargar la tabla {table}: {}",
                    last_error.unwrap_or_else(|| "error de transporte desconocido".to_string())
                )
            })?
        };
        let row_count = rows.len();
        all_rows.extend(rows);

        if row_count < PAGE_SIZE {
            break;
        }
        offset += PAGE_SIZE;
    }

    Ok(all_rows)
}

fn remote_row_local_id(table: &str, row: &JsonValue) -> Option<String> {
    let object = row.as_object()?;
    match table {
        "inventario_sucursal" => Some(format!(
            "{}|{}",
            object.get("producto_id")?.as_str()?,
            object.get("sucursal_id")?.as_str()?
        )),
        "promocion_sucursales" => Some(format!(
            "{}|{}",
            object.get("promocion_id")?.as_str()?,
            object.get("sucursal_id")?.as_str()?
        )),
        "ordenes_compra_sugeridas"
        | "detalle_ordenes_compra_sugeridas"
        | "producto_trazabilidad" => Some(format!(
            "{}|{}",
            object.get("id")?.as_str()?,
            object.get("sucursal_id")?.as_str()?
        )),
        "clientes_datos_fiscales" => object.get("cliente_id")?.as_str().map(str::to_string),
        "configuracion_general" => object.get("sucursal_id")?.as_str().map(str::to_string),
        "empresa_config_fiscal" => object.get("id").map(|value| {
            value
                .as_i64()
                .map(|number| number.to_string())
                .or_else(|| value.as_str().map(str::to_string))
                .unwrap_or_default()
        }),
        "movimientos_inventario" => object.get("uuid")?.as_str().map(str::to_string),
        "catalogo_dun" => object.get("codigo")?.as_str().map(str::to_string),
        _ => object.get("id")?.as_str().map(str::to_string),
    }
}

fn remote_row_updated_at(row: &JsonValue) -> Option<String> {
    row.as_object()?
        .get("updated_at")?
        .as_str()
        .map(str::to_string)
}

fn mark_uploaded_rows_synced(
    conn: &Connection,
    table: &str,
    ids: &[String],
    remote_rows: &[JsonValue],
) -> Result<(), AppError> {
    let fallback_synced_at = current_sqlite_timestamp(conn)?;
    let remote_timestamps: HashMap<String, String> = remote_rows
        .iter()
        .filter_map(|row| {
            Some((
                remote_row_local_id(table, row)?,
                remote_row_updated_at(row)?,
            ))
        })
        .collect();

    for id in ids {
        let synced_at = remote_timestamps
            .get(id)
            .map(String::as_str)
            .unwrap_or(&fallback_synced_at);
        mark_table_ids_synced(conn, table, std::slice::from_ref(id), synced_at)?;
    }
    Ok(())
}

fn sync_upload_plans(
    limit: Option<usize>,
    only_pending: bool,
) -> Vec<(&'static str, &'static str, String)> {
    let limit_clause = limit
        .map(|value| format!("LIMIT {value}"))
        .unwrap_or_default();
    let pending = if only_pending {
        "WHERE sincronizado = 0"
    } else {
        ""
    };
    let inventario_pending = if only_pending {
        "
        WHERE i.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = i.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let configuracion_general_pending = if only_pending {
        "
        WHERE cg.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM sucursales s
              WHERE s.id = cg.sucursal_id
                AND s.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let productos_pending = if only_pending {
        "
        WHERE p.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM proveedores pr
              WHERE pr.id = p.proveedor_id
                AND pr.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM marcas m
              WHERE m.id = p.marca_id
                AND m.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM categorias c
              WHERE c.id = p.categoria_id
                AND c.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM unidades u
              WHERE u.id = p.unidad_id
                AND u.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let dc_pending = if only_pending {
        "
        WHERE dc.sincronizado = 0
          AND c.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = dc.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let pc_pending = if only_pending {
        "
        WHERE pc.sincronizado = 0
          AND c.sincronizado = 1
        "
    } else {
        ""
    };
    let dv_pending = if only_pending {
        "
        WHERE dv.sincronizado = 0
          AND v.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = dv.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let ca_pending = if only_pending {
        "
        WHERE ca.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM clientes c
              WHERE c.id = ca.cliente_id
                AND c.sincronizado = 1
          )
          AND u.sincronizado = 1
        "
    } else {
        ""
    };
    let cm_pending = if only_pending {
        "
        WHERE cm.sincronizado = 0
          AND cs.sincronizado = 1
        "
    } else {
        ""
    };
    let dt_pending = if only_pending {
        "
        WHERE dt.sincronizado = 0
          AND t.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = dt.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let mermas_pending = if only_pending {
        "
        WHERE m.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = m.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let movimientos_inventario_pending = if only_pending {
        "
        WHERE mi.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = mi.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let fe_pending = if only_pending {
        "
        WHERE fe.sincronizado = 0
          AND v.sincronizado = 1
        "
    } else {
        ""
    };
    let usuarios_pending = if only_pending {
        "
        WHERE u.sincronizado = 0
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = u.sucursal_id AND s.sincronizado = 1)
        "
    } else { "" };
    let clientes_datos_fiscales_pending = if only_pending {
        "
        WHERE cdf.sincronizado = 0
          AND EXISTS (SELECT 1 FROM clientes c WHERE c.id = cdf.cliente_id AND c.sincronizado = 1)
        "
    } else { "" };
    let compras_pending_guard = if only_pending {
        "
        WHERE c2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM proveedores p WHERE p.id = c2.proveedor_id AND p.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = c2.sucursal_id AND s.sincronizado = 1)
          AND (c2.proyecto_id IS NULL OR c2.proyecto_id = ''
               OR EXISTS (SELECT 1 FROM proyectos p WHERE p.id = c2.proyecto_id AND p.sincronizado = 1))
        "
    } else { "" };
    let ventas_pending_guard = if only_pending {
        "
        WHERE v2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = v2.usuario_id AND u.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = v2.sucursal_id AND s.sincronizado = 1)
        "
    } else { "" };
    let cajas_sesiones_pending_guard = if only_pending {
        "
        WHERE cs2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = cs2.usuario_id AND u.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = cs2.sucursal_id AND s.sincronizado = 1)
        "
    } else { "" };
    let traspasos_pending_guard = if only_pending {
        "
        WHERE t2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = t2.sucursal_origen_id AND s.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM sucursales s2 WHERE s2.id = t2.sucursal_destino_id AND s2.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = t2.usuario_id AND u.sincronizado = 1)
        "
    } else { "" };
    let apartados_pending_guard = if only_pending {
        "
        WHERE a2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM sucursales s WHERE s.id = a2.sucursal_id AND s.sincronizado = 1)
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = a2.usuario_id AND u.sincronizado = 1)
        "
    } else { "" };
    let bitacora_auditoria_pending_guard = if only_pending {
        "
        WHERE ba.sincronizado = 0
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = ba.usuario_id AND u.sincronizado = 1)
        "
    } else { "" };
    let proyectos_pending_guard = if only_pending {
        "
        WHERE p2.sincronizado = 0
          AND EXISTS (SELECT 1 FROM clientes c WHERE c.id = p2.cliente_id AND c.sincronizado = 1)
        "
    } else { "" };
    let presupuestos_obra_pending_guard = if only_pending {
        "
        WHERE po.sincronizado = 0
          AND EXISTS (SELECT 1 FROM proyectos p WHERE p.id = po.proyecto_id AND p.sincronizado = 1)
        "
    } else { "" };
    let devoluciones_pending = if only_pending {
        "
        WHERE d.sincronizado = 0
          AND v.sincronizado = 1
        "
    } else {
        ""
    };
    let detalle_devoluciones_pending = if only_pending {
        "
        WHERE dd.sincronizado = 0
          AND d.sincronizado = 1
          AND v.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = dd.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let garantias_pending = if only_pending {
        "
        WHERE g.sincronizado = 0
          AND v.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = g.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let detalle_apartados_pending = if only_pending {
        "
        WHERE da.sincronizado = 0
          AND a.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = da.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let apartados_pagos_pending = if only_pending {
        "
        WHERE ap.sincronizado = 0
          AND a.sincronizado = 1
        "
    } else {
        ""
    };
    let ordenes_compra_sugeridas_pending = if only_pending {
        "
        WHERE o.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM sucursales s
              WHERE s.id = o.sucursal_id
                AND s.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM proveedores pr
              WHERE pr.id = o.proveedor_id
                AND pr.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM usuarios u
              WHERE u.id = o.usuario_id
                AND u.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let detalle_ordenes_compra_sugeridas_pending = if only_pending {
        "
        WHERE doo.sincronizado = 0
          AND o.sincronizado = 1
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = doo.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let producto_trazabilidad_pending = if only_pending {
        "
        WHERE pt.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = pt.producto_id
                AND p.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM sucursales s
              WHERE s.id = pt.sucursal_id
                AND s.sincronizado = 1
          )
          AND (
              pt.usuario_id IS NULL
              OR TRIM(pt.usuario_id) = ''
              OR EXISTS (
                  SELECT 1 FROM usuarios u
                  WHERE u.id = pt.usuario_id
                    AND u.sincronizado = 1
              )
          )
        "
    } else {
        ""
    };
    let promociones_pending = if only_pending {
        "
        WHERE pr.sincronizado = 0
          AND (
            pr.producto_id IS NULL
            OR TRIM(pr.producto_id) = ''
            OR EXISTS (
                SELECT 1
                FROM productos p
                WHERE p.id = pr.producto_id
                  AND p.sincronizado = 1
            )
          )
        "
    } else {
        ""
    };
    let promocion_sucursales_pending = if only_pending {
        "
        WHERE ps.sincronizado = 0
          AND EXISTS (
              SELECT 1
              FROM promociones pr
              WHERE pr.id = ps.promocion_id
                AND pr.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let cotizaciones_pending = if only_pending {
        "
        WHERE c.sincronizado = 0
          AND EXISTS (
              SELECT 1 FROM sucursales s
              WHERE s.id = c.sucursal_id
                AND s.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM clientes cl
              WHERE cl.id = c.cliente_id
                AND cl.sincronizado = 1
          )
          AND EXISTS (
              SELECT 1 FROM usuarios u
              WHERE u.id = c.usuario_id
                AND u.sincronizado = 1
          )
        "
    } else {
        ""
    };
    let cotizacion_detalles_pending = if only_pending {
        "
        WHERE cd.sincronizado = 0
          AND c.sincronizado = 1
          AND cd.sucursal_id != ''
          AND EXISTS (
              SELECT 1 FROM productos p
              WHERE p.id = cd.producto_id
                AND p.sincronizado = 1
          )
        "
    } else {
        ""
    };
    vec![
        (
            "sucursales",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, direccion, telefono, codigo_postal,
                       eliminado, 1 AS sincronizado, updated_at
                FROM sucursales
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "empresa_config_fiscal",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, rfc, razon_social, regimen_fiscal, registro_patronal,
                       actualizado_at, 1 AS sincronizado, updated_at
                FROM empresa_config_fiscal
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "configuracion_general",
            "sucursal_id",
            format!(
                "
                SELECT sucursal_id AS __local_id, cg.sucursal_id,
                       mayoreo_global,
                       COALESCE(articulo_diverso_tope_linea, 0) AS articulo_diverso_tope_linea,
                       COALESCE(articulo_diverso_tope_venta, 0) AS articulo_diverso_tope_venta,
                       COALESCE(promociones_acumulables, 0) AS promociones_acumulables,
                       COALESCE(smtp_host, '') AS smtp_host,
                       COALESCE(smtp_port, '587') AS smtp_port,
                       COALESCE(smtp_usuario, '') AS smtp_usuario,
                       COALESCE(smtp_password, '') AS smtp_password,
                       COALESCE(email_origen, '') AS email_origen,
                       COALESCE(email_nombre_remitente, '') AS email_nombre_remitente,
                       1 AS sincronizado, updated_at
                FROM configuracion_general cg
                {configuracion_general_pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "proveedores",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, contacto_nombre, telefono, email, direccion,
                       eliminado, 1 AS sincronizado, updated_at
                FROM proveedores
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "marcas",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, eliminado, 1 AS sincronizado, updated_at
                FROM marcas
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "categorias",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, eliminado, 1 AS sincronizado, updated_at
                FROM categorias
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "unidades",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, clave_sat, eliminado, 1 AS sincronizado, updated_at
                FROM unidades
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "usuarios",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, email, nombre, role, sucursal_id, password_hash,
                       COALESCE(activo, 1) AS activo, COALESCE(email_verificado, 0) AS email_verificado,
                       eliminado, 1 AS sincronizado, updated_at
                FROM usuarios u
                {usuarios_pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "productos",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, codigo_barras, codigo_proveedor, p.proveedor_id,
                       clave_producto, descripcion,
                       precio_costo, costo_promedio, precio_venta, sat_clave_prod_serv,
                        sat_clave_unidad, mayoreo_apartir,
                        a_granel, no_en_catalogo, ventas_negativas, requiere_trazabilidad, caducidad, descripcion_catalogo,
                        unidad_compra, unidad_venta, factor_conversion,
                        COALESCE(CAST(NULLIF(TRIM(margen_mercado), '') AS REAL), 0) AS margen_mercado, caja_inner, caja_master, precio_base, precio_minimo_venta, es_alta_rotacion,
                       precio_distribuidor_con_iva, precio_mayoreo_con_iva, precio_publico_con_iva, precio_medio_mayoreo_con_iva,
                       precio_distribuidor_sin_iva, precio_mayoreo_sin_iva, precio_publico_sin_iva, precio_medio_mayoreo_sin_iva,
                       familia_codigo, familia_descripcion, peso_kg, volumen_cm3,
                       marca_id, categoria_id, unidad_id,
                       eliminado, 1 AS sincronizado, updated_at
                FROM productos p
                {productos_pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "inventario_sucursal",
            "producto_id,sucursal_id",
            format!(
                "
                SELECT producto_id || '|' || sucursal_id AS __local_id, producto_id, sucursal_id,
                       stock, stock_minimo, costo_promedio, precio_venta,
                       precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                       tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
                       eliminado, 1 AS sincronizado, updated_at
                FROM inventario_sucursal i
                {inventario_pending}
                ORDER BY i.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "promociones",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, tipo_descuento, valor, fecha_inicio, fecha_fin,
                       activo, producto_id, categoria_id, marca, eliminado, 1 AS sincronizado, updated_at
                FROM promociones pr
                {promociones_pending}
                ORDER BY pr.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "promocion_sucursales",
            "promocion_id,sucursal_id",
            format!(
                "
                SELECT promocion_id || '|' || sucursal_id AS __local_id, promocion_id, sucursal_id,
                       eliminado, 1 AS sincronizado, updated_at
                FROM promocion_sucursales ps
                {promocion_sucursales_pending}
                ORDER BY ps.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "clientes",
            "id",
            format!(
                "
                SELECT id AS __local_id, id, nombre, nombres, apellido_paterno, apellido_materno,
                       telefono, direccion, limite_credito, saldo_deudor, tipo_cliente, dias_credito,
                       eliminado, 1 AS sincronizado, updated_at
                FROM clientes
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "clientes_datos_fiscales",
            "cliente_id",
            format!(
                "
                SELECT cliente_id AS __local_id, cliente_id, rfc, razon_social, regimen_fiscal,
                       codigo_postal, 1 AS sincronizado, updated_at
                FROM clientes_datos_fiscales cdf
                {clientes_datos_fiscales_pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "compras",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, proveedor_id, sucursal_id,
                       CASE WHEN fecha GLOB '[0-9]*' THEN datetime(CAST(fecha AS INTEGER), 'unixepoch') ELSE fecha END AS fecha,
                       total, condicion_pago,
                       CASE WHEN fecha_vencimiento GLOB '[0-9]*' THEN datetime(CAST(fecha_vencimiento AS INTEGER), 'unixepoch') ELSE fecha_vencimiento END AS fecha_vencimiento,
                       estado_pago, proyecto_id,
                       1 AS sincronizado, updated_at
                FROM compras c2
                {compras_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_compras",
            "uuid",
            format!(
                "
                SELECT dc.id AS __local_id, dc.sync_uuid AS uuid, dc.id, dc.compra_id, c.sync_uuid AS compra_uuid,
                       c.sucursal_id, dc.producto_id, dc.cantidad, dc.precio_costo_pactado,
                       dc.costo_promedio_resultante,
                       1 AS sincronizado, dc.updated_at
                FROM detalle_compras dc
                INNER JOIN compras c ON c.id = dc.compra_id
                {dc_pending}
                ORDER BY dc.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "pagos_compras",
            "uuid",
            format!(
                "
                SELECT pc.id AS __local_id, pc.sync_uuid AS uuid, pc.id, pc.compra_id,
                       c.sync_uuid AS compra_uuid, c.sucursal_id,
                       pc.monto,
                       CASE WHEN pc.fecha GLOB '[0-9]*' THEN datetime(CAST(pc.fecha AS INTEGER), 'unixepoch') ELSE pc.fecha END AS fecha,
                       pc.metodo_pago, pc.afecta_caja,
                       1 AS sincronizado, pc.updated_at
                FROM pagos_compras pc
                INNER JOIN compras c ON c.id = pc.compra_id
                {pc_pending}
                ORDER BY pc.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "ordenes_compra_sugeridas",
            "id,sucursal_id",
            format!(
                "
                SELECT o.id || '|' || o.sucursal_id AS __local_id, o.sync_uuid AS uuid, o.id, o.sucursal_id, o.proveedor_id,
                       o.usuario_id, o.fecha, o.estado, o.observaciones, o.total_estimado,
                       o.eliminado, 1 AS sincronizado, o.updated_at
                FROM ordenes_compra_sugeridas o
                {ordenes_compra_sugeridas_pending}
                ORDER BY o.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_ordenes_compra_sugeridas",
            "id,sucursal_id",
            format!(
                "
                SELECT doo.id || '|' || doo.sucursal_id AS __local_id, doo.sync_uuid AS uuid, doo.id, doo.orden_id, doo.producto_id,
                       doo.sucursal_id, doo.cantidad_sugerida, doo.cantidad_confirmada,
                       doo.precio_costo_sugerido, doo.costo_promedio_sugerido, doo.ventas_30_dias,
                       doo.eliminado, 1 AS sincronizado, doo.updated_at
                FROM detalle_ordenes_compra_sugeridas doo
                INNER JOIN ordenes_compra_sugeridas o
                  ON o.id = doo.orden_id
                 AND o.sucursal_id = doo.sucursal_id
                {detalle_ordenes_compra_sugeridas_pending}
                ORDER BY doo.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "producto_trazabilidad",
            "id,sucursal_id",
            format!(
                "
                SELECT pt.id || '|' || pt.sucursal_id AS __local_id, pt.sync_uuid AS uuid, pt.id, pt.producto_id, pt.sucursal_id,
                       pt.tipo, pt.identificador, pt.cantidad, pt.estado, pt.referencia_tipo,
                       pt.referencia_id, pt.usuario_id, pt.fecha, pt.observaciones,
                       pt.eliminado, 1 AS sincronizado, pt.updated_at
                FROM producto_trazabilidad pt
                {producto_trazabilidad_pending}
                ORDER BY pt.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "ventas",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, usuario_id, sucursal_id, fecha, total,
                       metodo_pago, efectivo_recibido, cambio_entregado, cliente_id,
                       cliente_rapido_nombre, cliente_rapido_telefono, cliente_rapido_domicilio,
                       requiere_factura, fecha_vencimiento, proyecto_id,
                       usuario_autorizo_diverso_id, motivo_autorizacion_diverso,
                       usuario_autorizo_cancelacion_id, motivo_cancelacion, fecha_cancelacion,
                       estado, 1 AS sincronizado, updated_at
                FROM ventas v2
                {ventas_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_ventas",
            "uuid",
            format!(
                "
                SELECT dv.id AS __local_id, dv.sync_uuid AS uuid, dv.id, dv.venta_id, v.sync_uuid AS venta_uuid, v.sucursal_id,
                       dv.producto_id, dv.cantidad, dv.precio_venta_pactado,
                       dv.costo_unitario_pactado, dv.tipo_precio_vendido, dv.precio_original,
                       dv.descuento_aplicado, dv.producto_descripcion, 1 AS sincronizado, dv.updated_at
                FROM detalle_ventas dv
                INNER JOIN ventas v ON v.id = dv.venta_id
                {dv_pending}
                ORDER BY dv.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "creditos_abonos",
            "uuid",
            format!(
                "
                SELECT ca.id AS __local_id, ca.sync_uuid AS uuid, ca.id, ca.cliente_id, ca.monto,
                       ca.fecha, ca.usuario_id, u.sucursal_id, 1 AS sincronizado, ca.updated_at
                FROM creditos_abonos ca
                INNER JOIN usuarios u ON u.id = ca.usuario_id
                {ca_pending}
                ORDER BY ca.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "cajas_sesiones",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, usuario_id, sucursal_id,
                       fecha_apertura, monto_inicial, fecha_cierre, monto_final_real,
                       monto_esperado, estado, 1 AS sincronizado, updated_at
                FROM cajas_sesiones cs2
                {cajas_sesiones_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "caja_movimientos",
            "uuid",
            format!(
                "
                SELECT cm.id AS __local_id, cm.sync_uuid AS uuid, cm.id, cm.sesion_id, cs.sync_uuid AS sesion_uuid, cs.sucursal_id,
                       cm.tipo, cm.monto, cm.motivo, COALESCE(cm.afecta_efectivo, 1) AS afecta_efectivo,
                       1 AS sincronizado, cm.updated_at
                FROM caja_movimientos cm
                INNER JOIN cajas_sesiones cs ON cs.id = cm.sesion_id
                {cm_pending}
                ORDER BY cm.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "traspasos",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, sucursal_origen_id,
                       sucursal_destino_id, usuario_id, fecha, estado, usuario_recibio_id,
                       fecha_recepcion, observaciones_recepcion, 1 AS sincronizado, updated_at
                FROM traspasos t2
                {traspasos_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_traspasos",
            "uuid",
            format!(
                "
                SELECT dt.id AS __local_id, dt.sync_uuid AS uuid, dt.id, dt.traspaso_id, t.sync_uuid AS traspaso_uuid,
                       t.sucursal_origen_id, dt.producto_id, dt.cantidad, 1 AS sincronizado,
                       dt.updated_at
                FROM detalle_traspasos dt
                INNER JOIN traspasos t ON t.id = dt.traspaso_id
                {dt_pending}
                ORDER BY dt.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "mermas_ajustes",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, producto_id, sucursal_id,
                       usuario_id, cantidad, tipo_movimiento, motivo, fecha, 1 AS sincronizado,
                       updated_at
                FROM mermas_ajustes m
                {mermas_pending}
                ORDER BY m.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "facturas_emitidas",
            "uuid",
            format!(
                "
                SELECT fe.id AS __local_id, fe.sync_uuid AS uuid, fe.id, fe.venta_id, v.sync_uuid AS venta_uuid, v.sucursal_id,
                       fe.uuid AS uuid_sat, fe.rfc_receptor, fe.monto_total, fe.estado, fe.fecha_emision,
                       fe.pdf_path, fe.xml_path, 1 AS sincronizado, fe.updated_at
                FROM facturas_emitidas fe
                INNER JOIN ventas v ON v.id = fe.venta_id
                {fe_pending}
                ORDER BY fe.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "movimientos_inventario",
            "uuid",
            format!(
                "
                SELECT uuid AS __local_id, uuid, producto_id, sucursal_id, tipo, referencia_tipo,
                       referencia_id, cantidad, costo_unitario, usuario_id, fecha, 1 AS sincronizado,
                       updated_at
                FROM movimientos_inventario mi
                {movimientos_inventario_pending}
                ORDER BY mi.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "devoluciones",
            "uuid",
            format!(
                "
                SELECT d.id AS __local_id, d.sync_uuid AS uuid, d.id, d.venta_id, d.sucursal_id,
                       d.usuario_solicito_id, d.usuario_autorizo_id, d.motivo, d.fecha,
                       d.total_devuelto, d.metodo_pago_original, d.estado,
                       d.eliminado, 1 AS sincronizado, d.updated_at
                FROM devoluciones d
                INNER JOIN ventas v ON v.id = d.venta_id
                {devoluciones_pending}
                ORDER BY d.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_devoluciones",
            "uuid",
            format!(
                "
                SELECT dd.id AS __local_id, dd.sync_uuid AS uuid, dd.id, dd.devolucion_id,
                       dd.detalle_venta_id, dd.venta_id, dd.producto_id, dd.sucursal_id,
                       dd.cantidad, dd.precio_venta_pactado, dd.costo_unitario_pactado,
                       dd.reintegrar_stock, dd.eliminado, 1 AS sincronizado, dd.updated_at
                FROM detalle_devoluciones dd
                INNER JOIN devoluciones d
                  ON d.id = dd.devolucion_id
                 AND d.sucursal_id = dd.sucursal_id
                INNER JOIN ventas v
                  ON v.id = dd.venta_id
                 AND v.sucursal_id = dd.sucursal_id
                {detalle_devoluciones_pending}
                ORDER BY dd.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "garantias",
            "uuid",
            format!(
                "
                SELECT g.id AS __local_id, g.sync_uuid AS uuid, g.id, g.venta_id,
                       g.detalle_venta_id, g.producto_id, g.sucursal_id, g.cliente_id,
                       g.usuario_registro_id, g.usuario_resolvio_id, g.fecha_registro,
                       g.fecha_resolucion, g.motivo, g.diagnostico, g.solucion, g.estado,
                       g.eliminado, 1 AS sincronizado, g.updated_at
                FROM garantias g
                INNER JOIN ventas v ON v.id = g.venta_id
                {garantias_pending}
                ORDER BY g.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "bitacora_auditoria",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, entidad_tipo, entidad_id,
                       accion, descripcion, usuario_id, sucursal_id, fecha, metadata_json,
                       eliminado, 1 AS sincronizado, updated_at
                FROM bitacora_auditoria ba
                {bitacora_auditoria_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "apartados",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, cliente_id, cliente_nombre_rapido,
                       sucursal_id, usuario_id, fecha, fecha_vencimiento, total, anticipo_total,
                       saldo_pendiente, estado, motivo_cancelacion, fecha_cancelacion,
                       eliminado, 1 AS sincronizado, updated_at
                FROM apartados a2
                {apartados_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "detalle_apartados",
            "uuid",
            format!(
                "
                SELECT da.id AS __local_id, da.sync_uuid AS uuid, da.id, da.apartado_id,
                       da.producto_id, da.sucursal_id, da.cantidad, da.precio_venta_pactado,
                       da.costo_unitario_pactado, da.eliminado, 1 AS sincronizado, da.updated_at
                FROM detalle_apartados da
                INNER JOIN apartados a
                  ON a.id = da.apartado_id
                 AND a.sucursal_id = da.sucursal_id
                {detalle_apartados_pending}
                ORDER BY da.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "apartados_pagos",
            "uuid",
            format!(
                "
                SELECT ap.id AS __local_id, ap.sync_uuid AS uuid, ap.id, ap.apartado_id,
                       ap.sucursal_id, ap.usuario_id, ap.fecha, ap.monto, ap.metodo_pago,
                       ap.caja_movimiento_id, ap.eliminado, 1 AS sincronizado, ap.updated_at
                FROM apartados_pagos ap
                INNER JOIN apartados a
                  ON a.id = ap.apartado_id
                 AND a.sucursal_id = ap.sucursal_id
                {apartados_pagos_pending}
                ORDER BY ap.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "catalogo_dun",
            "codigo",
            format!(
                "
                SELECT codigo AS __local_id, codigo, dun14_inner, dun14_master,
                       eliminado, 1 AS sincronizado, updated_at
                FROM catalogo_dun
                {pending}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "proyectos",
            "id",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, cliente_id, nombre, descripcion,
                       ubicacion, fecha_inicio, fecha_fin_estimada, presupuesto_total, estado,
                       created_at, eliminado, 1 AS sincronizado, updated_at
                FROM proyectos p2
                {proyectos_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "presupuestos_obra",
            "id",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, proyecto_id, concepto, categoria,
                       monto_presupuestado, monto_real, created_at, eliminado, 1 AS sincronizado, updated_at
                FROM presupuestos_obra po
                {presupuestos_obra_pending_guard}
                ORDER BY updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "cotizaciones",
            "uuid",
            format!(
                "
                SELECT id AS __local_id, sync_uuid AS uuid, id, cliente_id, sucursal_id,
                       usuario_id,
                       CASE WHEN fecha GLOB '[0-9]*' THEN datetime(CAST(fecha AS INTEGER), 'unixepoch') ELSE fecha END AS fecha,
                       vigencia_dias,
                       CASE WHEN fecha_vencimiento GLOB '[0-9]*' THEN datetime(CAST(fecha_vencimiento AS INTEGER), 'unixepoch') ELSE fecha_vencimiento END AS fecha_vencimiento,
                        estado,
                        observaciones, venta_id, folio, subtotal, total, origen,
                        nombre_referencia, telefono_referencia, motivo_cancelacion,
                        fecha_aceptacion, fecha_cancelacion, usuario_cancelo,
                       1 AS sincronizado, updated_at
                FROM cotizaciones c
                {cotizaciones_pending}
                ORDER BY c.updated_at
                {limit_clause}
                "
            ),
        ),
        (
            "cotizacion_detalles",
            "uuid",
            format!(
                "
                SELECT cd.id AS __local_id, cd.sync_uuid AS uuid, cd.id, cd.cotizacion_id, c.sync_uuid AS cotizacion_uuid,
                       cd.producto_id, cd.sucursal_id, cd.cantidad, cd.precio_unitario, cd.tipo_precio,
                       cd.producto_codigo, cd.producto_descripcion, cd.producto_marca,
                       cd.producto_unidad, cd.precio_original, cd.descuento_unitario,
                       cd.descuento_total, cd.promocion_id, cd.promocion_nombre,
                       1 AS sincronizado, cd.updated_at
                FROM cotizacion_detalles cd
                INNER JOIN cotizaciones c ON c.id = cd.cotizacion_id
                {cotizacion_detalles_pending}
                ORDER BY cd.updated_at
                {limit_clause}
                "
            ),
        ),
    ]
}

fn run_auto_pull_once(pool: &DbPool) -> AppResult<usize> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let Some(config) = get_supabase_config_from_conn(&conn).map_err(to_command_error)? else {
        return Ok(0);
    };

    if !config.is_connected || config.url.trim().is_empty() || config.anon_key.trim().is_empty() {
        return Ok(0);
    }

    let client = build_blocking_http_client(Duration::from_secs(20))?;
    let sucursal_ids = get_local_sucursal_ids(&conn).map_err(to_command_error)?;
    drop(conn);
    let mut total = 0;
    let mut errors = Vec::new();

    for table in PULL_TABLES {
        match pull_delta_table(pool, &client, &config, table, &sucursal_ids) {
            Ok(downloaded) => total += downloaded,
            Err(error) => {
                eprintln!("[sync-worker] bajada de {table} pospuesta: {error}");
                errors.push(format!("{table}: {error}"));
            }
        }
    }

    if !errors.is_empty() {
        return Err(format!(
            "Bajada parcial: {} tabla(s) fallaron: {}",
            errors.len(),
            errors.join(" | ")
        ));
    }

    if total > 0 {
        let conn = pool
            .get()
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        if let Err(e) = migrate_fix_uuid_fk_columns(&conn) {
            eprintln!("[sync-worker] error en migrate_fix_uuid_fk_columns post-pull: {e}");
        }
    }

    Ok(total)
}

fn upload_rows_batch_table(
    conn: &Connection,
    client: &reqwest::blocking::Client,
    config: &SupabaseConfig,
    table: &str,
    conflict_target: &str,
    sql: &str,
    batch_size: usize,
    return_representation: bool,
) -> AppResult<usize> {
    let rows_with_ids = query_json_rows_with_local_ids(conn, sql).map_err(to_command_error)?;
    if rows_with_ids.is_empty() {
        return Ok(0);
    }

    let endpoint = format!(
        "{}/rest/v1/{}?on_conflict={}",
        config.url.trim_end_matches('/'),
        table,
        conflict_target
    );

    let mut uploaded_total = 0usize;
    let chunk_size = batch_size.max(1);
    for chunk in rows_with_ids.chunks(chunk_size) {
        let ids: Vec<String> = chunk.iter().map(|(id, _)| id.clone()).collect();
        let rows: Vec<JsonValue> = chunk.iter().map(|(_, row)| row.clone()).collect();
        let upload_result = upload_rows_chunk_with_retry(
            conn,
            client,
            &endpoint,
            &config.anon_key,
            table,
            &ids,
            &rows,
            return_representation,
        );
        match upload_result {
            Ok(uploaded) => uploaded_total += uploaded,
            Err(error) if is_foreign_key_sync_error_message(&error) => {
                let repaired = repair_remote_parent_dependencies(conn, client, config, table)?;
                if repaired == 0 {
                    return Err(error);
                }
                uploaded_total += upload_rows_chunk_with_retry(
                    conn,
                    client,
                    &endpoint,
                    &config.anon_key,
                    table,
                    &ids,
                    &rows,
                    return_representation,
                )?;
            }
            Err(error) => return Err(error),
        }
    }

    Ok(uploaded_total)
}

fn is_retryable_supabase_batch_error(status: reqwest::StatusCode, body: &str) -> bool {
    let normalized_body = body.to_ascii_lowercase();
    status.is_server_error()
        || status == reqwest::StatusCode::REQUEST_TIMEOUT
        || status == reqwest::StatusCode::TOO_MANY_REQUESTS
        || normalized_body.contains("57014")
        || normalized_body.contains("statement timeout")
        || normalized_body.contains("timeout")
}

fn upload_rows_chunk_with_retry(
    conn: &Connection,
    client: &reqwest::blocking::Client,
    endpoint: &str,
    anon_key: &str,
    table: &str,
    ids: &[String],
    rows: &[JsonValue],
    return_representation: bool,
) -> AppResult<usize> {
    let response = supabase_upsert_builder(client, endpoint, anon_key, return_representation)
        .json(rows)
        .send()
        .map_err(|error| format!("No se pudo subir lote de {table}: {error}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().unwrap_or_default();
        if rows.len() > 1 && is_retryable_supabase_batch_error(status, &body) {
            let mid = rows.len() / 2;
            eprintln!(
                "[sync-worker] Supabase rechazó lote de {table} con {count} registros ({status}); reintentando en lotes de {left} y {right}.",
                count = rows.len(),
                left = mid,
                right = rows.len() - mid
            );
            let uploaded_left = upload_rows_chunk_with_retry(
                conn,
                client,
                endpoint,
                anon_key,
                table,
                &ids[..mid],
                &rows[..mid],
                return_representation,
            )?;
            let uploaded_right = upload_rows_chunk_with_retry(
                conn,
                client,
                endpoint,
                anon_key,
                table,
                &ids[mid..],
                &rows[mid..],
                return_representation,
            )?;
            return Ok(uploaded_left + uploaded_right);
        }

        let id_hint = if ids.len() == 1 {
            format!(" Registro local: {}.", ids[0])
        } else {
            String::new()
        };
        return Err(format!(
            "Supabase rechazó el lote de {table}. Código HTTP: {status}.{id_hint} {body}"
        ));
    }

    if return_representation {
        let remote_rows: Vec<JsonValue> = response.json().map_err(|error| {
            format!("Supabase confirmó {table}, pero no devolvió JSON válido: {error}")
        })?;
        mark_uploaded_rows_synced(conn, table, ids, &remote_rows).map_err(to_command_error)?;
    } else {
        mark_uploaded_rows_synced(conn, table, ids, &[]).map_err(to_command_error)?;
    }

    Ok(rows.len())
}

fn run_auto_sync_once(pool: &DbPool) -> AppResult<usize> {
    if IS_SYNCING.swap(true, Ordering::SeqCst) {
        return Ok(0);
    }
    let result = run_auto_sync_once_inner(pool);
    IS_SYNCING.store(false, Ordering::SeqCst);
    result
}

fn run_auto_sync_once_inner(pool: &DbPool) -> AppResult<usize> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_sync_uuids(&conn).map_err(to_command_error)?;
    evaluate_business_notifications(&conn).map_err(to_command_error)?;
    let pendientes_antes = count_sync_pending(&conn, SYNC_TABLES).map_err(to_command_error)?;
    let ventas_pendientes_antes =
        count_table_sync_pending(&conn, "ventas").map_err(to_command_error)?;
    let Some(config) = get_supabase_config_from_conn(&conn).map_err(to_command_error)? else {
        return Ok(0);
    };

    if !config.is_connected || config.url.trim().is_empty() || config.anon_key.trim().is_empty() {
        return Ok(0);
    }

    let client = build_blocking_http_client(Duration::from_secs(20))?;
    let plans = sync_upload_plans(Some(AUTO_SYNC_BATCH_SIZE), true);
    let mut total = 0;
    let mut errors = Vec::new();
    for (table, conflict_target, sql) in plans {
        match with_sqlite_busy_retry(&format!("La subida de {table}"), || {
            upload_rows_batch_table(
                &conn,
                &client,
                &config,
                table,
                conflict_target,
                &sql,
                AUTO_SYNC_BATCH_SIZE,
                true,
            )
        }) {
            Ok(uploaded) => total += uploaded,
            Err(error) => {
                eprintln!("[sync-worker] subida de {table} pospuesta: {error}");
                errors.push(format!("{table}: {error}"));
            }
        }
    }
    if total > 0 && pendientes_antes > 0 {
        let pendientes_despues =
            count_sync_pending(&conn, SYNC_TABLES).map_err(to_command_error)?;
        let subidos = pendientes_antes
            .saturating_sub(pendientes_despues)
            .max(total as i64);
        let ventas_texto = if ventas_pendientes_antes > 0 {
            format!(" Incluye hasta {ventas_pendientes_antes} ventas pendientes.")
        } else {
            String::new()
        };
        upsert_notification(
            &conn,
            "SINCRONIZACION",
            "INFO",
            "Sincronización completada",
            &format!("Se subieron con éxito {subidos} cambios locales a Supabase.{ventas_texto}"),
            None,
            None,
            &format!("sync:upload-ok:{}", current_timestamp_string()),
        )
        .map_err(to_command_error)?;
    }
    if !errors.is_empty() {
        return Err(format!(
            "Subida parcial: {} tabla(s) fallaron: {}",
            errors.len(),
            errors.join(" | ")
        ));
    }
    Ok(total)
}

fn start_sync_worker(pool: DbPool) {
    tauri::async_runtime::spawn(async move {
        loop {
            let pool = pool.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let mut errors = Vec::new();
                let uploaded = match run_auto_sync_once(&pool) {
                    Ok(total) => total,
                    Err(error) => {
                        errors.push(format!("subida: {error}"));
                        0
                    }
                };
                let downloaded = match run_auto_pull_once(&pool) {
                    Ok(total) => total,
                    Err(error) => {
                        errors.push(format!("bajada: {error}"));
                        0
                    }
                };

                if errors.is_empty() {
                    record_sync_worker_status(&pool, None);
                    Ok::<(usize, usize), String>((uploaded, downloaded))
                } else {
                    let error = errors.join(" | ");
                    record_sync_worker_status(&pool, Some(&error));
                    Err(error)
                }
            })
            .await;
            match result {
                Ok(Ok((uploaded, downloaded))) if uploaded > 0 || downloaded > 0 => {
                    eprintln!(
                        "[sync-worker] subida: {uploaded} registros, bajada: {downloaded} registros"
                    );
                }
                Ok(Ok(_)) => {}
                Ok(Err(error)) => {
                    eprintln!("[sync-worker] sincronización pospuesta: {error}");
                }
                Err(error) => {
                    eprintln!("[sync-worker] tarea de sincronización falló: {error}");
                }
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}

fn get_supabase_config_from_conn(conn: &Connection) -> Result<Option<SupabaseConfig>, AppError> {
    conn.query_row(
        "
        SELECT url, anon_key, is_connected
        FROM supabase_config
        WHERE id = 1
        ",
        [],
        |row| {
            let is_connected: i64 = row.get(2)?;
            Ok(SupabaseConfig {
                url: row.get(0)?,
                anon_key: row.get(1)?,
                is_connected: is_connected == 1,
            })
        },
    )
    .optional()
    .map_err(AppError::from)
}

fn ensure_no_open_cash_sessions(conn: &Connection) -> AppResult<()> {
    let open_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cajas_sesiones WHERE estado = 'ABIERTA'",
            [],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if open_count > 0 {
        return Err("No se puede restaurar o sobrescribir datos mientras existan cajas abiertas. Cierra los turnos primero.".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn get_supabase_config(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<SupabaseConfig> {
    let session_user = {
        let sesion = state_sesion
            .0
            .lock()
            .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
        sesion.clone()
    };
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de configuración de Supabase", move || {
        get_supabase_config_blocking(pool, session_user)
    })
    .await
}

fn get_supabase_config_blocking(
    pool: DbPool,
    session_user: Option<Usuario>,
) -> AppResult<SupabaseConfig> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    require_superadmin_or_initial_setup_user(&conn, session_user.as_ref())?;
    Ok(get_supabase_config_from_conn(&conn)
        .map_err(to_command_error)?
        .unwrap_or(SupabaseConfig {
            url: String::new(),
            anon_key: String::new(),
            is_connected: false,
        }))
}

#[tauri::command]
async fn test_and_save_supabase_connect(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    url: String,
    anon_key: String,
) -> AppResult<SupabaseConfig> {
    let session_user = {
        let sesion = state_sesion
            .0
            .lock()
            .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
        sesion.clone()
    };
    let pool = state_db.0.clone();
    run_blocking_task("La conexion a Supabase", move || {
        test_and_save_supabase_connect_blocking(pool, session_user, url, anon_key)
    })
    .await
}

fn test_and_save_supabase_connect_blocking(
    pool: DbPool,
    session_user: Option<Usuario>,
    url: String,
    anon_key: String,
) -> AppResult<SupabaseConfig> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    require_superadmin_or_initial_setup_user(&conn, session_user.as_ref())?;
    let (url, anon_key) =
        assert_supabase_config_values(&url, &anon_key).map_err(to_command_error)?;
    let health_url = format!("{url}/rest/v1/sucursales?select=id&limit=1");
    let client = build_blocking_http_client(Duration::from_secs(8))?;

    let response = supabase_request_builder(&client, &health_url, &anon_key)
        .send()
        .map_err(|error| format!("No se pudo conectar con Supabase: {error}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().unwrap_or_default();
        return Err(format!(
            "Supabase rechazó la conexión. Código HTTP: {status}. {body}"
        ));
    }

    conn.execute(
        "
        INSERT INTO supabase_config (id, url, anon_key, is_connected)
        VALUES (1, ?1, ?2, 1)
        ON CONFLICT(id) DO UPDATE SET
            url = excluded.url,
            anon_key = excluded.anon_key,
            is_connected = 1
        ",
        params![url, anon_key],
    )
    .map_err(|error| map_write_error(error, "configuración de Supabase"))
    .map_err(to_command_error)?;

    get_supabase_config_from_conn(&conn)
        .map_err(to_command_error)?
        .ok_or_else(|| "No se pudo leer la configuración guardada.".to_string())
}

#[tauri::command]
async fn disconnect_supabase(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La desconexión de Supabase", move || {
        disconnect_supabase_blocking(pool)
    })
    .await
}

fn disconnect_supabase_blocking(pool: DbPool) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO supabase_config (id, url, anon_key, is_connected)
        VALUES (1, '', '', 0)
        ON CONFLICT(id) DO UPDATE SET
            url = '',
            anon_key = '',
            is_connected = 0
        ",
        [],
    )
    .map_err(|error| map_write_error(error, "configuración de Supabase"))
    .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn crear_respaldo_local(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<String> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El respaldo local", move || {
        crear_respaldo_local_blocking(pool)
    })
    .await
}

fn crear_respaldo_local_blocking(pool: DbPool) -> AppResult<String> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let backup = build_backup(&conn).map_err(to_command_error)?;
    let file_name = format!("ferre_pos_backup_{}.json", backup.generado_at);
    let path = backup_dir().map_err(to_command_error)?.join(file_name);
    let content = serde_json::to_string_pretty(&backup)
        .map_err(|error| format!("No se pudo serializar el respaldo: {error}"))?;

    fs::write(&path, content)
        .map_err(|error| format!("No se pudo guardar el respaldo: {error}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn aplicar_respaldo_local(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    backup_json: String,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    if backup_json.trim().is_empty() {
        return Err("El archivo de respaldo está vacío.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La restauracion local", move || {
        aplicar_respaldo_local_blocking(pool, backup_json)
    })
    .await
}

fn aplicar_respaldo_local_blocking(pool: DbPool, backup_json: String) -> AppResult<()> {
    let backup: BackupLocal = serde_json::from_str(&backup_json)
        .map_err(|error| format!("El archivo de respaldo no es válido: {error}"))?;
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_no_open_cash_sessions(&conn)?;
    apply_backup_to_conn(&mut conn, backup).map_err(to_command_error)
}

#[tauri::command]
async fn sincronizar_hacia_nube(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<SyncUploadResult> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La sincronizacion hacia la nube", move || {
        sincronizar_hacia_nube_blocking(pool)
    })
    .await
}

fn sincronizar_hacia_nube_blocking(pool: DbPool) -> AppResult<SyncUploadResult> {
    if IS_SYNCING.swap(true, Ordering::SeqCst) {
        return Err("Ya hay una sincronización en curso. Intenta de nuevo en unos segundos.".to_string());
    }
    let result = sincronizar_hacia_nube_blocking_inner(pool);
    IS_SYNCING.store(false, Ordering::SeqCst);
    result
}

fn sincronizar_hacia_nube_blocking_inner(pool: DbPool) -> AppResult<SyncUploadResult> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_sync_uuids(&conn).map_err(to_command_error)?;
    let config = get_supabase_config_from_conn(&conn)
        .map_err(to_command_error)?
        .ok_or_else(|| "Configura Supabase antes de sincronizar hacia la nube.".to_string())?;

    if !config.is_connected || config.url.trim().is_empty() || config.anon_key.trim().is_empty() {
        return Err("Supabase no está conectado.".to_string());
    }

    let client = build_blocking_http_client(Duration::from_secs(45))?;

    let upload_plan = sync_upload_plans(None, true);

    let mut por_tabla = HashMap::new();
    let mut total_registros = 0;

    for (table, conflict_target, sql) in upload_plan {
        let uploaded = upload_rows_batch_table(
            &conn,
            &client,
            &config,
            table,
            conflict_target,
            &sql,
            AUTO_SYNC_BATCH_SIZE,
            true,
        )?;
        if uploaded > 0 {
            por_tabla.insert(table.to_string(), uploaded);
            total_registros += uploaded;
        }
    }

    update_sync_runtime_status(&conn, None).map_err(to_command_error)?;

    Ok(SyncUploadResult {
        total_registros,
        por_tabla,
    })
}

#[tauri::command]
async fn subir_base_local_completa_a_nube(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<SyncUploadResult> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La subida completa a la nube", move || {
        subir_base_local_completa_a_nube_blocking(pool)
    })
    .await
}

fn subir_base_local_completa_a_nube_blocking(pool: DbPool) -> AppResult<SyncUploadResult> {
    if IS_SYNCING.swap(true, Ordering::SeqCst) {
        return Err("Ya hay una sincronización en curso. Intenta de nuevo en unos segundos.".to_string());
    }
    let result = subir_base_local_completa_a_nube_blocking_inner(pool);
    IS_SYNCING.store(false, Ordering::SeqCst);
    result
}

fn subir_base_local_completa_a_nube_blocking_inner(pool: DbPool) -> AppResult<SyncUploadResult> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_sync_uuids(&conn).map_err(to_command_error)?;
    let config = get_supabase_config_from_conn(&conn)
        .map_err(to_command_error)?
        .ok_or_else(|| "Configura Supabase antes de subir la base local completa.".to_string())?;

    if !config.is_connected || config.url.trim().is_empty() || config.anon_key.trim().is_empty() {
        return Err("Supabase no está conectado.".to_string());
    }

    let client = build_blocking_http_client(Duration::from_secs(120))?;

    let upload_plan = sync_upload_plans(None, false);
    let mut por_tabla = HashMap::new();
    let mut total_registros = 0;

    for (table, conflict_target, sql) in upload_plan {
        let uploaded = upload_rows_batch_table(
            &conn,
            &client,
            &config,
            table,
            conflict_target,
            &sql,
            FULL_UPLOAD_BATCH_SIZE,
            false,
        )?;
        if uploaded > 0 {
            por_tabla.insert(table.to_string(), uploaded);
            total_registros += uploaded;
        }
    }

    update_sync_runtime_status(&conn, None).map_err(to_command_error)?;

    Ok(SyncUploadResult {
        total_registros,
        por_tabla,
    })
}

#[tauri::command]
async fn sincronizar_desde_nube(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<()> {
    let session_user = {
        let sesion = state_sesion
            .0
            .lock()
            .map_err(|_| "No se pudo leer la sesión actual.".to_string())?;
        sesion.clone()
    };
    let pool = state_db.0.clone();
    run_blocking_task("La sincronizacion desde la nube", move || {
        sincronizar_desde_nube_blocking(pool, session_user)
    })
    .await
}

fn sincronizar_desde_nube_blocking(pool: DbPool, session_user: Option<Usuario>) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    require_superadmin_or_initial_setup_user(&conn, session_user.as_ref())?;
    ensure_no_open_cash_sessions(&conn)?;
    let config = get_supabase_config_from_conn(&conn)
        .map_err(to_command_error)?
        .ok_or_else(|| "Configura Supabase antes de sincronizar desde la nube.".to_string())?;

    if !config.is_connected || config.url.trim().is_empty() || config.anon_key.trim().is_empty() {
        return Err("Supabase no está conectado.".to_string());
    }

    let client = build_blocking_http_client(Duration::from_secs(30))?;
    let sucursal_ids = get_local_sucursal_ids(&conn).map_err(to_command_error)?;
    let mut tablas = HashMap::new();

    for table in BACKUP_TABLES {
        let rows = download_full_table_rows(&client, &config, table, &sucursal_ids)?;
        tablas.insert((*table).to_string(), rows);
    }

    let backup = BackupLocal {
        version: "supabase-rest-v1".to_string(),
        generado_at: current_timestamp_string(),
        tablas,
    };
    apply_backup_to_conn(&mut conn, backup).map_err(to_command_error)?;
    update_sync_runtime_status(&conn, None).map_err(to_command_error)
}

#[tauri::command]
async fn cancelar_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta_id: String,
    usuario_autorizo_id: String,
    usuario_autorizo_clave: String,
    motivo_cancelacion: String,
    fecha_cancelacion: String,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    let input = CancelSaleInput {
        sale_id: venta_id,
        authorized_user_id: usuario_autorizo_id,
        authorization_secret: usuario_autorizo_clave,
        reason: motivo_cancelacion,
        cancelled_at: fecha_cancelacion,
    };
    let pool = state_db.0.clone();
    run_blocking_task("La cancelacion de venta", move || {
        cancelar_venta_blocking(pool, actor, input)
    })
    .await
}

fn cancelar_venta_blocking(pool: DbPool, actor: Usuario, input: CancelSaleInput) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let active: bool = conn
        .query_row(
            "SELECT activo FROM usuarios WHERE id = ?1 AND eliminado = 0",
            [&actor.id],
            |row| row.get(0),
        )
        .map_err(|e| to_command_error(AppError::from(e)))?;
    if !active {
        return Err("Sesión inválida: usuario desactivado.".to_string());
    }
    let sale_actor = SaleActor {
        id: actor.id,
        branch_id: actor.sucursal_id,
        role: actor.role,
    };
    cancel_sale_transaction(&mut conn, &sale_actor, input).map_err(to_command_error)
}

fn validate_registrar_devolucion(input: &RegistrarDevolucionInput) -> AppResult<()> {
    if input.id.trim().is_empty() || input.venta_id.trim().is_empty() {
        return Err("Datos incompletos para registrar la devolución.".to_string());
    }
    if input.usuario_solicito_id.trim().is_empty()
        || input.usuario_autorizo_id.trim().is_empty()
        || input.usuario_autorizo_clave.trim().is_empty()
    {
        return Err("La devolución requiere usuario solicitante y autorización.".to_string());
    }
    if input.motivo.trim().len() < 5 {
        return Err("Captura un motivo de devolución más claro.".to_string());
    }
    if input.fecha.trim().is_empty() {
        return Err("La devolución requiere fecha.".to_string());
    }
    if input.detalles.is_empty() {
        return Err("Selecciona al menos un producto a devolver.".to_string());
    }
    let mut seen = HashSet::new();
    for detalle in &input.detalles {
        if detalle.id.trim().is_empty()
            || detalle.detalle_venta_id.trim().is_empty()
            || detalle.producto_id.trim().is_empty()
        {
            return Err("Hay un renglón de devolución incompleto.".to_string());
        }
        if !detalle.cantidad.is_finite() || detalle.cantidad <= 0.0 {
            return Err("Todas las cantidades a devolver deben ser mayores a cero.".to_string());
        }
        if !seen.insert(detalle.detalle_venta_id.trim().to_string()) {
            return Err("La devolución contiene el mismo producto/renglón duplicado. Agrúpalo en una sola línea.".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
async fn registrar_devolucion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    devolucion: RegistrarDevolucionInput,
) -> AppResult<()> {
    validate_registrar_devolucion(&devolucion)?;
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if actor.id != devolucion.usuario_solicito_id {
        return Err("No puedes registrar devoluciones a nombre de otro usuario.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("El registro de devolucion", move || {
        registrar_devolucion_blocking(pool, actor, devolucion)
    })
    .await
}

fn registrar_devolucion_blocking(
    pool: DbPool,
    actor: Usuario,
    devolucion: RegistrarDevolucionInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;

    let (sucursal_id, metodo_pago, estado, cliente_id): (String, String, String, Option<String>) =
        tx.query_row(
            "SELECT sucursal_id, metodo_pago, estado, cliente_id FROM ventas WHERE id = ?1",
            [&devolucion.venta_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|_| "No se encontró la venta indicada.".to_string())?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if estado != "COMPLETADA" {
        return Err("Solo se pueden devolver productos de ventas completadas.".to_string());
    }

    let autorizador = get_active_usuario_by_id(&tx, &devolucion.usuario_autorizo_id)?;
    ensure_admin_or_superadmin(&autorizador)?;
    if !is_superadmin(&autorizador) && autorizador.sucursal_id != sucursal_id {
        return Err(
            "El ADMIN autorizador solo puede aprobar devoluciones de su sucursal.".to_string(),
        );
    }
    let autorizador_password: String = tx
        .query_row(
            "SELECT password_hash FROM usuarios WHERE id = ?1 AND eliminado = 0 AND COALESCE(activo, 1) = 1",
            [&devolucion.usuario_autorizo_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let password_ok = verify_password_and_migrate(
        &tx,
        &devolucion.usuario_autorizo_id,
        &devolucion.usuario_autorizo_clave,
        &autorizador_password,
    )
    .map_err(to_command_error)?;
    if !password_ok {
        return Err("Contraseña/PIN de autorización inválido.".to_string());
    }

    let caja_id = if metodo_pago == "EFECTIVO" {
        Some(
            tx.query_row(
                "
                SELECT id
                FROM cajas_sesiones
                WHERE sucursal_id = ?1 AND usuario_id = ?2 AND estado = 'ABIERTA'
                ORDER BY fecha_apertura DESC
                LIMIT 1
                ",
                params![&sucursal_id, &actor.id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(AppError::from)
            .map_err(to_command_error)?
            .ok_or_else(|| {
                "No se puede devolver efectivo sin caja ABIERTA del usuario en sesión.".to_string()
            })?,
        )
    } else {
        None
    };

    let mut total_centavos = 0_i64;
    let mut detalles_calculados: Vec<(String, String, String, String, f64, f64, f64, bool, String)> =
        Vec::new();
    for detalle in &devolucion.detalles {
        let (venta_id, producto_id, cantidad_vendida, precio, costo): (
            String,
            String,
            f64,
            f64,
            f64,
        ) = tx
            .query_row(
                "
                SELECT venta_id, producto_id, cantidad, precio_venta_pactado, costo_unitario_pactado
                FROM detalle_ventas
                WHERE id = ?1 AND venta_id = ?2 AND producto_id = ?3
                ",
                params![
                    &detalle.detalle_venta_id,
                    &devolucion.venta_id,
                    &detalle.producto_id
                ],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(|_| {
                "Uno de los productos no pertenece a la venta seleccionada.".to_string()
            })?;
        if !cantidad_vendida.is_finite()
            || cantidad_vendida <= 0.0
            || !precio.is_finite()
            || precio < 0.0
        {
            return Err(
                "La venta contiene datos inválidos para procesar la devolución.".to_string(),
            );
        }

        let cantidad_devuelta: f64 = tx
            .query_row(
                "
                SELECT COALESCE(SUM(dd.cantidad), 0)
                FROM detalle_devoluciones dd
                INNER JOIN devoluciones d ON d.id = dd.devolucion_id
                WHERE dd.detalle_venta_id = ?1
                  AND d.estado = 'REGISTRADA'
                  AND d.eliminado = 0
                  AND dd.eliminado = 0
                ",
                [&detalle.detalle_venta_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;

        if round_money(cantidad_devuelta + detalle.cantidad) > round_money(cantidad_vendida) {
            return Err(
                "La cantidad a devolver supera la cantidad vendida o ya devuelta.".to_string(),
            );
        }

        total_centavos = total_centavos
            .checked_add(money_to_cents(detalle.cantidad * precio))
            .ok_or_else(|| "El total de la devolución excede el límite permitido.".to_string())?;
        detalles_calculados.push((
            detalle.id.clone(),
            detalle.detalle_venta_id.clone(),
            venta_id,
            producto_id,
            detalle.cantidad,
            round_money(precio),
            round_money(costo),
            detalle.reintegrar_stock,
            detalle.motivo.clone(),
        ));
    }

    let total_devuelto = cents_to_money(total_centavos);
    if !total_devuelto.is_finite() || total_devuelto <= 0.0 {
        return Err("La devolución tiene un total inválido.".to_string());
    }
    tx.execute(
        "
        INSERT INTO devoluciones (
            id, venta_id, sucursal_id, usuario_solicito_id, usuario_autorizo_id,
            motivo, fecha, total_devuelto, metodo_pago_original, estado,
            sync_uuid, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'REGISTRADA', ?10, 0, datetime('now'), 0)
        ",
        params![
            devolucion.id,
            devolucion.venta_id,
            sucursal_id,
            devolucion.usuario_solicito_id,
            devolucion.usuario_autorizo_id,
            normalize_plain_trim(&devolucion.motivo),
            devolucion.fecha,
            total_devuelto,
            metodo_pago,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "devolución"))
    .map_err(to_command_error)?;
    let stock_minimo_default =
        get_stock_minimo_default(&tx, &sucursal_id).map_err(to_command_error)?;

    for (
        detalle_id,
        detalle_venta_id,
        venta_id,
        producto_id,
        cantidad,
        precio,
        costo,
        reintegrar_stock,
        motivo,
    ) in detalles_calculados
    {
        let factor_conversion: f64 = tx
            .query_row(
                "SELECT COALESCE(NULLIF(factor_conversion, 0), 1.0) FROM productos WHERE id = ?1",
                [&producto_id],
                |row| row.get(0),
            )
            .unwrap_or(1.0);
        let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(cantidad * factor_conversion)
        } else {
            round_quantity(cantidad)
        };
        tx.execute(
            "
            INSERT INTO detalle_devoluciones (
                id, devolucion_id, detalle_venta_id, venta_id, producto_id, sucursal_id,
                cantidad, precio_venta_pactado, costo_unitario_pactado, reintegrar_stock,
                motivo,
                sync_uuid, sincronizado, updated_at, eliminado
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, datetime('now'), 0)
            ",
            params![
                detalle_id,
                devolucion.id,
                detalle_venta_id,
                venta_id,
                producto_id,
                sucursal_id,
                cantidad,
                precio,
                costo,
                if reintegrar_stock { 1 } else { 0 },
                motivo,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de devolución"))
        .map_err(to_command_error)?;

        let estado_trazabilidad = if reintegrar_stock {
            "DISPONIBLE"
        } else {
            "GARANTIA"
        };
        actualizar_trazabilidad_devolucion(
            &tx,
            &producto_id,
            &sucursal_id,
            stock_qty,
            &devolucion.venta_id,
            &devolucion.usuario_autorizo_id,
            estado_trazabilidad,
            Some("DEVOLUCION"),
            Some(&devolucion.id),
        )
        .map_err(to_command_error)?;

        if reintegrar_stock {
            tx.execute(
                "
                INSERT INTO inventario_sucursal (
                    producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                    precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                    eliminado, sincronizado, updated_at
                )
                VALUES (?1, ?2, ?3, ?4, ?5, 0.0, 0.0, 0.0, 0, 0, datetime('now'))
                ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
                  stock = inventario_sucursal.stock + excluded.stock,
                  eliminado = 0,
                  sincronizado = 0,
                  updated_at = datetime('now')
                ",
                params![
                    producto_id,
                    sucursal_id,
                    stock_qty,
                    stock_minimo_default,
                    costo
                ],
            )
            .map_err(|error| map_write_error(error, "inventario"))
            .map_err(to_command_error)?;

            insertar_movimiento_inventario(
                &tx,
                &producto_id,
                &sucursal_id,
                "CANCELACION_VENTA",
                "DEVOLUCION",
                &devolucion.id,
                stock_qty,
                Some(costo),
                Some(&devolucion.usuario_autorizo_id),
                &devolucion.fecha,
            )
            .map_err(to_command_error)?;
        }
    }

    if metodo_pago == "EFECTIVO" {
        if let Some(sesion_id) = caja_id {
            tx.execute(
                "
                INSERT INTO caja_movimientos (
                    id, sesion_id, tipo, monto, motivo, afecta_efectivo,
                    sync_uuid, sincronizado, updated_at
                ) VALUES (?1, ?2, 'EGRESO', ?3, ?4, 1, ?5, 0, datetime('now'))
                ",
                params![
                    format!("DEVOLUCION-{}", devolucion.id),
                    sesion_id,
                    total_devuelto,
                    format!(
                        "DEVOLUCIÓN PARCIAL EN VENTA #{} - {}",
                        devolucion.venta_id,
                        normalize_plain_trim(&devolucion.motivo)
                    ),
                    generate_uuid_like()
                ],
            )
            .map_err(|error| map_write_error(error, "movimiento de caja"))
            .map_err(to_command_error)?;
        }
    } else if metodo_pago == "CREDITO" {
        if let Some(cid) = cliente_id {
            credit::decrease_customer_debt(
                &tx,
                &cid,
                total_devuelto,
                "la devolución de la venta a crédito",
            )
            .map_err(to_command_error)?;
        } else {
            return Err(
                "La venta a crédito no tiene cliente asociado para aplicar la devolución."
                    .to_string(),
            );
        }
    }

    registrar_bitacora_tx(
        &tx,
        "devolucion",
        &devolucion.id,
        "REGISTRAR_DEVOLUCION",
        "Se registró una devolución de venta.",
        &devolucion.usuario_autorizo_id,
        Some(&sucursal_id),
        &format!(
            "{{\"venta_id\":\"{}\",\"total_devuelto\":{:.2}}}",
            devolucion.venta_id, total_devuelto
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_devoluciones(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta_id: Option<String>,
) -> AppResult<Vec<DevolucionResumen>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let venta_id = venta_id.and_then(|v| normalize_filter(&Some(v)));
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de devoluciones", move || {
        get_devoluciones_blocking(pool, sucursal_id, venta_id)
    })
    .await
}

fn get_devoluciones_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    venta_id: Option<String>,
) -> AppResult<Vec<DevolucionResumen>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
        SELECT d.id, d.venta_id, d.sucursal_id, s.nombre, d.usuario_solicito_id, us.nombre,
               d.usuario_autorizo_id, ua.nombre, d.motivo, d.fecha, d.total_devuelto,
               d.metodo_pago_original, d.estado
        FROM devoluciones d
        INNER JOIN sucursales s ON s.id = d.sucursal_id
        INNER JOIN usuarios us ON us.id = d.usuario_solicito_id
        INNER JOIN usuarios ua ON ua.id = d.usuario_autorizo_id
        WHERE d.eliminado = 0
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        sql.push_str(" AND d.sucursal_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = venta_id {
        sql.push_str(" AND d.venta_id = ?");
        params_vec.push(value);
    }
    sql.push_str(" ORDER BY d.fecha DESC LIMIT 200");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            map_devolucion_resumen(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut devoluciones = Vec::new();
    for row in rows {
        devoluciones.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(devoluciones)
}

#[tauri::command]
async fn get_detalle_devolucion(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    devolucion_id: String,
) -> AppResult<Vec<DetalleDevolucionResumen>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de detalle de devolucion", move || {
        get_detalle_devolucion_blocking(pool, user, devolucion_id)
    })
    .await
}

fn get_detalle_devolucion_blocking(
    pool: DbPool,
    user: Usuario,
    devolucion_id: String,
) -> AppResult<Vec<DetalleDevolucionResumen>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let sucursal_id: String = conn
        .query_row(
            "SELECT sucursal_id FROM devoluciones WHERE id = ?1 AND eliminado = 0",
            [&devolucion_id],
            |row| row.get(0),
        )
        .map_err(|_| "No se encontró la devolución indicada.".to_string())?;
    ensure_can_read_sucursal(&user, &sucursal_id)?;

    let mut stmt = conn
        .prepare(
            "
            SELECT dd.id, dd.devolucion_id, dd.detalle_venta_id, dd.producto_id,
                   p.descripcion, COALESCE(m.nombre, ''), dd.cantidad, dd.precio_venta_pactado,
                   dd.cantidad * dd.precio_venta_pactado, dd.reintegrar_stock
            FROM detalle_devoluciones dd
            INNER JOIN productos p ON p.id = dd.producto_id
            LEFT JOIN marcas m ON m.id = p.marca_id
            WHERE dd.devolucion_id = ?1 AND dd.eliminado = 0
            ORDER BY p.descripcion
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map([devolucion_id], |row| map_detalle_devolucion_resumen(row))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut detalles = Vec::new();
    for row in rows {
        detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(detalles)
}

fn map_devolucion_resumen(row: &rusqlite::Row<'_>) -> rusqlite::Result<DevolucionResumen> {
    Ok(DevolucionResumen {
        id: row.get(0)?,
        venta_id: row.get(1)?,
        sucursal_id: row.get(2)?,
        sucursal_nombre: row.get(3)?,
        usuario_solicito_id: row.get(4)?,
        usuario_solicito_nombre: row.get(5)?,
        usuario_autorizo_id: row.get(6)?,
        usuario_autorizo_nombre: row.get(7)?,
        motivo: row.get(8)?,
        fecha: row.get(9)?,
        total_devuelto: row.get(10)?,
        metodo_pago_original: row.get(11)?,
        estado: row.get(12)?,
    })
}

fn map_detalle_devolucion_resumen(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<DetalleDevolucionResumen> {
    Ok(DetalleDevolucionResumen {
        id: row.get(0)?,
        devolucion_id: row.get(1)?,
        detalle_venta_id: row.get(2)?,
        producto_id: row.get(3)?,
        descripcion: row.get(4)?,
        marca: row.get(5)?,
        cantidad: row.get(6)?,
        precio_venta_pactado: row.get(7)?,
        total: row.get(8)?,
        reintegrar_stock: row.get::<_, i64>(9)? != 0,
    })
}

#[tauri::command]
async fn registrar_garantia(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    garantia: warranties::RegisterWarrantyInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de garantia", move || {
        warranties::register(pool, actor.id, garantia).map_err(to_command_error)
    })
    .await
}

#[tauri::command]
async fn resolver_garantia(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: warranties::ResolveWarrantyInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La resolucion de garantia", move || {
        warranties::resolve(pool, actor.id, input).map_err(to_command_error)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DevolucionCambioResumen {
    fecha: String,
    sucursal_nombre: String,
    codigo_proveedor: String,
    producto: String,
    cliente: String,
    tipo: String,
    motivo: String,
    referencia_id: String,
    cantidad: f64,
    monto_devuelto: f64,
    venta_id: String,
}

#[tauri::command]
async fn listar_devoluciones_cambios(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: Option<String>,
) -> AppResult<Vec<DevolucionCambioResumen>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let scoped_sucursal_id = scoped_sucursal_for_read(&actor, sucursal_id);
    let pool = state_db.0.clone();
    run_blocking_task("El listado de devoluciones y cambios", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let devoluciones_where = if scoped_sucursal_id.is_some() {
            "dv.sucursal_id = ?1 AND dv.eliminado = 0 AND dd.eliminado = 0"
        } else {
            "dv.eliminado = 0 AND dd.eliminado = 0"
        };
        let garantias_where = if scoped_sucursal_id.is_some() {
            "g.sucursal_id = ?1 AND g.eliminado = 0"
        } else {
            "g.eliminado = 0"
        };
        let sql = format!(
            "
            SELECT dv.fecha, COALESCE(s.nombre, ''), COALESCE(p.codigo_proveedor, ''), COALESCE(p.descripcion, ''), COALESCE(cl.nombre, ''), 'DEVOLUCION', dd.motivo, dv.id,
                   dd.cantidad, ROUND(dd.cantidad * dd.precio_venta_pactado, 2) AS monto_devuelto,
                   v.id AS venta_id
            FROM devoluciones dv
            JOIN detalle_devoluciones dd ON dd.devolucion_id = dv.id
            JOIN productos p ON p.id = dd.producto_id
            JOIN ventas v ON v.id = dv.venta_id
            JOIN sucursales s ON s.id = dv.sucursal_id
            LEFT JOIN clientes cl ON cl.id = v.cliente_id
            WHERE {devoluciones_where}

            UNION ALL

            SELECT g.fecha_registro, COALESCE(sg.nombre, ''), COALESCE(p.codigo_proveedor, ''), COALESCE(p.descripcion, ''), COALESCE(cl.nombre, ''), 'CAMBIO', g.motivo, g.id,
                   0, 0,
                   v.id AS venta_id
            FROM garantias g
            JOIN productos p ON p.id = g.producto_id
            JOIN ventas v ON v.id = g.venta_id
            JOIN sucursales sg ON sg.id = g.sucursal_id
            LEFT JOIN clientes cl ON cl.id = v.cliente_id
            WHERE {garantias_where}

            ORDER BY 1 DESC
            LIMIT 200
            "
        );
        let mut stmt = conn.prepare(&sql).map_err(AppError::from).map_err(to_command_error)?;
        let params: Vec<&dyn rusqlite::ToSql> = match scoped_sucursal_id.as_ref() {
            Some(value) => vec![value as &dyn rusqlite::ToSql],
            None => Vec::new(),
        };
        let iter = stmt.query_map(params_from_iter(params), |row| {
            Ok(DevolucionCambioResumen {
                fecha: row.get(0)?,
                sucursal_nombre: row.get(1)?,
                codigo_proveedor: row.get(2)?,
                producto: row.get(3)?,
                cliente: row.get(4)?,
                tipo: row.get(5)?,
                motivo: row.get(6)?,
                referencia_id: row.get(7)?,
                cantidad: row.get(8)?,
                monto_devuelto: row.get(9)?,
                venta_id: row.get(10)?,
            })
        }).map_err(AppError::from).map_err(to_command_error)?;
        let mut rows = Vec::new();
        for item in iter {
            rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
        }
        Ok(rows)
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegistrarCambioInput {
    venta_id: String,
    detalle_venta_id: String,
    producto_id: String,
    motivo: String,
    cambio_fisico: bool,
    producto_nuevo_id: Option<String>,
}

#[tauri::command]
async fn registrar_cambio(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal_id: String,
    input: RegistrarCambioInput,
) -> AppResult<String> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de cambio", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let garantia_id = generate_uuid_like();
        let fecha = current_timestamp_string();

        conn.execute(
            "INSERT INTO garantias (id, venta_id, detalle_venta_id, producto_id, sucursal_id, usuario_registro_id, fecha_registro, motivo, estado, sync_uuid, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'RESUELTA', ?9, datetime('now'))",
            params![garantia_id, input.venta_id, input.detalle_venta_id, input.producto_id, sucursal_id, actor.id, fecha, input.motivo, generate_uuid_like()],
        ).map_err(AppError::from).map_err(to_command_error)?;

        if input.cambio_fisico {
            if let Some(ref nuevo_id) = input.producto_nuevo_id {
                let result = conn.execute(
                    "UPDATE inventario_sucursal SET stock = stock - 1, updated_at = datetime('now') WHERE producto_id = ?1 AND sucursal_id = ?2 AND stock > 0 AND eliminado = 0",
                    params![nuevo_id, sucursal_id],
                ).map_err(AppError::from).map_err(to_command_error)?;
                if result == 0 {
                    return Err("El producto de cambio no tiene existencia en esta sucursal.".to_string());
                }
                let mov_id = generate_uuid_like();
                conn.execute(
                    "INSERT INTO movimientos_inventario (uuid, producto_id, sucursal_id, tipo, referencia_tipo, referencia_id, cantidad, usuario_id, fecha) VALUES (?1, ?2, ?3, 'VENTA', 'CAMBIO', ?4, -1, ?5, ?6)",
                    params![mov_id, nuevo_id, sucursal_id, garantia_id, actor.id, fecha],
                ).map_err(AppError::from).map_err(to_command_error)?;
            }
        }

        Ok("Cambio registrado exitosamente.".to_string())
    })
    .await
}

#[tauri::command]
async fn get_garantias(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<warranties::WarrantySummary>> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de garantias", move || {
        warranties::list(pool, actor.id).map_err(to_command_error)
    })
    .await
}

fn validate_apartado_detalles(detalles: &[ApartadoDetalleInput]) -> AppResult<()> {
    if detalles.is_empty() {
        return Err("Agrega al menos un producto al apartado.".to_string());
    }
    let mut seen = HashSet::new();
    for detalle in detalles {
        if detalle.id.trim().is_empty() || detalle.producto_id.trim().is_empty() {
            return Err("Hay un producto incompleto en el apartado.".to_string());
        }
        if !detalle.cantidad.is_finite() || detalle.cantidad <= 0.0 {
            return Err("Las cantidades del apartado deben ser mayores a cero.".to_string());
        }
        let producto_id = detalle.producto_id.trim().to_string();
        if producto_id != "VENTA-DIVERSA" && !seen.insert(producto_id) {
            return Err(
                "El apartado contiene productos duplicados. Agrúpalos en una sola línea."
                    .to_string(),
            );
        }
    }
    Ok(())
}

fn caja_abierta_id_for_user(
    tx: &Transaction<'_>,
    usuario_id: &str,
    sucursal_id: &str,
) -> AppResult<String> {
    tx.query_row(
        "
        SELECT id
        FROM cajas_sesiones
        WHERE usuario_id = ?1 AND sucursal_id = ?2 AND estado = 'ABIERTA'
        ORDER BY fecha_apertura DESC
        LIMIT 1
        ",
        params![usuario_id, sucursal_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(AppError::from)
    .map_err(to_command_error)?
    .ok_or_else(|| "Necesitas una caja ABIERTA para registrar este movimiento.".to_string())
}

#[tauri::command]
async fn crear_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    apartado: CrearApartadoInput,
) -> AppResult<()> {
    validate_apartado_detalles(&apartado.detalles)?;
    if apartado.id.trim().is_empty()
        || apartado.sucursal_id.trim().is_empty()
        || apartado.usuario_id.trim().is_empty()
        || apartado.fecha.trim().is_empty()
    {
        return Err("Datos incompletos para crear apartado.".to_string());
    }
    let anticipo =
        normalize_money(apartado.anticipo, "El anticipo", true).map_err(to_command_error)?;
    let actor = current_session_user(&state_sesion)?;
    if actor.id != apartado.usuario_id {
        return Err("No puedes crear apartados a nombre de otro usuario.".to_string());
    }
    ensure_can_read_sucursal(&actor, &apartado.sucursal_id)?;

    let pool = state_db.0.clone();
    run_blocking_task("La creacion de apartado", move || {
        crear_apartado_blocking(pool, actor, apartado, anticipo)
    })
    .await
}

fn crear_apartado_blocking(
    pool: DbPool,
    actor: Usuario,
    apartado: CrearApartadoInput,
    anticipo: f64,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    if let Some(cliente_id) = apartado
        .cliente_id
        .as_ref()
        .filter(|value| !value.trim().is_empty())
    {
        let exists: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM clientes WHERE id = ?1 AND eliminado = 0",
                [cliente_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        if exists == 0 {
            return Err("El cliente seleccionado no existe.".to_string());
        }
    } else if apartado
        .cliente_nombre_rapido
        .as_deref()
        .unwrap_or("")
        .trim()
        .is_empty()
    {
        return Err("Selecciona un cliente o captura un nombre para el apartado.".to_string());
    }

    let mut detalles_calculados: Vec<(String, String, f64, f64, f64)> = Vec::new();
    let mut total_centavos = 0_i64;
    for detalle in &apartado.detalles {
        let (precio, costo, factor_conversion): (f64, f64, f64) = tx
            .query_row(
                "
                SELECT COALESCE(NULLIF(i.precio_venta, 0), p.precio_venta),
                       COALESCE(NULLIF(i.costo_promedio, 0), NULLIF(p.costo_promedio, 0), p.precio_costo),
                       COALESCE(NULLIF(p.factor_conversion, 0), 1.0)
                FROM productos p
                INNER JOIN inventario_sucursal i ON i.producto_id = p.id
                WHERE p.id = ?1 AND i.sucursal_id = ?2 AND p.eliminado = 0 AND i.eliminado = 0
                ",
                params![detalle.producto_id, apartado.sucursal_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|_| format!("El producto {} no existe en el inventario de la sucursal.", detalle.producto_id))?;
        let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(detalle.cantidad * factor_conversion)
        } else {
            round_quantity(detalle.cantidad)
        };
        let affected = tx
            .execute(
                "
                UPDATE inventario_sucursal
                SET stock = stock - ?1,
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE producto_id = ?2 AND sucursal_id = ?3 AND stock >= ?1
                ",
                params![stock_qty, detalle.producto_id, apartado.sucursal_id],
            )
            .map_err(|error| map_write_error(error, "inventario"))
            .map_err(to_command_error)?;
        if affected != 1 {
            return Err(format!(
                "Stock insuficiente para apartar el producto {}.",
                detalle.producto_id
            ));
        }
        traceability::reserve_for_layaway(
            &tx,
            &detalle.producto_id,
            &apartado.sucursal_id,
            stock_qty,
            &apartado.id,
            &apartado.usuario_id,
        )
        .map_err(to_command_error)?;
        total_centavos = total_centavos
            .checked_add(money_to_cents(detalle.cantidad * precio))
            .ok_or_else(|| "El total del apartado excede el límite permitido.".to_string())?;
        detalles_calculados.push((
            detalle.id.clone(),
            detalle.producto_id.clone(),
            detalle.cantidad,
            round_money(precio),
            round_money(costo),
        ));
    }
    let total = cents_to_money(total_centavos);
    if anticipo > total {
        return Err("El anticipo no puede ser mayor al total del apartado.".to_string());
    }
    let saldo = round_money(total - anticipo);

    tx.execute(
        "
        INSERT INTO apartados (
            id, cliente_id, cliente_nombre_rapido, sucursal_id, usuario_id, fecha,
            fecha_vencimiento, total, anticipo_total, saldo_pendiente, estado,
            sync_uuid, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'ABIERTO', ?11, 0, datetime('now'), 0)
        ",
        params![
            apartado.id,
            apartado
                .cliente_id
                .as_ref()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty()),
            normalize_title_trim(apartado.cliente_nombre_rapido.as_deref().unwrap_or("")),
            apartado.sucursal_id,
            apartado.usuario_id,
            apartado.fecha,
            apartado.fecha_vencimiento,
            total,
            anticipo,
            saldo,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "apartado"))
    .map_err(to_command_error)?;

    for (detalle_id, producto_id, cantidad, precio, costo) in detalles_calculados {
        tx.execute(
            "
            INSERT INTO detalle_apartados (
                id, apartado_id, producto_id, sucursal_id, cantidad, precio_venta_pactado,
                costo_unitario_pactado, sync_uuid, sincronizado, updated_at, eliminado
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, datetime('now'), 0)
            ",
            params![
                detalle_id,
                apartado.id,
                producto_id,
                apartado.sucursal_id,
                cantidad,
                precio,
                costo,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de apartado"))
        .map_err(to_command_error)?;
        insertar_movimiento_inventario(
            &tx,
            &producto_id,
            &apartado.sucursal_id,
            "AJUSTE_SALIDA",
            "APARTADO",
            &apartado.id,
            -cantidad,
            Some(costo),
            Some(&apartado.usuario_id),
            &apartado.fecha,
        )
        .map_err(to_command_error)?;
    }

    if anticipo > 0.0 {
        let sesion_id = caja_abierta_id_for_user(&tx, &apartado.usuario_id, &apartado.sucursal_id)?;
        let movimiento_id = format!("APARTADO-PAGO-{}", apartado.id);
        tx.execute(
            "
            INSERT INTO caja_movimientos (
                id, sesion_id, tipo, monto, motivo, afecta_efectivo,
                sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, 'INGRESO', ?3, ?4, 1, ?5, 0, datetime('now'))
            ",
            params![
                movimiento_id,
                sesion_id,
                anticipo,
                format!("ANTICIPO DE APARTADO #{}", apartado.id),
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "movimiento de caja"))
        .map_err(to_command_error)?;
        tx.execute(
            "
            INSERT INTO apartados_pagos (
                id, apartado_id, sucursal_id, usuario_id, fecha, monto, metodo_pago,
                caja_movimiento_id, sync_uuid, sincronizado, updated_at, eliminado
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'EFECTIVO', ?7, ?8, 0, datetime('now'), 0)
            ",
            params![
                format!("PAGO-{}", apartado.id),
                apartado.id,
                apartado.sucursal_id,
                apartado.usuario_id,
                apartado.fecha,
                anticipo,
                movimiento_id,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "pago de apartado"))
        .map_err(to_command_error)?;
    }

    registrar_bitacora_tx(
        &tx,
        "apartado",
        &apartado.id,
        "CREAR_APARTADO",
        "Se creó un apartado y se reservó inventario.",
        &apartado.usuario_id,
        Some(&apartado.sucursal_id),
        &format!("{{\"total\":{:.2},\"anticipo\":{:.2}}}", total, anticipo),
    )
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn registrar_pago_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    pago: PagoApartadoInput,
) -> AppResult<()> {
    if pago.id.trim().is_empty()
        || pago.apartado_id.trim().is_empty()
        || pago.usuario_id.trim().is_empty()
        || pago.fecha.trim().is_empty()
    {
        return Err("Datos incompletos para registrar el pago del apartado.".to_string());
    }
    let monto = normalize_money(pago.monto, "El pago", false).map_err(to_command_error)?;
    let metodo = normalize_upper_trim(&pago.metodo_pago);
    if !matches!(metodo.as_str(), "EFECTIVO" | "TARJETA" | "TRANSFERENCIA") {
        return Err("Método de pago inválido para apartado.".to_string());
    }
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if actor.id != pago.usuario_id {
        return Err("No puedes registrar pagos a nombre de otro usuario.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("El pago de apartado", move || {
        registrar_pago_apartado_blocking(pool, actor, pago, monto, metodo)
    })
    .await
}

fn registrar_pago_apartado_blocking(
    pool: DbPool,
    actor: Usuario,
    pago: PagoApartadoInput,
    monto: f64,
    metodo: String,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let (sucursal_id, saldo_actual, estado): (String, f64, String) = tx
        .query_row(
            "SELECT sucursal_id, saldo_pendiente, estado FROM apartados WHERE id = ?1 AND eliminado = 0",
            [&pago.apartado_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| "No se encontró el apartado.".to_string())?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if estado != "ABIERTO" {
        return Err("Solo puedes registrar pagos en apartados abiertos.".to_string());
    }
    if round_money(monto) > round_money(saldo_actual) {
        return Err("El pago no puede ser mayor al saldo pendiente.".to_string());
    }
    let saldo_restante = round_money((saldo_actual - monto).max(0.0));
    let auto_liquidar = saldo_restante <= 0.0;
    let sesion_id = caja_abierta_id_for_user(&tx, &pago.usuario_id, &sucursal_id)?;
    let movimiento_id = format!("APARTADO-PAGO-{}", pago.id);
    tx.execute(
        "
        INSERT INTO caja_movimientos (
            id, sesion_id, tipo, monto, motivo, afecta_efectivo,
            sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, 'INGRESO', ?3, ?4, ?5, ?6, 0, datetime('now'))
        ",
        params![
            movimiento_id,
            sesion_id,
            monto,
            format!("PAGO DE APARTADO #{}", pago.apartado_id),
            if metodo == "EFECTIVO" { 1 } else { 0 },
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "movimiento de caja"))
    .map_err(to_command_error)?;
    tx.execute(
        "
        INSERT INTO apartados_pagos (
            id, apartado_id, sucursal_id, usuario_id, fecha, monto, metodo_pago,
            caja_movimiento_id, sync_uuid, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, datetime('now'), 0)
        ",
        params![
            pago.id,
            pago.apartado_id,
            sucursal_id,
            pago.usuario_id,
            pago.fecha,
            monto,
            metodo,
            movimiento_id,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "pago de apartado"))
    .map_err(to_command_error)?;
    let affected = tx
        .execute(
            "
        UPDATE apartados
        SET anticipo_total = ROUND(anticipo_total + ?1, 2),
            saldo_pendiente = ROUND(saldo_pendiente - ?1, 2),
            estado = CASE
                WHEN ROUND(saldo_pendiente - ?1, 2) <= 0 THEN 'LIQUIDADO'
                ELSE estado
            END,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?2 AND estado = 'ABIERTO'
        ",
            params![monto, pago.apartado_id],
        )
        .map_err(|error| map_write_error(error, "apartado"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err("No se pudo actualizar el saldo del apartado.".to_string());
    }
    if auto_liquidar {
        let mut stmt = tx
            .prepare(
                "
                SELECT producto_id, cantidad
                FROM detalle_apartados
                WHERE apartado_id = ?1 AND eliminado = 0
                ",
            )
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let rows = stmt
            .query_map([&pago.apartado_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
            })
            .map_err(AppError::from)
            .map_err(to_command_error)?;
        let mut detalles = Vec::new();
        for row in rows {
            detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
        }
        drop(stmt);
        for (producto_id, cantidad) in detalles {
            traceability::complete_layaway(
                &tx,
                &producto_id,
                &sucursal_id,
                cantidad,
                &pago.apartado_id,
                &actor.id,
            )
            .map_err(to_command_error)?;
        }
    }
    registrar_bitacora_tx(
        &tx,
        "APARTADO",
        &pago.apartado_id,
        "REGISTRAR_PAGO",
        if auto_liquidar {
            "Se registró el pago final y el apartado se liquidó automáticamente."
        } else {
            "Se registró un pago de apartado."
        },
        &pago.usuario_id,
        Some(&sucursal_id),
        &format!(
            "{{\"monto\":{:.2},\"metodo_pago\":\"{}\",\"saldo_restante\":{:.2},\"auto_liquidado\":{}}}",
            monto,
            metodo.replace('"', ""),
            saldo_restante,
            if auto_liquidar { "true" } else { "false" }
        ),
    )
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn cancelar_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: CancelarApartadoInput,
) -> AppResult<()> {
    let motivo = normalize_plain_trim(&input.motivo);
    if input.apartado_id.trim().is_empty()
        || input.usuario_id.trim().is_empty()
        || input.fecha.trim().is_empty()
    {
        return Err("Datos incompletos para cancelar el apartado.".to_string());
    }
    if motivo.len() < 5 {
        return Err("Captura un motivo claro para cancelar el apartado.".to_string());
    }
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if actor.id != input.usuario_id {
        return Err("No puedes cancelar apartados a nombre de otro usuario.".to_string());
    }

    let pool = state_db.0.clone();
    run_blocking_task("La cancelacion de apartado", move || {
        cancelar_apartado_blocking(pool, actor, input, motivo)
    })
    .await
}

fn cancelar_apartado_blocking(
    pool: DbPool,
    actor: Usuario,
    input: CancelarApartadoInput,
    motivo: String,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let (sucursal_id, anticipo_total, estado): (String, f64, String) = tx
        .query_row(
            "SELECT sucursal_id, anticipo_total, estado FROM apartados WHERE id = ?1 AND eliminado = 0",
            [&input.apartado_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| "No se encontró el apartado.".to_string())?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if estado != "ABIERTO" {
        return Err("Solo puedes cancelar apartados abiertos.".to_string());
    }

    let mut stmt = tx
        .prepare("SELECT da.producto_id, da.cantidad, da.costo_unitario_pactado, COALESCE(NULLIF(p.factor_conversion, 0), 1.0) FROM detalle_apartados da INNER JOIN productos p ON p.id = da.producto_id WHERE da.apartado_id = ?1 AND da.eliminado = 0")
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map([&input.apartado_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
            ))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut detalles = Vec::new();
    for row in rows {
        detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    drop(stmt);
    for (producto_id, cantidad, costo, factor_conversion) in detalles {
        let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(cantidad * factor_conversion)
        } else {
            round_quantity(cantidad)
        };
        traceability::release_layaway(
            &tx,
            &producto_id,
            &sucursal_id,
            stock_qty,
            &input.apartado_id,
            &input.usuario_id,
        )
        .map_err(to_command_error)?;
        let affected = tx
            .execute(
                "
            UPDATE inventario_sucursal
            SET stock = stock + ?1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE producto_id = ?2 AND sucursal_id = ?3
            ",
                params![stock_qty, producto_id, sucursal_id],
            )
            .map_err(|error| map_write_error(error, "inventario"))
            .map_err(to_command_error)?;
        if affected != 1 {
            return Err(format!(
                "No se pudo devolver el stock del producto {producto_id} al cancelar el apartado."
            ));
        }
        insertar_movimiento_inventario(
            &tx,
            &producto_id,
            &sucursal_id,
            "AJUSTE_ENTRADA",
            "APARTADO_CANCELADO",
            &input.apartado_id,
            stock_qty,
            Some(costo),
            Some(&input.usuario_id),
            &input.fecha,
        )
        .map_err(to_command_error)?;
    }
    let refund_breakdown =
        layaways::refund_breakdown(&tx, &input.apartado_id).map_err(to_command_error)?;
    let anticipo_efectivo = refund_breakdown.cash;
    let anticipo_no_efectivo = refund_breakdown.non_cash;
    if input.devolver_anticipo && anticipo_total > 0.0 {
        let sesion_id = caja_abierta_id_for_user(&tx, &input.usuario_id, &sucursal_id)?;
        if anticipo_efectivo > 0.0 {
            tx.execute(
                "
                INSERT INTO caja_movimientos (
                    id, sesion_id, tipo, monto, motivo, afecta_efectivo,
                    sync_uuid, sincronizado, updated_at
                ) VALUES (?1, ?2, 'EGRESO', ?3, ?4, 1, ?5, 0, datetime('now'))
                ",
                params![
                    format!("APARTADO-DEV-EFECTIVO-{}", input.apartado_id),
                    sesion_id,
                    anticipo_efectivo,
                    format!(
                        "DEVOLUCIÓN EFECTIVO APARTADO #{} - {}",
                        input.apartado_id, motivo
                    ),
                    generate_uuid_like()
                ],
            )
            .map_err(|error| map_write_error(error, "movimiento de caja"))
            .map_err(to_command_error)?;
        }
        if anticipo_no_efectivo > 0.0 {
            tx.execute(
                "
                INSERT INTO caja_movimientos (
                    id, sesion_id, tipo, monto, motivo, afecta_efectivo,
                    sync_uuid, sincronizado, updated_at
                ) VALUES (?1, ?2, 'EGRESO', ?3, ?4, 0, ?5, 0, datetime('now'))
                ",
                params![
                    format!("APARTADO-DEV-ELECTRONICO-{}", input.apartado_id),
                    sesion_id,
                    anticipo_no_efectivo,
                    format!(
                        "DEVOLUCIÓN ELECTRÓNICA APARTADO #{} - {}",
                        input.apartado_id, motivo
                    ),
                    generate_uuid_like()
                ],
            )
            .map_err(|error| map_write_error(error, "movimiento de caja"))
            .map_err(to_command_error)?;
        }
    }
    let affected = tx
        .execute(
            "
        UPDATE apartados
        SET estado = 'CANCELADO',
            motivo_cancelacion = ?1,
            fecha_cancelacion = ?2,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?3 AND estado = 'ABIERTO'
        ",
            params![motivo, input.fecha, input.apartado_id],
        )
        .map_err(|error| map_write_error(error, "apartado"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err("No se pudo cancelar el apartado indicado.".to_string());
    }
    registrar_bitacora_tx(
        &tx,
        "APARTADO",
        &input.apartado_id,
        "CANCELAR",
        "Se canceló un apartado y se devolvió inventario reservado.",
        &input.usuario_id,
        Some(&sucursal_id),
        &format!(
            "{{\"devolver_anticipo\":{},\"anticipo_total\":{:.2},\"anticipo_efectivo\":{:.2},\"anticipo_no_efectivo\":{:.2}}}",
            if input.devolver_anticipo { "true" } else { "false" },
            anticipo_total,
            anticipo_efectivo,
            anticipo_no_efectivo
        ),
    )
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn liquidar_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    apartado_id: String,
) -> AppResult<()> {
    let apartado_id = normalize_plain_trim(&apartado_id);
    if apartado_id.is_empty() {
        return Err("Selecciona un apartado válido para liquidar.".to_string());
    }
    let actor = require_admin_or_superadmin(&state_sesion)?;

    let pool = state_db.0.clone();
    run_blocking_task("La liquidacion de apartado", move || {
        liquidar_apartado_blocking(pool, actor, apartado_id)
    })
    .await
}

fn liquidar_apartado_blocking(pool: DbPool, actor: Usuario, apartado_id: String) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    ensure_active_user_tx(&tx, &actor.id)?;
    let (sucursal_id, saldo, estado): (String, f64, String) = tx
        .query_row(
            "SELECT sucursal_id, saldo_pendiente, estado FROM apartados WHERE id = ?1 AND eliminado = 0",
            [&apartado_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| "No se encontró el apartado.".to_string())?;
    ensure_can_read_sucursal(&actor, &sucursal_id)?;
    if estado != "ABIERTO" {
        return Err("El apartado no está abierto.".to_string());
    }
    if round_money(saldo) > 0.0 {
        return Err(
            "El apartado aún tiene saldo pendiente. Registra el pago antes de liquidarlo."
                .to_string(),
        );
    }
    let mut stmt = tx
        .prepare(
            "
            SELECT producto_id, cantidad
            FROM detalle_apartados
            WHERE apartado_id = ?1 AND eliminado = 0
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map([&apartado_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut detalles = Vec::new();
    for row in rows {
        detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    drop(stmt);
    for (producto_id, cantidad) in detalles {
        traceability::complete_layaway(
            &tx,
            &producto_id,
            &sucursal_id,
            cantidad,
            &apartado_id,
            &actor.id,
        )
        .map_err(to_command_error)?;
    }
    let affected = tx
        .execute(
            "
        UPDATE apartados
        SET estado = 'LIQUIDADO',
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?1 AND estado = 'ABIERTO'
        ",
            [&apartado_id],
        )
        .map_err(|error| map_write_error(error, "apartado"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err("No se pudo liquidar el apartado indicado.".to_string());
    }
    registrar_bitacora_tx(
        &tx,
        "APARTADO",
        &apartado_id,
        "LIQUIDAR",
        "Se liquidó el apartado.",
        &actor.id,
        Some(&sucursal_id),
        "{}",
    )
    .map_err(to_command_error)?;
    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_apartados(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<ApartadoResumen>> {
    let user = current_session_user(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let usuario_id = scoped_usuario_for_apartados_read(&user);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de apartados", move || {
        get_apartados_blocking(pool, sucursal_id, usuario_id)
    })
    .await
}

fn get_apartados_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    usuario_id: Option<String>,
) -> AppResult<Vec<ApartadoResumen>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
        SELECT a.id, a.cliente_id, COALESCE(c.nombre, a.cliente_nombre_rapido, ''),
               a.sucursal_id, s.nombre, a.usuario_id, u.nombre, a.fecha,
               a.fecha_vencimiento, a.total, a.anticipo_total, a.saldo_pendiente, a.estado
        FROM apartados a
        INNER JOIN sucursales s ON s.id = a.sucursal_id
        INNER JOIN usuarios u ON u.id = a.usuario_id
        LEFT JOIN clientes c ON c.id = a.cliente_id
        WHERE a.eliminado = 0
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        sql.push_str(" AND a.sucursal_id = ?");
        params_vec.push(value);
    }
    if let Some(value) = usuario_id {
        sql.push_str(" AND a.usuario_id = ?");
        params_vec.push(value);
    }
    sql.push_str(
        " ORDER BY CASE a.estado WHEN 'ABIERTO' THEN 0 ELSE 1 END, a.fecha DESC LIMIT 300",
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            map_apartado_resumen(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut apartados = Vec::new();
    for row in rows {
        apartados.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(apartados)
}

#[tauri::command]
async fn get_detalle_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    apartado_id: String,
) -> AppResult<Vec<ApartadoDetalleResumen>> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de detalle de apartado", move || {
        get_detalle_apartado_blocking(pool, user, apartado_id)
    })
    .await
}

fn get_detalle_apartado_blocking(
    pool: DbPool,
    user: Usuario,
    apartado_id: String,
) -> AppResult<Vec<ApartadoDetalleResumen>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let (sucursal_id, usuario_id): (String, String) = conn
        .query_row(
            "SELECT sucursal_id, usuario_id FROM apartados WHERE id = ?1 AND eliminado = 0",
            [&apartado_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| "No se encontró el apartado.".to_string())?;
    ensure_can_read_apartado(&user, &sucursal_id, &usuario_id)?;
    let mut stmt = conn
        .prepare(
            "
            SELECT da.id, da.apartado_id, da.producto_id,
                   COALESCE(p.codigo_proveedor, ''),
                   COALESCE(NULLIF(p.codigo_proveedor, ''), NULLIF(p.codigo_barras, ''), NULLIF(p.clave_producto, ''), p.id),
                   p.descripcion, COALESCE(m.nombre, ''),
                   da.cantidad, da.precio_venta_pactado, da.cantidad * da.precio_venta_pactado
            FROM detalle_apartados da
            INNER JOIN productos p ON p.id = da.producto_id
            LEFT JOIN marcas m ON m.id = p.marca_id
            WHERE da.apartado_id = ?1 AND da.eliminado = 0
            ORDER BY p.descripcion
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map([apartado_id], |row| map_apartado_detalle_resumen(row))
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut detalles = Vec::new();
    for row in rows {
        detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(detalles)
}

#[tauri::command]
async fn get_pagos_apartado(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    apartado_id: String,
) -> AppResult<Vec<PagoApartadoResumen>> {
    let user = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    let aid = apartado_id.trim().to_string();
    run_blocking_task("La consulta de pagos de apartado", move || {
        let conn = pool.get().map_err(AppError::from).map_err(to_command_error)?;
        let (sucursal_id, usuario_id): (String, String) = conn
            .query_row(
                "SELECT sucursal_id, usuario_id FROM apartados WHERE id = ?1 AND eliminado = 0",
                [&aid],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|_| "No se encontró el apartado.".to_string())?;
        ensure_can_read_apartado(&user, &sucursal_id, &usuario_id)?;
        let mut stmt = conn.prepare(
            "SELECT id, apartado_id, fecha, monto, metodo_pago \
             FROM apartados_pagos WHERE apartado_id = ?1 AND eliminado = 0 ORDER BY fecha"
        ).map_err(AppError::from).map_err(to_command_error)?;
        let rows = stmt.query_map([&aid], |row| {
            Ok(PagoApartadoResumen {
                id: row.get(0)?,
                apartado_id: row.get(1)?,
                fecha: row.get(2)?,
                monto: row.get(3)?,
                metodo_pago: row.get(4)?,
            })
        }).map_err(AppError::from).map_err(to_command_error)?;
        let mut result = Vec::new();
        for row in rows {
            result.push(row.map_err(AppError::from).map_err(to_command_error)?);
        }
        Ok(result)
    }).await
}

fn map_apartado_resumen(row: &rusqlite::Row<'_>) -> rusqlite::Result<ApartadoResumen> {
    Ok(ApartadoResumen {
        id: row.get(0)?,
        cliente_id: row.get(1)?,
        cliente_nombre: row.get(2)?,
        sucursal_id: row.get(3)?,
        sucursal_nombre: row.get(4)?,
        usuario_id: row.get(5)?,
        usuario_nombre: row.get(6)?,
        fecha: row.get(7)?,
        fecha_vencimiento: row.get(8)?,
        total: row.get(9)?,
        anticipo_total: row.get(10)?,
        saldo_pendiente: row.get(11)?,
        estado: row.get(12)?,
    })
}

fn map_apartado_detalle_resumen(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ApartadoDetalleResumen> {
    Ok(ApartadoDetalleResumen {
        id: row.get(0)?,
        apartado_id: row.get(1)?,
        producto_id: row.get(2)?,
        codigo_proveedor: row.get(3)?,
        producto_codigo: row.get(4)?,
        descripcion: row.get(5)?,
        marca: row.get(6)?,
        cantidad: row.get(7)?,
        precio_venta_pactado: row.get(8)?,
        total: row.get(9)?,
    })
}

#[tauri::command]
async fn registrar_traspaso(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    traspaso: RegistrarTraspasoInput,
) -> AppResult<()> {
    let traspaso = RegistrarTraspasoInput {
        detalles: consolidate_transfer_lines(&traspaso.detalles).map_err(to_command_error)?,
        ..traspaso
    };
    validate_transfer(&traspaso).map_err(to_command_error)?;

    let actor = require_admin_or_superadmin(&state_sesion)?;
    if actor.id != traspaso.usuario_id {
        return Err("No puedes registrar traspasos a nombre de otro usuario.".to_string());
    }
    if !is_superadmin(&actor) && actor.sucursal_id != traspaso.sucursal_origen_id {
        return Err(
            "Operación inválida: solo puedes traspasar mercancía desde tu sucursal.".to_string(),
        );
    }

    let pool = state_db.0.clone();
    run_blocking_task("El registro de traspaso", move || {
        registrar_traspaso_blocking(pool, actor, traspaso)
    })
    .await
}

fn registrar_traspaso_blocking(
    pool: DbPool,
    actor: Usuario,
    traspaso: RegistrarTraspasoInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let sucursal_origen_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&traspaso.sucursal_origen_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let sucursal_destino_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&traspaso.sucursal_destino_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_origen_exists == 0 || sucursal_destino_exists == 0 {
        return Err("Sucursal origen o destino no existe.".to_string());
    }

    authorization::require_active_user(&tx, &traspaso.usuario_id).map_err(to_command_error)?;

    tx.execute(
        "
        INSERT INTO traspasos (
            id, sucursal_origen_id, sucursal_destino_id, usuario_id, fecha, estado,
            sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'EN_TRANSITO', ?6, 0, datetime('now'))
        ",
        params![
            traspaso.id,
            traspaso.sucursal_origen_id,
            traspaso.sucursal_destino_id,
            traspaso.usuario_id,
            traspaso.fecha,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "traspaso"))
    .map_err(to_command_error)?;

    for detalle in &traspaso.detalles {
        let factor_conversion: f64 = tx
            .query_row(
                "SELECT COALESCE(NULLIF(factor_conversion, 0), 1.0) FROM productos WHERE id = ?1",
                [&detalle.producto_id],
                |row| row.get(0),
            )
            .map_err(AppError::from)
            .map_err(to_command_error)
            .unwrap_or(1.0);
        let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(detalle.cantidad * factor_conversion)
        } else {
            round_quantity(detalle.cantidad)
        };
        let (_stock_actual, costo_unitario) =
            inventario_costo_promedio(&tx, &detalle.producto_id, &traspaso.sucursal_origen_id)
                .map_err(to_command_error)?;

        tx.execute(
            "
            INSERT INTO detalle_traspasos (
                id, traspaso_id, producto_id, cantidad,
                sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, 0, datetime('now'))
            ",
            params![
                detalle.id,
                traspaso.id,
                detalle.producto_id,
                detalle.cantidad,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de traspaso"))
        .map_err(to_command_error)?;

        let affected = tx
            .execute(
                "
            UPDATE inventario_sucursal
            SET stock = stock - ?1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE producto_id = ?2 AND sucursal_id = ?3 AND stock >= ?1
            ",
                params![
                    stock_qty,
                    detalle.producto_id,
                    traspaso.sucursal_origen_id
                ],
            )
            .map_err(|error| map_write_error(error, "inventario origen"))
            .map_err(to_command_error)?;

        if affected != 1 {
            return Err(format!(
                "Stock insuficiente para producto {} en sucursal origen. Operación cancelada.",
                detalle.producto_id
            ));
        }

        traceability::reserve_for_transfer(
            &tx,
            &detalle.producto_id,
            &traspaso.sucursal_origen_id,
            stock_qty,
            &traspaso.id,
            &traspaso.usuario_id,
        )
        .map_err(to_command_error)?;

        insertar_movimiento_inventario(
            &tx,
            &detalle.producto_id,
            &traspaso.sucursal_origen_id,
            "TRASPASO_SALIDA",
            "TRASPASO",
            &traspaso.id,
            -detalle.cantidad,
            Some(costo_unitario),
            Some(&traspaso.usuario_id),
            &traspaso.fecha,
        )
        .map_err(to_command_error)?;
    }

    registrar_bitacora_tx(
        &tx,
        "TRASPASO",
        &traspaso.id,
        "REGISTRAR",
        "Se registró un traspaso de mercancía en tránsito.",
        &actor.id,
        Some(&traspaso.sucursal_origen_id),
        &format!(
            "{{\"sucursal_destino_id\":\"{}\",\"productos\":{}}}",
            traspaso.sucursal_destino_id,
            traspaso.detalles.len()
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn recibir_traspaso(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    input: RecibirTraspasoInput,
) -> AppResult<()> {
    if input.traspaso_id.trim().is_empty()
        || input.usuario_recibio_id.trim().is_empty()
        || input.fecha_recepcion.trim().is_empty()
    {
        return Err("Datos incompletos para recibir el traspaso.".to_string());
    }

    let usuario_sesion = require_admin_or_superadmin(&state_sesion)?;
    if usuario_sesion.id != input.usuario_recibio_id {
        return Err(
            "Operación inválida: el usuario receptor debe coincidir con la sesión activa."
                .to_string(),
        );
    }

    let pool = state_db.0.clone();
    run_blocking_task("La recepcion de traspaso", move || {
        recibir_traspaso_blocking(pool, usuario_sesion, input)
    })
    .await
}

fn recibir_traspaso_blocking(
    pool: DbPool,
    usuario_sesion: Usuario,
    input: RecibirTraspasoInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let (sucursal_origen_id, sucursal_destino_id, estado): (String, String, String) = tx
        .query_row(
            "SELECT sucursal_origen_id, sucursal_destino_id, estado FROM traspasos WHERE id = ?1",
            [&input.traspaso_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if estado != "EN_TRANSITO" {
        return Err(format!(
            "El traspaso no puede recibirse porque está en estado {estado}."
        ));
    }

    if !is_superadmin(&usuario_sesion) && usuario_sesion.sucursal_id != sucursal_destino_id {
        return Err(
            "Operación inválida: solo la sucursal destino puede recibir este traspaso.".to_string(),
        );
    }

    authorization::require_active_user(&tx, &input.usuario_recibio_id).map_err(to_command_error)?;

    let mut stmt = tx
        .prepare(
            "
            SELECT dt.producto_id, dt.cantidad,
                   COALESCE(NULLIF(p.factor_conversion, 0), 1.0),
                   COALESCE((
                       SELECT mi.costo_unitario
                       FROM movimientos_inventario mi
                       WHERE mi.referencia_tipo = 'TRASPASO'
                         AND mi.referencia_id = dt.traspaso_id
                         AND mi.producto_id = dt.producto_id
                         AND mi.tipo = 'TRASPASO_SALIDA'
                       ORDER BY mi.fecha DESC
                       LIMIT 1
                   ), p.costo_promedio, p.precio_costo, 0) AS costo_unitario
            FROM detalle_traspasos dt
            INNER JOIN productos p ON p.id = dt.producto_id
            WHERE dt.traspaso_id = ?1
            ",
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let rows = stmt
        .query_map([&input.traspaso_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
            ))
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut detalles = Vec::new();
    for row in rows {
        detalles.push(row.map_err(AppError::from).map_err(to_command_error)?);
    }
    drop(stmt);

    if detalles.is_empty() {
        return Err("El traspaso no tiene productos para recibir.".to_string());
    }
    let detalles_count = detalles.len();
    let stock_minimo_default =
        get_stock_minimo_default(&tx, &sucursal_destino_id).map_err(to_command_error)?;

    for (producto_id, cantidad, factor_conversion, costo_unitario) in detalles {
        if !cantidad.is_finite() || cantidad <= 0.0 {
            return Err(format!(
                "El traspaso contiene una cantidad inválida para el producto {producto_id}."
            ));
        }
        let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
            round_quantity(cantidad * factor_conversion)
        } else {
            round_quantity(cantidad)
        };
        let costo_unitario = if costo_unitario.is_finite() && costo_unitario > 0.0 {
            round_money(costo_unitario)
        } else {
            0.0
        };
        tx.execute(
            "
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                eliminado, sincronizado, updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5,
                COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                0, 0, datetime('now'))
            ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
              stock = inventario_sucursal.stock + excluded.stock,
              eliminado = 0,
              costo_promedio = CASE
                  WHEN inventario_sucursal.stock + excluded.stock > 0 THEN
                      ((inventario_sucursal.stock * inventario_sucursal.costo_promedio) + (excluded.stock * excluded.costo_promedio))
                      / (inventario_sucursal.stock + excluded.stock)
                  ELSE excluded.costo_promedio
              END,
              sincronizado = 0,
              updated_at = datetime('now')
            ",
            params![
                producto_id,
                sucursal_destino_id,
                stock_qty,
                stock_minimo_default,
                costo_unitario
            ],
        )
        .map_err(|error| map_write_error(error, "inventario destino"))
        .map_err(to_command_error)?;

        traceability::receive_transfer(
            &tx,
            &producto_id,
            &sucursal_origen_id,
            &sucursal_destino_id,
            stock_qty,
            &input.traspaso_id,
            &input.usuario_recibio_id,
        )
        .map_err(to_command_error)?;

        insertar_movimiento_inventario(
            &tx,
            &producto_id,
            &sucursal_destino_id,
            "TRASPASO_ENTRADA",
            "TRASPASO",
            &input.traspaso_id,
            stock_qty,
            Some(costo_unitario),
            Some(&input.usuario_recibio_id),
            &input.fecha_recepcion,
        )
        .map_err(to_command_error)?;
    }

    let affected = tx
        .execute(
            "
        UPDATE traspasos
        SET estado = 'RECIBIDO',
            usuario_recibio_id = ?2,
            fecha_recepcion = ?3,
            observaciones_recepcion = ?4,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?1 AND estado = 'EN_TRANSITO'
        ",
            params![
                input.traspaso_id,
                input.usuario_recibio_id,
                input.fecha_recepcion,
                input.observaciones_recepcion.unwrap_or_default()
            ],
        )
        .map_err(|error| map_write_error(error, "traspaso"))
        .map_err(to_command_error)?;
    if affected != 1 {
        return Err("El traspaso cambió de estado antes de confirmar la recepción. Actualiza e intenta de nuevo.".to_string());
    }

    registrar_bitacora_tx(
        &tx,
        "TRASPASO",
        &input.traspaso_id,
        "RECIBIR",
        "Se recibió un traspaso y se actualizó el inventario destino.",
        &input.usuario_recibio_id,
        Some(&sucursal_destino_id),
        &format!(
            "{{\"sucursal_origen_id\":\"{}\",\"productos_recibidos\":{}}}",
            sucursal_origen_id, detalles_count
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_historial_traspasos(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<HistorialTraspaso>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de historial de traspasos", move || {
        get_historial_traspasos_blocking(pool, sucursal_id)
    })
    .await
}

fn get_historial_traspasos_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
) -> AppResult<Vec<HistorialTraspaso>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
            SELECT
              t.id,
              t.sucursal_origen_id,
              so.nombre,
              t.sucursal_destino_id,
              sd.nombre,
              t.usuario_id,
              u.nombre,
              t.fecha,
              t.estado,
              t.usuario_recibio_id,
              ur.nombre,
              t.fecha_recepcion,
              t.observaciones_recepcion,
              t.requisicion_id
            FROM traspasos t
            INNER JOIN sucursales so ON so.id = t.sucursal_origen_id
            INNER JOIN sucursales sd ON sd.id = t.sucursal_destino_id
            INNER JOIN usuarios u ON u.id = t.usuario_id
            LEFT JOIN usuarios ur ON ur.id = t.usuario_recibio_id
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        sql.push_str(" WHERE t.sucursal_origen_id = ?1 OR t.sucursal_destino_id = ?1");
        params_vec.push(value);
    }
    sql.push_str(" ORDER BY t.fecha DESC");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            map_historial_traspaso(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut historial = Vec::new();
    for item in iter {
        historial.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(historial)
}

#[tauri::command]
async fn get_historial_traspasos_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    page: i64,
    page_size: i64,
    estado: Option<String>,
) -> AppResult<HistorialTraspasosPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let (page, page_size) = normalize_page_args(page, page_size);

    let pool = state_db.0.clone();
    run_blocking_task("La consulta paginada de traspasos", move || {
        get_historial_traspasos_page_blocking(pool, sucursal_id, page, page_size, estado)
    })
    .await
}

fn get_historial_traspasos_page_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
    estado: Option<String>,
) -> AppResult<HistorialTraspasosPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let offset = page * page_size;

    let mut conditions: Vec<String> = Vec::new();
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        conditions.push("(t.sucursal_origen_id = ? OR t.sucursal_destino_id = ?)".to_string());
        params_vec.push(value.clone());
        params_vec.push(value);
    }
    if let Some(value) = estado {
        let estado = value.trim().to_uppercase();
        if !estado.is_empty() {
            conditions.push("t.estado = ?".to_string());
            params_vec.push(estado);
        }
    }
    let where_sql = if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    };

    let count_sql = format!("SELECT COUNT(*) FROM traspasos t{where_sql}");
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());
    let select_sql = format!(
        "
            SELECT
              t.id,
              t.sucursal_origen_id,
              so.nombre,
              t.sucursal_destino_id,
              sd.nombre,
              t.usuario_id,
              u.nombre,
              t.fecha,
              t.estado,
              t.usuario_recibio_id,
              ur.nombre,
              t.fecha_recepcion,
              t.observaciones_recepcion,
              t.requisicion_id
            FROM traspasos t
            INNER JOIN sucursales so ON so.id = t.sucursal_origen_id
            INNER JOIN sucursales sd ON sd.id = t.sucursal_destino_id
            INNER JOIN usuarios u ON u.id = t.usuario_id
            LEFT JOIN usuarios ur ON ur.id = t.usuario_recibio_id
            {where_sql}
            ORDER BY t.fecha DESC
            LIMIT ? OFFSET ?
        "
    );

    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            map_historial_traspaso(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(HistorialTraspasosPage { rows, total })
}

fn map_historial_traspaso(row: &rusqlite::Row<'_>) -> rusqlite::Result<HistorialTraspaso> {
    Ok(HistorialTraspaso {
        id: row.get(0)?,
        sucursal_origen_id: row.get(1)?,
        sucursal_origen_nombre: row.get(2)?,
        sucursal_destino_id: row.get(3)?,
        sucursal_destino_nombre: row.get(4)?,
        usuario_id: row.get(5)?,
        usuario_nombre: row.get(6)?,
        fecha: row.get(7)?,
        estado: row.get(8)?,
        usuario_recibio_id: row.get(9)?,
        usuario_recibio_nombre: row.get(10)?,
        fecha_recepcion: row.get(11)?,
        observaciones_recepcion: row.get(12)?,
        requisicion_id: row.get(13)?,
    })
}

#[tauri::command]
async fn registrar_merma_ajuste(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    movimiento: RegistrarMermaAjusteInput,
) -> AppResult<()> {
    let actor = require_admin_or_superadmin(&state_sesion)?;
    if actor.id != movimiento.usuario_id {
        return Err("No puedes registrar ajustes a nombre de otro usuario.".to_string());
    }
    ensure_can_read_sucursal(&actor, &movimiento.sucursal_id)?;

    validate_inventory_adjustment(&movimiento).map_err(to_command_error)?;

    let pool = state_db.0.clone();
    run_blocking_task("El registro de merma o ajuste", move || {
        registrar_merma_ajuste_blocking(pool, movimiento)
    })
    .await
}

fn registrar_merma_ajuste_blocking(
    pool: DbPool,
    movimiento: RegistrarMermaAjusteInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let producto_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM productos WHERE id = ?1 AND eliminado = 0",
            [&movimiento.producto_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if producto_exists == 0 {
        return Err("El producto seleccionado no existe.".to_string());
    }

    let sucursal_exists: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
            [&movimiento.sucursal_id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    if sucursal_exists == 0 {
        return Err("La sucursal seleccionada no existe.".to_string());
    }

    authorization::require_active_user(&tx, &movimiento.usuario_id).map_err(to_command_error)?;

    let (_stock_actual, costo_unitario) =
        inventario_costo_promedio(&tx, &movimiento.producto_id, &movimiento.sucursal_id)
            .map_err(to_command_error)?;

    let tipo_movimiento = match movimiento.tipo_movimiento.as_str() {
        "AJUSTE" => "AJUSTE_SALIDA",
        value => value,
    };

    let tipo_kardex = match tipo_movimiento {
        "AJUSTE_ENTRADA" => "AJUSTE_ENTRADA",
        "AJUSTE_SALIDA" => "AJUSTE_SALIDA",
        _ => "MERMA",
    };
    let cantidad_kardex = if tipo_kardex == "AJUSTE_ENTRADA" {
        movimiento.cantidad
    } else {
        -movimiento.cantidad
    };
    let stock_minimo_default =
        get_stock_minimo_default(&tx, &movimiento.sucursal_id).map_err(to_command_error)?;

    if tipo_kardex == "AJUSTE_ENTRADA" {
        tx.execute(
            "
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                eliminado, sincronizado, updated_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5,
                COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                0, 0, datetime('now'))
            ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
              stock = inventario_sucursal.stock + excluded.stock,
              eliminado = 0,
              sincronizado = 0,
              updated_at = datetime('now')
            ",
            params![
                movimiento.producto_id,
                movimiento.sucursal_id,
                movimiento.cantidad,
                stock_minimo_default,
                costo_unitario
            ],
        )
        .map_err(|error| map_write_error(error, "inventario"))
        .map_err(to_command_error)?;
    } else {
        let affected = tx
            .execute(
                "
                UPDATE inventario_sucursal
                SET stock = stock - ?1,
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE producto_id = ?2 AND sucursal_id = ?3 AND stock >= ?1
                ",
                params![
                    movimiento.cantidad,
                    movimiento.producto_id,
                    movimiento.sucursal_id
                ],
            )
            .map_err(|error| map_write_error(error, "inventario"))
            .map_err(to_command_error)?;
        if affected != 1 {
            return Err(format!(
                "Stock insuficiente. Operación cancelada para producto {}.",
                movimiento.producto_id
            ));
        }
    }

    tx.execute(
        "
        INSERT INTO mermas_ajustes (
            id, producto_id, sucursal_id, usuario_id, cantidad, tipo_movimiento, motivo, fecha,
            sync_uuid, sincronizado, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, datetime('now'))
        ",
        params![
            movimiento.id,
            movimiento.producto_id,
            movimiento.sucursal_id,
            movimiento.usuario_id,
            movimiento.cantidad,
            tipo_movimiento,
            normalize_plain_trim(&movimiento.motivo),
            movimiento.fecha,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "merma/ajuste"))
    .map_err(to_command_error)?;

    if tipo_kardex != "AJUSTE_ENTRADA" {
        traceability::discard_for_adjustment(
            &tx,
            &movimiento.producto_id,
            &movimiento.sucursal_id,
            movimiento.cantidad,
            "MERMA_AJUSTE",
            &movimiento.id,
            &movimiento.usuario_id,
        )
        .map_err(to_command_error)?;
    }

    insertar_movimiento_inventario(
        &tx,
        &movimiento.producto_id,
        &movimiento.sucursal_id,
        tipo_kardex,
        "MERMA_AJUSTE",
        &movimiento.id,
        cantidad_kardex,
        Some(costo_unitario),
        Some(&movimiento.usuario_id),
        &movimiento.fecha,
    )
    .map_err(to_command_error)?;

    registrar_bitacora_tx(
        &tx,
        "MERMA_AJUSTE",
        &movimiento.id,
        tipo_kardex,
        "Se registró un movimiento manual de inventario.",
        &movimiento.usuario_id,
        Some(&movimiento.sucursal_id),
        &format!(
            "{{\"producto_id\":\"{}\",\"cantidad\":{},\"motivo\":\"{}\"}}",
            movimiento.producto_id,
            movimiento.cantidad,
            normalize_plain_trim(&movimiento.motivo).replace('"', "'")
        ),
    )
    .map_err(to_command_error)?;

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[tauri::command]
async fn get_historial_mermas(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
) -> AppResult<Vec<HistorialMerma>> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let pool = state_db.0.clone();
    run_blocking_task("La consulta de historial de mermas", move || {
        get_historial_mermas_blocking(pool, sucursal_id)
    })
    .await
}

fn get_historial_mermas_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
) -> AppResult<Vec<HistorialMerma>> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let mut sql = String::from(
        "
            SELECT
              m.id,
              m.producto_id,
              p.descripcion,
              COALESCE(mk.nombre, ''),
              m.sucursal_id,
              s.nombre,
              m.usuario_id,
              u.nombre,
              m.cantidad,
              m.tipo_movimiento,
              m.motivo,
              m.fecha,
              COALESCE(mi.costo_unitario, p.costo_promedio, p.precio_costo),
              (m.cantidad * COALESCE(mi.costo_unitario, p.costo_promedio, p.precio_costo)) AS costo_total
            FROM mermas_ajustes m
            INNER JOIN productos p ON p.id = m.producto_id
            INNER JOIN sucursales s ON s.id = m.sucursal_id
            INNER JOIN usuarios u ON u.id = m.usuario_id
            LEFT JOIN marcas mk ON mk.id = p.marca_id
            LEFT JOIN movimientos_inventario mi
              ON mi.referencia_tipo = 'MERMA_AJUSTE'
             AND mi.referencia_id = m.id
             AND mi.producto_id = m.producto_id
        ",
    );
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        sql.push_str(" WHERE m.sucursal_id = ?1");
        params_vec.push(value);
    }
    sql.push_str(" ORDER BY m.fecha DESC");

    let mut stmt = conn
        .prepare(&sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let iter = stmt
        .query_map(params_from_iter(params_vec.iter()), |row| {
            map_historial_merma(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut historial = Vec::new();
    for item in iter {
        historial.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }
    Ok(historial)
}

#[tauri::command]
async fn get_historial_mermas_page(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    page: i64,
    page_size: i64,
) -> AppResult<HistorialMermasPage> {
    let user = require_admin_or_superadmin(&state_sesion)?;
    let sucursal_id = scoped_sucursal_for_read(&user, None);
    let (page, page_size) = normalize_page_args(page, page_size);

    let pool = state_db.0.clone();
    run_blocking_task("La consulta paginada de mermas", move || {
        get_historial_mermas_page_blocking(pool, sucursal_id, page, page_size)
    })
    .await
}

fn get_historial_mermas_page_blocking(
    pool: DbPool,
    sucursal_id: Option<String>,
    page: i64,
    page_size: i64,
) -> AppResult<HistorialMermasPage> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let offset = page * page_size;

    let mut where_sql = String::new();
    let mut params_vec: Vec<String> = Vec::new();
    if let Some(value) = sucursal_id {
        where_sql.push_str(" WHERE m.sucursal_id = ?");
        params_vec.push(value);
    }

    let count_sql = format!("SELECT COUNT(*) FROM mermas_ajustes m{where_sql}");
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(params_vec.iter()), |row| {
            row.get(0)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut select_params = params_vec.clone();
    select_params.push(page_size.to_string());
    select_params.push(offset.to_string());
    let select_sql = format!(
        "
            SELECT
              m.id,
              m.producto_id,
              p.descripcion,
              COALESCE(mk.nombre, ''),
              m.sucursal_id,
              s.nombre,
              m.usuario_id,
              u.nombre,
              m.cantidad,
              m.tipo_movimiento,
              m.motivo,
              m.fecha,
              COALESCE(mi.costo_unitario, p.costo_promedio, p.precio_costo),
              (m.cantidad * COALESCE(mi.costo_unitario, p.costo_promedio, p.precio_costo)) AS costo_total
            FROM mermas_ajustes m
            INNER JOIN productos p ON p.id = m.producto_id
            INNER JOIN sucursales s ON s.id = m.sucursal_id
            INNER JOIN usuarios u ON u.id = m.usuario_id
            LEFT JOIN marcas mk ON mk.id = p.marca_id
            LEFT JOIN movimientos_inventario mi
              ON mi.referencia_tipo = 'MERMA_AJUSTE'
             AND mi.referencia_id = m.id
             AND mi.producto_id = m.producto_id
            {where_sql}
            ORDER BY m.fecha DESC
            LIMIT ? OFFSET ?
        "
    );

    let mut stmt = conn
        .prepare(&select_sql)
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let iter = stmt
        .query_map(params_from_iter(select_params.iter()), |row| {
            map_historial_merma(row)
        })
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    let mut rows = Vec::new();
    for item in iter {
        rows.push(item.map_err(AppError::from).map_err(to_command_error)?);
    }

    Ok(HistorialMermasPage { rows, total })
}

fn map_historial_merma(row: &rusqlite::Row<'_>) -> rusqlite::Result<HistorialMerma> {
    Ok(HistorialMerma {
        id: row.get(0)?,
        producto_id: row.get(1)?,
        producto_descripcion: row.get(2)?,
        marca: row.get(3)?,
        sucursal_id: row.get(4)?,
        sucursal_nombre: row.get(5)?,
        usuario_id: row.get(6)?,
        usuario_nombre: row.get(7)?,
        cantidad: row.get(8)?,
        tipo_movimiento: row.get(9)?,
        motivo: row.get(10)?,
        fecha: row.get(11)?,
        costo_unitario: row.get(12)?,
        costo_total_perdido: row.get(13)?,
    })
}

#[tauri::command]
async fn registrar_venta(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    venta: RegistrarVentaInput,
) -> AppResult<()> {
    let actor = current_session_user(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("El registro de venta", move || {
        registrar_venta_blocking(pool, actor, venta)
    })
    .await
}

fn registrar_venta_blocking(
    pool: DbPool,
    actor: Usuario,
    venta: RegistrarVentaInput,
) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let sale_actor = SaleActor {
        id: actor.id,
        branch_id: actor.sucursal_id,
        role: actor.role,
    };
    register_sale_transaction(&mut conn, &sale_actor, venta).map_err(to_command_error)
}

#[tauri::command]
async fn create_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    sucursal: Sucursal,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    validate_sucursal(&sucursal).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La creación de sucursal", move || {
        create_sucursal_blocking(pool, sucursal)
    })
    .await
}

fn create_sucursal_blocking(pool: DbPool, sucursal: Sucursal) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    conn.execute(
        "
        INSERT INTO sucursales (
            id, nombre, direccion, telefono, codigo_postal,
            eliminado, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, datetime('now'))
        ",
        params![
            sucursal.id,
            sucursal.nombre,
            sucursal.direccion,
            sucursal.telefono,
            sucursal.codigo_postal
        ],
    )
    .map_err(|error| map_write_error(error, "sucursal"))
    .map_err(to_command_error)?;

    Ok(())
}

#[tauri::command]
async fn update_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
    sucursal: Sucursal,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    validate_sucursal(&sucursal).map_err(to_command_error)?;
    let pool = state_db.0.clone();
    run_blocking_task("La actualización de sucursal", move || {
        update_sucursal_blocking(pool, id, sucursal)
    })
    .await
}

fn update_sucursal_blocking(pool: DbPool, id: String, sucursal: Sucursal) -> AppResult<()> {
    let conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let affected = conn
        .execute(
            "
            UPDATE sucursales
            SET nombre = ?1,
                direccion = ?2,
                telefono = ?3,
                codigo_postal = ?4,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?5 AND eliminado = 0
            ",
            params![
                sucursal.nombre,
                sucursal.direccion,
                sucursal.telefono,
                sucursal.codigo_postal,
                id
            ],
        )
        .map_err(|error| map_write_error(error, "sucursal"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró la sucursal que intentas actualizar.".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn delete_sucursal(
    state_db: tauri::State<'_, DbState>,
    state_sesion: tauri::State<'_, SesionActual>,
    id: String,
) -> AppResult<()> {
    require_superadmin(&state_sesion)?;
    let pool = state_db.0.clone();
    run_blocking_task("La eliminación de sucursal", move || {
        delete_sucursal_blocking(pool, id)
    })
    .await
}

fn delete_sucursal_blocking(pool: DbPool, id: String) -> AppResult<()> {
    let mut conn = pool
        .get()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let tx = conn
        .transaction()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    let active_users: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM usuarios WHERE sucursal_id = ?1 AND eliminado = 0",
            [&id],
            |row| row.get(0),
        )
        .map_err(AppError::from)
        .map_err(to_command_error)?;

    if active_users > 0 {
        return Err("No se puede eliminar la sucursal porque tiene usuarios activos.".to_string());
    }

    let affected = tx
        .execute(
            "UPDATE sucursales SET eliminado = 1, sincronizado = 0, updated_at = datetime('now') WHERE id = ?1 AND eliminado = 0",
            [&id],
        )
        .map_err(|error| map_write_error(error, "sucursal"))
        .map_err(to_command_error)?;

    if affected == 0 {
        return Err("No se encontró la sucursal que intentas eliminar.".to_string());
    }

    tx.commit()
        .map_err(AppError::from)
        .map_err(to_command_error)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = try_run() {
        eprintln!("[startup] Ferre-POS no pudo iniciar: {error}");
    }
}

fn try_run() -> Result<(), String> {
    let pool = create_sqlite_pool("ferreteria.db")?;

    {
        let conn = pool
            .get()
            .map_err(|error| format!("No se pudo abrir DB: {error}"))?;
        init_db(&conn)
            .map_err(|error| format!("No se pudo inicializar el esquema de DB: {error}"))?;
    }

    let worker_pool = pool.clone();

    tauri::Builder::default()
        .manage(DbState(pool))
        .manage(SesionActual(Mutex::new(None)))
        .setup(move |_| {
            start_sync_worker(worker_pool.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            images::obtener_foto_producto,
            get_sesion_actual,
            cerrar_sesion_local,
            update_mi_perfil,
            necesita_configuracion_inicial,
            crear_configuracion_inicial,
            iniciar_sesion,
            iniciar_sesion_por_usuario,
            buscar_usuarios_login,
            get_usuarios,
            get_autorizadores_venta,
            create_usuario,
            update_usuario,
            delete_usuario,
            set_usuario_activo,
            get_sucursales,
            get_sucursales_para_traspaso,
            get_sucursales_configuracion_inicial,
            get_proveedores,
            create_proveedor,
            update_proveedor,
            delete_provider,
            get_marcas,
            create_marca,
            update_marca,
            delete_marca,
            get_categorias,
            create_categoria,
            update_categoria,
            delete_categoria,
            get_unidades,
            create_unidad,
            update_unidad,
            delete_unidad,
            get_clientes,
            create_cliente,
            update_cliente,
            delete_cliente,
            get_cliente_datos_fiscales,
            guardar_cliente_datos_fiscales,
            registrar_abono,
            create_sucursal,
            update_sucursal,
            delete_sucursal,
            get_productos_por_sucursal_page,
            buscar_productos_por_sucursal,
            buscar_productos_para_compra,
            asegurar_producto_venta_diversa,
            get_productos_catalogo,
            get_productos_catalogo_page,
            importar_catalogo_truper,
            importar_datos_universal_visual,
            importar_articulos_legacy_visual,
            seleccionar_archivo_csv_importacion,
            create_producto_catalogo,
            update_producto_catalogo,
            guardar_inventario_sucursal,
            eliminar_inventario_sucursal,
            get_promociones,
            get_productos_para_promociones,
            guardar_promocion,
            eliminar_promocion,
            create_producto,
            update_producto,
            delete_producto,
            registrar_compra,
            registrar_cotizacion_compra,
            listar_compras_pendientes,
            registrar_pago_compra,
            sugerir_alternativos,
            get_caja_actual,
            get_turnos_page,
            abrir_caja,
            registrar_movimiento_caja,
            cerrar_caja,
            get_system_printers,
            get_perifericos_config,
            guardar_perifericos_config,
            get_configuracion_general,
            guardar_configuracion_general,
            probar_conexion_smtp,
            verificar_smtp_configurado,
            verificar_conexion_internet,
            enviar_codigo_verificacion,
            verificar_codigo,
            solicitar_recuperacion,
            validar_codigo_recuperacion,
            cambiar_password_con_token,
            imprimir_silencioso,
            imprimir_etiquetas,
            imprimir_ticket_y_abrir_caja,
            imprimir_ticket_prueba,
            imprimir_etiqueta_prueba,
            get_dashboard_stats,
            get_rentabilidad,
            get_indicador_ventas,
            get_indicador_inventario,
            get_indicador_financiero,
            get_ar_aging,
            get_cxp_aging,
            get_productos_bajo_stock,
            get_productos_bajo_stock_page,
            get_reabasto_sugerido,
            get_ordenes_compra,
            get_ordenes_compra_pendientes_recepcion,
            get_orden_compra_para_compra,
            crear_orden_compra_sugerida,
            actualizar_estado_orden_compra,
            get_orden_compra_detalle,
            get_bitacora_auditoria,
            get_producto_trazabilidad,
            registrar_producto_trazabilidad,
            actualizar_estado_trazabilidad,
            get_productos_mas_vendidos,
            get_historial_ventas,
            get_historial_ventas_page,
            get_detalle_venta,
            get_empresa_config,
            guardar_empresa_config,
            get_supabase_config,
            test_and_save_supabase_connect,
            disconnect_supabase,
            crear_respaldo_local,
            aplicar_respaldo_local,
            sincronizar_hacia_nube,
            subir_base_local_completa_a_nube,
            sincronizar_desde_nube,
            get_sync_status,
            forzar_resincronizacion_tablas,
            get_notificaciones,
            marcar_notificacion_leida,
            marcar_todas_notificaciones_leidas,
            get_sync_migration_status,
            get_payload_factura,
            actualizar_estado_factura,
            get_facturas_emitidas,
            get_facturas_emitidas_page,
            get_facturas_por_ventas,
            cancelar_venta,
            registrar_devolucion,
            get_devoluciones,
            get_detalle_devolucion,
            registrar_garantia,
            resolver_garantia,
            listar_devoluciones_cambios,
            registrar_cambio,
            get_garantias,
            crear_apartado,
            registrar_pago_apartado,
            cancelar_apartado,
            liquidar_apartado,
            get_apartados,
            get_detalle_apartado,
            get_pagos_apartado,
            registrar_traspaso,
            recibir_traspaso,
            get_historial_traspasos,
            get_historial_traspasos_page,
            registrar_merma_ajuste,
            get_historial_mermas,
            get_historial_mermas_page,
            registrar_venta,
            create_proyecto,
            update_proyecto,
            get_proyectos,
            delete_proyecto,
            create_presupuesto_obra,
            update_presupuesto_obra,
            get_presupuestos_obra,
            delete_presupuesto_obra,
            get_proyecto_rentabilidad,
            create_requisicion,
            get_requisiciones,
            get_requisicion_detalle,
            update_requisicion_estado,
            despachar_requisicion,
            get_inventario_consolidado,
            get_stock_critico_sucursales,
            create_cotizacion,
            registrar_cotizacion_venta,
            get_cotizaciones,
            get_cotizacion_detalle,
            update_cotizacion_estado,
            precargar_cotizacion_en_pos,
            vincular_cotizacion_con_venta
        ])
        .run(tauri::generate_context!())
        .map_err(|error| format!("Error al ejecutar la aplicación Tauri: {error}"))?;

    Ok(())
}
