use std::collections::HashMap;

use rusqlite::{params, OptionalExtension, Transaction};
use serde::Deserialize;

use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::inventory::insertar_movimiento_inventario;
use crate::money::{
    add_iva_cents, cents_to_money, money_to_cents, round_cost_4, round_money,
    split_iva_included_cents,
};
use crate::validation::{normalize_business_datetime_input, normalize_plain_trim};
use crate::{iva_rate_from_porcentaje, normalize_iva_porcentaje, DEFAULT_IVA_PORCENTAJE};

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CompraDetalleInput {
    pub(crate) id: String,
    pub(crate) producto_id: String,
    pub(crate) cantidad: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_costo_pactado: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) subtotal_pactado: Option<f64>,
    #[serde(default)]
    pub(crate) tiene_caducidad: bool,
    #[serde(default)]
    pub(crate) ultima_fecha_ingreso: Option<String>,
    #[serde(default)]
    pub(crate) fecha_caducidad: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegistrarCompraInput {
    pub(crate) id: String,
    pub(crate) proveedor_id: String,
    pub(crate) sucursal_id: String,
    pub(crate) fecha: String,
    #[serde(default = "default_condicion_pago")]
    pub(crate) condicion_pago: String,
    pub(crate) detalles: Vec<CompraDetalleInput>,
    #[serde(default)]
    pub(crate) proyecto_id: Option<String>,
    #[serde(default)]
    pub(crate) fecha_vencimiento_personalizada: Option<String>,
    #[serde(default)]
    pub(crate) orden_compra_id: Option<String>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) subtotal_sin_iva: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) iva_total: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) total_con_iva: Option<f64>,
    #[serde(default)]
    pub(crate) iva_porcentaje: Option<f64>,
    #[serde(default)]
    pub(crate) costo_base: Option<String>,
    #[serde(default)]
    pub(crate) operacion_id: Option<String>,
}

fn default_condicion_pago() -> String {
    "CONTADO".to_string()
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TraspasoDetalleInput {
    pub(crate) id: String,
    pub(crate) producto_id: String,
    pub(crate) cantidad: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegistrarTraspasoInput {
    pub(crate) id: String,
    pub(crate) sucursal_origen_id: String,
    pub(crate) sucursal_destino_id: String,
    pub(crate) usuario_id: String,
    pub(crate) fecha: String,
    pub(crate) detalles: Vec<TraspasoDetalleInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecibirTraspasoInput {
    pub(crate) traspaso_id: String,
    pub(crate) usuario_recibio_id: String,
    pub(crate) fecha_recepcion: String,
    pub(crate) observaciones_recepcion: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegistrarMermaAjusteInput {
    pub(crate) id: String,
    pub(crate) producto_id: String,
    pub(crate) sucursal_id: String,
    pub(crate) usuario_id: String,
    pub(crate) cantidad: f64,
    pub(crate) tipo_movimiento: String,
    pub(crate) motivo: String,
    pub(crate) fecha: String,
}

pub(crate) struct PurchasePosting<'a> {
    pub(crate) actor_id: &'a str,
    pub(crate) movement_reference_type: &'a str,
    pub(crate) movement_reference_id: &'a str,
    pub(crate) enforce_product_supplier: bool,
}

pub(crate) struct PurchasePostingResult {
    pub(crate) total: f64,
    pub(crate) line_count: usize,
}

pub(crate) fn validate_purchase(input: &RegistrarCompraInput) -> Result<(), AppError> {
    if input.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La compra necesita identificador interno.".to_string(),
        ));
    }
    if input.proveedor_id.trim().is_empty() {
        return Err(AppError::Validation("Selecciona un proveedor.".to_string()));
    }
    if input.sucursal_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Falta la sucursal de la compra.".to_string(),
        ));
    }
    normalize_business_datetime_input(&input.fecha, "fecha de compra")?;
    if let Some(fecha_vencimiento) = input
        .fecha_vencimiento_personalizada
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        normalize_business_datetime_input(fecha_vencimiento, "fecha de vencimiento")?;
    }
    if !valid_condicion_pago(&input.condicion_pago) {
        return Err(AppError::Validation(
            "Condición de pago inválida. Usa: CONTADO, CREDITO_15, CREDITO_30, CREDITO_60, CREDITO_90.".to_string(),
        ));
    }
    if input.detalles.is_empty() {
        return Err(AppError::Validation(
            "Agrega al menos un producto al detalle de compra.".to_string(),
        ));
    }
    for detail in &input.detalles {
        validate_purchase_line(detail)?;
    }
    Ok(())
}

pub(crate) fn consolidate_purchase_lines(
    details: &[CompraDetalleInput],
) -> Result<Vec<CompraDetalleInput>, AppError> {
    let mut index_by_product = HashMap::<String, usize>::new();
    let mut consolidated = Vec::<CompraDetalleInput>::new();

    for detail in details {
        validate_purchase_line(detail)?;
        let product_id = detail.producto_id.trim().to_string();
        if let Some(index) = index_by_product.get(&product_id).copied() {
            let existing = &mut consolidated[index];
            let total_quantity = existing.cantidad + detail.cantidad;
            let existing_total = existing
                .subtotal_pactado
                .unwrap_or(existing.cantidad * existing.precio_costo_pactado);
            let detail_total = detail
                .subtotal_pactado
                .unwrap_or(detail.cantidad * detail.precio_costo_pactado);
            let total_cost = existing_total + detail_total;
            if !total_quantity.is_finite() || !total_cost.is_finite() || total_quantity <= 0.0 {
                return Err(AppError::Validation(
                    "La compra excede las cantidades o importes permitidos.".to_string(),
                ));
            }
            existing.cantidad = total_quantity;
            existing.precio_costo_pactado = round_money(total_cost / total_quantity);
            existing.subtotal_pactado = Some(round_money(total_cost));
            existing.tiene_caducidad = existing.tiene_caducidad || detail.tiene_caducidad;
            if existing.ultima_fecha_ingreso.is_none() {
                existing.ultima_fecha_ingreso = detail.ultima_fecha_ingreso.clone();
            }
            if existing.fecha_caducidad.is_none() {
                existing.fecha_caducidad = detail.fecha_caducidad.clone();
            }
        } else {
            index_by_product.insert(product_id.clone(), consolidated.len());
            consolidated.push(CompraDetalleInput {
                id: detail.id.trim().to_string(),
                producto_id: product_id,
                cantidad: detail.cantidad,
                precio_costo_pactado: round_money(detail.precio_costo_pactado),
                subtotal_pactado: detail.subtotal_pactado.map(round_money),
                tiene_caducidad: detail.tiene_caducidad,
                ultima_fecha_ingreso: detail.ultima_fecha_ingreso.clone(),
                fecha_caducidad: detail.fecha_caducidad.clone(),
            });
        }
    }
    Ok(consolidated)
}

pub(crate) fn purchase_total_cents(details: &[CompraDetalleInput]) -> Result<i64, AppError> {
    details.iter().try_fold(0_i64, |total, detail| {
        let line_total = detail
            .subtotal_pactado
            .unwrap_or(detail.cantidad * detail.precio_costo_pactado);
        if !line_total.is_finite() || line_total <= 0.0 {
            return Err(AppError::Validation(
                "La compra contiene un importe inválido.".to_string(),
            ));
        }
        total
            .checked_add(money_to_cents(line_total))
            .ok_or_else(|| {
                AppError::Validation("El total de la compra excede el monto permitido.".to_string())
            })
    })
}

fn resolve_purchase_tax_totals(
    tx: &Transaction<'_>,
    input: &RegistrarCompraInput,
    details: &[CompraDetalleInput],
) -> Result<(f64, f64, f64, f64, bool), AppError> {
    let configured_iva: Option<f64> = tx
        .query_row(
            "SELECT COALESCE(iva_porcentaje, ?2) FROM configuracion_general WHERE sucursal_id = ?1",
            params![input.sucursal_id.trim(), DEFAULT_IVA_PORCENTAJE],
            |row| row.get(0),
        )
        .optional()?;
    let iva_porcentaje = normalize_iva_porcentaje(
        input
            .iva_porcentaje
            .or(configured_iva)
            .unwrap_or(DEFAULT_IVA_PORCENTAJE),
    );
    let iva_rate = iva_rate_from_porcentaje(iva_porcentaje);
    let lines_cents = purchase_total_cents(details)?;
    let costo_base = match input.costo_base.as_deref().map(str::trim) {
        Some(v) if v.eq_ignore_ascii_case("SIN_IVA") => "SIN_IVA".to_string(),
        Some(v) if v.eq_ignore_ascii_case("CON_IVA") => "CON_IVA".to_string(),
        Some(v) if !v.is_empty() => {
            return Err(AppError::Validation(
                "La base de costo de la compra debe ser CON_IVA o SIN_IVA.".to_string(),
            ));
        }
        _ => crate::billing::company_captura_costo_base(tx)?,
    };
    let is_sin_iva = costo_base == "SIN_IVA";

    let (subtotal_cents, iva_cents, total_cents) = if is_sin_iva {
        let explicit_sub = input
            .subtotal_sin_iva
            .filter(|v| v.is_finite() && *v > 0.0)
            .map(money_to_cents);
        let explicit_tot = input
            .total_con_iva
            .filter(|v| v.is_finite() && *v > 0.0)
            .map(money_to_cents);
        match (explicit_sub, explicit_tot) {
            (Some(sub_c), Some(tot_c)) if tot_c >= sub_c => {
                let iva_c = input
                    .iva_total
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .map(money_to_cents)
                    .unwrap_or_else(|| (tot_c - sub_c).max(0));
                (sub_c, iva_c, tot_c)
            }
            _ => {
                let (iva_c, tot_c) = add_iva_cents(lines_cents, iva_rate);
                (lines_cents, iva_c, tot_c)
            }
        }
    } else {
        // CON_IVA: la suma de renglones YA incluye IVA; nunca se aplica IVA doble.
        let (sub_c, iva_c) = split_iva_included_cents(lines_cents, iva_rate);
        (sub_c, iva_c, lines_cents)
    };

    let subtotal_sin_iva = cents_to_money(subtotal_cents);
    let iva_total = cents_to_money(iva_cents);
    let total_con_iva = cents_to_money(total_cents);

    if subtotal_sin_iva <= 0.0 || total_con_iva <= 0.0 || total_con_iva + 0.01 < subtotal_sin_iva {
        return Err(AppError::Validation(
            "Los totales fiscales de la compra son inválidos.".to_string(),
        ));
    }

    Ok((subtotal_sin_iva, iva_total, total_con_iva, iva_porcentaje, is_sin_iva))
}

pub(crate) fn post_purchase(
    tx: &Transaction<'_>,
    input: &RegistrarCompraInput,
    posting: PurchasePosting<'_>,
) -> Result<PurchasePostingResult, AppError> {
    validate_purchase(input)?;
    let details = consolidate_purchase_lines(&input.detalles)?;
    let (subtotal_sin_iva, iva_total, total_con_iva, iva_porcentaje, costo_base_is_sin_iva) =
        resolve_purchase_tax_totals(tx, input, &details)?;
    let iva_rate = iva_rate_from_porcentaje(iva_porcentaje);
    if !total_con_iva.is_finite() || total_con_iva <= 0.0 {
        return Err(AppError::Validation(
            "La compra tiene un total inválido.".to_string(),
        ));
    }
    ensure_active_reference(tx, "proveedores", &input.proveedor_id, "proveedor")?;
    ensure_active_reference(tx, "sucursales", &input.sucursal_id, "sucursal")?;

    let condicion = input.condicion_pago.trim().to_uppercase();
    let vencimiento_custom = input.fecha_vencimiento_personalizada.as_deref().unwrap_or("");

    tx.execute(
        "
            INSERT INTO compras (
                id, proveedor_id, sucursal_id, fecha,
                subtotal_sin_iva, iva_total, total_con_iva, total, iva_porcentaje,
                condicion_pago, fecha_vencimiento, estado_pago,
                proyecto_id, sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9,
              CASE
                WHEN ?9 = 'CREDITO_15' THEN datetime(?4, '+15 days')
                WHEN ?9 = 'CREDITO_30' THEN datetime(?4, '+30 days')
                WHEN ?9 = 'CREDITO_60' THEN datetime(?4, '+60 days')
                WHEN ?9 = 'CREDITO_90' THEN datetime(?4, '+90 days')
                WHEN ?9 = 'CREDITO_PERSONALIZADO' AND ?12 != '' THEN ?12
                ELSE NULL
              END,
              CASE WHEN ?9 = 'CONTADO' THEN 'PAGADO' ELSE 'PENDIENTE' END,
              ?10, ?11, 0, datetime('now'))
        ",
        params![
            input.id.trim(),
            input.proveedor_id.trim(),
            input.sucursal_id.trim(),
            input.fecha.trim(),
            subtotal_sin_iva,
            iva_total,
            total_con_iva,
            iva_porcentaje,
            condicion,
            input.proyecto_id.as_deref(),
            generate_uuid_like(),
            vencimiento_custom,
        ],
    )
    .map_err(|error| map_write_error(error, "compra"))?;

    if condicion == "CONTADO" {
        tx.execute(
            "
            INSERT INTO pagos_compras (
                id, compra_id, monto, fecha, metodo_pago, afecta_caja,
                sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 'CONTADO', 0, ?5, 0, datetime('now'))
            ",
            params![
                generate_uuid_like(),
                input.id.trim(),
                total_con_iva,
                input.fecha.trim(),
                generate_uuid_like(),
            ],
        )
        .map_err(|error| map_write_error(error, "pago automatico de compra"))?;
    }

    for detail in &details {
        let product_supplier: Option<String> = tx
            .query_row(
                "
                SELECT proveedor_id
                FROM productos
                WHERE id = ?1 AND eliminado = 0
                ",
                [&detail.producto_id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(None);
        let product_supplier = product_supplier.ok_or_else(|| {
            AppError::Validation(format!(
                "El producto {} no existe o fue eliminado.",
                detail.producto_id
            ))
        })?;
        if posting.enforce_product_supplier && product_supplier.trim() != input.proveedor_id.trim()
        {
            return Err(AppError::Validation(format!(
                "El producto {} pertenece a otro proveedor y no puede recibirse en esta orden.",
                detail.producto_id
            )));
        }

        // Compras, recepciones de reabasto y entradas de almacén siempre operan
        // en la unidad base del inventario. Las conversiones comerciales se aplican
        // únicamente al vender o reservar mercancía desde mostrador.
        let stock_qty = detail.cantidad;
        let raw_unit_cost = if let Some(subtotal_pactado) = detail.subtotal_pactado {
            subtotal_pactado / stock_qty
        } else {
            detail.precio_costo_pactado
        };
        // OT-047 (D-19): la base interna del costo guardado es siempre CON IVA (4 decimales, D-2).
        let unit_cost = if costo_base_is_sin_iva {
            round_cost_4(raw_unit_cost * (1.0 + iva_rate))
        } else {
            round_cost_4(raw_unit_cost)
        };
        let (current_stock, current_cost) =
            inventory_average_cost(tx, &detail.producto_id, &input.sucursal_id)?;
        let new_stock = current_stock + stock_qty;
        let weighted_value = (current_stock * current_cost) + (stock_qty * unit_cost);
        if !new_stock.is_finite() || !weighted_value.is_finite() || new_stock <= 0.0 {
            return Err(AppError::Validation(
                "La compra excede la capacidad numérica permitida.".to_string(),
            ));
        }
        let new_average_cost = round_money(weighted_value / new_stock);
        if !new_average_cost.is_finite() || new_average_cost < 0.0 {
            return Err(AppError::Validation(
                "No se pudo calcular un costo promedio válido.".to_string(),
            ));
        }

        tx.execute(
            "
            INSERT INTO detalle_compras (
                id, compra_id, producto_id, cantidad, precio_costo_pactado,
                costo_promedio_resultante, sync_uuid, sincronizado, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, datetime('now'))
            ",
            params![
                detail.id.trim(),
                input.id.trim(),
                detail.producto_id,
                detail.cantidad,
                unit_cost,
                new_average_cost,
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "detalle de compra"))?;

        tx.execute(
            "
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio, precio_venta,
                precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
                eliminado, sincronizado, updated_at
            )
            VALUES (
                ?1, ?2, ?3, 5, ?4,
                COALESCE((SELECT precio_venta FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_distribuidor_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                COALESCE((SELECT precio_medio_mayoreo_con_iva FROM productos WHERE id = ?1), 0),
                ?5, ?6, ?7,
                0, 0, datetime('now')
            )
            ON CONFLICT(producto_id, sucursal_id) DO UPDATE SET
                stock = inventario_sucursal.stock + excluded.stock,
                costo_promedio = excluded.costo_promedio,
                tiene_caducidad = inventario_sucursal.tiene_caducidad OR excluded.tiene_caducidad,
                ultima_fecha_ingreso = COALESCE(excluded.ultima_fecha_ingreso, inventario_sucursal.ultima_fecha_ingreso),
                fecha_caducidad = COALESCE(excluded.fecha_caducidad, inventario_sucursal.fecha_caducidad),
                eliminado = 0,
                sincronizado = 0,
                updated_at = datetime('now')
            ",
            params![
                detail.producto_id,
                input.sucursal_id,
                stock_qty,
                new_average_cost,
                detail.tiene_caducidad,
                detail.ultima_fecha_ingreso.as_deref(),
                detail.fecha_caducidad.as_deref(),
            ],
        )
        .map_err(|error| map_write_error(error, "inventario"))?;

        tx.execute(
            "
            UPDATE productos
            SET precio_costo = CASE WHEN precio_costo <= 0 THEN ?1 ELSE precio_costo END,
                costo_promedio = CASE WHEN costo_promedio <= 0 THEN ?2 ELSE costo_promedio END,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?3
              AND (precio_costo <= 0 OR costo_promedio <= 0)
            ",
            params![unit_cost, new_average_cost, detail.producto_id],
        )
        .map_err(|error| map_write_error(error, "producto"))?;

        insertar_movimiento_inventario(
            tx,
            &detail.producto_id,
            &input.sucursal_id,
            "COMPRA",
            posting.movement_reference_type,
            posting.movement_reference_id,
            detail.cantidad,
            Some(unit_cost),
            Some(posting.actor_id),
            &input.fecha,
        )?;
    }

    Ok(PurchasePostingResult {
        total: total_con_iva,
        line_count: details.len(),
    })
}

pub(crate) fn validate_transfer(input: &RegistrarTraspasoInput) -> Result<(), AppError> {
    if input.id.trim().is_empty()
        || input.sucursal_origen_id.trim().is_empty()
        || input.sucursal_destino_id.trim().is_empty()
        || input.usuario_id.trim().is_empty()
        || input.fecha.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Datos incompletos para registrar traspaso.".to_string(),
        ));
    }
    if input.sucursal_origen_id.trim() == input.sucursal_destino_id.trim() {
        return Err(AppError::Validation(
            "La sucursal origen y destino no pueden ser la misma.".to_string(),
        ));
    }
    if input.detalles.is_empty() {
        return Err(AppError::Validation(
            "Agrega al menos un producto al traspaso.".to_string(),
        ));
    }
    for detail in &input.detalles {
        validate_transfer_line(detail)?;
    }
    Ok(())
}

pub(crate) fn consolidate_transfer_lines(
    details: &[TraspasoDetalleInput],
) -> Result<Vec<TraspasoDetalleInput>, AppError> {
    let mut index_by_product = HashMap::<String, usize>::new();
    let mut consolidated = Vec::<TraspasoDetalleInput>::new();

    for detail in details {
        validate_transfer_line(detail)?;
        let product_id = detail.producto_id.trim().to_string();
        if let Some(index) = index_by_product.get(&product_id).copied() {
            let quantity = consolidated[index].cantidad + detail.cantidad;
            if !quantity.is_finite() || quantity <= 0.0 {
                return Err(AppError::Validation(
                    "El traspaso excede la cantidad permitida para un producto.".to_string(),
                ));
            }
            consolidated[index].cantidad = quantity;
        } else {
            index_by_product.insert(product_id.clone(), consolidated.len());
            consolidated.push(TraspasoDetalleInput {
                id: detail.id.trim().to_string(),
                producto_id: product_id,
                cantidad: detail.cantidad,
            });
        }
    }
    Ok(consolidated)
}

pub(crate) fn validate_inventory_adjustment(
    input: &RegistrarMermaAjusteInput,
) -> Result<(), AppError> {
    if input.id.trim().is_empty()
        || input.producto_id.trim().is_empty()
        || input.sucursal_id.trim().is_empty()
        || input.usuario_id.trim().is_empty()
        || input.motivo.trim().is_empty()
        || input.fecha.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Datos incompletos para registrar merma/ajuste.".to_string(),
        ));
    }
    if !matches!(
        input.tipo_movimiento.as_str(),
        "MERMA" | "AJUSTE" | "AJUSTE_ENTRADA" | "AJUSTE_SALIDA"
    ) {
        return Err(AppError::Validation(
            "Tipo de movimiento inválido. Usa MERMA, AJUSTE_ENTRADA o AJUSTE_SALIDA.".to_string(),
        ));
    }
    if !input.cantidad.is_finite() || input.cantidad <= 0.0 {
        return Err(AppError::Validation(
            "La cantidad debe ser mayor que cero.".to_string(),
        ));
    }
    if normalize_plain_trim(&input.motivo).len() < 5 {
        return Err(AppError::Validation(
            "Captura un motivo claro para la merma o ajuste.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_purchase_order_transition(
    current_state: &str,
    target_state: &str,
) -> Result<(), AppError> {
    let current = current_state.trim().to_ascii_uppercase();
    let target = target_state.trim().to_ascii_uppercase();
    let allowed = current == target
        || matches!(
            (current.as_str(), target.as_str()),
            ("SUGERIDA", "CONFIRMADA")
                | ("SUGERIDA", "CANCELADA")
                | ("CONFIRMADA", "PARCIAL")
                | ("CONFIRMADA", "RECIBIDA")
                | ("CONFIRMADA", "CANCELADA")
                | ("PARCIAL", "PARCIAL")
                | ("PARCIAL", "RECIBIDA")
                | ("PARCIAL", "CANCELADA")
        );
    if allowed {
        Ok(())
    } else {
        Err(AppError::Conflict(format!(
            "La orden no puede cambiar de {current} a {target}."
        )))
    }
}

fn validate_purchase_line(detail: &CompraDetalleInput) -> Result<(), AppError> {
    if detail.id.trim().is_empty() {
        return Err(AppError::Validation(
            "Un detalle de compra no tiene identificador.".to_string(),
        ));
    }
    if detail.producto_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Un detalle de compra no tiene producto.".to_string(),
        ));
    }
    if !detail.cantidad.is_finite() || detail.cantidad <= 0.0 {
        return Err(AppError::Validation(
            "La cantidad debe ser mayor que cero.".to_string(),
        ));
    }
    if !detail.precio_costo_pactado.is_finite() || detail.precio_costo_pactado <= 0.0 {
        return Err(AppError::Validation(
            "El precio costo pactado debe ser mayor que cero.".to_string(),
        ));
    }
    if let Some(subtotal_pactado) = detail.subtotal_pactado {
        if !subtotal_pactado.is_finite() || subtotal_pactado <= 0.0 {
            return Err(AppError::Validation(
                "El subtotal pactado de la compra debe ser mayor que cero.".to_string(),
            ));
        }
    }
    Ok(())
}

fn validate_transfer_line(detail: &TraspasoDetalleInput) -> Result<(), AppError> {
    if detail.id.trim().is_empty() || detail.producto_id.trim().is_empty() {
        return Err(AppError::Validation(
            "Un detalle de traspaso está incompleto.".to_string(),
        ));
    }
    if !detail.cantidad.is_finite() || detail.cantidad <= 0.0 {
        return Err(AppError::Validation(
            "La cantidad de traspaso debe ser mayor que cero.".to_string(),
        ));
    }
    Ok(())
}

fn ensure_active_reference(
    tx: &Transaction<'_>,
    table: &str,
    id: &str,
    label: &str,
) -> Result<(), AppError> {
    let sql = match table {
        "proveedores" => "SELECT COUNT(*) FROM proveedores WHERE id = ?1 AND eliminado = 0",
        "sucursales" => "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
        _ => {
            return Err(AppError::Validation(
                "Referencia interna de compra inválida.".to_string(),
            ));
        }
    };
    let exists: i64 = tx.query_row(sql, [id.trim()], |row| row.get(0))?;
    if exists == 1 {
        Ok(())
    } else {
        Err(AppError::Validation(format!(
            "La selección de {label} ya no existe."
        )))
    }
}

fn inventory_average_cost(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
) -> Result<(f64, f64), AppError> {
    let product_cost: f64 = tx
        .query_row(
            "
            SELECT COALESCE(NULLIF(costo_promedio, 0), precio_costo, 0)
            FROM productos
            WHERE id = ?1
            ",
            [product_id],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(0.0);
    let inventory = tx
        .query_row(
            "
            SELECT stock, COALESCE(NULLIF(costo_promedio, 0), ?3)
            FROM inventario_sucursal
            WHERE producto_id = ?1 AND sucursal_id = ?2
            ",
            params![product_id, branch_id, product_cost],
            |row| Ok((row.get::<_, f64>(0)?, row.get::<_, f64>(1)?)),
        )
        .optional()?;
    Ok(inventory.unwrap_or((0.0, product_cost)))
}

fn valid_condicion_pago(condicion: &str) -> bool {
    matches!(
        condicion.trim(),
        "CONTADO" | "CREDITO_15" | "CREDITO_30" | "CREDITO_60" | "CREDITO_90" | "CREDITO_PERSONALIZADO"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn purchase_line(id: &str, quantity: f64, cost: f64) -> CompraDetalleInput {
        CompraDetalleInput {
            id: id.to_string(),
            producto_id: "PROD-1".to_string(),
            cantidad: quantity,
            precio_costo_pactado: cost,
            subtotal_pactado: None,
            tiene_caducidad: false,
            ultima_fecha_ingreso: None,
            fecha_caducidad: None,
        }
    }

    fn purchase_schema(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE proveedores (
                id TEXT PRIMARY KEY,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE sucursales (
                id TEXT PRIMARY KEY,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE productos (
                id TEXT PRIMARY KEY,
                proveedor_id TEXT NOT NULL,
                precio_costo REAL NOT NULL DEFAULT 0,
                costo_promedio REAL NOT NULL DEFAULT 0,
                precio_venta REAL NOT NULL DEFAULT 0,
                precio_distribuidor_con_iva REAL NOT NULL DEFAULT 0,
                precio_mayoreo_con_iva REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo_con_iva REAL NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE inventario_sucursal (
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                stock REAL NOT NULL,
                stock_minimo REAL NOT NULL DEFAULT 0,
                costo_promedio REAL NOT NULL DEFAULT 0,
                precio_venta REAL NOT NULL DEFAULT 0,
                precio_distribuidor REAL NOT NULL DEFAULT 0,
                precio_mayoreo REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo REAL NOT NULL DEFAULT 0,
                tiene_caducidad INTEGER NOT NULL DEFAULT 0,
                ultima_fecha_ingreso TEXT,
                fecha_caducidad TEXT,
                eliminado INTEGER NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT,
                PRIMARY KEY (producto_id, sucursal_id)
            );
            CREATE TABLE compras (
                id TEXT PRIMARY KEY,
                proveedor_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha TEXT NOT NULL,
                subtotal_sin_iva REAL NOT NULL DEFAULT 0,
                iva_total REAL NOT NULL DEFAULT 0,
                total_con_iva REAL NOT NULL DEFAULT 0,
                iva_porcentaje REAL NOT NULL DEFAULT 16,
                total REAL NOT NULL,
                condicion_pago TEXT NOT NULL DEFAULT 'CONTADO',
                fecha_vencimiento TEXT,
                estado_pago TEXT NOT NULL DEFAULT 'PENDIENTE',
                proyecto_id TEXT,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE pagos_compras (
                id TEXT PRIMARY KEY,
                compra_id TEXT NOT NULL,
                monto REAL NOT NULL,
                fecha TEXT NOT NULL,
                metodo_pago TEXT NOT NULL,
                afecta_caja INTEGER NOT NULL DEFAULT 0,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE configuracion_general (
                sucursal_id TEXT PRIMARY KEY,
                iva_porcentaje REAL NOT NULL DEFAULT 16
            );
            CREATE TABLE detalle_compras (
                id TEXT PRIMARY KEY,
                compra_id TEXT NOT NULL,
                producto_id TEXT NOT NULL,
                cantidad REAL NOT NULL,
                precio_costo_pactado REAL NOT NULL,
                costo_promedio_resultante REAL NOT NULL,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE movimientos_inventario (
                uuid TEXT PRIMARY KEY,
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                tipo TEXT NOT NULL,
                referencia_tipo TEXT NOT NULL,
                referencia_id TEXT NOT NULL,
                cantidad REAL NOT NULL,
                costo_unitario REAL,
                usuario_id TEXT,
                fecha TEXT NOT NULL,
                sincronizado INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO proveedores VALUES ('PROV-1', 0);
            INSERT INTO proveedores VALUES ('PROV-2', 0);
            INSERT INTO sucursales VALUES ('SUC-1', 0);
            INSERT INTO configuracion_general VALUES ('SUC-1', 16);
            INSERT INTO productos (
                id, proveedor_id, precio_costo, costo_promedio, precio_venta,
                precio_distribuidor_con_iva, precio_mayoreo_con_iva, precio_medio_mayoreo_con_iva,
                sincronizado, updated_at, eliminado
            ) VALUES ('PROD-1', 'PROV-1', 40, 40, 80, 0, 0, 0, 1, datetime('now'), 0);
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_venta, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                eliminado, sincronizado, updated_at
            ) VALUES ('PROD-1', 'SUC-1', 10, 1, 40, 80, 0, 0, 0, 0, 1, datetime('now'));
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn purchase_input(provider_id: &str) -> RegistrarCompraInput {
        RegistrarCompraInput {
            id: "COMPRA-1".to_string(),
            proveedor_id: provider_id.to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha: "2026-06-15T10:00:00".to_string(),
            condicion_pago: "CONTADO".to_string(),
            detalles: vec![purchase_line("DET-1", 10.0, 60.0)],
            proyecto_id: None,
            fecha_vencimiento_personalizada: None,
            orden_compra_id: None,
            subtotal_sin_iva: None,
            iva_total: None,
            total_con_iva: None,
            iva_porcentaje: None,
            costo_base: None,
            operacion_id: None,
        }
    }

    #[test]
    fn duplicate_purchase_lines_use_weighted_cost() -> Result<(), String> {
        let lines = consolidate_purchase_lines(&[
            purchase_line("D-1", 2.0, 50.0),
            purchase_line("D-2", 3.0, 60.0),
        ])
        .map_err(|error| error.to_string())?;
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].cantidad, 5.0);
        assert_eq!(lines[0].precio_costo_pactado, 56.0);
        assert_eq!(
            purchase_total_cents(&lines).map_err(|error| error.to_string())?,
            28_000
        );
        Ok(())
    }

    #[test]
    fn purchase_rejects_non_finite_accumulated_values() {
        let result = consolidate_purchase_lines(&[
            purchase_line("D-1", f64::MAX, 10.0),
            purchase_line("D-2", f64::MAX, 10.0),
        ]);
        assert!(result.is_err());
    }

    #[test]
    fn transfer_rejects_non_finite_accumulated_quantity() {
        let result = consolidate_transfer_lines(&[
            TraspasoDetalleInput {
                id: "D-1".to_string(),
                producto_id: "PROD-1".to_string(),
                cantidad: f64::MAX,
            },
            TraspasoDetalleInput {
                id: "D-2".to_string(),
                producto_id: "PROD-1".to_string(),
                cantidad: f64::MAX,
            },
        ]);
        assert!(result.is_err());
    }

    #[test]
    fn purchase_posting_updates_stock_average_cost_and_kardex_atomically() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        purchase_schema(&conn)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let input = purchase_input("PROV-1");
        let result = post_purchase(
            &tx,
            &input,
            PurchasePosting {
                actor_id: "USR-1",
                movement_reference_type: "COMPRA",
                movement_reference_id: "COMPRA-1",
                enforce_product_supplier: false,
            },
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let inventory: (f64, f64) = conn
            .query_row(
                "
                SELECT stock, costo_promedio
                FROM inventario_sucursal
                WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        let movement: (String, String, f64) = conn
            .query_row(
                "
                SELECT referencia_tipo, referencia_id, cantidad
                FROM movimientos_inventario
                LIMIT 1
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        // OT-047 (D-19): por defecto captura_costo_base = CON_IVA (10 x $60.00 = $600.00 con IVA).
        assert_eq!(result.total, 600.0);
        let fiscal_totals: (f64, f64, f64, f64) = conn
            .query_row(
                "SELECT subtotal_sin_iva, iva_total, total_con_iva, iva_porcentaje FROM compras WHERE id = 'COMPRA-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(fiscal_totals, (517.24, 82.76, 600.0, 16.0));
        assert_eq!(inventory, (20.0, 50.0));
        assert_eq!(
            movement,
            ("COMPRA".to_string(), "COMPRA-1".to_string(), 10.0)
        );
        Ok(())
    }

    #[test]
    fn reabasto_supplier_mismatch_rolls_back_purchase() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        purchase_schema(&conn)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let input = purchase_input("PROV-2");
        let result = post_purchase(
            &tx,
            &input,
            PurchasePosting {
                actor_id: "USR-1",
                movement_reference_type: "ORDEN_COMPRA",
                movement_reference_id: "ORDEN-1",
                enforce_product_supplier: true,
            },
        );
        assert!(result.is_err());
        tx.rollback().map_err(|error| error.to_string())?;

        let purchases: i64 = conn
            .query_row("SELECT COUNT(*) FROM compras", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let stock: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(purchases, 0);
        assert_eq!(stock, 10.0);
        Ok(())
    }

    #[test]
    fn purchase_order_state_cannot_move_backwards_or_reopen() {
        assert!(validate_purchase_order_transition("SUGERIDA", "CONFIRMADA").is_ok());
        assert!(validate_purchase_order_transition("CONFIRMADA", "RECIBIDA").is_ok());
        assert!(validate_purchase_order_transition("CONFIRMADA", "SUGERIDA").is_err());
        assert!(validate_purchase_order_transition("RECIBIDA", "CONFIRMADA").is_err());
        assert!(validate_purchase_order_transition("CANCELADA", "CONFIRMADA").is_err());
    }

    #[test]
    fn purchase_rejects_epoch_timestamp_for_fecha() {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string()).unwrap();
        purchase_schema(&mut conn).unwrap();
        let tx = conn.transaction().unwrap();
        let mut input = purchase_input("PROV-1");
        input.fecha = "1756742400".to_string();
        let msg = match post_purchase(
            &tx,
            &input,
            PurchasePosting {
                actor_id: "USR-1",
                movement_reference_type: "COMPRA",
                movement_reference_id: "COMPRA-1",
                enforce_product_supplier: false,
            },
        ) {
            Ok(_) => panic!("Se esperaba error con fecha epoch"),
            Err(e) => e.to_string(),
        };
        assert!(
            msg.contains("ISO 8601"),
            "Error debe mencionar ISO 8601: {}",
            msg
        );
    }

    #[test]
    fn purchase_accepts_iso8601_fecha_for_post_purchase() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        purchase_schema(&mut conn)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let input = purchase_input("PROV-1");
        post_purchase(
            &tx,
            &input,
            PurchasePosting {
                actor_id: "USR-1",
                movement_reference_type: "COMPRA",
                movement_reference_id: "COMPRA-1",
                enforce_product_supplier: false,
            },
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        let fecha: String = conn
            .query_row(
                "SELECT fecha FROM compras WHERE id = 'COMPRA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert!(
            fecha.starts_with("2026-"),
            "fecha debe ser ISO 8601, obtuvo: {}",
            fecha
        );
        Ok(())
    }
}
