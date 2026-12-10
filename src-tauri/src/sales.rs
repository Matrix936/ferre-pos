use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;

use crate::audit;
use crate::credit::decrease_customer_debt;
use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::inventory::insertar_movimiento_inventario;
use crate::money::{
    cents_to_money, normalize_money, round_money, try_money_to_cents,
};
use crate::products::{
    apply_active_promotion, precio_base_por_cantidad, precio_por_tipo_cliente, query_producto_con_stock,
    ProductoConStock,
};
use crate::traceability::{consume_for_sale, restore_from_sale};
use crate::validation::{normalize_plain_trim, normalize_title_trim, round_quantity};
use crate::verify_password_and_migrate;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleLineInput {
    pub id: String,
    pub producto_id: String,
    #[serde(default)]
    pub descripcion: Option<String>,
    pub cantidad: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub precio_venta_pactado: f64,
    #[serde(default)]
    pub tipo_precio_vendido: Option<String>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub precio_original: Option<f64>,
    #[serde(default)]
    pub descuento_aplicado: Option<f64>,
    #[serde(default)]
    pub origen_precio_base: Option<String>,
    #[serde(default)]
    pub unidad: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterSaleInput {
    pub id: String,
    pub usuario_id: String,
    pub sucursal_id: String,
    pub fecha: String,
    pub metodo_pago: String,
    pub cliente_id: Option<String>,
    #[serde(default)]
    pub cliente_rapido_nombre: Option<String>,
    #[serde(default)]
    pub cliente_rapido_telefono: Option<String>,
    #[serde(default)]
    pub cliente_rapido_domicilio: Option<String>,
    #[serde(default)]
    pub requiere_factura: bool,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub efectivo_recibido: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub cambio_entregado: Option<f64>,
    #[serde(default)]
    pub diverse_authorized_user_id: Option<String>,
    #[serde(default)]
    pub diverse_authorization_secret: Option<String>,
    #[serde(default)]
    pub diverse_authorization_reason: Option<String>,
    pub detalles: Vec<SaleLineInput>,
    #[serde(default)]
    pub proyecto_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SaleActor {
    pub id: String,
    pub branch_id: String,
    pub role: String,
}

#[derive(Debug)]
pub struct CancelSaleInput {
    pub sale_id: String,
    pub authorized_user_id: String,
    pub authorization_secret: String,
    pub reason: String,
    pub cancelled_at: String,
    pub reintegrar_stock: bool,
    pub devolver_dinero: bool,
    pub metodo_devolucion: Option<String>,
}

pub fn validate_register_sale(input: &RegisterSaleInput) -> Result<(), AppError> {
    if input.id.trim().is_empty() {
        return Err(AppError::Validation(
            "La venta necesita identificador interno.".to_string(),
        ));
    }
    if input.usuario_id.trim().is_empty() {
        return Err(AppError::Validation(
            "La venta necesita usuario.".to_string(),
        ));
    }
    if input.sucursal_id.trim().is_empty() {
        return Err(AppError::Validation(
            "La venta necesita sucursal.".to_string(),
        ));
    }
    if input.fecha.trim().is_empty() {
        return Err(AppError::Validation("La venta necesita fecha.".to_string()));
    }
    if !matches!(
        input.metodo_pago.as_str(),
        "EFECTIVO" | "TARJETA" | "TRANSFERENCIA" | "CREDITO"
    ) {
        return Err(AppError::Validation("Método de pago inválido.".to_string()));
    }
    if input.metodo_pago == "CREDITO"
        && input
            .cliente_id
            .as_ref()
            .map(|id| id.trim().is_empty())
            .unwrap_or(true)
    {
        return Err(AppError::Validation(
            "Selecciona un cliente para venta a crédito.".to_string(),
        ));
    }
    if input.detalles.is_empty() {
        return Err(AppError::Validation(
            "Agrega al menos un producto al carrito.".to_string(),
        ));
    }

    for detail in &input.detalles {
        if detail.id.trim().is_empty() {
            return Err(AppError::Validation(
                "Un detalle de venta no tiene identificador.".to_string(),
            ));
        }
        if detail.producto_id.trim().is_empty() {
            return Err(AppError::Validation(
                "Un detalle de venta no tiene producto.".to_string(),
            ));
        }
        if !detail.cantidad.is_finite() || detail.cantidad <= 0.0 {
            return Err(AppError::Validation(
                "La cantidad de venta debe ser mayor a cero.".to_string(),
            ));
        }
        if !detail.precio_venta_pactado.is_finite() || detail.precio_venta_pactado < 0.0 {
            return Err(AppError::Validation(
                "El precio de venta pactado no puede ser negativo.".to_string(),
            ));
        }
    }

    validate_optional_money(
        input.efectivo_recibido,
        "El efectivo recibido no puede ser negativo.",
    )?;
    validate_optional_money(
        input.cambio_entregado,
        "El cambio entregado no puede ser negativo.",
    )
}

pub fn consolidate_sale_lines(details: &[SaleLineInput]) -> Result<Vec<SaleLineInput>, AppError> {
    let mut index_by_product: HashMap<String, usize> = HashMap::new();
    let mut consolidated: Vec<SaleLineInput> = Vec::new();

    for detail in details {
        let product_id = detail.producto_id.trim().to_string();
        if product_id.is_empty() {
            return Err(AppError::Validation(
                "Un detalle de venta no tiene producto.".to_string(),
            ));
        }

        if product_id == "VENTA-DIVERSA" {
            consolidated.push(SaleLineInput {
                id: detail.id.trim().to_string(),
                producto_id: product_id,
                descripcion: detail.descripcion.clone(),
                cantidad: detail.cantidad,
                precio_venta_pactado: detail.precio_venta_pactado,
                tipo_precio_vendido: detail.tipo_precio_vendido.clone(),
                precio_original: detail.precio_original,
                descuento_aplicado: detail.descuento_aplicado,
                origen_precio_base: detail.origen_precio_base.clone(),
                unidad: detail.unidad.clone(),
            });
            continue;
        }

        if let Some(index) = index_by_product.get(&product_id).copied() {
            let existing = &mut consolidated[index];
            existing.cantidad += detail.cantidad;
            if existing
                .descripcion
                .as_ref()
                .map(|value| value.trim().is_empty())
                .unwrap_or(true)
            {
                existing.descripcion = detail.descripcion.clone();
            }
            if !existing.cantidad.is_finite() {
                return Err(AppError::Validation(
                    "La cantidad acumulada de un producto no es válida.".to_string(),
                ));
            }
        } else {
            index_by_product.insert(product_id.clone(), consolidated.len());
            consolidated.push(SaleLineInput {
                id: detail.id.trim().to_string(),
                producto_id: product_id,
                descripcion: detail.descripcion.clone(),
                cantidad: detail.cantidad,
                precio_venta_pactado: detail.precio_venta_pactado,
                tipo_precio_vendido: detail.tipo_precio_vendido.clone(),
                precio_original: detail.precio_original,
                descuento_aplicado: detail.descuento_aplicado,
                origen_precio_base: detail.origen_precio_base.clone(),
                unidad: detail.unidad.clone(),
            });
        }
    }

    Ok(consolidated)
}

pub fn register_sale(
    conn: &mut Connection,
    actor: &SaleActor,
    mut sale: RegisterSaleInput,
) -> Result<(), AppError> {
    sale.detalles = consolidate_sale_lines(&sale.detalles)?;
    validate_register_sale(&sale)?;
    if actor.id != sale.usuario_id || actor.branch_id != sale.sucursal_id {
        return Err(AppError::Auth(
            "No puedes registrar ventas para otro usuario o sucursal.".to_string(),
        ));
    }

    let tx = conn.transaction()?;
    let user_role: String = tx
        .query_row(
            "
            SELECT role
            FROM usuarios
            WHERE id = ?1
              AND eliminado = 0
              AND COALESCE(activo, 1) = 1
            ",
            [&sale.usuario_id],
            |row| row.get(0),
        )
        .map_err(|_| {
            AppError::Auth("El usuario de la venta ya no existe o está bloqueado.".to_string())
        })?;

    let branch_exists: i64 = tx.query_row(
        "SELECT COUNT(*) FROM sucursales WHERE id = ?1 AND eliminado = 0",
        [&sale.sucursal_id],
        |row| row.get(0),
    )?;
    if branch_exists != 1 {
        return Err(AppError::Validation(
            "La sucursal de la venta ya no existe.".to_string(),
        ));
    }

    let open_cash_session_id: String = tx
        .query_row(
            "
            SELECT id
            FROM cajas_sesiones
            WHERE usuario_id = ?1
              AND sucursal_id = ?2
              AND estado = 'ABIERTA'
            ORDER BY fecha_apertura DESC
            LIMIT 1
            ",
            params![sale.usuario_id, sale.sucursal_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Conflict(
                "No puedes vender sin una caja ABIERTA. Abre caja para continuar.".to_string(),
            )
        })?;

    let mut calculated_lines: Vec<CalculatedSaleLine> = Vec::new();
    let mut total_cents = 0_i64;

    let (cliente_dias_credito, cliente_tipo): (i64, Option<String>) = if let Some(ref cliente_id) = sale.cliente_id {
        tx.query_row(
            "SELECT COALESCE(dias_credito, 0), COALESCE(tipo_cliente, 'CONSUMIDOR') FROM clientes WHERE id = ?1",
            [cliente_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .unwrap_or((0, None))
    } else {
        (0, None)
    };

    let (mayoreo_global, articulo_diverso_tope_linea, articulo_diverso_tope_venta, permitir_precio_manual_todos, permite_vender_bajo_costo): (f64, f64, f64, bool, bool) = tx
        .query_row(
            "SELECT COALESCE(mayoreo_global, 0), COALESCE(articulo_diverso_tope_linea, 0), COALESCE(articulo_diverso_tope_venta, 0), COALESCE(permitir_precio_manual_todos, 1), COALESCE(permitir_venta_bajo_costo_general, 0) FROM configuracion_general WHERE sucursal_id = ?1",
            [&sale.sucursal_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get::<_, i64>(3)? == 1, row.get::<_, i64>(4)? == 1)),
        )
        .optional()?
        .unwrap_or((0.0, 0.0, 0.0, true, false));

    let mut articulo_diverso_max_linea = 0.0_f64;
    let mut articulo_diverso_total = 0.0_f64;

    for line in &sale.detalles {
        let mut product: ProductoConStock =
            query_producto_con_stock(&tx, &line.producto_id, &sale.sucursal_id, false).map_err(
                |_| {
                    AppError::Validation(format!(
                        "El producto {} no existe en el inventario de la sucursal.",
                        line.producto_id
                    ))
                },
            )?;

        if !product.a_granel && (line.cantidad - line.cantidad.round()).abs() > 0.000_001 {
            return Err(AppError::Validation(format!(
                "El producto {} no se vende a granel y requiere una cantidad entera.",
                product.descripcion
            )));
        }

        let diverse_sale = product.clave_producto == "VENTA_DIVERSA";
        let captured_description = line
            .descripcion
            .as_ref()
            .map(|value| normalize_title_trim(value))
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| product.descripcion.clone());
        let (server_price, sold_price_type, original_price, applied_discount) = if diverse_sale {
            if line.precio_venta_pactado <= 0.0 {
                return Err(AppError::Validation(
                    "El artículo diverso requiere un precio mayor a cero.".to_string(),
                ));
            }
            if captured_description.trim().is_empty()
                || captured_description.eq_ignore_ascii_case("Artículo diverso")
                || captured_description.eq_ignore_ascii_case("Articulo diverso")
            {
                return Err(AppError::Validation(
                    "El artículo diverso requiere una descripción específica.".to_string(),
                ));
            }
            let price = round_money(line.precio_venta_pactado);
            let line_total = line.cantidad * price;
            if !line_total.is_finite() {
                return Err(AppError::Validation(
                    "El total del artículo diverso excede el rango monetario permitido."
                        .to_string(),
                ));
            }
            articulo_diverso_total = articulo_diverso_total + line_total;
            articulo_diverso_max_linea = articulo_diverso_max_linea.max(line_total);
            (price, "DIVERSO".to_string(), price, 0.0)
        } else if line.origen_precio_base.as_deref() == Some("MANUAL") {
            if line.precio_venta_pactado <= 0.0 {
                return Err(AppError::Validation(
                    "El precio personalizado debe ser mayor a cero.".to_string(),
                ));
            }
            let manual_price = round_money(line.precio_venta_pactado);
            if !permitir_precio_manual_todos && !is_admin_role(&user_role) {
                return Err(AppError::Auth(
                    "No tienes permiso para aplicar precios personalizados.".to_string(),
                ));
            }
            if product.costo_promedio > 0.0 && manual_price + 0.001 < product.costo_promedio && !permite_vender_bajo_costo {
                return Err(AppError::Validation(format!(
                    "El precio personalizado (${:.2}) para {} no puede ser menor al costo del producto (${:.2}).",
                    manual_price, product.descripcion, product.costo_promedio
                )));
            }
            (manual_price, "MANUAL".to_string(), manual_price, 0.0)
        } else {
            let (base_price, base_type) = {
                let tier_from_line = line.tipo_precio_vendido.as_deref().and_then(|tpv| {
                    let base = tpv.strip_suffix("+PROMO").unwrap_or(tpv);
                    match base {
                        "MAYOREO" | "MEDIO_MAYOREO" | "DISTRIBUIDOR" => Some(base),
                        _ => None,
                    }
                });
                if let Some(tier) = tier_from_line {
                    precio_por_tipo_cliente(&product, tier)
                } else {
                    match &cliente_tipo {
                        Some(tipo) if tipo != "CONSUMIDOR" => {
                            let (tipo_precio, tipo_nombre) = precio_por_tipo_cliente(&product, tipo);
                            if tipo_nombre != "MOSTRADOR" {
                                (tipo_precio, tipo_nombre)
                            } else {
                                precio_base_por_cantidad(&product, line.cantidad, mayoreo_global)
                            }
                        }
                        _ => precio_base_por_cantidad(&product, line.cantidad, mayoreo_global),
                    }
                }
            };
            product.precio_venta = base_price;
            apply_active_promotion(&tx, &mut product)?;
            let final_price = round_money(product.precio_venta);
            if product.precio_minimo_venta > 0.0
                && final_price + 0.0001 < product.precio_minimo_venta
                && !(product.promocion_id.is_some() && product.permite_perdida)
            {
                return Err(AppError::Validation(format!(
                    "El precio de venta (${:.2}) para {} es menor al mínimo configurado (${:.2}).",
                    final_price, product.descripcion, product.precio_minimo_venta
                )));
            }
            let price_type = if product.promocion_id.is_some() {
                format!("{base_type}+PROMO")
            } else {
                base_type
            };
            (
                final_price,
                price_type,
                base_price,
                round_money((base_price - final_price).max(0.0)),
            )
        };

        let line_cents = try_money_to_cents(line.cantidad * server_price).map_err(|_| {
            AppError::Validation(
                "El total de una línea de la venta excede el rango monetario permitido."
                    .to_string(),
            )
        })?;
        total_cents = total_cents.checked_add(line_cents).ok_or_else(|| {
            AppError::Validation(
                "El total de la venta excede el monto máximo permitido.".to_string(),
            )
        })?;
        calculated_lines.push(CalculatedSaleLine {
            id: line.id.clone(),
            product_id: line.producto_id.clone(),
            description: captured_description,
            quantity: line.cantidad,
            factor_conversion: product.factor_conversion,
            server_price,
            unit_cost: round_money(product.costo_promedio),
            sold_price_type,
            original_price,
            applied_discount,
            allows_negative_stock: product.ventas_negativas,
            unidad_venta: line
                .unidad
                .as_deref()
                .map(normalize_title_trim)
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| product.unidad_venta.clone()),
            is_virtual: diverse_sale,
        });
    }

    let total = cents_to_money(total_cents);
    let requiere_autorizacion_diverso = !is_admin_role(&user_role)
        && ((articulo_diverso_tope_linea > 0.0
            && articulo_diverso_max_linea > articulo_diverso_tope_linea)
            || (articulo_diverso_tope_venta > 0.0
                && articulo_diverso_total > articulo_diverso_tope_venta));
    if requiere_autorizacion_diverso {
        validate_diverse_sale_authorization(&tx, &sale, &sale.sucursal_id)?;
    }
    let (cash_received, change_given) = calculate_cash_payment(&sale, total)?;
    apply_credit_charge(&tx, &sale, &user_role, total)?;
    insert_sale_header(&tx, &sale, total, cash_received, change_given)?;
    if sale.metodo_pago == "CREDITO" && cliente_dias_credito > 0 {
        tx.execute(
            "UPDATE ventas SET fecha_vencimiento = datetime(?1, '+' || ?2 || ' days') WHERE id = ?3",
            params![sale.fecha, cliente_dias_credito, sale.id],
        )
        .map_err(|error| map_write_error(error, "venta"))?;
    }
    if sale.metodo_pago == "EFECTIVO" {
        update_open_cash_expected(&tx, &open_cash_session_id, total)?;
    }

    for line in &calculated_lines {
        insert_sale_line(&tx, &sale.id, line)?;
        if !line.is_virtual {
            decrease_inventory(&tx, &sale.sucursal_id, line)?;
            consume_for_sale(
                &tx,
                &line.product_id,
                &sale.sucursal_id,
                stock_quantity(line.quantity, line.factor_conversion),
                &sale.id,
                &sale.usuario_id,
            )?;
            insertar_movimiento_inventario(
                &tx,
                &line.product_id,
                &sale.sucursal_id,
                "VENTA",
                "VENTA",
                &sale.id,
                -stock_quantity(line.quantity, line.factor_conversion),
                Some(line.unit_cost),
                Some(&sale.usuario_id),
                &sale.fecha,
            )?;
        }
    }

    tx.commit()?;
    Ok(())
}

pub fn cancel_sale(
    conn: &mut Connection,
    actor: &SaleActor,
    mut input: CancelSaleInput,
) -> Result<(), AppError> {
    input.sale_id = input.sale_id.trim().to_string();
    input.authorized_user_id = input.authorized_user_id.trim().to_string();
    input.reason = normalize_plain_trim(&input.reason);
    input.cancelled_at = input.cancelled_at.trim().to_string();
    validate_cancel_sale(&input)?;

    let tx = conn.transaction()?;
    let (branch_id, payment_method, total, status, customer_id): (
        String,
        String,
        f64,
        String,
        Option<String>,
    ) = tx
        .query_row(
            "
            SELECT sucursal_id, metodo_pago, total, estado, cliente_id
            FROM ventas
            WHERE id = ?1
            ",
            [&input.sale_id],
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
        .map_err(|_| AppError::Validation("La venta indicada no existe.".to_string()))?;
    if !total.is_finite() || total <= 0.0 {
        return Err(AppError::Validation(
            "La venta tiene un total inválido y no puede cancelarse automáticamente.".to_string(),
        ));
    }
    if status == "CANCELADA" {
        return Err(AppError::Conflict(
            "La venta ya fue cancelada previamente.".to_string(),
        ));
    }
    ensure_branch_scope(actor, &branch_id)?;

    let invoice_status: Option<String> = tx
        .query_row(
            "
            SELECT estado
            FROM facturas_emitidas
            WHERE venta_id = ?1
            ORDER BY fecha_emision DESC
            LIMIT 1
            ",
            [&input.sale_id],
            |row| row.get(0),
        )
        .optional()?;
    if matches!(invoice_status.as_deref(), Some("TIMBRADA")) {
        return Err(AppError::Conflict(
            "No puedes cancelar una venta con factura TIMBRADA. Primero cancela el CFDI ante el SAT/PAC."
                .to_string(),
        ));
    }

    let devoluciones_count: i64 = tx
        .query_row(
            "
            SELECT COUNT(*)
            FROM devoluciones
            WHERE venta_id = ?1 AND estado = 'REGISTRADA' AND eliminado = 0
            ",
            [&input.sale_id],
            |row| row.get(0),
        )?;
    if devoluciones_count > 0 {
        return Err(AppError::Conflict(
            "No puedes cancelar una venta que ya tiene devoluciones registradas.".to_string(),
        ));
    }

    validate_cancellation_authorizer(&tx, &input.authorized_user_id, &input.authorization_secret, &branch_id, total, &actor.id, &actor.role)?;
    let auto_autorizado = !is_admin_role(&actor.role) && input.authorized_user_id == actor.id;
    let cash_session_id: Option<String> = tx
        .query_row(
            "
            SELECT id
            FROM cajas_sesiones
            WHERE sucursal_id = ?1
              AND usuario_id = ?2
              AND estado = 'ABIERTA'
            ORDER BY fecha_apertura DESC
            LIMIT 1
            ",
            params![branch_id, actor.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| {
            AppError::Conflict(
                "No se puede consultar la sesión de caja.".to_string(),
            )
        })?;
    if input.devolver_dinero && cash_session_id.is_none() {
        return Err(AppError::Conflict(
            "No se puede devolver dinero sin caja ABIERTA para el usuario en sesión."
                .to_string(),
        ));
    }

    let affected_sale = tx
        .execute(
            "
            UPDATE ventas
            SET estado = 'CANCELADA',
                usuario_autorizo_cancelacion_id = ?2,
                motivo_cancelacion = ?3,
                fecha_cancelacion = ?4,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?1 AND estado = 'COMPLETADA'
            ",
            params![
                input.sale_id,
                input.authorized_user_id,
                input.reason,
                input.cancelled_at
            ],
        )
        .map_err(|error| map_write_error(error, "venta"))?;
    if affected_sale != 1 {
        return Err(AppError::Conflict(
            "La venta cambió de estado antes de cancelar. Actualiza e intenta de nuevo."
                .to_string(),
        ));
    }

    tx.execute(
        "
        UPDATE facturas_emitidas
        SET estado = 'CANCELADA',
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE venta_id = ?1 AND estado = 'PENDIENTE'
        ",
        [&input.sale_id],
    )
    .map_err(|error| map_write_error(error, "factura"))?;

    if input.reintegrar_stock {
        let sale_lines = load_cancellable_lines(&tx, &input.sale_id)?;
        if sale_lines.is_empty() {
            return Err(AppError::Conflict(
                "La venta no contiene productos y no puede cancelarse automáticamente.".to_string(),
            ));
        }
        for (product_id, quantity, unit_cost, factor_conversion) in sale_lines {
            if product_id == "VENTA-DIVERSA" {
                continue;
            }
            let stock_qty = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
                quantity * factor_conversion
            } else {
                quantity
            };
            restore_from_sale(
                &tx,
                &product_id,
                &branch_id,
                stock_qty,
                &input.sale_id,
                &input.authorized_user_id,
                "DISPONIBLE",
                None,
                None,
            )?;
            tx.execute(
                "
                INSERT INTO inventario_sucursal (
                    producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                    precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                    eliminado, sincronizado, updated_at
                )
                VALUES (?1, ?2, ?3, 0, ?4,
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
                params![product_id, branch_id, stock_qty, unit_cost],
            )
            .map_err(|error| map_write_error(error, "inventario"))?;
            insertar_movimiento_inventario(
                &tx,
                &product_id,
                &branch_id,
                "CANCELACION_VENTA",
                "VENTA",
                &input.sale_id,
                stock_qty,
                Some(unit_cost),
                Some(&input.authorized_user_id),
                &input.cancelled_at,
            )?;
        }
    }

    if input.devolver_dinero && payment_method == "CREDITO" {
        let customer_id = customer_id.ok_or_else(|| {
            AppError::Conflict(
                "La venta a crédito no tiene cliente asociado; no se aplicó la cancelación."
                    .to_string(),
            )
        })?;
        decrease_customer_debt(
            &tx,
            &customer_id,
            total,
            "la cancelación de la venta a crédito",
        )?;
    }

    if input.devolver_dinero {
        let session_id = cash_session_id.as_deref().ok_or_else(|| {
            AppError::Conflict(
                "No se puede devolver dinero sin caja ABIERTA para el usuario en sesión."
                    .to_string(),
            )
        })?;
        if payment_method == "EFECTIVO" {
            let affected_cash = tx.execute(
                "
                UPDATE cajas_sesiones
                SET monto_esperado = ROUND(monto_esperado - ?1, 2),
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = ?2 AND estado = 'ABIERTA'
                ",
                params![total, session_id],
            )?;
            if affected_cash != 1 {
                return Err(AppError::Conflict(
                    "La caja cambió de estado durante la cancelación.".to_string(),
                ));
            }
        }

        let effective_method = input.metodo_devolucion.as_deref().unwrap_or(&payment_method);
        let movement_reason = if effective_method == "EFECTIVO" {
            format!("DEVOLUCIÓN EN VENTA #{} - {}", input.sale_id, input.reason)
        } else {
            format!(
                "DEVOLUCIÓN CONTABLE EN VENTA #{} ({}) - {}",
                input.sale_id, effective_method, input.reason
            )
        };
        tx.execute(
            "
            INSERT INTO caja_movimientos (
                id, sesion_id, tipo, monto, motivo, origen, afecta_efectivo,
                sync_uuid, sincronizado, updated_at
            )
            VALUES (?1, ?2, 'EGRESO', ?3, ?4, ?5, 0, ?6, 0, datetime('now'))
            ",
            params![
                generate_uuid_like(),
                session_id,
                total,
                movement_reason,
                "CANCELACION_VENTA",
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "movimiento de caja"))?;
    }

    if !input.devolver_dinero && payment_method == "EFECTIVO" {
        if let Some(ref session_id) = cash_session_id {
            tx.execute(
                "
                INSERT INTO caja_movimientos (
                    id, sesion_id, tipo, monto, motivo, origen, afecta_efectivo,
                    sync_uuid, sincronizado, updated_at
                )
                VALUES (?1, ?2, 'INGRESO', ?3, ?4, ?5, 1, ?6, 0, datetime('now'))
                ",
                params![
                    generate_uuid_like(),
                    session_id,
                    total,
                    format!("RETENCIÓN POR CANCELACIÓN SIN REEMBOLSO - VENTA #{} - {}", input.sale_id, input.reason),
                    "CANCELACION_SIN_REEMBOLSO",
                    generate_uuid_like()
                ],
            )
            .map_err(|error| map_write_error(error, "movimiento de caja"))?;
        } else {
            audit::record(
                &tx,
                "VENTA",
                &input.sale_id,
                "CANCELACION_SIN_REEMBOLSO",
                &format!("EFECTIVO retenido sin sesión de caja asignable - REVISAR CONCILIACIÓN - Monto: ${total:.2}"),
                &input.authorized_user_id,
                Some(&branch_id),
                &serde_json::json!({
                    "monto": total,
                    "tipo": "RETENCION_SIN_SESION",
                    "metodo_pago": payment_method,
                }).to_string(),
            )?;
        }
    }

    if auto_autorizado {
        audit::record(
            &tx,
            "VENTA",
            &input.sale_id,
            "CANCELACION_AUTO_AUTORIZADA",
            &format!("Auto-autorizada por USUARIO {} con monto ${:.2}", actor.id, total),
            &actor.id,
            Some(&branch_id),
            r#"{"auto_autorizado":true}"#,
        )?;
    }

    tx.commit()?;
    Ok(())
}

fn validate_cancel_sale(input: &CancelSaleInput) -> Result<(), AppError> {
    if input.sale_id.is_empty() {
        return Err(AppError::Validation(
            "Falta el identificador de la venta.".to_string(),
        ));
    }
    if input.authorized_user_id.is_empty()
        || input.authorization_secret.trim().is_empty()
        || input.reason.is_empty()
        || input.cancelled_at.is_empty()
    {
        return Err(AppError::Validation(
            "La cancelación requiere usuario autorizador, contraseña/PIN, motivo y fecha."
                .to_string(),
        ));
    }
    if input.reason.len() < 5 {
        return Err(AppError::Validation(
            "Captura un motivo de cancelación más claro.".to_string(),
        ));
    }
    if input.devolver_dinero && input.metodo_devolucion.as_deref().unwrap_or("").is_empty() {
        return Err(AppError::Validation(
            "Selecciona un método de devolución para cancelar la venta.".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_authorizer_password(
    tx: &rusqlite::Transaction<'_>,
    authorized_user_id: &str,
    authorization_secret: &str,
    sale_branch_id: &str,
    require_admin: bool,
) -> Result<(), AppError> {
    let (role, branch_id, password): (String, String, String) = tx
        .query_row(
            "
            SELECT role, sucursal_id, password_hash
            FROM usuarios
            WHERE id = ?1
              AND eliminado = 0
              AND COALESCE(activo, 1) = 1
            ",
            [authorized_user_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| {
            AppError::Auth("El usuario autorizador no existe o está bloqueado.".to_string())
        })?;
    if require_admin && !is_admin_role(&role) {
        return Err(AppError::Auth(
            "Solo un ADMIN o SUPERADMIN puede autorizar cancelaciones.".to_string(),
        ));
    }
    if require_admin && !role.eq_ignore_ascii_case("SUPERADMIN") && branch_id != sale_branch_id {
        return Err(AppError::Auth(
            "El ADMIN autorizador solo puede cancelar ventas de su propia sucursal.".to_string(),
        ));
    }
    if !verify_password_and_migrate(
        tx,
        authorized_user_id,
        authorization_secret,
        &password,
    )? {
        return Err(AppError::Auth(
            "Contraseña/PIN de autorización inválido.".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_cancellation_authorizer(
    tx: &rusqlite::Transaction<'_>,
    authorized_user_id: &str,
    authorization_secret: &str,
    sale_branch_id: &str,
    sale_total: f64,
    session_user_id: &str,
    session_user_role: &str,
) -> Result<(), AppError> {
    let same_user = authorized_user_id == session_user_id;
    if same_user && !is_admin_role(session_user_role) {
        let (permitir, monto_max): (bool, f64) = tx
            .query_row(
                "SELECT COALESCE(permitir_cancelacion_usuario, 0), COALESCE(monto_max_cancelacion_usuario, 0) FROM configuracion_general WHERE sucursal_id = ?1",
                [sale_branch_id],
                |row| Ok((row.get::<_, i64>(0)? == 1, row.get(1)?)),
            )
            .optional()?
            .unwrap_or((false, 0.0));
        if permitir && sale_total <= monto_max {
            return validate_authorizer_password(tx, authorized_user_id, authorization_secret, sale_branch_id, false);
        }
        return Err(AppError::Auth(
            "Esta operación excede el monto permitido para auto-autorización. Se requiere que un ADMIN o SUPERADMIN inicie la cancelación desde su propia sesión.".to_string(),
        ));
    }
    validate_authorizer_password(tx, authorized_user_id, authorization_secret, sale_branch_id, true)
}

fn load_cancellable_lines(
    tx: &rusqlite::Transaction<'_>,
    sale_id: &str,
) -> Result<Vec<(String, f64, f64, f64)>, AppError> {
    let mut statement = tx.prepare(
        "
        SELECT dv.producto_id, dv.cantidad, dv.costo_unitario_pactado,
               COALESCE(NULLIF(p.factor_conversion, 0), 1.0)
        FROM detalle_ventas dv
        INNER JOIN productos p ON p.id = dv.producto_id
        WHERE dv.venta_id = ?1
        ",
    )?;
    let rows = statement.query_map([sale_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
        ))
    })?;
    let mut result = Vec::new();
    for row in rows {
        let (product_id, quantity, unit_cost, factor_conversion) = row?;
        result.push((product_id, quantity, unit_cost, factor_conversion));
    }
    Ok(result)
}

fn ensure_branch_scope(actor: &SaleActor, branch_id: &str) -> Result<(), AppError> {
    if actor.role.eq_ignore_ascii_case("SUPERADMIN") || actor.branch_id == branch_id {
        Ok(())
    } else {
        Err(AppError::Auth(
            "No tienes permisos para consultar información de otra sucursal.".to_string(),
        ))
    }
}

struct CalculatedSaleLine {
    id: String,
    product_id: String,
    description: String,
    quantity: f64,
    factor_conversion: f64,
    server_price: f64,
    unit_cost: f64,
    sold_price_type: String,
    original_price: f64,
    applied_discount: f64,
    allows_negative_stock: bool,
    unidad_venta: String,
    is_virtual: bool,
}

fn stock_quantity(quantity: f64, factor_conversion: f64) -> f64 {
    let result = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
        quantity * factor_conversion
    } else {
        quantity
    };
    round_quantity(result)
}

fn calculate_cash_payment(
    sale: &RegisterSaleInput,
    total: f64,
) -> Result<(Option<f64>, Option<f64>), AppError> {
    if sale.metodo_pago != "EFECTIVO" {
        return Ok((None, None));
    }

    let received = normalize_money(
        sale.efectivo_recibido.unwrap_or(total),
        "El efectivo recibido",
        false,
    )?;
    if received + 0.0001 < total {
        return Err(AppError::Validation(
            "El efectivo recibido es insuficiente para cubrir el total de la venta.".to_string(),
        ));
    }
    let change = round_money(received - total);
    if let Some(client_change) = sale.cambio_entregado {
        if (round_money(client_change) - change).abs() > 0.01 {
            return Err(AppError::Validation(
                "El cambio recibido no coincide con el total calculado por el backend.".to_string(),
            ));
        }
    }
    Ok((Some(received), Some(change)))
}

fn validate_diverse_sale_authorization(
    tx: &rusqlite::Transaction<'_>,
    sale: &RegisterSaleInput,
    branch_id: &str,
) -> Result<(), AppError> {
    let authorized_user_id = sale
        .diverse_authorized_user_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Auth(
                "La venta con artículo diverso excede el tope permitido y requiere autorizador."
                    .to_string(),
            )
        })?;
    let authorization_secret = sale
        .diverse_authorization_secret
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Auth(
                "Captura la contraseña o PIN del autorizador para aprobar el artículo diverso."
                    .to_string(),
            )
        })?;
    let authorization_reason = sale
        .diverse_authorization_reason
        .as_deref()
        .map(normalize_plain_trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Validation(
                "Captura un motivo claro para autorizar el artículo diverso.".to_string(),
            )
        })?;
    if authorization_reason.len() < 5 {
        return Err(AppError::Validation(
            "Captura un motivo claro para autorizar el artículo diverso.".to_string(),
        ));
    }

    let (role, authorizer_branch_id, password_hash): (String, String, String) = tx
        .query_row(
            "
            SELECT role, sucursal_id, password_hash
            FROM usuarios
            WHERE id = ?1
              AND eliminado = 0
              AND COALESCE(activo, 1) = 1
            ",
            [authorized_user_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| {
            AppError::Auth("El usuario autorizador no existe o está bloqueado.".to_string())
        })?;
    if !is_admin_role(&role) {
        return Err(AppError::Auth(
            "Solo ADMIN o SUPERADMIN pueden autorizar artículos diversos fuera de tope."
                .to_string(),
        ));
    }
    if !matches!(role.to_ascii_uppercase().as_str(), "SUPERADMIN")
        && authorizer_branch_id != branch_id
    {
        return Err(AppError::Auth(
            "El ADMIN autorizador solo puede aprobar ventas de su propia sucursal.".to_string(),
        ));
    }
    if !verify_password_and_migrate(
        tx,
        authorized_user_id,
        authorization_secret,
        &password_hash,
    )? {
        return Err(AppError::Auth(
            "La contraseña o PIN del autorizador es inválido.".to_string(),
        ));
    }

    Ok(())
}

fn apply_credit_charge(
    tx: &rusqlite::Transaction<'_>,
    sale: &RegisterSaleInput,
    user_role: &str,
    total: f64,
) -> Result<(), AppError> {
    if sale.metodo_pago != "CREDITO" {
        return Ok(());
    }
    if !is_admin_role(user_role) {
        return Err(AppError::Auth(
            "Solo ADMIN o SUPERADMIN pueden registrar ventas a crédito.".to_string(),
        ));
    }
    let customer_id = sale
        .cliente_id
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Validation("Selecciona un cliente para venta a crédito.".to_string())
        })?;

    let (credit_limit, current_balance): (f64, f64) = tx
        .query_row(
            "
            SELECT limite_credito, saldo_deudor
            FROM clientes
            WHERE id = ?1 AND eliminado = 0
            ",
            [customer_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| AppError::Validation("El cliente seleccionado no existe.".to_string()))?;
    if credit_limit <= 0.0 {
        return Err(AppError::Validation(
            "El cliente no tiene crédito autorizado.".to_string(),
        ));
    }
    if round_money(current_balance + total) > round_money(credit_limit) {
        return Err(AppError::Validation(
            "La venta supera el límite de crédito del cliente.".to_string(),
        ));
    }

    let affected = tx
        .execute(
            "
            UPDATE clientes
            SET saldo_deudor = ROUND(saldo_deudor + ?1, 2),
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?2
              AND eliminado = 0
              AND limite_credito > 0
              AND ROUND(saldo_deudor + ?1, 2) <= ROUND(limite_credito, 2)
            ",
            params![total, customer_id],
        )
        .map_err(|error| map_write_error(error, "cliente"))?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "No se pudo autorizar el crédito porque el saldo del cliente cambió. Actualiza e intenta de nuevo."
                .to_string(),
        ));
    }
    Ok(())
}

fn insert_sale_header(
    tx: &rusqlite::Transaction<'_>,
    sale: &RegisterSaleInput,
    total: f64,
    cash_received: Option<f64>,
    change_given: Option<f64>,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO ventas (
            id, usuario_id, sucursal_id, fecha, total, metodo_pago, efectivo_recibido,
            cambio_entregado, cliente_id, estado, cliente_rapido_nombre, cliente_rapido_telefono,
            cliente_rapido_domicilio, requiere_factura, proyecto_id,
            usuario_autorizo_diverso_id, motivo_autorizacion_diverso,
            sync_uuid, sincronizado, updated_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'COMPLETADA',
            ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 0, datetime('now')
        )
        ",
        params![
            sale.id,
            sale.usuario_id,
            sale.sucursal_id,
            sale.fecha,
            total,
            sale.metodo_pago,
            cash_received,
            change_given,
            sale.cliente_id,
            sale.cliente_rapido_nombre
                .as_ref()
                .map(|value| normalize_title_trim(value))
                .filter(|value| !value.is_empty()),
            sale.cliente_rapido_telefono
                .as_ref()
                .map(|value| normalize_plain_trim(value))
                .filter(|value| !value.is_empty()),
            sale.cliente_rapido_domicilio
                .as_ref()
                .map(|value| normalize_title_trim(value))
                .filter(|value| !value.is_empty()),
            if sale.requiere_factura { 1 } else { 0 },
            sale.proyecto_id.as_deref(),
            sale.diverse_authorized_user_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty()),
            sale.diverse_authorization_reason
                .as_deref()
                .map(normalize_plain_trim)
                .filter(|value| !value.is_empty()),
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "venta"))?;
    Ok(())
}

fn insert_sale_line(
    tx: &rusqlite::Transaction<'_>,
    sale_id: &str,
    line: &CalculatedSaleLine,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO detalle_ventas (
            id, venta_id, producto_id, cantidad, precio_venta_pactado,
            costo_unitario_pactado, tipo_precio_vendido, precio_original,
            descuento_aplicado, producto_descripcion, unidad_venta, sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, datetime('now'))
        ",
        params![
            line.id,
            sale_id,
            line.product_id,
            line.quantity,
            line.server_price,
            line.unit_cost,
            line.sold_price_type,
            line.original_price,
            line.applied_discount,
            line.description,
            line.unidad_venta,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "detalle de venta"))?;
    Ok(())
}

fn update_open_cash_expected(
    tx: &rusqlite::Transaction<'_>,
    cash_session_id: &str,
    amount: f64,
) -> Result<(), AppError> {
    let affected = tx.execute(
        "
        UPDATE cajas_sesiones
        SET monto_esperado = ROUND(monto_esperado + ?1, 2),
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?2 AND estado = 'ABIERTA'
        ",
        params![amount, cash_session_id],
    )?;
    if affected != 1 {
        return Err(AppError::Conflict(
            "La caja cambió de estado durante la venta.".to_string(),
        ));
    }
    Ok(())
}

fn decrease_inventory(
    tx: &rusqlite::Transaction<'_>,
    branch_id: &str,
    line: &CalculatedSaleLine,
) -> Result<(), AppError> {
    if line.product_id == "VENTA-DIVERSA" {
        return Ok(());
    }
    let qty = stock_quantity(line.quantity, line.factor_conversion);
    let affected = if line.allows_negative_stock {
        tx.execute(
            "
            UPDATE inventario_sucursal
            SET stock = stock - ?1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE producto_id = ?2
              AND sucursal_id = ?3
              AND (stock - ?1) >= -ABS(COALESCE(stock_minimo, 0)) * 2
            ",
            params![qty, line.product_id, branch_id],
        )
    } else {
        tx.execute(
            "
            UPDATE inventario_sucursal
            SET stock = stock - ?1,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE producto_id = ?2
              AND sucursal_id = ?3
              AND stock >= ?1
            ",
            params![qty, line.product_id, branch_id],
        )
    }
    .map_err(|error| map_write_error(error, "inventario"))?;

    if affected != 1 {
        return Err(AppError::Conflict(format!(
            "Stock insuficiente para producto {}. Operación cancelada.",
            line.product_id
        )));
    }
    Ok(())
}

pub(crate) fn is_admin_role(role: &str) -> bool {
    matches!(role.to_ascii_uppercase().as_str(), "ADMIN" | "SUPERADMIN")
}

fn validate_optional_money(value: Option<f64>, message: &str) -> Result<(), AppError> {
    if let Some(amount) = value {
        if !amount.is_finite() || amount < 0.0 {
            return Err(AppError::Validation(message.to_string()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_sale_test_schema(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE usuarios (
                id TEXT PRIMARY KEY,
                role TEXT NOT NULL,
                sucursal_id TEXT NOT NULL DEFAULT 'SUC-1',
                password_hash TEXT NOT NULL DEFAULT '1234',
                activo INTEGER NOT NULL DEFAULT 1,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE sucursales (
                id TEXT PRIMARY KEY,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE cajas_sesiones (
                id TEXT PRIMARY KEY,
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha_apertura TEXT NOT NULL,
                monto_esperado REAL NOT NULL DEFAULT 0,
                estado TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT
            );
            CREATE TABLE productos (
                id TEXT PRIMARY KEY,
                codigo_barras TEXT,
                codigo_proveedor TEXT,
                proveedor_id TEXT,
                clave_producto TEXT,
                descripcion TEXT,
                marca_id TEXT,
                categoria_id TEXT,
                unidad_id TEXT,
                costo_promedio REAL,
                precio_costo REAL,
                precio_venta REAL,
                sat_clave_prod_serv TEXT,
                sat_clave_unidad TEXT,
                mayoreo_apartir REAL DEFAULT 0,
                a_granel INTEGER DEFAULT 0,
                no_en_catalogo INTEGER DEFAULT 0,
                ventas_negativas INTEGER DEFAULT 0,
                requiere_trazabilidad INTEGER DEFAULT 0,
                caducidad TEXT,
                descripcion_catalogo TEXT,
                unidad_compra TEXT DEFAULT '',
                unidad_venta TEXT DEFAULT '',
                factor_conversion REAL DEFAULT 1,
                margen_mercado TEXT DEFAULT '',
                caja_inner REAL DEFAULT 0,
                caja_master REAL DEFAULT 0,
                precio_base REAL DEFAULT 0,
                precio_minimo_venta REAL DEFAULT 0,
                es_alta_rotacion INTEGER DEFAULT 0,
                precio_distribuidor_con_iva REAL DEFAULT 0,
                precio_mayoreo_con_iva REAL DEFAULT 0,
                precio_publico_con_iva REAL DEFAULT 0,
                precio_medio_mayoreo_con_iva REAL DEFAULT 0,
                precio_distribuidor_sin_iva REAL DEFAULT 0,
                precio_mayoreo_sin_iva REAL DEFAULT 0,
                precio_publico_sin_iva REAL DEFAULT 0,
                precio_medio_mayoreo_sin_iva REAL DEFAULT 0,
                familia_codigo TEXT DEFAULT '',
                familia_descripcion TEXT DEFAULT '',
                peso_kg REAL DEFAULT 0,
                volumen_cm3 REAL DEFAULT 0,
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
            CREATE TABLE configuracion_general (
                sucursal_id TEXT PRIMARY KEY,
                mayoreo_global REAL NOT NULL DEFAULT 0,
                articulo_diverso_tope_linea REAL NOT NULL DEFAULT 0,
                articulo_diverso_tope_venta REAL NOT NULL DEFAULT 0,
                promociones_acumulables INTEGER NOT NULL DEFAULT 0,
                permitir_precio_manual_todos INTEGER NOT NULL DEFAULT 1,
                permitir_venta_bajo_costo_general INTEGER NOT NULL DEFAULT 0,
                permitir_devolucion_usuario INTEGER NOT NULL DEFAULT 0,
                monto_max_devolucion_usuario REAL NOT NULL DEFAULT 0,
                permitir_cancelacion_usuario INTEGER NOT NULL DEFAULT 0,
                monto_max_cancelacion_usuario REAL NOT NULL DEFAULT 0
            );
            CREATE TABLE producto_trazabilidad (
                id TEXT PRIMARY KEY,
                producto_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                tipo TEXT NOT NULL,
                identificador TEXT NOT NULL,
                cantidad REAL NOT NULL,
                estado TEXT NOT NULL,
                referencia_tipo TEXT,
                referencia_id TEXT,
                usuario_id TEXT,
                fecha TEXT,
                observaciones TEXT,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE promociones (
                id TEXT PRIMARY KEY,
                nombre TEXT,
                tipo_descuento TEXT,
                valor REAL,
                permite_perdida INTEGER NOT NULL DEFAULT 0,
                activo INTEGER,
                eliminado INTEGER,
                fecha_inicio TEXT,
                fecha_fin TEXT,
                producto_id TEXT,
                categoria_id TEXT,
                marca TEXT,
                updated_at TEXT
            );
            CREATE TABLE promocion_sucursales (
                promocion_id TEXT,
                sucursal_id TEXT,
                eliminado INTEGER DEFAULT 0
            );
            CREATE TABLE promociones_perdida_permitida (
                promocion_id TEXT NOT NULL,
                producto_id TEXT,
                sucursal_id TEXT,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE clientes (
                id TEXT PRIMARY KEY,
                limite_credito REAL NOT NULL DEFAULT 0,
                saldo_deudor REAL NOT NULL DEFAULT 0,
                eliminado INTEGER NOT NULL DEFAULT 0,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT
            );
            CREATE TABLE ventas (
                id TEXT PRIMARY KEY,
                usuario_id TEXT NOT NULL,
                sucursal_id TEXT NOT NULL,
                fecha TEXT NOT NULL,
                total REAL NOT NULL,
                metodo_pago TEXT NOT NULL,
                efectivo_recibido REAL,
                cambio_entregado REAL,
                cliente_id TEXT,
                estado TEXT NOT NULL,
                cliente_rapido_nombre TEXT,
                cliente_rapido_telefono TEXT,
                cliente_rapido_domicilio TEXT,
                requiere_factura INTEGER NOT NULL DEFAULT 0,
                proyecto_id TEXT,
                usuario_autorizo_diverso_id TEXT,
                motivo_autorizacion_diverso TEXT,
                usuario_autorizo_cancelacion_id TEXT,
                motivo_cancelacion TEXT,
                fecha_cancelacion TEXT,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE detalle_ventas (
                id TEXT PRIMARY KEY,
                venta_id TEXT NOT NULL,
                producto_id TEXT NOT NULL,
                cantidad REAL NOT NULL,
                precio_venta_pactado REAL NOT NULL,
                costo_unitario_pactado REAL NOT NULL,
                tipo_precio_vendido TEXT,
                precio_original REAL,
                descuento_aplicado REAL,
                producto_descripcion TEXT,
                unidad_venta TEXT,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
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
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE facturas_emitidas (
                id TEXT PRIMARY KEY,
                venta_id TEXT NOT NULL,
                estado TEXT NOT NULL,
                fecha_emision TEXT,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT
            );
            CREATE TABLE devoluciones (
                id TEXT PRIMARY KEY,
                venta_id TEXT NOT NULL,
                estado TEXT NOT NULL DEFAULT 'REGISTRADA',
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE caja_movimientos (
                id TEXT PRIMARY KEY,
                sesion_id TEXT NOT NULL,
                tipo TEXT NOT NULL,
                monto REAL NOT NULL,
                motivo TEXT NOT NULL,
                origen TEXT NOT NULL DEFAULT 'MANUAL',
                afecta_efectivo INTEGER NOT NULL DEFAULT 1,
                sync_uuid TEXT NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE marcas (id TEXT PRIMARY KEY, nombre TEXT);
            CREATE TABLE categorias (id TEXT PRIMARY KEY, nombre TEXT);
            CREATE TABLE unidades (id TEXT PRIMARY KEY, nombre TEXT);
            INSERT INTO marcas (id, nombre) VALUES ('MARCA-TEST', 'Marca');
            INSERT INTO categorias (id, nombre) VALUES ('CAT-TEST', 'Herramientas');
            INSERT INTO unidades (id, nombre) VALUES ('UNI-TEST', 'Pieza');
            INSERT INTO usuarios (id, role) VALUES ('USR-1', 'ADMIN');
            INSERT INTO sucursales (id) VALUES ('SUC-1');
            INSERT INTO configuracion_general (
                sucursal_id, mayoreo_global, articulo_diverso_tope_linea,
                articulo_diverso_tope_venta, promociones_acumulables
            ) VALUES ('SUC-1', 0, 0, 0, 0);
            INSERT INTO cajas_sesiones (
                id, usuario_id, sucursal_id, fecha_apertura, monto_esperado,
                estado, sincronizado, updated_at
            ) VALUES (
                'CAJA-1', 'USR-1', 'SUC-1', '2026-06-14T08:00:00',
                0, 'ABIERTA', 1, datetime('now')
            );
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
                descripcion, marca_id, categoria_id, unidad_id,
                costo_promedio, precio_costo, precio_venta, sat_clave_prod_serv,
                sat_clave_unidad, a_granel, ventas_negativas, requiere_trazabilidad,
                unidad_compra, unidad_venta, factor_conversion, margen_mercado,
                caja_inner, caja_master, precio_base, precio_minimo_venta,
                es_alta_rotacion, precio_distribuidor_con_iva, precio_mayoreo_con_iva,
                precio_publico_con_iva, precio_medio_mayoreo_con_iva,
                precio_distribuidor_sin_iva, precio_mayoreo_sin_iva,
                precio_publico_sin_iva, precio_medio_mayoreo_sin_iva,
                familia_codigo, familia_descripcion, peso_kg, volumen_cm3, eliminado
            ) VALUES (
                'PROD-1', '750000000001', 'P-1', 'PROV-1', 'MARTILLO',
                'Martillo', 'MARCA-TEST', 'CAT-TEST', 'UNI-TEST', 30, 30,
                50, '27111602', 'H87', 0, 0, 0,
                'Caja', 'Pieza', 1, '', 0, 0, 50, 45,
                0, 40, 42, 50, 48, 34.48, 36.21, 43.10, 41.38,
'', '', 0, 0, 0
            );
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto,
                descripcion, marca_id, categoria_id, unidad_id,
                costo_promedio, precio_costo, precio_venta, sat_clave_prod_serv,
                sat_clave_unidad, a_granel, no_en_catalogo, ventas_negativas,
                requiere_trazabilidad, unidad_compra, unidad_venta,
                factor_conversion, margen_mercado, caja_inner, caja_master,
                precio_base, precio_minimo_venta, es_alta_rotacion,
                precio_distribuidor_con_iva, precio_mayoreo_con_iva,
                precio_publico_con_iva, precio_medio_mayoreo_con_iva,
                precio_distribuidor_sin_iva, precio_mayoreo_sin_iva,
                precio_publico_sin_iva, precio_medio_mayoreo_sin_iva,
                familia_codigo, familia_descripcion, peso_kg, volumen_cm3, eliminado
            ) VALUES (
                'VENTA-DIVERSA', 'VENTA-DIVERSA', 'VENTA-DIVERSA', 'PROV-1', 'VENTA_DIVERSA',
                'Artículo diverso', 'MARCA-TEST', 'CAT-TEST', 'UNI-TEST', 0, 0,
                0, '01010101', 'H87', 1, 1, 1,
                0, 'Caja', 'Pieza', 1, '', 0, 0, 0, 45,
                0, 40, 42, 50, 48, 34.48, 36.21, 43.10, 41.38,
                '', '', 0, 0, 0
            );
            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_venta, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
                eliminado, sincronizado, updated_at
            ) VALUES ('PROD-1', 'SUC-1', 5, 1, 30, 50, 40, 42, 48, 0, NULL, NULL, 0, 1, datetime('now'));
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn test_actor() -> SaleActor {
        SaleActor {
            id: "USR-1".to_string(),
            branch_id: "SUC-1".to_string(),
            role: "ADMIN".to_string(),
        }
    }

    fn valid_cancellation() -> CancelSaleInput {
        CancelSaleInput {
            sale_id: "VENTA-1".to_string(),
            authorized_user_id: "USR-1".to_string(),
            authorization_secret: "1234".to_string(),
            reason: "Error de captura".to_string(),
            cancelled_at: "2026-06-14T10:30:00".to_string(),
            reintegrar_stock: true,
            devolver_dinero: true,
            metodo_devolucion: Some("EFECTIVO".to_string()),
        }
    }

    fn insert_diverse_only_sale(conn: &Connection, venta_id: &str, total: f64) -> Result<(), String> {
        conn.execute(
            "
            INSERT INTO ventas (
                id, usuario_id, sucursal_id, fecha, total, metodo_pago,
                efectivo_recibido, cambio_entregado, cliente_id, estado,
                requiere_factura, sync_uuid, sincronizado, updated_at
            ) VALUES (?1, 'USR-1', 'SUC-1', '2026-06-14T10:00:00', ?2, 'EFECTIVO',
                ?2, 0, NULL, 'COMPLETADA',
                0, 'SYNC-DIVERSA', 0, datetime('now'))
            ",
            params![venta_id, total],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO detalle_ventas (
                id, venta_id, producto_id, cantidad, precio_venta_pactado,
                costo_unitario_pactado, tipo_precio_vendido, precio_original,
                descuento_aplicado, producto_descripcion, unidad_venta,
                sync_uuid, sincronizado, updated_at
            ) VALUES (
                ?1, ?2, 'VENTA-DIVERSA', 1, ?3,
                0, 'DIVERSO', ?3, 0, 'Corte de manguera', 'Pieza',
                'SYNC-DIVERSA-DET', 0, datetime('now')
            )
            ",
            params![format!("{}-DET-1", venta_id), venta_id, total],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn valid_sale() -> RegisterSaleInput {
        RegisterSaleInput {
            id: "VENTA-1".to_string(),
            usuario_id: "USR-1".to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha: "2026-06-14T10:00:00".to_string(),
            metodo_pago: "EFECTIVO".to_string(),
            cliente_id: None,
            cliente_rapido_nombre: None,
            cliente_rapido_telefono: None,
            cliente_rapido_domicilio: None,
            requiere_factura: false,
            efectivo_recibido: Some(100.0),
            cambio_entregado: Some(10.0),
            diverse_authorized_user_id: None,
            diverse_authorization_secret: None,
            diverse_authorization_reason: None,
            proyecto_id: None,
            detalles: vec![SaleLineInput {
                id: "DET-1".to_string(),
                producto_id: "PROD-1".to_string(),
                descripcion: None,
                cantidad: 1.0,
                precio_venta_pactado: 90.0,
                tipo_precio_vendido: None,
                precio_original: None,
                descuento_aplicado: None,
                origen_precio_base: None,
                unidad: None,
            }],
        }
    }

    #[test]
    fn rejects_unknown_payment_method() {
        let mut input = valid_sale();
        input.metodo_pago = "CHEQUE".to_string();
        assert!(validate_register_sale(&input).is_err());
    }

    #[test]
    fn credit_requires_customer() {
        let mut input = valid_sale();
        input.metodo_pago = "CREDITO".to_string();
        assert!(validate_register_sale(&input).is_err());
    }

    #[test]
    fn duplicate_products_are_consolidated_before_stock_validation() -> Result<(), String> {
        let details = vec![
            SaleLineInput {
                id: "DET-1".to_string(),
                producto_id: " PROD-1 ".to_string(),
                descripcion: None,
                cantidad: 1.25,
                precio_venta_pactado: 10.0,
                tipo_precio_vendido: None,
                precio_original: None,
                descuento_aplicado: None,
                origen_precio_base: None,
                unidad: None,
            },
            SaleLineInput {
                id: "DET-2".to_string(),
                producto_id: "PROD-1".to_string(),
                descripcion: None,
                cantidad: 2.75,
                precio_venta_pactado: 10.0,
                tipo_precio_vendido: None,
                precio_original: None,
                descuento_aplicado: None,
                origen_precio_base: None,
                unidad: None,
            },
        ];

        let consolidated = consolidate_sale_lines(&details).map_err(|error| error.to_string())?;
        assert_eq!(consolidated.len(), 1);
        assert_eq!(consolidated[0].producto_id, "PROD-1");
        assert_eq!(consolidated[0].cantidad, 4.0);
        Ok(())
    }

    #[test]
    fn diverse_lines_are_not_consolidated() -> Result<(), String> {
        let details = vec![
            SaleLineInput {
                id: "DET-1".to_string(),
                producto_id: "VENTA-DIVERSA".to_string(),
                descripcion: Some("Corte de manguera".to_string()),
                cantidad: 1.0,
                precio_venta_pactado: 25.0,
                tipo_precio_vendido: Some("DIVERSO".to_string()),
                precio_original: Some(25.0),
                descuento_aplicado: Some(0.0),
                origen_precio_base: None,
                unidad: None,
            },
            SaleLineInput {
                id: "DET-2".to_string(),
                producto_id: "VENTA-DIVERSA".to_string(),
                descripcion: Some("Empaque especial".to_string()),
                cantidad: 2.0,
                precio_venta_pactado: 15.0,
                tipo_precio_vendido: Some("DIVERSO".to_string()),
                precio_original: Some(15.0),
                descuento_aplicado: Some(0.0),
                origen_precio_base: None,
                unidad: None,
            },
        ];

        let consolidated = consolidate_sale_lines(&details).map_err(|error| error.to_string())?;
        assert_eq!(consolidated.len(), 2);
        assert_eq!(consolidated[0].descripcion.as_deref(), Some("Corte de manguera"));
        assert_eq!(consolidated[1].descripcion.as_deref(), Some("Empaque especial"));
        Ok(())
    }

    #[test]
    fn invalid_accumulated_quantity_is_rejected() {
        let details = vec![
            SaleLineInput {
                id: "DET-1".to_string(),
                producto_id: "PROD-1".to_string(),
                descripcion: None,
                cantidad: f64::MAX,
                precio_venta_pactado: 10.0,
                tipo_precio_vendido: None,
                precio_original: None,
                descuento_aplicado: None,
                origen_precio_base: None,
                unidad: None,
            },
            SaleLineInput {
                id: "DET-2".to_string(),
                producto_id: "PROD-1".to_string(),
                descripcion: None,
                cantidad: f64::MAX,
                precio_venta_pactado: 10.0,
                tipo_precio_vendido: None,
                precio_original: None,
                descuento_aplicado: None,
                origen_precio_base: None,
                unidad: None,
            },
        ];
        assert!(consolidate_sale_lines(&details).is_err());
    }

    #[test]
    fn sale_uses_server_price_and_updates_stock_atomically() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.detalles[0].cantidad = 2.0;
        sale.detalles[0].precio_venta_pactado = 1.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let (total, price, stock, movement): (f64, f64, f64, f64) = conn
            .query_row(
                "
                SELECT v.total, d.precio_venta_pactado, i.stock, m.cantidad
                FROM ventas v
                INNER JOIN detalle_ventas d ON d.venta_id = v.id
                INNER JOIN inventario_sucursal i ON i.producto_id = d.producto_id
                INNER JOIN movimientos_inventario m ON m.referencia_id = v.id
                WHERE v.id = 'VENTA-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(total, 100.0);
        assert_eq!(price, 50.0);
        assert_eq!(stock, 3.0);
        assert_eq!(movement, -2.0);
        Ok(())
    }

    #[test]
    fn insufficient_stock_rolls_back_sale_detail_and_kardex() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.detalles[0].cantidad = 6.0;
        sale.efectivo_recibido = Some(300.0);
        sale.cambio_entregado = Some(0.0);

        let result = register_sale(&mut conn, &test_actor(), sale);
        assert!(result.is_err());

        let sale_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM ventas", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let detail_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM detalle_ventas", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let movement_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        let stock: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(sale_count, 0);
        assert_eq!(detail_count, 0);
        assert_eq!(movement_count, 0);
        assert_eq!(stock, 5.0);
        Ok(())
    }

    #[test]
    fn non_bulk_product_rejects_fractional_quantity_without_writes() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.detalles[0].cantidad = 1.5;
        sale.efectivo_recibido = Some(75.0);
        sale.cambio_entregado = Some(0.0);

        let result = register_sale(&mut conn, &test_actor(), sale);
        assert!(result.is_err());
        let sale_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM ventas", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(sale_count, 0);
        Ok(())
    }

    #[test]
    fn cash_cancellation_restores_stock_and_expected_cash_once() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let expected_after_sale: f64 = conn
            .query_row(
                "SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(expected_after_sale, 100.0);

        cancel_sale(&mut conn, &test_actor(), valid_cancellation())
            .map_err(|error| error.to_string())?;

        let (status, stock, expected_cash): (String, f64, f64) = conn
            .query_row(
                "
                SELECT v.estado, i.stock, c.monto_esperado
                FROM ventas v
                INNER JOIN inventario_sucursal i ON i.producto_id = 'PROD-1'
                INNER JOIN cajas_sesiones c ON c.id = 'CAJA-1'
                WHERE v.id = 'VENTA-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        let cash_movements: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM caja_movimientos WHERE afecta_efectivo = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let inventory_movements: i64 = conn
            .query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "CANCELADA");
        assert_eq!(stock, 5.0);
        assert_eq!(expected_cash, 0.0);
        assert_eq!(cash_movements, 1);
        assert_eq!(inventory_movements, 2);

        let second_result = cancel_sale(&mut conn, &test_actor(), valid_cancellation());
        assert!(second_result.is_err());
        let stock_after_second_attempt: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(stock_after_second_attempt, 5.0);
        Ok(())
    }

    #[test]
    fn traced_serial_is_sold_and_restored_with_the_sale_transaction() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        conn.execute(
            "UPDATE productos SET requiere_trazabilidad = 1 WHERE id = 'PROD-1'",
            [],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO producto_trazabilidad (
                id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
                fecha, sync_uuid, sincronizado, updated_at, eliminado
            ) VALUES (
                'TRACE-1', 'PROD-1', 'SUC-1', 'SERIAL', 'SERIAL-001', 1,
                'DISPONIBLE', datetime('now'), 'TRACE-SYNC-1', 1, datetime('now'), 0
            )
            ",
            [],
        )
        .map_err(|error| error.to_string())?;

        let mut sale = valid_sale();
        sale.efectivo_recibido = Some(50.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let sold_trace: (String, f64, String) = conn
            .query_row(
                "
                SELECT estado, cantidad, referencia_id
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(
            sold_trace,
            ("VENDIDO".to_string(), 0.0, "VENTA-1".to_string())
        );

        cancel_sale(&mut conn, &test_actor(), valid_cancellation())
            .map_err(|error| error.to_string())?;
        let restored_trace: (String, f64) = conn
            .query_row(
                "
                SELECT estado, cantidad
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(restored_trace, ("DISPONIBLE".to_string(), 1.0));
        Ok(())
    }

    #[test]
    fn invalid_cancellation_password_rolls_back_everything() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.efectivo_recibido = Some(50.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;
        let mut cancellation = valid_cancellation();
        cancellation.authorization_secret = "incorrecta".to_string();

        let result = cancel_sale(&mut conn, &test_actor(), cancellation);
        assert!(result.is_err());

        let status: String = conn
            .query_row(
                "SELECT estado FROM ventas WHERE id = 'VENTA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let stock: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let cash_movements: i64 = conn
            .query_row("SELECT COUNT(*) FROM caja_movimientos", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "COMPLETADA");
        assert_eq!(stock, 4.0);
        assert_eq!(cash_movements, 0);
        Ok(())
    }

    #[test]
    fn manual_price_takes_priority_over_tier_from_frontend() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        let mut sale = valid_sale();
        sale.detalles = vec![SaleLineInput {
            id: "DET-1".to_string(),
            producto_id: "PROD-1".to_string(),
            descripcion: None,
            cantidad: 1.0,
            precio_venta_pactado: 35.0,
            tipo_precio_vendido: Some("MAYOREO".to_string()),
            precio_original: None,
            descuento_aplicado: None,
            origen_precio_base: Some("MANUAL".to_string()),
            unidad: None,
        }];
        sale.efectivo_recibido = Some(35.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;
        let (precio_venta_pactado, tipo_precio_vendido): (f64, String) = conn
            .query_row(
                "
                SELECT precio_venta_pactado, tipo_precio_vendido
                FROM detalle_ventas
                WHERE id = 'DET-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(precio_venta_pactado, 35.0);
        assert_eq!(tipo_precio_vendido, "MANUAL");
        let stock: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(stock, 4.0);
        Ok(())
    }

    #[test]
    fn diverse_only_sale_cancels_without_reintegrate_stock() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        insert_diverse_only_sale(&conn, "VENTA-DIVERSA-1", 25.0)?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-DIVERSA-1".to_string();
        cancellation.reintegrar_stock = false;
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let status: String = conn
            .query_row(
                "SELECT estado FROM ventas WHERE id = 'VENTA-DIVERSA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "CANCELADA");
        Ok(())
    }

    #[test]
    fn diverse_only_sale_cancels_with_reintegrate_stock_without_touching_inventory()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        insert_diverse_only_sale(&conn, "VENTA-DIVERSA-2", 25.0)?;

        let movement_count_before: i64 = conn
            .query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(movement_count_before, 0);

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-DIVERSA-2".to_string();
        cancellation.reintegrar_stock = true;
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let status: String = conn
            .query_row(
                "SELECT estado FROM ventas WHERE id = 'VENTA-DIVERSA-2'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let movement_count_after: i64 = conn
            .query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "CANCELADA");
        assert_eq!(movement_count_after, 0);
        Ok(())
    }

    #[test]
    fn cancellation_with_refund_fails_without_open_cash_session() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_sale_test_schema(&conn)?;
        insert_diverse_only_sale(&conn, "VENTA-SIN-CAJA-1", 25.0)?;
        conn.execute("UPDATE cajas_sesiones SET estado = 'CERRADA'", [])
            .map_err(|error| error.to_string())?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-SIN-CAJA-1".to_string();
        cancellation.devolver_dinero = true;
        cancellation.reintegrar_stock = false;

        let err = match cancel_sale(&mut conn, &test_actor(), cancellation) {
            Ok(()) => {
                return Err(
                    "Se esperaba AppError::Conflict al cancelar con devolución sin caja ABIERTA"
                        .to_string(),
                )
            }
            Err(error) => error,
        };
        assert!(
            matches!(
                err,
                AppError::Conflict(ref message)
                    if message == "No se puede devolver dinero sin caja ABIERTA para el usuario en sesión."
            ),
            "Se esperaba AppError::Conflict por falta de caja abierta, se recibió: {err:?}"
        );

        let status: String = conn
            .query_row(
                "SELECT estado FROM ventas WHERE id = 'VENTA-SIN-CAJA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "COMPLETADA");
        Ok(())
    }
}
