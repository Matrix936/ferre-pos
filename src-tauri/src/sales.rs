use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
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
    /// OT-034: cotización de origen. Se valida y se marca ACEPTADA en la misma transacción.
    #[serde(default)]
    pub cotizacion_id: Option<String>,
    #[serde(default)]
    pub operacion_id: Option<String>,
    /// OT-057: total que vio el cajero al cobrar. Solo se compara con el del backend; no se guarda.
    #[serde(default)]
    pub total_esperado: Option<f64>,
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
    pub operacion_id: Option<String>,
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

    let op_id = sale
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if let Some(ref op_id) = op_id {
        sale.id = op_id.clone();
        if let Some(matched) = check_existing_sale_idempotency(conn, op_id, &sale)? {
            if matched {
                return Ok(());
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para una venta con datos distintos."
                    .to_string(),
            ));
        }
    }

    // OT-037 / OT-033: si la venta tiene excepciones que requieren autorizador externo,
    // verificamos su contraseña con bcrypt ANTES de abrir la transacción IMMEDIATE.
    // Si la venta no tiene excepciones, cualquier autorizador enviado se ignora sin validar.
    let preverified_authorizer = pre_verify_sale_authorizer_if_needed(conn, &sale)?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(ref op_id) = op_id {
        if let Some(matched) = check_existing_sale_idempotency(&tx, op_id, &sale)? {
            if matched {
                return Ok(());
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para una venta con datos distintos."
                    .to_string(),
            ));
        }
    }
    let (user_role, user_home_branch_id): (String, String) = tx
        .query_row(
            "
            SELECT role, sucursal_id
            FROM usuarios
            WHERE id = ?1
              AND eliminado = 0
              AND COALESCE(activo, 1) = 1
            ",
            [&sale.usuario_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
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
    // OT-034: antes de cualquier escritura; si no procede, no se crea venta ni se mueve stock o caja.
    let quote_id = sale
        .cotizacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if let Some(ref quote_id) = quote_id {
        ensure_quote_can_be_charged(&tx, quote_id, &sale.sucursal_id)?;
    }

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
    let iva_porcentaje = crate::billing::branch_iva_porcentaje_or_default(&tx, Some(&sale.sucursal_id));
    let iva_rate = crate::iva_rate_from_porcentaje(iva_porcentaje);
    let acredita_iva = crate::billing::company_acredita_iva(&tx)?;
    let price_level_roles = load_price_level_roles(&tx, &sale.sucursal_id)?;
    let precio_bajo_minimo_modo = load_precio_bajo_minimo_modo(&tx, &sale.sucursal_id)?;

    let mut articulo_diverso_max_linea = 0.0_f64;
    let mut articulo_diverso_total = 0.0_f64;
    let mut manual_below_min_lines: Vec<ManualBelowMinException> = Vec::new();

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
            if !permite_vender_bajo_costo
                && crate::money::is_price_below_effective_cost(
                    manual_price,
                    product.costo_promedio,
                    iva_rate,
                    acredita_iva,
                )
            {
                return Err(AppError::Validation(format!(
                    "El precio personalizado (${:.2}) para {} no puede ser menor al costo del producto (${:.2}).",
                    manual_price, product.descripcion, product.costo_promedio
                )));
            }
            if product.precio_minimo_venta > 0.0 && manual_price + 0.0001 < product.precio_minimo_venta {
                manual_below_min_lines.push(ManualBelowMinException {
                    producto_id: product.id.clone(),
                    descripcion: product.descripcion.clone(),
                    precio_pactado: manual_price,
                    precio_minimo: round_money(product.precio_minimo_venta),
                });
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
                    ensure_price_level_allowed(&price_level_roles, &user_role, tier)?;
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
        let unidad_base = if !product.unidad_compra.trim().is_empty() {
            product.unidad_compra.trim().to_string()
        } else if !product.unidad.trim().is_empty() {
            product.unidad.trim().to_string()
        } else {
            "unidad".to_string()
        };
        calculated_lines.push(CalculatedSaleLine {
            id: line.id.clone(),
            product_id: line.producto_id.clone(),
            description: captured_description,
            db_description: product.descripcion.clone(),
            unidad_base,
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
    ensure_expected_total(sale.total_esperado, total_cents)?;
    if precio_bajo_minimo_modo == "BLOQUEAR" {
        if let Some(first) = manual_below_min_lines.first() {
            return Err(AppError::Validation(format!(
                "No se permite vender por debajo del precio mínimo configurado ({}: ${:.2}, mínimo ${:.2}).",
                first.descripcion, first.precio_pactado, first.precio_minimo
            )));
        }
    }
    let diverso_excede_tope = (articulo_diverso_tope_linea > 0.0
        && articulo_diverso_max_linea > articulo_diverso_tope_linea)
        || (articulo_diverso_tope_venta > 0.0
            && articulo_diverso_total > articulo_diverso_tope_venta);
    let requiere_autorizacion_diverso = !is_admin_role(&user_role) && diverso_excede_tope;
    let requiere_autorizacion_minimo =
        precio_bajo_minimo_modo == "AUTORIZACION" && !manual_below_min_lines.is_empty();
    let requiere_autorizacion = requiere_autorizacion_diverso || requiere_autorizacion_minimo;

    let seller_can_self_authorize_min = user_role.eq_ignore_ascii_case("SUPERADMIN")
        || (user_role.eq_ignore_ascii_case("ADMIN") && user_home_branch_id == sale.sucursal_id);

    let effective_authorization = if requiere_autorizacion {
        let reason = validate_authorization_reason(&sale)?;
        let authorizer_id = if !requiere_autorizacion_diverso && seller_can_self_authorize_min {
            sale.usuario_id.clone()
        } else {
            let preverified = preverified_authorizer.as_ref().ok_or_else(|| {
                AppError::Auth(
                    "Esta venta requiere autorización de un ADMIN de la sucursal o SUPERADMIN."
                        .to_string(),
                )
            })?;
            revalidate_preverified_authorizer(&tx, preverified, &sale.sucursal_id)?;
            preverified.user_id.clone()
        };
        Some((authorizer_id, reason))
    } else {
        None
    };

    let (cash_received, change_given) = calculate_cash_payment(&sale, total)?;
    apply_credit_charge(&tx, &sale, &user_role, total)?;
    insert_sale_header(
        &tx,
        &sale,
        total,
        cash_received,
        change_given,
        effective_authorization
            .as_ref()
            .map(|(user_id, reason)| (user_id.as_str(), reason.as_str())),
    )?;
    if let Some((ref authorizer_id, ref reason)) = effective_authorization {
        let metadata_json = build_sale_authorization_audit_metadata(
            &sale.usuario_id,
            authorizer_id,
            reason,
            diverso_excede_tope,
            articulo_diverso_max_linea,
            articulo_diverso_total,
            &manual_below_min_lines,
        );
        let audit_desc = match (diverso_excede_tope, !manual_below_min_lines.is_empty()) {
            (true, true) => format!(
                "Autorización de venta {}: artículo diverso fuera de tope y {} renglón(es) bajo precio mínimo. Motivo: {}",
                sale_folio(&sale.id),
                manual_below_min_lines.len(),
                reason
            ),
            (false, true) => format!(
                "Autorización de venta {}: {} renglón(es) con precio manual bajo mínimo. Motivo: {}",
                sale_folio(&sale.id),
                manual_below_min_lines.len(),
                reason
            ),
            _ => format!(
                "Autorización de venta {}: artículo diverso fuera de tope. Motivo: {}",
                sale_folio(&sale.id),
                reason
            ),
        };
        audit::record(
            &tx,
            "VENTA",
            &sale.id,
            "AUTORIZACION_VENTA",
            &audit_desc,
            authorizer_id,
            Some(&sale.sucursal_id),
            &metadata_json,
        )?;
    } else if precio_bajo_minimo_modo == "PERMITIR" && !manual_below_min_lines.is_empty() {
        let metadata_json = build_sale_authorization_audit_metadata(
            &sale.usuario_id,
            &sale.usuario_id,
            "Permitido por configuración de sucursal (PERMITIR)",
            false,
            0.0,
            0.0,
            &manual_below_min_lines,
        );
        let audit_desc = format!(
            "Venta {} registrada con {} renglón(es) bajo precio mínimo (modo PERMITIR).",
            sale_folio(&sale.id),
            manual_below_min_lines.len(),
        );
        audit::record(
            &tx,
            "VENTA",
            &sale.id,
            "PRECIO_BAJO_MINIMO_PERMITIDO",
            &audit_desc,
            &sale.usuario_id,
            Some(&sale.sucursal_id),
            &metadata_json,
        )?;
    }
    if sale.metodo_pago == "CREDITO" && cliente_dias_credito > 0 {
        tx.execute(
            "UPDATE ventas SET fecha_vencimiento = datetime(?1, '+' || ?2 || ' days') WHERE id = ?3",
            params![sale.fecha, cliente_dias_credito, sale.id],
        )
        .map_err(|error| map_write_error(error, "venta"))?;
    }
    if sale.metodo_pago == "EFECTIVO" {
        refresh_open_cash_expected(&tx, &open_cash_session_id, "La caja cambió de estado durante la venta.")?;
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

    if let Some(ref quote_id) = quote_id {
        link_quote_to_sale(&tx, quote_id, &sale.id)?;
    }

    tx.commit()?;
    Ok(())
}

/// Folio visible de una venta (primeros 8 caracteres del id en mayúsculas, como en el ticket).
fn sale_folio(sale_id: &str) -> String {
    sale_id.chars().take(8).collect::<String>().to_uppercase()
}

/// OT-034: una cotización solo se cobra una vez, en su sucursal, y si sigue vigente.
fn ensure_quote_can_be_charged(
    conn: &Connection,
    quote_id: &str,
    branch_id: &str,
) -> Result<(), AppError> {
    let quote: Option<(String, String, Option<String>, bool)> = conn
        .query_row(
            "
            SELECT sucursal_id, estado, NULLIF(TRIM(COALESCE(venta_id, '')), ''),
                   COALESCE(datetime(fecha_vencimiento) < datetime('now'), 0)
            FROM cotizaciones
            WHERE id = ?1
            ",
            [quote_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get::<_, i64>(3)? == 1)),
        )
        .optional()?;
    let Some((quote_branch, status, linked_sale, expired_by_date)) = quote else {
        return Err(AppError::Validation(
            "La cotización indicada no existe.".to_string(),
        ));
    };
    if let Some(linked_sale) = linked_sale {
        return Err(AppError::Conflict(format!(
            "Esta cotización ya se convirtió en la venta {}.",
            sale_folio(&linked_sale)
        )));
    }
    if quote_branch != branch_id {
        return Err(AppError::Conflict(
            "La cotización pertenece a otra sucursal; no se puede cobrar aquí.".to_string(),
        ));
    }
    match status.as_str() {
        "ACEPTADA" => Err(AppError::Conflict(
            "Esta cotización ya fue aceptada; no se puede cobrar de nuevo.".to_string(),
        )),
        "CANCELADA" => Err(AppError::Conflict(
            "Esta cotización está cancelada; no se puede cobrar.".to_string(),
        )),
        "VENCIDA" => Err(AppError::Conflict(
            "Esta cotización está vencida; no se puede cobrar.".to_string(),
        )),
        _ if expired_by_date => Err(AppError::Conflict(
            "Esta cotización está vencida; no se puede cobrar.".to_string(),
        )),
        _ => Ok(()),
    }
}

/// OT-034: marca la cotización ACEPTADA con su venta y guarda el origen en la venta.
fn link_quote_to_sale(conn: &Connection, quote_id: &str, sale_id: &str) -> Result<(), AppError> {
    let updated = conn
        .execute(
            "
            UPDATE cotizaciones
            SET estado = 'ACEPTADA',
                venta_id = ?1,
                updated_at = datetime('now')
            WHERE id = ?2
              AND estado IN ('BORRADOR', 'ENVIADA')
              AND (venta_id IS NULL OR TRIM(venta_id) = '')
            ",
            params![sale_id, quote_id],
        )
        .map_err(|error| map_write_error(error, "cotización"))?;
    if updated != 1 {
        return Err(AppError::Conflict(
            "La cotización cambió de estado durante el cobro. Actualiza e intenta de nuevo."
                .to_string(),
        ));
    }
    conn.execute(
        "UPDATE ventas SET cotizacion_id = ?1 WHERE id = ?2",
        params![quote_id, sale_id],
    )
    .map_err(|error| map_write_error(error, "venta"))?;
    Ok(())
}

/// OT-033: lecturas y validaciones de la cancelación. Se ejecuta dos veces: antes de abrir la
/// transacción de escritura con `verificar_clave = true` (bcrypt fuera del lock) y dentro de la
/// transacción IMMEDIATE con `verificar_clave = false` para revalidar el estado sin bcrypt.
struct CancelSaleChecked {
    branch_id: String,
    payment_method: String,
    total: f64,
    customer_id: Option<String>,
    cash_session_id: Option<String>,
}

fn check_cancel_sale(
    conn: &Connection,
    actor: &SaleActor,
    input: &CancelSaleInput,
    verificar_clave: bool,
) -> Result<CancelSaleChecked, AppError> {
    let (branch_id, payment_method, total, status, customer_id): (
        String,
        String,
        f64,
        String,
        Option<String>,
    ) = conn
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
    if input.devolver_dinero
        && payment_method == "CREDITO"
        && input.metodo_devolucion.as_deref() == Some("EFECTIVO")
    {
        return Err(AppError::Validation(
            "Las ventas a crédito se cancelan reduciendo la deuda del cliente. Si el cliente ya había pagado, registra la devolución como egreso de caja.".to_string(),
        ));
    }
    ensure_branch_scope(actor, &branch_id)?;

    let invoice_status: Option<String> = conn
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

    let devoluciones_count: i64 = conn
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

    if verificar_clave {
        validate_cancellation_authorizer(conn, &input.authorized_user_id, &input.authorization_secret, &branch_id, total, &actor.id, &actor.role)?;
    }
    let cash_session_id: Option<String> = conn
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
    Ok(CancelSaleChecked {
        branch_id,
        payment_method,
        total,
        customer_id,
        cash_session_id,
    })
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

    let op_id = input
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if let Some(ref op_id) = op_id {
        if let Some(matched) = check_existing_cancel_sale_idempotency(conn, op_id, &input)? {
            if matched {
                return Ok(());
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para una cancelación con datos distintos."
                    .to_string(),
            ));
        }
    }

    // OT-033: la contraseña (bcrypt, ~0.7 s) se verifica antes de abrir la transacción de escritura;
    // dentro de ella solo quedan lecturas y escrituras rápidas.
    check_cancel_sale(conn, actor, &input, true)?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(ref op_id) = op_id {
        if let Some(matched) = check_existing_cancel_sale_idempotency(&tx, op_id, &input)? {
            if matched {
                return Ok(());
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para una cancelación con datos distintos."
                    .to_string(),
            ));
        }
    }
    let CancelSaleChecked {
        branch_id,
        payment_method,
        total,
        customer_id,
        cash_session_id,
    } = check_cancel_sale(&tx, actor, &input, false)?;
    let auto_autorizado = !is_admin_role(&actor.role) && input.authorized_user_id == actor.id;

    // Regla D-8 (OT-035): antes de escribir, la devolución en efectivo no puede dejar la caja
    // por debajo de 0. La venta cancelada sigue contando en el esperado (D-1), así que da igual
    // validar antes o después de marcarla CANCELADA.
    if input.devolver_dinero
        && input.metodo_devolucion.as_deref().unwrap_or(&payment_method) == "EFECTIVO"
    {
        if let Some(ref session_id) = cash_session_id {
            crate::cash::ensure_cash_outflow_fits_in_session(
                &tx,
                session_id,
                total,
                crate::cash::cash_refund_insufficient_message,
            )?;
        }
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

        // Regla D-1: la devolución en EFECTIVO sale de la caja abierta de quien devuelve
        // (afecta_efectivo = 1), sin importar el método original; la electrónica es informativa.
        let effective_method = input.metodo_devolucion.as_deref().unwrap_or(&payment_method);
        let refund_affects_cash = effective_method == "EFECTIVO";
        let movement_reason = if refund_affects_cash {
            format!("DEVOLUCIÓN EN EFECTIVO EN VENTA #{} - {}", input.sale_id, input.reason)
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
            VALUES (?1, ?2, 'EGRESO', ?3, ?4, ?5, ?6, ?7, 0, datetime('now'))
            ",
            params![
                generate_uuid_like(),
                session_id,
                total,
                movement_reason,
                "CANCELACION_VENTA",
                i64::from(refund_affects_cash),
                generate_uuid_like()
            ],
        )
        .map_err(|error| map_write_error(error, "movimiento de caja"))?;
    }

    // Regla D-1 (P-3): sin devolución no hay movimiento de caja; la venta en efectivo sigue
    // contando en el turno donde se cobró. El esperado almacenado se recalcula siempre.
    if let Some(ref session_id) = cash_session_id {
        refresh_open_cash_expected(&tx, session_id, "La caja cambió de estado durante la cancelación.")?;
    }

    if let Some(ref op_id) = op_id {
        let meta = serde_json::json!({
            "motivo": input.reason,
            "reintegrar_stock": input.reintegrar_stock,
            "devolver_dinero": input.devolver_dinero,
            "metodo_devolucion": input.metodo_devolucion,
            "auto_autorizado": auto_autorizado,
        });
        audit::record_with_id(
            &tx,
            op_id,
            "VENTA",
            &input.sale_id,
            if auto_autorizado { "CANCELACION_AUTO_AUTORIZADA" } else { "CANCELAR_VENTA" },
            &format!("Cancelación de venta {} por monto ${:.2}", input.sale_id, total),
            &actor.id,
            Some(&branch_id),
            &meta.to_string(),
        )?;
    } else if auto_autorizado {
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

fn check_existing_sale_idempotency(
    conn: &Connection,
    op_id: &str,
    sale: &RegisterSaleInput,
) -> Result<Option<bool>, AppError> {
    let existing: Option<(String, String, String, Option<String>)> = conn
        .query_row(
            "SELECT sucursal_id, usuario_id, metodo_pago, cliente_id FROM ventas WHERE id = ?1",
            [op_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let Some((existing_branch, existing_user, existing_method, existing_client)) = existing else {
        return Ok(None);
    };
    let incoming_client = sale
        .cliente_id
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    let stored_client = existing_client
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if existing_branch != sale.sucursal_id
        || existing_user != sale.usuario_id
        || existing_method != sale.metodo_pago.trim().to_uppercase()
        || stored_client != incoming_client
    {
        return Ok(Some(false));
    }

    let mut stmt = conn.prepare(
        "SELECT producto_id, cantidad FROM detalle_ventas WHERE venta_id = ?1 ORDER BY producto_id, cantidad",
    )?;
    let mut stored_lines: Vec<(String, i64)> = stmt
        .query_map([op_id], |row| {
            let pid: String = row.get(0)?;
            let qty: f64 = row.get(1)?;
            Ok((pid, (round_quantity(qty) * 1000.0).round() as i64))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    stored_lines.sort();

    let mut incoming_lines: Vec<(String, i64)> = sale
        .detalles
        .iter()
        .map(|d| (d.producto_id.clone(), (round_quantity(d.cantidad) * 1000.0).round() as i64))
        .collect();
    incoming_lines.sort();

    Ok(Some(stored_lines == incoming_lines))
}

fn check_existing_cancel_sale_idempotency(
    conn: &Connection,
    op_id: &str,
    input: &CancelSaleInput,
) -> Result<Option<bool>, AppError> {
    let existing: Option<(String, String, String)> = conn
        .query_row(
            "SELECT entidad_id, accion, metadata_json FROM bitacora_auditoria WHERE id = ?1",
            [op_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let Some((existing_sale_id, existing_action, existing_meta)) = existing else {
        return Ok(None);
    };
    if !matches!(existing_action.as_str(), "CANCELAR_VENTA" | "CANCELACION_AUTO_AUTORIZADA")
        || existing_sale_id != input.sale_id
    {
        return Ok(Some(false));
    }
    let parsed = serde_json::from_str::<serde_json::Value>(&existing_meta).ok();
    let Some(meta) = parsed else {
        return Ok(Some(false));
    };
    let same = meta.get("motivo").and_then(|v| v.as_str()) == Some(input.reason.as_str())
        && meta.get("reintegrar_stock").and_then(|v| v.as_bool()) == Some(input.reintegrar_stock)
        && meta.get("devolver_dinero").and_then(|v| v.as_bool()) == Some(input.devolver_dinero)
        && meta.get("metodo_devolucion").and_then(|v| v.as_str()) == input.metodo_devolucion.as_deref();
    Ok(Some(same))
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
    if input.devolver_dinero && input.metodo_devolucion.as_deref() == Some("CREDITO") {
        return Err(AppError::Validation(
            "La devolución a saldo a favor aún no está disponible.".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_authorizer_password(
    tx: &Connection,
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
    tx: &Connection,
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
    db_description: String,
    unidad_base: String,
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

struct ManualBelowMinException {
    producto_id: String,
    descripcion: String,
    precio_pactado: f64,
    precio_minimo: f64,
}

#[derive(Debug, Clone)]
struct PreVerifiedAuthorizer {
    user_id: String,
    password_hash: String,
}

pub(crate) fn stock_quantity(quantity: f64, factor_conversion: f64) -> f64 {
    let result = if factor_conversion > 0.0 && (factor_conversion - 1.0).abs() > 0.001 {
        quantity * factor_conversion
    } else {
        quantity
    };
    round_quantity(result)
}

/// OT-057: si el POS envía el total que mostró, debe coincidir con el calculado (tolerancia de un
/// centavo). Se llama antes de cualquier escritura y aplica a todas las formas de pago.
fn ensure_expected_total(expected: Option<f64>, total_cents: i64) -> Result<(), AppError> {
    let Some(expected) = expected else {
        return Ok(());
    };
    let expected_cents = try_money_to_cents(expected)?;
    if expected_cents.abs_diff(total_cents) > 1 {
        return Err(AppError::Validation(format!(
            "El total cambió: el sistema calculó ${:.2} y la pantalla mostraba ${:.2}. Pulsa F4 para actualizar precios y vuelve a cobrar.",
            cents_to_money(total_cents),
            cents_to_money(expected_cents)
        )));
    }
    Ok(())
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

fn validate_authorization_reason(sale: &RegisterSaleInput) -> Result<String, AppError> {
    let authorization_reason = sale
        .diverse_authorization_reason
        .as_deref()
        .map(normalize_plain_trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Validation(
                "Captura un motivo claro (mínimo 5 caracteres) para autorizar la venta."
                    .to_string(),
            )
        })?;
    if authorization_reason.chars().count() < 5 {
        return Err(AppError::Validation(
            "Captura un motivo claro (mínimo 5 caracteres) para autorizar la venta.".to_string(),
        ));
    }
    Ok(authorization_reason)
}

/// OT-037: verifica con bcrypt ANTES de abrir la transacción IMMEDIATE solo cuando la venta
/// realmente presenta una excepción que requiere autorizador externo (diverso fuera de tope
/// para USUARIO, o precio manual bajo mínimo para USUARIO / ADMIN de otra sucursal).
fn pre_verify_sale_authorizer_if_needed(
    conn: &Connection,
    sale: &RegisterSaleInput,
) -> Result<Option<PreVerifiedAuthorizer>, AppError> {
    let authorized_user_id = match sale
        .diverse_authorized_user_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => value,
        None => return Ok(None),
    };

    let seller: Option<(String, String)> = conn
        .query_row(
            "SELECT role, sucursal_id FROM usuarios WHERE id = ?1 AND eliminado = 0 AND COALESCE(activo, 1) = 1",
            [&sale.usuario_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((seller_role, seller_home_branch_id)) = seller else {
        return Ok(None);
    };

    let seller_can_self_authorize_min = seller_role.eq_ignore_ascii_case("SUPERADMIN")
        || (seller_role.eq_ignore_ascii_case("ADMIN") && seller_home_branch_id == sale.sucursal_id);

    let (tope_linea, tope_venta): (f64, f64) = conn
        .query_row(
            "SELECT COALESCE(articulo_diverso_tope_linea, 0), COALESCE(articulo_diverso_tope_venta, 0) FROM configuracion_general WHERE sucursal_id = ?1",
            [&sale.sucursal_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .unwrap_or((0.0, 0.0));

    let mut diverse_max = 0.0_f64;
    let mut diverse_total = 0.0_f64;
    let mut has_manual_below_min = false;

    for line in &sale.detalles {
        let product = match query_producto_con_stock(conn, &line.producto_id, &sale.sucursal_id, false) {
            Ok(p) => p,
            Err(_) => continue,
        };
        if product.clave_producto == "VENTA_DIVERSA" {
            let line_total = line.cantidad * round_money(line.precio_venta_pactado);
            if line_total.is_finite() {
                diverse_total += line_total;
                diverse_max = diverse_max.max(line_total);
            }
        } else if line.origen_precio_base.as_deref() == Some("MANUAL") {
            let manual_price = round_money(line.precio_venta_pactado);
            if product.precio_minimo_venta > 0.0 && manual_price + 0.0001 < product.precio_minimo_venta {
                has_manual_below_min = true;
            }
        }
    }

    let precio_bajo_minimo_modo = load_precio_bajo_minimo_modo(conn, &sale.sucursal_id)?;
    let needs_diverse_auth = !is_admin_role(&seller_role)
        && ((tope_linea > 0.0 && diverse_max > tope_linea)
            || (tope_venta > 0.0 && diverse_total > tope_venta));
    let needs_external_authorizer = needs_diverse_auth
        || (precio_bajo_minimo_modo == "AUTORIZACION"
            && has_manual_below_min
            && !seller_can_self_authorize_min);

    if !needs_external_authorizer {
        return Ok(None);
    }

    let authorization_secret = sale
        .diverse_authorization_secret
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::Auth(
                "Captura la contraseña o PIN del autorizador para aprobar la venta.".to_string(),
            )
        })?;

    let (role, authorizer_branch_id, password_hash): (String, String, String) = conn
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
            "Solo ADMIN o SUPERADMIN pueden autorizar esta venta.".to_string(),
        ));
    }
    if !role.eq_ignore_ascii_case("SUPERADMIN") && authorizer_branch_id != sale.sucursal_id {
        return Err(AppError::Auth(
            "El ADMIN autorizador solo puede aprobar ventas de su propia sucursal.".to_string(),
        ));
    }
    if !verify_password_and_migrate(conn, authorized_user_id, authorization_secret, &password_hash)? {
        return Err(AppError::Auth(
            "La contraseña o PIN del autorizador es inválido.".to_string(),
        ));
    }

    // Releer el hash actual tras una posible migración legacy para compararlo dentro de la tx.
    let current_hash: String = conn
        .query_row(
            "SELECT password_hash FROM usuarios WHERE id = ?1 AND eliminado = 0 AND COALESCE(activo, 1) = 1",
            [authorized_user_id],
            |row| row.get(0),
        )
        .map_err(|_| {
            AppError::Auth("El usuario autorizador no existe o está bloqueado.".to_string())
        })?;

    Ok(Some(PreVerifiedAuthorizer {
        user_id: authorized_user_id.to_string(),
        password_hash: current_hash,
    }))
}

/// OT-037: revalidación rápida dentro de la transacción IMMEDIATE (sin bcrypt).
/// Rechaza si el autorizador fue desactivado, degradado, cambió de sucursal o cambió su contraseña.
fn revalidate_preverified_authorizer(
    tx: &Connection,
    preverified: &PreVerifiedAuthorizer,
    branch_id: &str,
) -> Result<(), AppError> {
    let (role, authorizer_branch_id, current_hash): (String, String, String) = tx
        .query_row(
            "
            SELECT role, sucursal_id, password_hash
            FROM usuarios
            WHERE id = ?1
              AND eliminado = 0
              AND COALESCE(activo, 1) = 1
            ",
            [&preverified.user_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|_| {
            AppError::Auth("El usuario autorizador no existe o está bloqueado.".to_string())
        })?;
    if !is_admin_role(&role) {
        return Err(AppError::Auth(
            "Solo ADMIN o SUPERADMIN pueden autorizar esta venta.".to_string(),
        ));
    }
    if !role.eq_ignore_ascii_case("SUPERADMIN") && authorizer_branch_id != branch_id {
        return Err(AppError::Auth(
            "El ADMIN autorizador solo puede aprobar ventas de su propia sucursal.".to_string(),
        ));
    }
    if current_hash != preverified.password_hash {
        return Err(AppError::Auth(
            "Las credenciales del autorizador cambiaron durante la operación. Intenta de nuevo."
                .to_string(),
        ));
    }
    Ok(())
}

fn load_precio_bajo_minimo_modo(conn: &Connection, sucursal_id: &str) -> Result<String, AppError> {
    match conn
        .query_row(
            "SELECT COALESCE(NULLIF(TRIM(precio_bajo_minimo_modo), ''), 'AUTORIZACION') FROM configuracion_general WHERE sucursal_id = ?1",
            [sucursal_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
    {
        Ok(val) => Ok(match val.as_deref().map(str::trim) {
            Some(v) if v.eq_ignore_ascii_case("BLOQUEAR") => "BLOQUEAR".to_string(),
            Some(v) if v.eq_ignore_ascii_case("PERMITIR") => "PERMITIR".to_string(),
            _ => "AUTORIZACION".to_string(),
        }),
        Err(err) => {
            let msg = err.to_string();
            if msg.contains("no such table") || msg.contains("no such column") {
                Ok("AUTORIZACION".to_string())
            } else {
                Err(AppError::from(err))
            }
        }
    }
}

fn build_sale_authorization_audit_metadata(
    seller_id: &str,
    authorizer_id: &str,
    reason: &str,
    diverso_excede_tope: bool,
    diverso_max_linea: f64,
    diverso_total: f64,
    manual_below_min_lines: &[ManualBelowMinException],
) -> String {
    let renglones_minimo: Vec<serde_json::Value> = manual_below_min_lines
        .iter()
        .map(|item| {
            serde_json::json!({
                "productoId": item.producto_id,
                "descripcion": item.descripcion,
                "precioPactado": format!("{:.2}", item.precio_pactado),
                "precioMinimo": format!("{:.2}", item.precio_minimo),
            })
        })
        .collect();
    serde_json::json!({
        "vendedorId": seller_id,
        "autorizadorId": authorizer_id,
        "motivo": reason,
        "diversoFueraDeTope": diverso_excede_tope,
        "diversoMaxLinea": format!("{:.2}", round_money(diverso_max_linea)),
        "diversoTotal": format!("{:.2}", round_money(diverso_total)),
        "renglonesBajoMinimo": renglones_minimo,
    })
    .to_string()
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
    effective_authorization: Option<(&str, &str)>,
) -> Result<(), AppError> {
    let (auth_user_id, auth_reason) = match effective_authorization {
        Some((user_id, reason)) => (Some(user_id), Some(reason)),
        None => (None, None),
    };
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
            auth_user_id,
            auth_reason,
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

fn refresh_open_cash_expected(
    tx: &rusqlite::Transaction<'_>,
    cash_session_id: &str,
    conflict_message: &str,
) -> Result<(), AppError> {
    if !crate::cash::refresh_open_session_expected(tx, cash_session_id)? {
        return Err(AppError::Conflict(conflict_message.to_string()));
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
        let available: f64 = tx
            .query_row(
                "SELECT COALESCE(stock, 0) FROM inventario_sucursal WHERE producto_id = ?1 AND sucursal_id = ?2",
                params![line.product_id, branch_id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0.0);
        return Err(AppError::Conflict(format!(
            "Stock insuficiente para {}. Disponible: {} {}, solicitado: {} {}.",
            line.db_description,
            format_stock_qty(available),
            line.unidad_base,
            format_stock_qty(qty),
            line.unidad_base,
        )));
    }
    Ok(())
}

fn format_stock_qty(value: f64) -> String {
    let rounded = round_quantity(value);
    if (rounded - rounded.round()).abs() < 0.000_5 {
        format!("{}", rounded.round() as i64)
    } else {
        let formatted = format!("{rounded:.3}");
        formatted
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_string()
    }
}

pub(crate) fn is_admin_role(role: &str) -> bool {
    matches!(role.to_ascii_uppercase().as_str(), "ADMIN" | "SUPERADMIN")
}

/// D-4 (OT-015): valor por defecto de `configuracion_general.precio_nivel_roles`. Conserva la
/// operación previa: todos los roles pueden vender a mayoreo, medio mayoreo o distribuidor.
pub(crate) const DEFAULT_PRECIO_NIVEL_ROLES: &str = "USUARIO,ADMIN,SUPERADMIN";

/// Roles autorizados para niveles de precio distintos de público en la sucursal. Sin fila de
/// configuración, sin la columna (esquema anterior) o con la columna en NULL aplica el valor
/// por defecto.
pub(crate) fn load_price_level_roles(conn: &Connection, branch_id: &str) -> Result<String, AppError> {
    let has_column: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('configuracion_general') WHERE name = 'precio_nivel_roles'",
        [],
        |row| row.get(0),
    )?;
    if has_column == 0 {
        return Ok(DEFAULT_PRECIO_NIVEL_ROLES.to_string());
    }
    let roles: Option<Option<String>> = conn
        .query_row(
            "SELECT precio_nivel_roles FROM configuracion_general WHERE sucursal_id = ?1",
            [branch_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(roles
        .flatten()
        .unwrap_or_else(|| DEFAULT_PRECIO_NIVEL_ROLES.to_string()))
}

/// Nivel de precio que exige permiso (sin el sufijo `+PROMO`); `None` para público/mostrador.
pub(crate) fn restricted_price_level(price_type: &str) -> Option<&str> {
    let base = price_type.strip_suffix("+PROMO").unwrap_or(price_type);
    match base {
        "MAYOREO" | "MEDIO_MAYOREO" | "DISTRIBUIDOR" => Some(base),
        _ => None,
    }
}

/// Rechaza un nivel distinto de público si el rol no está en `precio_nivel_roles`.
/// SUPERADMIN siempre puede.
pub(crate) fn ensure_price_level_allowed(
    allowed_roles: &str,
    role: &str,
    price_type: &str,
) -> Result<(), AppError> {
    let Some(level) = restricted_price_level(price_type) else {
        return Ok(());
    };
    let role = role.trim().to_ascii_uppercase();
    if role == "SUPERADMIN"
        || allowed_roles
            .split(',')
            .any(|allowed| allowed.trim().eq_ignore_ascii_case(&role))
    {
        return Ok(());
    }
    let level_label = match level {
        "MEDIO_MAYOREO" => "medio mayoreo",
        "DISTRIBUIDOR" => "distribuidor",
        _ => "mayoreo",
    };
    Err(AppError::Auth(format!(
        "Tu usuario no tiene permiso para vender a precio de {level_label}."
    )))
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
                monto_inicial REAL NOT NULL DEFAULT 0,
                fecha_cierre TEXT,
                monto_final_real REAL,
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
            operacion_id: None,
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
            cotizacion_id: None,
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
            operacion_id: None,
            total_esperado: None,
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
        // Regla D-1: la devolución en efectivo resta del efectivo (afecta_efectivo = 1).
        let cash_movements: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM caja_movimientos WHERE afecta_efectivo = 1",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let informative_movements: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM caja_movimientos WHERE afecta_efectivo = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(informative_movements, 0);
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
            precio_venta_pactado: 46.0,
            tipo_precio_vendido: Some("MAYOREO".to_string()),
            precio_original: None,
            descuento_aplicado: None,
            origen_precio_base: Some("MANUAL".to_string()),
            unidad: None,
        }];
        sale.efectivo_recibido = Some(46.0);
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
        assert_eq!(precio_venta_pactado, 46.0);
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

    fn create_characterization_db_real(conn: &Connection) -> Result<(), String> {
        crate::init_db(conn).map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            INSERT INTO sucursales (id, nombre, direccion, sincronizado)
            VALUES ('SUC-1', 'Sucursal Prueba', 'Calle Prueba 1', 1);

            INSERT INTO usuarios (
                id, email, nombre, role, sucursal_id, password_hash,
                activo, eliminado, sincronizado
            ) VALUES (
                'USR-1', 'usr1@test.local', 'Usuario Prueba', 'ADMIN',
                'SUC-1', '1234', 1, 0, 1
            );

            INSERT INTO proveedores (id, nombre, sincronizado)
            VALUES ('PROV-1', 'Proveedor Prueba', 1);

            INSERT INTO marcas (id, nombre, sincronizado)
            VALUES ('MARCA-TEST', 'Marca Prueba', 1);

            INSERT INTO categorias (id, nombre, sincronizado)
            VALUES ('CAT-TEST', 'Herramientas', 1);

            INSERT INTO unidades (id, nombre, sincronizado)
            VALUES ('UNI-TEST', 'Pieza', 1);

            INSERT INTO configuracion_general (
                sucursal_id, mayoreo_global, articulo_diverso_tope_linea,
                articulo_diverso_tope_venta, promociones_acumulables, sincronizado
            ) VALUES ('SUC-1', 0, 0, 0, 0, 1);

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
                familia_codigo, familia_descripcion, peso_kg, volumen_cm3,
                eliminado, sincronizado
            ) VALUES (
                'PROD-1', '750000000001', 'P-1', 'PROV-1', 'MARTILLO',
                'Martillo', 'MARCA-TEST', 'CAT-TEST', 'UNI-TEST', 30, 30,
                50, '27111602', 'H87', 0, 0, 0,
                'Caja', 'Pieza', 1, '', 0, 0, 50, 45,
                0, 40, 42, 50, 48, 34.48, 36.21, 43.10, 41.38,
                '', '', 0, 0, 0, 1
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
                familia_codigo, familia_descripcion, peso_kg, volumen_cm3,
                eliminado, sincronizado
            ) VALUES (
                'PROD-BOX', '750000000010', 'P-10', 'PROV-1', 'CAJA10',
                'Caja de 10 tornillos', 'MARCA-TEST', 'CAT-TEST', 'UNI-TEST', 30, 30,
                50, '27111602', 'H87', 0, 0, 0,
                'Caja', 'Caja', 10, '', 0, 0, 50, 45,
                0, 40, 42, 50, 48, 34.48, 36.21, 43.10, 41.38,
                '', '', 0, 0, 0, 1
            );

            INSERT INTO inventario_sucursal (
                producto_id, sucursal_id, stock, stock_minimo, costo_promedio,
                precio_venta, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo,
                tiene_caducidad, ultima_fecha_ingreso, fecha_caducidad,
                eliminado, sincronizado, updated_at
            ) VALUES
                ('PROD-1', 'SUC-1', 5.0, 1, 30, 50, 40, 42, 48, 0, NULL, NULL, 0, 1, '2026-06-14 08:00:00'),
                ('PROD-BOX', 'SUC-1', 50.0, 1, 30, 50, 40, 42, 48, 0, NULL, NULL, 0, 1, '2026-06-14 08:00:00');

            INSERT INTO cajas_sesiones (
                id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                monto_esperado, estado, sync_uuid, sincronizado, updated_at
            ) VALUES (
                'CAJA-1', 'USR-1', 'SUC-1', '2026-06-14T08:00:00', 500.0,
                500.0, 'ABIERTA', 'SYNC-CAJA-1', 1, '2026-06-14 08:00:00'
            );
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn test_cash_actor() -> crate::cash::CashActor {
        crate::cash::CashActor {
            id: "USR-1".to_string(),
            branch_id: "SUC-1".to_string(),
        }
    }

    fn load_cash_session_for_test(
        conn: &Connection,
        session_id: &str,
    ) -> Result<crate::cash::CashSession, String> {
        conn.query_row(
            "
            SELECT id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                   fecha_cierre, monto_final_real, monto_esperado, estado
            FROM cajas_sesiones
            WHERE id = ?1
            ",
            [session_id],
            |row| {
                Ok(crate::cash::CashSession {
                    id: row.get(0)?,
                    usuario_id: row.get(1)?,
                    sucursal_id: row.get(2)?,
                    fecha_apertura: row.get(3)?,
                    monto_inicial: row.get(4)?,
                    fecha_cierre: row.get(5)?,
                    monto_final_real: row.get(6)?,
                    monto_esperado: row.get(7)?,
                    estado: row.get(8)?,
                })
            },
        )
        .map_err(|error| error.to_string())
    }

    #[test]
    fn characterization_01_cash_sale_updates_sales_kardex_stock_sync_and_cash()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-1".to_string();
        sale.fecha = "2026-06-14T10:00:00".to_string();
        sale.detalles[0].id = "DET-CHAR-1".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.detalles[0].precio_venta_pactado = 50.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let (sale_status, sale_total, sale_method, sale_sync): (String, f64, String, i64) = conn
            .query_row(
                "SELECT estado, total, metodo_pago, sincronizado FROM ventas WHERE id = 'VENTA-CHAR-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(sale_status, "COMPLETADA");
        assert_eq!(sale_total, 100.0);
        assert_eq!(sale_method, "EFECTIVO");
        assert_eq!(sale_sync, 0);

        let (detail_qty, detail_price, detail_sync): (f64, f64, i64) = conn
            .query_row(
                "SELECT cantidad, precio_venta_pactado, sincronizado FROM detalle_ventas WHERE venta_id = 'VENTA-CHAR-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(detail_qty, 2.0);
        assert_eq!(detail_price, 50.0);
        assert_eq!(detail_sync, 0);

        let (kardex_type, kardex_ref_type, kardex_qty, kardex_sync): (String, String, f64, i64) = conn
            .query_row(
                "SELECT tipo, referencia_tipo, cantidad, sincronizado FROM movimientos_inventario WHERE referencia_id = 'VENTA-CHAR-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(kardex_type, "VENTA");
        assert_eq!(kardex_ref_type, "VENTA");
        assert_eq!(kardex_qty, -2.0);
        assert_eq!(kardex_sync, 0);

        let (stock, stock_sync): (f64, i64) = conn
            .query_row(
                "SELECT stock, sincronizado FROM inventario_sucursal WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(stock, 3.0);
        assert_eq!(stock_sync, 0);

        let (stored_expected, cash_sync): (f64, i64) = conn
            .query_row(
                "SELECT monto_esperado, sincronizado FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(stored_expected, 600.0);
        assert_eq!(cash_sync, 0);

        let live = crate::cash::get_open_cash_state(&conn, "USR-1", "SUC-1")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Se esperaba caja abierta CAJA-1".to_string())?;
        assert_eq!(live.ventas_efectivo, 100.0);
        assert_eq!(live.monto_esperado_actual, 600.0);
        Ok(())
    }

    #[test]
    fn characterization_02_insufficient_stock_sale_rolls_back_completely() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-2".to_string();
        sale.fecha = "2026-06-14T10:05:00".to_string();
        sale.detalles[0].id = "DET-CHAR-2".to_string();
        sale.detalles[0].cantidad = 6.0;
        sale.efectivo_recibido = Some(300.0);
        sale.cambio_entregado = Some(0.0);

        let result = register_sale(&mut conn, &test_actor(), sale);
        assert!(matches!(result, Err(AppError::Conflict(_))));

        let sales_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM ventas", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let details_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM detalle_ventas", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let kardex_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        let cash_mov_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM caja_movimientos", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;
        let (stock, stock_sync): (f64, i64) = conn
            .query_row(
                "SELECT stock, sincronizado FROM inventario_sucursal WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        let (stored_expected, cash_sync): (f64, i64) = conn
            .query_row(
                "SELECT monto_esperado, sincronizado FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;

        assert_eq!(sales_count, 0);
        assert_eq!(details_count, 0);
        assert_eq!(kardex_count, 0);
        assert_eq!(cash_mov_count, 0);
        assert_eq!(stock, 5.0);
        assert_eq!(stock_sync, 1);
        assert_eq!(stored_expected, 500.0);
        assert_eq!(cash_sync, 1);
        Ok(())
    }

    #[test]
    fn characterization_03_sale_with_factor_conversion_10_deducts_10x_stock_and_kardex()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-3".to_string();
        sale.fecha = "2026-06-14T10:15:00".to_string();
        sale.detalles[0].id = "DET-CHAR-3".to_string();
        sale.detalles[0].producto_id = "PROD-BOX".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.detalles[0].precio_venta_pactado = 50.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let detail_qty: f64 = conn
            .query_row(
                "SELECT cantidad FROM detalle_ventas WHERE venta_id = 'VENTA-CHAR-3'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let stock: f64 = conn
            .query_row(
                "SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-BOX' AND sucursal_id = 'SUC-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let kardex_qty: f64 = conn
            .query_row(
                "SELECT cantidad FROM movimientos_inventario WHERE referencia_id = 'VENTA-CHAR-3'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;

        assert_eq!(detail_qty, 2.0);
        assert_eq!(stock, 30.0);
        assert_eq!(kardex_qty, -20.0);
        Ok(())
    }

    #[test]
    fn characterization_04_cash_sale_cancellation_same_session_restores_stock_and_cash()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-4".to_string();
        sale.fecha = "2026-06-14T10:00:00".to_string();
        sale.detalles[0].id = "DET-CHAR-4".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-CHAR-4".to_string();
        cancellation.cancelled_at = "2026-06-14T10:30:00".to_string();
        cancellation.reintegrar_stock = true;
        cancellation.devolver_dinero = true;
        cancellation.metodo_devolucion = Some("EFECTIVO".to_string());

        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let (status, stock, stored_expected): (String, f64, f64) = conn
            .query_row(
                "
                SELECT v.estado, i.stock, c.monto_esperado
                FROM ventas v
                INNER JOIN inventario_sucursal i ON i.producto_id = 'PROD-1' AND i.sucursal_id = 'SUC-1'
                INNER JOIN cajas_sesiones c ON c.id = 'CAJA-1'
                WHERE v.id = 'VENTA-CHAR-4'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        let live = crate::cash::get_open_cash_state(&conn, "USR-1", "SUC-1")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Se esperaba caja abierta CAJA-1".to_string())?;

        assert_eq!(status, "CANCELADA");
        assert_eq!(stock, 5.0);
        assert_eq!(stored_expected, 500.0);
        assert_eq!(live.monto_esperado_actual, 500.0);
        // Regla D-1: la venta cancelada sigue contando en su turno y la devolución en efectivo resta.
        assert_eq!(live.ventas_efectivo, 100.0);
        assert_eq!(live.egresos, 100.0);
        Ok(())
    }

    #[test]
    fn characterization_05_card_sale_cancelled_with_cash_refund_case_b() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-5".to_string();
        sale.fecha = "2026-06-14T10:00:00".to_string();
        sale.metodo_pago = "TARJETA".to_string();
        sale.efectivo_recibido = None;
        sale.cambio_entregado = None;
        sale.detalles[0].id = "DET-CHAR-5".to_string();
        sale.detalles[0].cantidad = 2.0;

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-CHAR-5".to_string();
        cancellation.cancelled_at = "2026-06-14T10:30:00".to_string();
        cancellation.reintegrar_stock = true;
        cancellation.devolver_dinero = true;
        cancellation.metodo_devolucion = Some("EFECTIVO".to_string());

        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let (stock, stored_expected): (f64, f64) = conn
            .query_row(
                "
                SELECT i.stock, c.monto_esperado
                FROM inventario_sucursal i
                INNER JOIN cajas_sesiones c ON c.id = 'CAJA-1'
                WHERE i.producto_id = 'PROD-1' AND i.sucursal_id = 'SUC-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        let (mov_tipo, mov_monto, mov_afecta): (String, f64, i64) = conn
            .query_row(
                "SELECT tipo, monto, afecta_efectivo FROM caja_movimientos WHERE sesion_id = 'CAJA-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        let live = crate::cash::get_open_cash_state(&conn, "USR-1", "SUC-1")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Se esperaba caja abierta CAJA-1".to_string())?;

        assert_eq!(stock, 5.0);
        assert_eq!(mov_tipo, "EGRESO");
        assert_eq!(mov_monto, 100.0);
        // Regla D-1: la devolución en efectivo sale de la caja aunque la venta fuera con tarjeta.
        assert_eq!(mov_afecta, 1);
        assert_eq!(stored_expected, 400.0);
        assert_eq!(live.egresos, 100.0);
        assert_eq!(live.monto_esperado_actual, 400.0);
        Ok(())
    }

    #[test]
    fn characterization_06_cash_sale_cancelled_with_transfer_refund_case_c() -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-6".to_string();
        sale.fecha = "2026-06-14T10:00:00".to_string();
        sale.detalles[0].id = "DET-CHAR-6".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-CHAR-6".to_string();
        cancellation.cancelled_at = "2026-06-14T10:30:00".to_string();
        cancellation.reintegrar_stock = true;
        cancellation.devolver_dinero = true;
        cancellation.metodo_devolucion = Some("TRANSFERENCIA".to_string());

        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let stored_expected: f64 = conn
            .query_row(
                "SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let (mov_tipo, mov_monto, mov_afecta): (String, f64, i64) = conn
            .query_row(
                "SELECT tipo, monto, afecta_efectivo FROM caja_movimientos WHERE sesion_id = 'CAJA-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        let live = crate::cash::get_open_cash_state(&conn, "USR-1", "SUC-1")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Se esperaba caja abierta CAJA-1".to_string())?;

        assert_eq!(mov_tipo, "EGRESO");
        assert_eq!(mov_monto, 100.0);
        assert_eq!(mov_afecta, 0);
        // Regla D-1: el reembolso por TRANSFERENCIA es informativo y el efectivo de la venta
        // sigue en caja (600.0).
        assert_eq!(stored_expected, 600.0);
        assert_eq!(live.ventas_efectivo, 100.0);
        assert_eq!(live.egresos, 0.0);
        assert_eq!(live.monto_esperado_actual, 600.0);
        Ok(())
    }

    #[test]
    fn characterization_07_cross_session_cash_cancellation_only_affects_refund_session()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-CHAR-7".to_string();
        sale.fecha = "2026-06-14T10:00:00".to_string();
        sale.detalles[0].id = "DET-CHAR-7".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);

        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let closed_s1 = crate::cash::close_cash(
            &mut conn,
            &test_cash_actor(),
            crate::cash::CloseCashInput {
                sesion_id: "CAJA-1".to_string(),
                fecha_cierre: "2026-06-14T18:00:00".to_string(),
                monto_final_real: 600.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(closed_s1.sesion.estado, "CERRADA");
        assert_eq!(closed_s1.sesion.monto_esperado, 600.0);
        assert_eq!(closed_s1.monto_esperado_actual, 600.0);

        let opened_s2 = crate::cash::open_cash(
            &mut conn,
            &test_cash_actor(),
            crate::cash::OpenCashInput {
                id: "CAJA-2".to_string(),
                usuario_id: "USR-1".to_string(),
                sucursal_id: "SUC-1".to_string(),
                fecha_apertura: "2026-06-15T08:00:00".to_string(),
                monto_inicial: 500.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(opened_s2.monto_esperado_actual, 500.0);

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-CHAR-7".to_string();
        cancellation.cancelled_at = "2026-06-15T10:30:00".to_string();
        cancellation.reintegrar_stock = true;
        cancellation.devolver_dinero = true;
        cancellation.metodo_devolucion = Some("EFECTIVO".to_string());

        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let s1_row = load_cash_session_for_test(&conn, "CAJA-1")?;
        let s1_live = crate::cash::calculate_cash_summary(&conn, &s1_row)
            .map_err(|error| error.to_string())?;
        let s2_row = load_cash_session_for_test(&conn, "CAJA-2")?;
        let s2_live = crate::cash::get_open_cash_state(&conn, "USR-1", "SUC-1")
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Se esperaba caja abierta CAJA-2".to_string())?;

        // Regla D-1: la sesion 1 ya cerrada no cambia; la venta cuenta en el turno donde se cobró.
        assert_eq!(s1_row.monto_esperado, 600.0);
        assert_eq!(s1_live.ventas_efectivo, 100.0);
        assert_eq!(s1_live.monto_esperado_actual, 600.0);

        // La devolución en efectivo resta solo en la sesion 2, de quien devuelve.
        assert_eq!(s2_row.monto_esperado, 400.0);
        assert_eq!(s2_live.egresos, 100.0);
        assert_eq!(s2_live.monto_esperado_actual, 400.0);
        Ok(())
    }

    fn ot010_insert_completed_sale(
        conn: &Connection,
        sale_id: &str,
        payment_method: &str,
        total: f64,
    ) -> Result<(), String> {
        conn.execute(
            "
            INSERT INTO ventas (
                id, usuario_id, sucursal_id, fecha, total, metodo_pago,
                efectivo_recibido, cambio_entregado, cliente_id, estado,
                requiere_factura, sync_uuid, sincronizado, updated_at
            ) VALUES (?1, 'USR-1', 'SUC-1', '2026-06-14T10:00:00', ?2, ?3,
                NULL, NULL, NULL, 'COMPLETADA',
                0, ?4, 1, '2026-06-14 10:00:00')
            ",
            params![sale_id, total, payment_method, format!("SYNC-{sale_id}")],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn ot010_stored_expected(conn: &Connection, session_id: &str) -> Result<f64, String> {
        conn.query_row(
            "SELECT monto_esperado FROM cajas_sesiones WHERE id = ?1",
            [session_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())
    }

    fn ot010_assert_stored_matches_live(conn: &Connection, session_id: &str) -> Result<f64, String> {
        let session = load_cash_session_for_test(conn, session_id)?;
        let live = crate::cash::calculate_cash_summary(conn, &session)
            .map_err(|error| error.to_string())?;
        assert_eq!(session.monto_esperado, live.monto_esperado_actual);
        Ok(live.monto_esperado_actual)
    }

    #[test]
    fn ot010_cancel_credit_sale_with_cash_refund_is_rejected_p1() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot010_insert_completed_sale(&conn, "VENTA-P1", "CREDITO", 100.0)?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-P1".to_string();
        cancellation.metodo_devolucion = Some("EFECTIVO".to_string());
        let error = match cancel_sale(&mut conn, &test_actor(), cancellation) {
            Ok(_) => return Err("Se esperaba rechazo P-1".to_string()),
            Err(error) => error.to_string(),
        };
        assert!(error.contains(
            "Las ventas a crédito se cancelan reduciendo la deuda del cliente. Si el cliente ya había pagado, registra la devolución como egreso de caja."
        ));

        let (status, movements): (String, i64) = conn
            .query_row(
                "SELECT estado, (SELECT COUNT(*) FROM caja_movimientos) FROM ventas WHERE id = 'VENTA-P1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "COMPLETADA");
        assert_eq!(movements, 0);
        assert_eq!(ot010_stored_expected(&conn, "CAJA-1")?, 500.0);
        Ok(())
    }

    #[test]
    fn ot010_cancel_with_credit_refund_method_is_rejected_p2() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot010_insert_completed_sale(&conn, "VENTA-P2", "EFECTIVO", 100.0)?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-P2".to_string();
        cancellation.metodo_devolucion = Some("CREDITO".to_string());
        let error = match cancel_sale(&mut conn, &test_actor(), cancellation) {
            Ok(_) => return Err("Se esperaba rechazo P-2".to_string()),
            Err(error) => error.to_string(),
        };
        assert!(error.contains("La devolución a saldo a favor aún no está disponible."));

        let status: String = conn
            .query_row("SELECT estado FROM ventas WHERE id = 'VENTA-P2'", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(status, "COMPLETADA");
        Ok(())
    }

    #[test]
    fn ot010_cancel_without_refund_records_no_cash_movement_p3() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-P3".to_string();
        sale.detalles[0].id = "DET-P3".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;
        assert_eq!(ot010_stored_expected(&conn, "CAJA-1")?, 600.0);

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-P3".to_string();
        cancellation.devolver_dinero = false;
        cancellation.metodo_devolucion = None;
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let (movements, retention_audits): (i64, i64) = conn
            .query_row(
                "
                SELECT (SELECT COUNT(*) FROM caja_movimientos),
                       (SELECT COUNT(*) FROM bitacora_auditoria
                        WHERE accion = 'CANCELACION_SIN_REEMBOLSO'
                           OR metadata_json LIKE '%RETENCION_SIN_SESION%')
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(movements, 0);
        assert_eq!(retention_audits, 0);
        // El efectivo cobrado sigue en caja: la venta cancelada cuenta en su turno.
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 600.0);
        Ok(())
    }

    #[test]
    fn ot010_cancel_without_refund_and_without_open_cash_records_nothing_p3() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut sale = valid_sale();
        sale.id = "VENTA-P3B".to_string();
        sale.detalles[0].id = "DET-P3B".to_string();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;
        crate::cash::close_cash(
            &mut conn,
            &test_cash_actor(),
            crate::cash::CloseCashInput {
                sesion_id: "CAJA-1".to_string(),
                fecha_cierre: "2026-06-14T18:00:00".to_string(),
                monto_final_real: 600.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-P3B".to_string();
        cancellation.cancelled_at = "2026-06-15T10:30:00".to_string();
        cancellation.devolver_dinero = false;
        cancellation.metodo_devolucion = None;
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        let (movements, retention_audits): (i64, i64) = conn
            .query_row(
                "
                SELECT (SELECT COUNT(*) FROM caja_movimientos),
                       (SELECT COUNT(*) FROM bitacora_auditoria
                        WHERE accion = 'CANCELACION_SIN_REEMBOLSO'
                           OR metadata_json LIKE '%RETENCION_SIN_SESION%')
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(movements, 0);
        assert_eq!(retention_audits, 0);
        // La sesion CERRADA conserva su esperado almacenado.
        assert_eq!(ot010_stored_expected(&conn, "CAJA-1")?, 600.0);
        Ok(())
    }

    /// Venta en efectivo de 100 en CAJA-1, cierre de CAJA-1 y apertura de CAJA-2 al día siguiente.
    fn ot010_cross_turn_setup(conn: &mut Connection, sale_id: &str) -> Result<(), String> {
        let mut sale = valid_sale();
        sale.id = sale_id.to_string();
        sale.detalles[0].id = format!("DET-{sale_id}");
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(conn, &test_actor(), sale).map_err(|error| error.to_string())?;
        crate::cash::close_cash(
            conn,
            &test_cash_actor(),
            crate::cash::CloseCashInput {
                sesion_id: "CAJA-1".to_string(),
                fecha_cierre: "2026-06-14T18:00:00".to_string(),
                monto_final_real: 600.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        crate::cash::open_cash(
            conn,
            &test_cash_actor(),
            crate::cash::OpenCashInput {
                id: "CAJA-2".to_string(),
                usuario_id: "USR-1".to_string(),
                sucursal_id: "SUC-1".to_string(),
                fecha_apertura: "2026-06-15T08:00:00".to_string(),
                monto_inicial: 500.0,
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    #[test]
    fn ot010_cross_turn_cancel_without_refund_leaves_both_sessions_unchanged() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot010_cross_turn_setup(&mut conn, "VENTA-X1")?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-X1".to_string();
        cancellation.cancelled_at = "2026-06-15T10:30:00".to_string();
        cancellation.devolver_dinero = false;
        cancellation.metodo_devolucion = None;
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        assert_eq!(ot010_stored_expected(&conn, "CAJA-1")?, 600.0);
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 600.0);
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-2")?, 500.0);
        let movements: i64 = conn
            .query_row("SELECT COUNT(*) FROM caja_movimientos", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(movements, 0);
        Ok(())
    }

    #[test]
    fn ot010_cross_turn_transfer_refund_is_informative_in_refund_session() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot010_cross_turn_setup(&mut conn, "VENTA-X2")?;

        let mut cancellation = valid_cancellation();
        cancellation.sale_id = "VENTA-X2".to_string();
        cancellation.cancelled_at = "2026-06-15T10:30:00".to_string();
        cancellation.metodo_devolucion = Some("TRANSFERENCIA".to_string());
        cancel_sale(&mut conn, &test_actor(), cancellation).map_err(|error| error.to_string())?;

        assert_eq!(ot010_stored_expected(&conn, "CAJA-1")?, 600.0);
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 600.0);
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-2")?, 500.0);
        let (session, afecta, monto): (String, i64, f64) = conn
            .query_row(
                "SELECT sesion_id, afecta_efectivo, monto FROM caja_movimientos WHERE tipo = 'EGRESO'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!((session.as_str(), afecta, monto), ("CAJA-2", 0, 100.0));
        Ok(())
    }

    #[test]
    fn ot010_stored_expected_matches_live_summary_after_each_operation() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;

        let mut cash_sale = valid_sale();
        cash_sale.id = "VENTA-INV-1".to_string();
        cash_sale.detalles[0].id = "DET-INV-1".to_string();
        cash_sale.efectivo_recibido = Some(50.0);
        cash_sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), cash_sale).map_err(|error| error.to_string())?;
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 550.0);

        let mut card_sale = valid_sale();
        card_sale.id = "VENTA-INV-2".to_string();
        card_sale.metodo_pago = "TARJETA".to_string();
        card_sale.efectivo_recibido = None;
        card_sale.cambio_entregado = None;
        card_sale.detalles[0].id = "DET-INV-2".to_string();
        register_sale(&mut conn, &test_actor(), card_sale).map_err(|error| error.to_string())?;
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 550.0);

        crate::cash::register_cash_movement(
            &mut conn,
            &test_cash_actor(),
            crate::cash::CashMovementInput {
                id: "MOV-INV-1".to_string(),
                sesion_id: "CAJA-1".to_string(),
                tipo: "INGRESO".to_string(),
                monto: 25.5,
                motivo: "Fondo adicional".to_string(),
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 575.5);

        let mut card_refund = valid_cancellation();
        card_refund.sale_id = "VENTA-INV-2".to_string();
        card_refund.metodo_devolucion = Some("TARJETA".to_string());
        cancel_sale(&mut conn, &test_actor(), card_refund).map_err(|error| error.to_string())?;
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 575.5);

        let mut cash_refund = valid_cancellation();
        cash_refund.sale_id = "VENTA-INV-1".to_string();
        cash_refund.metodo_devolucion = Some("EFECTIVO".to_string());
        cancel_sale(&mut conn, &test_actor(), cash_refund).map_err(|error| error.to_string())?;
        assert_eq!(ot010_assert_stored_matches_live(&conn, "CAJA-1")?, 525.5);

        let motivo: String = conn
            .query_row(
                "SELECT motivo FROM caja_movimientos WHERE afecta_efectivo = 1 AND tipo = 'EGRESO'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert!(motivo.starts_with("DEVOLUCIÓN EN EFECTIVO EN VENTA #VENTA-INV-1 - "));
        Ok(())
    }

    /// OT-015: agrega un cajero USUARIO con caja abierta, quita el mínimo de PROD-1 para que el
    /// precio distribuidor (40) sea vendible y fija `precio_nivel_roles` si se indica.
    fn ot015_setup_price_levels(conn: &Connection, roles: Option<&str>) -> Result<(), String> {
        conn.execute_batch(
            "
            INSERT INTO usuarios (
                id, email, nombre, role, sucursal_id, password_hash,
                activo, eliminado, sincronizado
            ) VALUES ('USR-2', 'usr2@test.local', 'Cajero', 'USUARIO', 'SUC-1', '1234', 1, 0, 1);
            INSERT INTO cajas_sesiones (
                id, usuario_id, sucursal_id, fecha_apertura, monto_inicial,
                monto_esperado, estado, sync_uuid, sincronizado, updated_at
            ) VALUES (
                'CAJA-USR-2', 'USR-2', 'SUC-1', '2026-06-14T08:00:00', 0,
                0, 'ABIERTA', 'SYNC-CAJA-USR-2', 1, '2026-06-14 08:00:00'
            );
            UPDATE productos SET precio_minimo_venta = 0 WHERE id = 'PROD-1';
            ",
        )
        .map_err(|error| error.to_string())?;
        if let Some(roles) = roles {
            conn.execute(
                "UPDATE configuracion_general SET precio_nivel_roles = ?1 WHERE sucursal_id = 'SUC-1'",
                [roles],
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    fn ot015_distributor_sale(sale_id: &str, user_id: &str) -> RegisterSaleInput {
        let mut sale = valid_sale();
        sale.id = sale_id.to_string();
        sale.usuario_id = user_id.to_string();
        sale.metodo_pago = "TARJETA".to_string();
        sale.efectivo_recibido = None;
        sale.cambio_entregado = None;
        sale.detalles[0].id = format!("DET-{sale_id}");
        sale.detalles[0].tipo_precio_vendido = Some("DISTRIBUIDOR".to_string());
        sale
    }

    fn ot015_actor(user_id: &str, role: &str) -> SaleActor {
        SaleActor {
            id: user_id.to_string(),
            branch_id: "SUC-1".to_string(),
            role: role.to_string(),
        }
    }

    fn ot015_sale_total(conn: &Connection, sale_id: &str) -> Result<(f64, String), String> {
        conn.query_row(
            "
            SELECT v.total, d.tipo_precio_vendido
            FROM ventas v INNER JOIN detalle_ventas d ON d.venta_id = v.id
            WHERE v.id = ?1
            ",
            [sale_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| error.to_string())
    }

    #[test]
    fn ot015_restricted_roles_reject_user_distributor_price_and_allow_admin() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot015_setup_price_levels(&conn, Some("ADMIN,SUPERADMIN"))?;

        let error = match register_sale(
            &mut conn,
            &ot015_actor("USR-2", "USUARIO"),
            ot015_distributor_sale("VENTA-OT015-U", "USR-2"),
        ) {
            Ok(_) => return Err("Se esperaba rechazo por nivel de precio".to_string()),
            Err(error) => error.to_string(),
        };
        assert!(error.contains("Tu usuario no tiene permiso para vender a precio de distribuidor."));
        let rejected: i64 = conn
            .query_row("SELECT COUNT(*) FROM ventas WHERE id = 'VENTA-OT015-U'", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(rejected, 0);

        register_sale(
            &mut conn,
            &ot015_actor("USR-1", "ADMIN"),
            ot015_distributor_sale("VENTA-OT015-A", "USR-1"),
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(
            ot015_sale_total(&conn, "VENTA-OT015-A")?,
            (40.0, "DISTRIBUIDOR".to_string())
        );
        Ok(())
    }

    #[test]
    fn ot015_restricted_roles_keep_public_price_and_superadmin() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot015_setup_price_levels(&conn, Some(""))?;
        conn.execute("UPDATE usuarios SET role = 'SUPERADMIN' WHERE id = 'USR-1'", [])
            .map_err(|error| error.to_string())?;

        // Precio público: no requiere permiso.
        let mut public_sale = ot015_distributor_sale("VENTA-OT015-PUB", "USR-2");
        public_sale.detalles[0].tipo_precio_vendido = None;
        register_sale(&mut conn, &ot015_actor("USR-2", "USUARIO"), public_sale)
            .map_err(|error| error.to_string())?;
        assert_eq!(ot015_sale_total(&conn, "VENTA-OT015-PUB")?.0, 50.0);

        // SUPERADMIN siempre puede, aunque no esté en la lista.
        register_sale(
            &mut conn,
            &ot015_actor("USR-1", "SUPERADMIN"),
            ot015_distributor_sale("VENTA-OT015-SA", "USR-1"),
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(ot015_sale_total(&conn, "VENTA-OT015-SA")?.0, 40.0);
        Ok(())
    }

    #[test]
    fn ot015_default_roles_keep_current_behavior_for_user() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        ot015_setup_price_levels(&conn, None)?;
        let roles: String = conn
            .query_row(
                "SELECT precio_nivel_roles FROM configuracion_general WHERE sucursal_id = 'SUC-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(roles, DEFAULT_PRECIO_NIVEL_ROLES);

        register_sale(
            &mut conn,
            &ot015_actor("USR-2", "USUARIO"),
            ot015_distributor_sale("VENTA-OT015-D", "USR-2"),
        )
        .map_err(|error| error.to_string())?;
        assert_eq!(
            ot015_sale_total(&conn, "VENTA-OT015-D")?,
            (40.0, "DISTRIBUIDOR".to_string())
        );
        Ok(())
    }

    #[test]
    fn ot015_price_level_permission_helper() {
        assert!(ensure_price_level_allowed("ADMIN,SUPERADMIN", "USUARIO", "MOSTRADOR").is_ok());
        assert!(ensure_price_level_allowed("ADMIN,SUPERADMIN", "USUARIO", "MAYOREO+PROMO").is_err());
        assert!(ensure_price_level_allowed("ADMIN,SUPERADMIN", "admin", "MEDIO_MAYOREO").is_ok());
        assert!(ensure_price_level_allowed("", "SUPERADMIN", "DISTRIBUIDOR").is_ok());
        assert!(ensure_price_level_allowed(" usuario , admin ", "USUARIO", "DISTRIBUIDOR").is_ok());
        let rejected = ensure_price_level_allowed("ADMIN", "USUARIO", "MEDIO_MAYOREO");
        assert!(matches!(
            &rejected,
            Err(error) if error
                .to_string()
                .contains("Tu usuario no tiene permiso para vender a precio de medio mayoreo.")
        ));
    }

    #[test]
    fn characterization_08_kardex_invariant_matches_stock_delta_across_scenarios()
        -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        conn.execute(
            "UPDATE inventario_sucursal SET stock = 20.0 WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'",
            [],
        )
        .map_err(|error| error.to_string())?;

        let initial_prod1 = 20.0_f64;
        let initial_box = 50.0_f64;

        // Escenario 1: venta en efectivo de PROD-1 (2 unidades)
        let mut s1 = valid_sale();
        s1.id = "VENTA-INV-1".to_string();
        s1.fecha = "2026-06-14T10:00:00".to_string();
        s1.detalles[0].id = "DET-INV-1".to_string();
        s1.detalles[0].cantidad = 2.0;
        s1.efectivo_recibido = Some(100.0);
        s1.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), s1).map_err(|error| error.to_string())?;

        // Escenario 2: venta con stock insuficiente (rollback, no escribe en kardex)
        let mut s2 = valid_sale();
        s2.id = "VENTA-INV-2".to_string();
        s2.fecha = "2026-06-14T10:05:00".to_string();
        s2.detalles[0].id = "DET-INV-2".to_string();
        s2.detalles[0].cantidad = 99.0;
        s2.efectivo_recibido = Some(4950.0);
        s2.cambio_entregado = Some(0.0);
        assert!(register_sale(&mut conn, &test_actor(), s2).is_err());

        // Escenario 3: venta con factor_conversion = 10 (2 cajas = 20 unidades)
        let mut s3 = valid_sale();
        s3.id = "VENTA-INV-3".to_string();
        s3.fecha = "2026-06-14T10:10:00".to_string();
        s3.detalles[0].id = "DET-INV-3".to_string();
        s3.detalles[0].producto_id = "PROD-BOX".to_string();
        s3.detalles[0].cantidad = 2.0;
        s3.efectivo_recibido = Some(100.0);
        s3.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), s3).map_err(|error| error.to_string())?;

        // Escenario 4: venta en efectivo + cancelacion en la misma sesion con reintegro de stock
        let mut s4 = valid_sale();
        s4.id = "VENTA-INV-4".to_string();
        s4.fecha = "2026-06-14T10:15:00".to_string();
        s4.detalles[0].id = "DET-INV-4".to_string();
        s4.detalles[0].cantidad = 3.0;
        s4.efectivo_recibido = Some(150.0);
        s4.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), s4).map_err(|error| error.to_string())?;

        let mut c4 = valid_cancellation();
        c4.sale_id = "VENTA-INV-4".to_string();
        c4.cancelled_at = "2026-06-14T10:20:00".to_string();
        c4.reintegrar_stock = true;
        c4.devolver_dinero = true;
        c4.metodo_devolucion = Some("EFECTIVO".to_string());
        cancel_sale(&mut conn, &test_actor(), c4).map_err(|error| error.to_string())?;

        for (product_id, initial_stock, expected_final_stock) in [
            ("PROD-1", initial_prod1, 18.0_f64),
            ("PROD-BOX", initial_box, 30.0_f64),
        ] {
            let final_stock: f64 = conn
                .query_row(
                    "SELECT stock FROM inventario_sucursal WHERE producto_id = ?1 AND sucursal_id = 'SUC-1'",
                    [product_id],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            let kardex_sum: f64 = conn
                .query_row(
                    "SELECT COALESCE(SUM(cantidad), 0) FROM movimientos_inventario WHERE producto_id = ?1 AND sucursal_id = 'SUC-1'",
                    [product_id],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            assert_eq!(final_stock, expected_final_stock);
            assert_eq!(kardex_sum, final_stock - initial_stock);
        }
        Ok(())
    }

    // ---- OT-033: transacciones IMMEDIATE frente a un escritor concurrente ----
    // Base en archivo temporal (no en memoria) con WAL y busy_timeout como en producción (db.rs).

    struct Ot033Db {
        path: std::path::PathBuf,
    }

    impl Ot033Db {
        fn new(nombre: &str) -> Result<Self, String> {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|error| error.to_string())?
                .as_nanos();
            let path = std::env::temp_dir().join(format!("ferre_pos_ot033_{nombre}_{nanos}.db"));
            Ok(Self { path })
        }

        fn open(&self) -> Result<Connection, String> {
            let conn = Connection::open(&self.path).map_err(|error| error.to_string())?;
            conn.execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = NORMAL;
                PRAGMA busy_timeout = 5000;
                PRAGMA foreign_keys = ON;
                ",
            )
            .map_err(|error| error.to_string())?;
            Ok(conn)
        }
    }

    impl Drop for Ot033Db {
        fn drop(&mut self) {
            for sufijo in ["", "-wal", "-shm"] {
                let mut archivo = self.path.clone().into_os_string();
                archivo.push(sufijo);
                let _ = std::fs::remove_file(archivo);
            }
        }
    }

    fn crear_tabla_notificaciones(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE notificaciones (
                id TEXT PRIMARY KEY,
                categoria TEXT NOT NULL,
                severidad TEXT NOT NULL,
                titulo TEXT NOT NULL,
                mensaje TEXT NOT NULL,
                entidad_tipo TEXT,
                entidad_id TEXT,
                event_key TEXT NOT NULL UNIQUE,
                leida INTEGER NOT NULL DEFAULT 0,
                creada_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            ",
        )
        .map_err(|error| error.to_string())
    }

    fn upsert_alerta(conn: &Connection, mensaje: &str) -> Result<(), String> {
        crate::notifications::upsert_notification(
            conn,
            "INVENTARIO",
            "WARNING",
            "Stock mínimo alcanzado",
            mensaje,
            Some("producto"),
            Some("PROD-1"),
            "inventario:minimo:PROD-1:SUC-1",
        )
        .map_err(|error| error.to_string())
    }

    #[test]
    fn ot033_cancelacion_immediate_completa_con_upsert_concurrente() -> Result<(), String> {
        let db = Ot033Db::new("repro")?;
        let mut cancelacion = db.open()?;
        create_sale_test_schema(&cancelacion)?;
        crear_tabla_notificaciones(&cancelacion)?;
        cancelacion
            .execute(
                "
                INSERT INTO ventas (
                    id, usuario_id, sucursal_id, fecha, total, metodo_pago, estado,
                    requiere_factura, sync_uuid, sincronizado, updated_at
                ) VALUES ('VENTA-1', 'USR-1', 'SUC-1', '2026-06-14T10:00:00', 30, 'EFECTIVO',
                    'COMPLETADA', 0, 'SYNC-1', 0, datetime('now'))
                ",
                [],
            )
            .map_err(|error| error.to_string())?;
        let notificador = db.open()?;
        upsert_alerta(&notificador, "Quedan 1.00 piezas")?;

        // Antes (DEFERRED): lectura, commit de otra conexión y luego la escritura → BUSY_SNAPSHOT
        // inmediato, sin esperar busy_timeout. Es el "Error interno al guardar" de QA-41.
        {
            let tx = cancelacion.transaction().map_err(|error| error.to_string())?;
            let _: String = tx
                .query_row("SELECT estado FROM ventas WHERE id = 'VENTA-1'", [], |row| row.get(0))
                .map_err(|error| error.to_string())?;
            upsert_alerta(&notificador, "Quedan 2.00 piezas")?;
            let error = match tx.execute(
                "UPDATE ventas SET estado = 'CANCELADA' WHERE id = 'VENTA-1'",
                [],
            ) {
                Ok(_) => return Err("DEFERRED debió fallar con BUSY_SNAPSHOT".to_string()),
                Err(error) => error,
            };
            assert_eq!(
                error.sqlite_error().map(|ffi| ffi.extended_code),
                Some(rusqlite::ffi::SQLITE_BUSY_SNAPSHOT)
            );
            assert_eq!(
                map_write_error(error, "venta").to_string(),
                crate::errors::MENSAJE_BASE_OCUPADA
            );
        }

        // Ahora (IMMEDIATE): el upsert concurrente espera el lock y la cancelación completa.
        let tx = cancelacion
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
        let _: String = tx
            .query_row("SELECT estado FROM ventas WHERE id = 'VENTA-1'", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let escritor = std::thread::spawn(move || upsert_alerta(&notificador, "Quedan 3.00 piezas"));
        std::thread::sleep(std::time::Duration::from_millis(200));
        tx.execute("UPDATE ventas SET estado = 'CANCELADA' WHERE id = 'VENTA-1'", [])
            .map_err(|error| map_write_error(error, "venta").to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        escritor
            .join()
            .map_err(|_| "el hilo del escritor concurrente falló".to_string())??;

        let (estado, mensaje): (String, String) = cancelacion
            .query_row(
                "
                SELECT v.estado, n.mensaje
                FROM ventas v, notificaciones n
                WHERE v.id = 'VENTA-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(estado, "CANCELADA");
        assert_eq!(mensaje, "Quedan 3.00 piezas");
        Ok(())
    }

    #[test]
    fn ot033_cancel_sale_completa_con_escritor_durante_la_verificacion_de_clave() -> Result<(), String> {
        let db = Ot033Db::new("cancel_sale")?;
        let mut conn = db.open()?;
        create_sale_test_schema(&conn)?;
        crear_tabla_notificaciones(&conn)?;
        // Clave del autorizador en bcrypt, como en producción: la verificación tarda lo suficiente
        // para que el escritor concurrente confirme varias veces mientras ocurre.
        let hash_clave = bcrypt::hash("1234", 10).map_err(|error| error.to_string())?;
        conn.execute("UPDATE usuarios SET password_hash = ?1 WHERE id = 'USR-1'", [&hash_clave])
            .map_err(|error| error.to_string())?;
        let mut sale = valid_sale();
        sale.detalles[0].cantidad = 2.0;
        sale.efectivo_recibido = Some(100.0);
        sale.cambio_entregado = Some(0.0);
        register_sale(&mut conn, &test_actor(), sale).map_err(|error| error.to_string())?;

        let detener = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let detener_escritor = std::sync::Arc::clone(&detener);
        let notificador = db.open()?;
        let escritor = std::thread::spawn(move || -> Result<u32, String> {
            let mut commits = 0_u32;
            while !detener_escritor.load(std::sync::atomic::Ordering::SeqCst) {
                upsert_alerta(&notificador, &format!("Quedan {commits}.00 piezas"))?;
                commits += 1;
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Ok(commits)
        });
        std::thread::sleep(std::time::Duration::from_millis(50));

        let inicio = std::time::Instant::now();
        let resultado = cancel_sale(&mut conn, &test_actor(), valid_cancellation());
        let duracion = inicio.elapsed();
        detener.store(true, std::sync::atomic::Ordering::SeqCst);
        let commits = escritor
            .join()
            .map_err(|_| "el hilo del escritor concurrente falló".to_string())??;

        resultado.map_err(|error| error.to_string())?;
        assert!(
            commits > 5,
            "el escritor debió confirmar durante la cancelación ({commits} commits en {duracion:?})"
        );
        let (estado, stock, cash_movements): (String, f64, i64) = conn
            .query_row(
                "
                SELECT v.estado, i.stock,
                       (SELECT COUNT(*) FROM caja_movimientos WHERE afecta_efectivo = 1)
                FROM ventas v
                INNER JOIN inventario_sucursal i ON i.producto_id = 'PROD-1'
                WHERE v.id = 'VENTA-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(estado, "CANCELADA");
        assert_eq!(stock, 5.0);
        assert_eq!(cash_movements, 1);
        Ok(())
    }

    // ---- OT-034: una cotización se cobra una sola vez, en la transacción de la venta ----

    fn ot034_db() -> Result<Connection, String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        conn.execute_batch(
            "
            INSERT INTO sucursales (id, nombre, direccion, sincronizado)
            VALUES ('SUC-2', 'Sucursal Dos', 'Calle Prueba 2', 1);
            INSERT INTO clientes (
                id, nombre, nombres, apellido_paterno, apellido_materno, telefono, direccion,
                limite_credito, saldo_deudor, tipo_cliente, dias_credito, sincronizado
            ) VALUES ('CLI-1', 'PUBLICO GENERAL', 'PUBLICO', 'GENERAL', '', '', '', 0, 0, 'CONSUMIDOR', 0, 1);
            ",
        )
        .map_err(|error| error.to_string())?;
        Ok(conn)
    }

    fn ot034_seed_quote(
        conn: &Connection,
        quote_id: &str,
        branch_id: &str,
        status: &str,
        expires_at: &str,
    ) -> Result<(), String> {
        conn.execute(
            "
            INSERT INTO cotizaciones (
                id, cliente_id, sucursal_id, usuario_id, fecha, fecha_vencimiento, estado
            ) VALUES (?1, 'CLI-1', ?2, 'USR-1', '2026-06-14T09:00:00', ?3, ?4)
            ",
            params![quote_id, branch_id, expires_at, status],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn ot034_sale(sale_id: &str, quote_id: &str) -> RegisterSaleInput {
        let mut sale = valid_sale();
        sale.id = sale_id.to_string();
        sale.detalles[0].id = format!("DET-{sale_id}");
        sale.detalles[0].precio_venta_pactado = 50.0;
        sale.efectivo_recibido = Some(50.0);
        sale.cambio_entregado = Some(0.0);
        sale.cotizacion_id = Some(quote_id.to_string());
        sale
    }

    /// (ventas, stock PROD-1, kárdex, movimientos de caja, esperado de la caja)
    fn ot034_snapshot(conn: &Connection) -> Result<(i64, f64, i64, i64, f64), String> {
        conn.query_row(
            "
            SELECT (SELECT COUNT(*) FROM ventas),
                   (SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'),
                   (SELECT COUNT(*) FROM movimientos_inventario),
                   (SELECT COUNT(*) FROM caja_movimientos),
                   (SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1')
            ",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        )
        .map_err(|error| error.to_string())
    }

    fn ot034_quote_state(conn: &Connection, quote_id: &str) -> Result<(String, Option<String>), String> {
        conn.query_row(
            "SELECT estado, venta_id FROM cotizaciones WHERE id = ?1",
            [quote_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| error.to_string())
    }

    // ---- OT-057: el total que vio el cajero debe coincidir con el del backend ----

    const OT057_METODOS: [&str; 4] = ["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CREDITO"];

    /// Base real con un cliente con crédito. PROD-1 cuesta $50.00 al público.
    fn ot057_db() -> Result<Connection, String> {
        let conn = ot034_db()?;
        conn.execute("UPDATE clientes SET limite_credito = 1000 WHERE id = 'CLI-1'", [])
            .map_err(|error| error.to_string())?;
        Ok(conn)
    }

    /// Venta de PROD-1 que vale $50.00 en el backend.
    fn ot057_sale(sale_id: &str, metodo: &str, total_esperado: Option<f64>) -> RegisterSaleInput {
        let mut sale = valid_sale();
        sale.id = sale_id.to_string();
        sale.operacion_id = Some(sale_id.to_string());
        sale.detalles[0].id = format!("DET-{sale_id}");
        sale.metodo_pago = metodo.to_string();
        sale.cliente_id = Some("CLI-1".to_string());
        if metodo == "EFECTIVO" {
            sale.efectivo_recibido = Some(50.0);
            sale.cambio_entregado = Some(0.0);
        } else {
            sale.efectivo_recibido = None;
            sale.cambio_entregado = None;
        }
        sale.total_esperado = total_esperado;
        sale
    }

    /// Todo lo que escribe una venta: filas de venta y detalle, kárdex, movimientos de caja,
    /// stock, esperado de la caja, saldo del cliente y auditoría.
    fn ot057_snapshot(conn: &Connection) -> Result<(i64, i64, i64, i64, f64, f64, f64, i64), String> {
        conn.query_row(
            "
            SELECT (SELECT COUNT(*) FROM ventas),
                   (SELECT COUNT(*) FROM detalle_ventas),
                   (SELECT COUNT(*) FROM movimientos_inventario),
                   (SELECT COUNT(*) FROM caja_movimientos),
                   (SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'),
                   (SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1'),
                   (SELECT saldo_deudor FROM clientes WHERE id = 'CLI-1'),
                   (SELECT COUNT(*) FROM bitacora_auditoria)
            ",
            [],
            |row| {
                Ok((
                    row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?,
                    row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?,
                ))
            },
        )
        .map_err(|error| error.to_string())
    }

    fn ot057_sale_total(conn: &Connection, sale_id: &str) -> Result<f64, String> {
        conn.query_row("SELECT total FROM ventas WHERE id = ?1", [sale_id], |row| row.get(0))
            .map_err(|error| error.to_string())
    }

    #[test]
    fn ot057_total_esperado_igual_o_a_un_centavo_pasa_en_todas_las_formas_de_pago() -> Result<(), String> {
        for metodo in OT057_METODOS {
            for esperado in [50.0, 50.01, 49.99] {
                let mut conn = ot057_db()?;
                register_sale(&mut conn, &test_actor(), ot057_sale("V-1", metodo, Some(esperado)))
                    .map_err(|error| format!("{metodo} con {esperado}: {error}"))?;
                // Se guarda siempre el total del backend, no el de la pantalla.
                assert_eq!(ot057_sale_total(&conn, "V-1")?, 50.0, "{metodo} con {esperado}");
            }
        }
        Ok(())
    }

    #[test]
    fn ot057_total_esperado_a_dos_centavos_falla_sin_escribir_nada() -> Result<(), String> {
        for metodo in OT057_METODOS {
            for (esperado, texto) in [(50.02, "$50.02"), (49.98, "$49.98")] {
                let mut conn = ot057_db()?;
                let antes = ot057_snapshot(&conn)?;
                let error = register_sale(&mut conn, &test_actor(), ot057_sale("V-1", metodo, Some(esperado)))
                    .err()
                    .ok_or_else(|| format!("{metodo} con {esperado} debió rechazarse"))?;
                assert!(
                    error.to_string().contains(&format!(
                        "El total cambió: el sistema calculó $50.00 y la pantalla mostraba {texto}. Pulsa F4 para actualizar precios y vuelve a cobrar."
                    )),
                    "{metodo}: {error}"
                );
                assert_eq!(ot057_snapshot(&conn)?, antes, "{metodo} con {esperado}");
                assert_eq!((antes.0, antes.1, antes.2, antes.3), (0, 0, 0, 0));
            }
        }
        Ok(())
    }

    #[test]
    fn ot057_sin_total_esperado_pasa_como_antes() -> Result<(), String> {
        for metodo in OT057_METODOS {
            let mut conn = ot057_db()?;
            register_sale(&mut conn, &test_actor(), ot057_sale("V-1", metodo, None))
                .map_err(|error| format!("{metodo}: {error}"))?;
            assert_eq!(ot057_sale_total(&conn, "V-1")?, 50.0);
        }
        let payload = r#"{"id":"V","usuarioId":"U","sucursalId":"S","fecha":"F","metodoPago":"TARJETA","detalles":[]"#;
        let sin_campo: RegisterSaleInput =
            serde_json::from_str(&format!("{payload}}}")).map_err(|error| error.to_string())?;
        assert_eq!(sin_campo.total_esperado, None);
        let con_campo: RegisterSaleInput =
            serde_json::from_str(&format!("{payload},\"totalEsperado\":792.25}}")).map_err(|error| error.to_string())?;
        assert_eq!(con_campo.total_esperado, Some(792.25));
        Ok(())
    }

    #[test]
    fn ot057_total_esperado_no_finito_se_rechaza() -> Result<(), String> {
        let mut conn = ot057_db()?;
        let antes = ot057_snapshot(&conn)?;
        assert!(register_sale(&mut conn, &test_actor(), ot057_sale("V-1", "TARJETA", Some(f64::NAN))).is_err());
        assert_eq!(ot057_snapshot(&conn)?, antes);
        Ok(())
    }

    #[test]
    fn ot057_reintento_con_operacion_id_sigue_siendo_idempotente() -> Result<(), String> {
        let mut conn = ot057_db()?;
        register_sale(&mut conn, &test_actor(), ot057_sale("V-1", "TARJETA", Some(50.0)))
            .map_err(|error| error.to_string())?;
        let despues = ot057_snapshot(&conn)?;
        // El precio cambia después de guardar: el reintento devuelve la venta existente, sin comparar.
        conn.execute("UPDATE inventario_sucursal SET precio_venta = 60 WHERE producto_id = 'PROD-1'", [])
            .map_err(|error| error.to_string())?;
        register_sale(&mut conn, &test_actor(), ot057_sale("V-1", "TARJETA", Some(50.0)))
            .map_err(|error| error.to_string())?;
        assert_eq!(ot057_snapshot(&conn)?, despues);

        // Un rechazo no consume el identificador: se puede volver a cobrar con el total correcto.
        assert!(register_sale(&mut conn, &test_actor(), ot057_sale("V-2", "TARJETA", Some(49.0))).is_err());
        register_sale(&mut conn, &test_actor(), ot057_sale("V-2", "TARJETA", None))
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    #[test]
    fn ot057_precio_manual_de_cotizacion_se_cobra_al_precio_cotizado() -> Result<(), String> {
        for metodo in OT057_METODOS {
            let mut conn = ot057_db()?;
            ot034_seed_quote(&conn, "COT-1", "SUC-1", "ENVIADA", "2999-01-01 00:00:00")?;
            let manual = |sale_id: &str, origen: &str| {
                let mut sale = ot057_sale(sale_id, metodo, Some(47.0));
                if metodo == "EFECTIVO" {
                    sale.efectivo_recibido = Some(47.0);
                }
                sale.cotizacion_id = Some("COT-1".to_string());
                sale.detalles[0].precio_venta_pactado = 47.0;
                sale.detalles[0].origen_precio_base = Some(origen.to_string());
                sale.detalles[0].tipo_precio_vendido = Some("MANUAL".to_string());
                sale
            };
            let antes = ot057_snapshot(&conn)?;
            // Como llegaba antes (MOSTRADOR): el backend calcula $50.00 y ahora se rechaza.
            assert!(register_sale(&mut conn, &test_actor(), manual("V-1", "MOSTRADOR")).is_err(), "{metodo}");
            assert_eq!(ot057_snapshot(&conn)?, antes);
            assert_eq!(ot034_quote_state(&conn, "COT-1")?.0, "ENVIADA");

            register_sale(&mut conn, &test_actor(), manual("V-1", "MANUAL"))
                .map_err(|error| format!("{metodo}: {error}"))?;
            assert_eq!(ot057_sale_total(&conn, "V-1")?, 47.0);
            assert_eq!(ot034_quote_state(&conn, "COT-1")?.0, "ACEPTADA");
        }
        Ok(())
    }

    #[test]
    fn ot034_cobrar_cotizacion_la_deja_aceptada_con_venta_en_la_misma_transaccion() -> Result<(), String> {
        let mut conn = ot034_db()?;
        ot034_seed_quote(&conn, "COT-1", "SUC-1", "ENVIADA", "2999-01-01 00:00:00")?;

        register_sale(&mut conn, &test_actor(), ot034_sale("VENTA-COT-1", "COT-1"))
            .map_err(|error| error.to_string())?;

        assert_eq!(
            ot034_quote_state(&conn, "COT-1")?,
            ("ACEPTADA".to_string(), Some("VENTA-COT-1".to_string()))
        );
        let origen: Option<String> = conn
            .query_row("SELECT cotizacion_id FROM ventas WHERE id = 'VENTA-COT-1'", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(origen.as_deref(), Some("COT-1"));

        // Misma transacción: si la venta falla después de validar la cotización (stock
        // insuficiente), la cotización no queda tocada.
        ot034_seed_quote(&conn, "COT-2", "SUC-1", "ENVIADA", "2999-01-01 00:00:00")?;
        let mut sin_stock = ot034_sale("VENTA-COT-2", "COT-2");
        sin_stock.detalles[0].cantidad = 99.0;
        sin_stock.efectivo_recibido = Some(4950.0);
        assert!(register_sale(&mut conn, &test_actor(), sin_stock).is_err());
        assert_eq!(ot034_quote_state(&conn, "COT-2")?, ("ENVIADA".to_string(), None));
        Ok(())
    }

    #[test]
    fn ot034_segundo_cobro_de_la_misma_cotizacion_se_rechaza_sin_mover_nada() -> Result<(), String> {
        let mut conn = ot034_db()?;
        ot034_seed_quote(&conn, "COT-1", "SUC-1", "ENVIADA", "2999-01-01 00:00:00")?;
        register_sale(&mut conn, &test_actor(), ot034_sale("abcdef12-primera", "COT-1"))
            .map_err(|error| error.to_string())?;
        let antes = ot034_snapshot(&conn)?;

        let error = register_sale(&mut conn, &test_actor(), ot034_sale("VENTA-COT-2", "COT-1"))
            .err()
            .ok_or_else(|| "el segundo cobro debió rechazarse".to_string())?;
        assert_eq!(error.to_string(), "Esta cotización ya se convirtió en la venta ABCDEF12.");

        assert_eq!(ot034_snapshot(&conn)?, antes);
        let segunda: i64 = conn
            .query_row("SELECT COUNT(*) FROM ventas WHERE id = 'VENTA-COT-2'", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        assert_eq!(segunda, 0);
        assert_eq!(
            ot034_quote_state(&conn, "COT-1")?,
            ("ACEPTADA".to_string(), Some("abcdef12-primera".to_string()))
        );
        Ok(())
    }

    #[test]
    fn ot034_cotizacion_de_otra_sucursal_cancelada_o_vencida_se_rechaza() -> Result<(), String> {
        for (branch, status, expires, expected) in [
            ("SUC-2", "ENVIADA", "2999-01-01 00:00:00", "La cotización pertenece a otra sucursal; no se puede cobrar aquí."),
            ("SUC-1", "CANCELADA", "2999-01-01 00:00:00", "Esta cotización está cancelada; no se puede cobrar."),
            ("SUC-1", "VENCIDA", "2999-01-01 00:00:00", "Esta cotización está vencida; no se puede cobrar."),
            ("SUC-1", "ENVIADA", "2000-01-01 00:00:00", "Esta cotización está vencida; no se puede cobrar."),
            ("SUC-1", "ACEPTADA", "2999-01-01 00:00:00", "Esta cotización ya fue aceptada; no se puede cobrar de nuevo."),
        ] {
            let mut conn = ot034_db()?;
            ot034_seed_quote(&conn, "COT-X", branch, status, expires)?;
            let antes = ot034_snapshot(&conn)?;
            let error = register_sale(&mut conn, &test_actor(), ot034_sale("VENTA-X", "COT-X"))
                .err()
                .ok_or_else(|| format!("se esperaba rechazo con {branch}/{status}/{expires}"))?;
            assert_eq!(error.to_string(), expected, "{branch}/{status}/{expires}");
            assert_eq!(ot034_snapshot(&conn)?, antes, "{branch}/{status}/{expires}");
            assert_eq!(ot034_quote_state(&conn, "COT-X")?, (status.to_string(), None));
        }

        let mut conn = ot034_db()?;
        let error = register_sale(&mut conn, &test_actor(), ot034_sale("VENTA-X", "NO-EXISTE"))
            .err()
            .ok_or_else(|| "una cotización inexistente debió rechazarse".to_string())?;
        assert_eq!(error.to_string(), "La cotización indicada no existe.");
        Ok(())
    }

    // ---- OT-035 (D-8): la devolución en efectivo de una cancelación no deja la caja en negativo ----

    /// Caja CAJA-1 con $500 (abierta 2026-06-14 08:00) y una venta en efectivo de $700 cobrada
    /// el día anterior, que por lo tanto no suma al esperado de esta caja (QA-42).
    fn ot035_db() -> Result<Connection, String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        create_characterization_db_real(&conn)?;
        conn.execute_batch(
            "
            INSERT INTO ventas (
                id, usuario_id, sucursal_id, fecha, total, metodo_pago,
                efectivo_recibido, cambio_entregado, cliente_id, estado,
                requiere_factura, sync_uuid, sincronizado, updated_at
            ) VALUES ('VENTA-700', 'USR-1', 'SUC-1', '2026-06-13T10:00:00', 700, 'EFECTIVO',
                700, 0, NULL, 'COMPLETADA', 0, 'SYNC-VENTA-700', 1, datetime('now'));
            INSERT INTO detalle_ventas (
                id, venta_id, producto_id, cantidad, precio_venta_pactado,
                costo_unitario_pactado, tipo_precio_vendido, precio_original,
                descuento_aplicado, producto_descripcion, unidad_venta,
                sync_uuid, sincronizado, updated_at
            ) VALUES ('VENTA-700-DET', 'VENTA-700', 'PROD-1', 2, 350, 30, 'MOSTRADOR', 350, 0,
                'Martillo', 'Pieza', 'SYNC-VENTA-700-DET', 1, datetime('now'));
            ",
        )
        .map_err(|error| error.to_string())?;
        Ok(conn)
    }

    fn ot035_cancel(metodo: &str) -> CancelSaleInput {
        let mut input = valid_cancellation();
        input.sale_id = "VENTA-700".to_string();
        input.metodo_devolucion = Some(metodo.to_string());
        input
    }

    /// (estado de la venta, stock PROD-1, movimientos de caja, kárdex, esperado almacenado, esperado calculado)
    fn ot035_snapshot(conn: &Connection) -> Result<(String, f64, i64, i64, f64, f64), String> {
        let (estado, stock, movimientos, kardex, almacenado) = conn
            .query_row(
                "
                SELECT (SELECT estado FROM ventas WHERE id = 'VENTA-700'),
                       (SELECT stock FROM inventario_sucursal WHERE producto_id = 'PROD-1' AND sucursal_id = 'SUC-1'),
                       (SELECT COUNT(*) FROM caja_movimientos),
                       (SELECT COUNT(*) FROM movimientos_inventario),
                       (SELECT monto_esperado FROM cajas_sesiones WHERE id = 'CAJA-1')
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .map_err(|error| error.to_string())?;
        let session = load_cash_session_for_test(conn, "CAJA-1")?;
        let calculado = crate::cash::calculate_cash_summary(conn, &session)
            .map_err(|error| error.to_string())?
            .monto_esperado_actual;
        Ok((estado, stock, movimientos, kardex, almacenado, calculado))
    }

    #[test]
    fn ot035_cancelar_devolviendo_mas_efectivo_del_que_hay_se_rechaza_sin_escribir() -> Result<(), String> {
        let mut conn = ot035_db()?;
        let antes = ot035_snapshot(&conn)?;
        assert_eq!(antes.5, 500.0);

        let error = cancel_sale(&mut conn, &test_actor(), ot035_cancel("EFECTIVO"))
            .err()
            .ok_or_else(|| "la devolución de $700 con $500 en caja debió rechazarse".to_string())?;
        assert_eq!(
            error.to_string(),
            "La caja solo tiene $500.00 en efectivo. Devuelve por transferencia o tarjeta, o registra un ingreso a caja primero."
        );
        let despues = ot035_snapshot(&conn)?;
        assert_eq!(despues, antes);
        assert_eq!(despues.0, "COMPLETADA");
        Ok(())
    }

    #[test]
    fn ot035_cancelar_devolviendo_por_transferencia_se_permite() -> Result<(), String> {
        let mut conn = ot035_db()?;
        cancel_sale(&mut conn, &test_actor(), ot035_cancel("TRANSFERENCIA"))
            .map_err(|error| error.to_string())?;
        let (estado, stock, _, _, almacenado, calculado) = ot035_snapshot(&conn)?;
        assert_eq!(estado, "CANCELADA");
        assert_eq!(stock, 7.0);
        assert_eq!((almacenado, calculado), (500.0, 500.0));
        Ok(())
    }

    #[test]
    fn ot035_cancelar_devolviendo_efectivo_con_monto_suficiente_pasa() -> Result<(), String> {
        let mut conn = ot035_db()?;
        conn.execute(
            "
            INSERT INTO caja_movimientos (
                id, sesion_id, tipo, monto, motivo, origen, afecta_efectivo, sync_uuid, sincronizado
            ) VALUES ('MOV-ING-1', 'CAJA-1', 'INGRESO', 200, 'Fondo adicional', 'MANUAL', 1, 'S-MOV-ING-1', 1)
            ",
            [],
        )
        .map_err(|error| error.to_string())?;
        // Esperado: 500 + 200 = 700, justo lo que se devuelve; la caja queda en 0, no en negativo.
        cancel_sale(&mut conn, &test_actor(), ot035_cancel("EFECTIVO"))
            .map_err(|error| error.to_string())?;
        let (estado, _, _, _, almacenado, calculado) = ot035_snapshot(&conn)?;
        assert_eq!(estado, "CANCELADA");
        assert_eq!((almacenado, calculado), (0.0, 0.0));
        Ok(())
    }

    fn ot037_db() -> Result<Connection, String> {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        crate::init_db(&conn).map_err(|e| e.to_string())?;
        let admin_hash = bcrypt::hash("Admin1234", 4).map_err(|e| e.to_string())?;
        let super_hash = bcrypt::hash("Super1234", 4).map_err(|e| e.to_string())?;
        let user_hash = bcrypt::hash("User1234", 4).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            INSERT INTO sucursales (id, nombre, direccion, telefono, codigo_postal, eliminado)
            VALUES
              ('SUC-1', 'Centro', 'Dir 1', '111', '01000', 0),
              ('SUC-2', 'Norte', 'Dir 2', '222', '02000', 0);
            INSERT INTO proveedores (id, nombre, eliminado) VALUES ('PROV-1', 'Prov', 0);
            INSERT INTO marcas (id, nombre, eliminado) VALUES ('MAR-1', 'Truper', 0);
            INSERT INTO categorias (id, nombre, eliminado) VALUES ('CAT-1', 'Herramienta', 0);
            INSERT INTO unidades (id, nombre, clave_sat, eliminado) VALUES ('UNI-1', 'Pieza', 'H87', 0);
            INSERT INTO productos (
                id, codigo_barras, codigo_proveedor, proveedor_id, clave_producto, descripcion,
                marca_id, categoria_id, unidad_id, precio_costo, precio_venta, precio_minimo_venta,
                sat_clave_prod_serv, sat_clave_unidad, a_granel, ventas_negativas, unidad_compra, unidad_venta,
                factor_conversion, eliminado
            ) VALUES
              ('PROD-1', '7501', 'CP-1', 'PROV-1', 'CLV-1', 'TALADRO PERCUTOR 1/2', 'MAR-1', 'CAT-1', 'UNI-1', 300.0, 450.0, 375.0, '01010101', 'H87', 0, 0, 'Pieza', 'Pieza', 1.0, 0),
              ('VENTA-DIVERSA', 'DIV-0', 'DIV-0', 'PROV-1', 'VENTA_DIVERSA', 'ARTICULO DIVERSO', 'MAR-1', 'CAT-1', 'UNI-1', 0.0, 1.0, 0.0, '01010101', 'H87', 1, 1, 'Pieza', 'Pieza', 1.0, 0);
            INSERT INTO inventario_sucursal (producto_id, sucursal_id, stock, stock_minimo, costo_promedio)
            VALUES
              ('PROD-1', 'SUC-1', 5.0, 1.0, 300.0),
              ('VENTA-DIVERSA', 'SUC-1', 0.0, 0.0, 0.0);
            INSERT INTO configuracion_general (
                sucursal_id, mayoreo_global, articulo_diverso_tope_linea, articulo_diverso_tope_venta,
                permitir_precio_manual_todos, permitir_venta_bajo_costo_general
            ) VALUES ('SUC-1', 0, 100.0, 200.0, 1, 0);
            ",
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO usuarios (id, email, nombre, role, sucursal_id, password_hash, activo, eliminado)
             VALUES ('USR-1', 'u1@x.com', 'Cajera Uno', 'USUARIO', 'SUC-1', ?1, 1, 0)",
            [&user_hash],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO usuarios (id, email, nombre, role, sucursal_id, password_hash, activo, eliminado)
             VALUES ('ADM-1', 'a1@x.com', 'Admin Suc 1', 'ADMIN', 'SUC-1', ?1, 1, 0)",
            [&admin_hash],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO usuarios (id, email, nombre, role, sucursal_id, password_hash, activo, eliminado)
             VALUES ('ADM-2', 'a2@x.com', 'Admin Suc 2', 'ADMIN', 'SUC-2', ?1, 1, 0)",
            [&admin_hash],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO usuarios (id, email, nombre, role, sucursal_id, password_hash, activo, eliminado)
             VALUES ('SUPER-1', 's1@x.com', 'Super Admin', 'SUPERADMIN', 'SUC-2', ?1, 1, 0)",
            [&super_hash],
        )
        .map_err(|e| e.to_string())?;

        conn.execute_batch(
            "
            INSERT INTO cajas_sesiones (id, usuario_id, sucursal_id, fecha_apertura, monto_inicial, monto_esperado, estado)
            VALUES
              ('CAJA-U1', 'USR-1', 'SUC-1', '2026-12-15T08:00:00Z', 500, 500, 'ABIERTA'),
              ('CAJA-A1', 'ADM-1', 'SUC-1', '2026-12-15T08:00:00Z', 500, 500, 'ABIERTA'),
              ('CAJA-A2', 'ADM-2', 'SUC-1', '2026-12-15T08:00:00Z', 500, 500, 'ABIERTA');
            ",
        )
        .map_err(|e| e.to_string())?;
        Ok(conn)
    }

    fn ot037_actor(id: &str, role: &str, branch: &str) -> SaleActor {
        SaleActor {
            id: id.to_string(),
            branch_id: branch.to_string(),
            role: role.to_string(),
        }
    }

    fn ot037_manual_sale(
        sale_id: &str,
        seller_id: &str,
        manual_price: f64,
        auth_user: Option<&str>,
        auth_secret: Option<&str>,
        auth_reason: Option<&str>,
    ) -> RegisterSaleInput {
        RegisterSaleInput {
            id: sale_id.to_string(),
            usuario_id: seller_id.to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha: "2026-12-15T12:00:00Z".to_string(),
            metodo_pago: "EFECTIVO".to_string(),
            cliente_id: None,
            cliente_rapido_nombre: None,
            cliente_rapido_telefono: None,
            cliente_rapido_domicilio: None,
            requiere_factura: false,
            efectivo_recibido: Some(manual_price),
            cambio_entregado: Some(0.0),
            diverse_authorized_user_id: auth_user.map(str::to_string),
            diverse_authorization_secret: auth_secret.map(str::to_string),
            diverse_authorization_reason: auth_reason.map(str::to_string),
            detalles: vec![SaleLineInput {
                id: format!("DET-{sale_id}"),
                producto_id: "PROD-1".to_string(),
                descripcion: Some("Descripcion alterada frontend".to_string()),
                cantidad: 1.0,
                precio_venta_pactado: manual_price,
                tipo_precio_vendido: Some("MANUAL".to_string()),
                precio_original: Some(manual_price),
                descuento_aplicado: Some(0.0),
                origen_precio_base: Some("MANUAL".to_string()),
                unidad: None,
            }],
            proyecto_id: None,
            cotizacion_id: None,
            operacion_id: None,
            total_esperado: None,
        }
    }

    #[test]
    fn ot037_usuario_precio_manual_bajo_minimo_sin_autorizacion_rechazado() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let sale = ot037_manual_sale("V-1", "USR-1", 350.0, None, None, None);

        assert!(register_sale(&mut conn, &actor, sale).is_err());
        let ventas: i64 = conn.query_row("SELECT COUNT(*) FROM ventas", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        let movs: i64 = conn.query_row("SELECT COUNT(*) FROM movimientos_inventario", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        assert_eq!(ventas, 0);
        assert_eq!(movs, 0);
        Ok(())
    }

    #[test]
    fn ot037_usuario_precio_manual_bajo_minimo_con_autorizacion_valida_se_registra_y_audita() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let sale = ot037_manual_sale(
            "V-2",
            "USR-1",
            350.0,
            Some("ADM-1"),
            Some("Admin1234"),
            Some("Descuento por cliente frecuente"),
        );

        register_sale(&mut conn, &actor, sale).map_err(|e| e.to_string())?;
        let (auth_id, motivo): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT usuario_autorizo_diverso_id, motivo_autorizacion_diverso FROM ventas WHERE id = 'V-2'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| e.to_string())?;
        assert_eq!(auth_id.as_deref(), Some("ADM-1"));
        assert_eq!(motivo.as_deref(), Some("Descuento por cliente frecuente"));

        let meta: String = conn
            .query_row(
                "SELECT metadata_json FROM bitacora_auditoria WHERE entidad_id = 'V-2' AND accion = 'AUTORIZACION_VENTA'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        assert!(meta.contains("350.00") && meta.contains("375.00"));
        assert!(!meta.contains("Admin1234"), "nunca debe guardar contraseña en bitácora");
        Ok(())
    }

    #[test]
    fn ot037_autorizador_invalido_usuario_otra_sucursal_o_clave_incorrecta_rechazado() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");

        // Autorizador con rol USUARIO
        let s1 = ot037_manual_sale("V-3A", "USR-1", 350.0, Some("USR-1"), Some("User1234"), Some("Motivo valido"));
        assert!(register_sale(&mut conn, &actor, s1).is_err());

        // Autorizador ADMIN de otra sucursal (SUC-2)
        let s2 = ot037_manual_sale("V-3B", "USR-1", 350.0, Some("ADM-2"), Some("Admin1234"), Some("Motivo valido"));
        assert!(register_sale(&mut conn, &actor, s2).is_err());

        // Contraseña incorrecta
        let s3 = ot037_manual_sale("V-3C", "USR-1", 350.0, Some("ADM-1"), Some("Incorrecta"), Some("Motivo valido"));
        assert!(register_sale(&mut conn, &actor, s3).is_err());

        // SUPERADMIN de otra sucursal sí puede autorizar
        let s4 = ot037_manual_sale("V-3D", "USR-1", 350.0, Some("SUPER-1"), Some("Super1234"), Some("Autorizado por gerencia"));
        register_sale(&mut conn, &actor, s4).map_err(|e| e.to_string())?;
        Ok(())
    }

    #[test]
    fn ot037_admin_vendedor_bajo_minimo_requiere_motivo_y_se_registra_a_su_nombre() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let admin_suc1 = ot037_actor("ADM-1", "ADMIN", "SUC-1");

        // Sin motivo -> rechazada
        let sin_motivo = ot037_manual_sale("V-4A", "ADM-1", 350.0, None, None, None);
        assert!(register_sale(&mut conn, &admin_suc1, sin_motivo).is_err());

        // Con motivo -> registrada a su nombre sin pedir segundo autorizador
        let con_motivo = ot037_manual_sale("V-4B", "ADM-1", 350.0, None, None, Some("Ajuste por empaque dañado"));
        register_sale(&mut conn, &admin_suc1, con_motivo).map_err(|e| e.to_string())?;
        let auth_id: Option<String> = conn
            .query_row("SELECT usuario_autorizo_diverso_id FROM ventas WHERE id = 'V-4B'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(auth_id.as_deref(), Some("ADM-1"));

        // ADMIN de otra sucursal (SUC-2) vendiendo en SUC-1 necesita autorizador externo
        let admin_suc2 = ot037_actor("ADM-2", "ADMIN", "SUC-1");
        let sin_ext = ot037_manual_sale("V-4C", "ADM-2", 350.0, None, None, Some("Motivo propio"));
        assert!(register_sale(&mut conn, &admin_suc2, sin_ext).is_err());
        Ok(())
    }

    #[test]
    fn ot037_precio_manual_igual_al_minimo_no_pide_autorizacion() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let sale = ot037_manual_sale("V-5", "USR-1", 375.0, None, None, None);
        register_sale(&mut conn, &actor, sale).map_err(|e| e.to_string())?;

        let auth_id: Option<String> = conn
            .query_row("SELECT usuario_autorizo_diverso_id FROM ventas WHERE id = 'V-5'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert!(auth_id.is_none());
        Ok(())
    }

    #[test]
    fn ot037_bajo_costo_sin_permiso_rechazado_aun_con_autorizacion() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let sale = ot037_manual_sale(
            "V-6",
            "USR-1",
            250.0,
            Some("ADM-1"),
            Some("Admin1234"),
            Some("Intento bajo costo"),
        );
        assert!(register_sale(&mut conn, &actor, sale).is_err());
        Ok(())
    }

    #[test]
    fn ot037_ticket_diverso_y_bajo_minimo_una_sola_autorizacion_y_auditoria_completa() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let mut sale = ot037_manual_sale(
            "V-7",
            "USR-1",
            350.0,
            Some("ADM-1"),
            Some("Admin1234"),
            Some("Pedido especial autorizado"),
        );
        sale.detalles.push(SaleLineInput {
            id: "DET-V-7-DIV".to_string(),
            producto_id: "VENTA-DIVERSA".to_string(),
            descripcion: Some("Tornillería especial".to_string()),
            cantidad: 1.0,
            precio_venta_pactado: 150.0,
            tipo_precio_vendido: Some("DIVERSO".to_string()),
            precio_original: Some(150.0),
            descuento_aplicado: Some(0.0),
            origen_precio_base: Some("DIVERSO".to_string()),
            unidad: Some("Pieza".to_string()),
        });
        sale.efectivo_recibido = Some(500.0);

        register_sale(&mut conn, &actor, sale).map_err(|e| e.to_string())?;
        let meta: String = conn
            .query_row(
                "SELECT metadata_json FROM bitacora_auditoria WHERE entidad_id = 'V-7' AND accion = 'AUTORIZACION_VENTA'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        assert!(meta.contains("\"diversoFueraDeTope\":true"));
        assert!(meta.contains("150.00"));
        assert!(meta.contains("350.00"));
        Ok(())
    }

    #[test]
    fn ot037_stock_insuficiente_usa_descripcion_db_disponible_solicitado_y_unidad_base() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let mut sale = ot037_manual_sale("V-8", "USR-1", 450.0, None, None, None);
        sale.detalles[0].cantidad = 8.0;
        sale.efectivo_recibido = Some(3600.0);

        let err = register_sale(&mut conn, &actor, sale)
            .err()
            .ok_or_else(|| "debió fallar por stock insuficiente".to_string())?;
        let msg = err.to_string();
        assert!(msg.contains("TALADRO PERCUTOR 1/2"), "debe usar descripción de la BD: {msg}");
        assert!(!msg.contains("Descripcion alterada frontend"), "no debe usar descripción del frontend: {msg}");
        assert!(msg.contains("5 Pieza") && msg.contains("8 Pieza"), "debe mostrar disponible y solicitado con unidad base: {msg}");
        Ok(())
    }

    #[test]
    fn ot037_venta_normal_sin_excepciones_identica_a_hoy() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        let sale = RegisterSaleInput {
            id: "V-9".to_string(),
            usuario_id: "USR-1".to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha: "2026-12-15T12:00:00Z".to_string(),
            metodo_pago: "EFECTIVO".to_string(),
            cliente_id: None,
            cliente_rapido_nombre: None,
            cliente_rapido_telefono: None,
            cliente_rapido_domicilio: None,
            requiere_factura: false,
            efectivo_recibido: Some(450.0),
            cambio_entregado: Some(0.0),
            diverse_authorized_user_id: None,
            diverse_authorization_secret: None,
            diverse_authorization_reason: None,
            detalles: vec![SaleLineInput {
                id: "DET-V-9".to_string(),
                producto_id: "PROD-1".to_string(),
                descripcion: None,
                cantidad: 1.0,
                precio_venta_pactado: 450.0,
                tipo_precio_vendido: Some("MOSTRADOR".to_string()),
                precio_original: Some(450.0),
                descuento_aplicado: Some(0.0),
                origen_precio_base: Some("MOSTRADOR".to_string()),
                unidad: None,
            }],
            proyecto_id: None,
            cotizacion_id: None,
            operacion_id: None,
            total_esperado: None,
        };
        register_sale(&mut conn, &actor, sale).map_err(|e| e.to_string())?;
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria WHERE entidad_id = 'V-9'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(audit_count, 0);
        Ok(())
    }

    #[test]
    fn ot037_revalidacion_rechaza_si_password_hash_cambio_tras_verificacion_previa() -> Result<(), String> {
        let conn = ot037_db()?;
        let sale = ot037_manual_sale(
            "V-10",
            "USR-1",
            350.0,
            Some("ADM-1"),
            Some("Admin1234"),
            Some("Motivo valido"),
        );
        let preverified = pre_verify_sale_authorizer_if_needed(&conn, &sale)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "debió devolver PreVerifiedAuthorizer".to_string())?;

        // Simular cambio de contraseña entre verificación previa y transacción
        let nuevo_hash = bcrypt::hash("OtraClave99", 4).map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE usuarios SET password_hash = ?1 WHERE id = 'ADM-1'",
            [&nuevo_hash],
        )
        .map_err(|e| e.to_string())?;

        let err = revalidate_preverified_authorizer(&conn, &preverified, "SUC-1");
        assert!(err.is_err(), "revalidación debe rechazar si password_hash cambió");
        Ok(())
    }

    #[test]
    fn ot037_admin_vendedor_con_diverso_fuera_de_tope_sin_motivo_se_registra_igual_que_hoy() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let admin = ot037_actor("ADM-1", "ADMIN", "SUC-1");
        let sale = RegisterSaleInput {
            id: "V-11".to_string(),
            usuario_id: "ADM-1".to_string(),
            sucursal_id: "SUC-1".to_string(),
            fecha: "2026-12-15T12:00:00Z".to_string(),
            metodo_pago: "EFECTIVO".to_string(),
            cliente_id: None,
            cliente_rapido_nombre: None,
            cliente_rapido_telefono: None,
            cliente_rapido_domicilio: None,
            requiere_factura: false,
            efectivo_recibido: Some(500.0),
            cambio_entregado: Some(0.0),
            diverse_authorized_user_id: None,
            diverse_authorization_secret: None,
            diverse_authorization_reason: None,
            detalles: vec![SaleLineInput {
                id: "DET-V-11".to_string(),
                producto_id: "VENTA-DIVERSA".to_string(),
                descripcion: Some("Lote de material variado".to_string()),
                cantidad: 1.0,
                precio_venta_pactado: 500.0,
                tipo_precio_vendido: Some("DIVERSO".to_string()),
                precio_original: Some(500.0),
                descuento_aplicado: Some(0.0),
                origen_precio_base: Some("DIVERSO".to_string()),
                unidad: Some("Pieza".to_string()),
            }],
            proyecto_id: None,
            cotizacion_id: None,
            operacion_id: None,
            total_esperado: None,
        };
        register_sale(&mut conn, &admin, sale).map_err(|e| e.to_string())?;
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria WHERE entidad_id = 'V-11'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(audit_count, 0);
        Ok(())
    }

    #[test]
    fn ot037_autorizador_en_venta_sin_excepciones_se_ignora() -> Result<(), String> {
        let mut conn = ot037_db()?;
        let actor = ot037_actor("USR-1", "USUARIO", "SUC-1");
        // Precio manual >= mínimo (sin excepciones), con autorizador y contraseña INCORRECTA:
        // debe ignorarse sin error, sin guardar autorizador y sin evento de bitácora.
        let sale = ot037_manual_sale(
            "V-12",
            "USR-1",
            400.0,
            Some("ADM-1"),
            Some("CLAVE-INCORRECTA"),
            Some("Motivo sobrante"),
        );
        register_sale(&mut conn, &actor, sale).map_err(|e| e.to_string())?;

        let (auth_id, motivo): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT usuario_autorizo_diverso_id, motivo_autorizacion_diverso FROM ventas WHERE id = 'V-12'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| e.to_string())?;
        assert!(auth_id.is_none());
        assert!(motivo.is_none());
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria WHERE entidad_id = 'V-12'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(audit_count, 0);
        Ok(())
    }

    #[test]
    fn ot037_admin_otra_sucursal_bajo_minimo_requiere_autorizador_sucursal_venta() -> Result<(), String> {
        let mut conn = ot037_db()?;
        // ADM-2 pertenece a SUC-2 pero vende en SUC-1.
        let admin_suc2 = ot037_actor("ADM-2", "ADMIN", "SUC-1");

        // Solo con motivo (sin autorizador externo): debe rechazarse con el mensaje de autorización requerida.
        let solo_motivo = ot037_manual_sale("V-13A", "ADM-2", 350.0, None, None, Some("Descuento en sucursal ajena"));
        let err = register_sale(&mut conn, &admin_suc2, solo_motivo)
            .err()
            .ok_or_else(|| "ADMIN de otra sucursal solo con motivo debió rechazarse".to_string())?;
        assert_eq!(
            err.to_string(),
            "Esta venta requiere autorización de un ADMIN de la sucursal o SUPERADMIN."
        );

        // Con ADM-1 (ADMIN de la sucursal de la venta SUC-1) + clave + motivo: debe registrarse.
        let con_admin_suc1 = ot037_manual_sale(
            "V-13B",
            "ADM-2",
            350.0,
            Some("ADM-1"),
            Some("Admin1234"),
            Some("Autorizado por gerente de sucursal"),
        );
        register_sale(&mut conn, &admin_suc2, con_admin_suc1).map_err(|e| e.to_string())?;

        let auth_id: Option<String> = conn
            .query_row("SELECT usuario_autorizo_diverso_id FROM ventas WHERE id = 'V-13B'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(auth_id.as_deref(), Some("ADM-1"));
        let audit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM bitacora_auditoria WHERE entidad_id = 'V-13B' AND accion = 'AUTORIZACION_VENTA'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        assert_eq!(audit_count, 1);
        Ok(())
    }
}
