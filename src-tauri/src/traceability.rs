use rusqlite::{params, OptionalExtension, Transaction};

use crate::errors::AppError;
use crate::ids::generate_uuid_like;
use crate::validation::round_quantity;

#[derive(Debug)]
struct TraceStock {
    id: String,
    trace_type: String,
    identifier: String,
    quantity: f64,
}

pub(crate) fn consume_for_sale(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    sale_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    let mut remaining = round_quantity(quantity);
    let traces = load_available_traces(tx, product_id, branch_id)?;

    for item in traces {
        if remaining <= 0.0 {
            break;
        }
        let available = round_quantity(item.quantity.max(0.0));
        if available <= 0.0 {
            continue;
        }
        let consumed = trace_quantity(product_id, &item.trace_type, remaining, available)?;
        let new_quantity = round_quantity((available - consumed).max(0.0));

        if item.trace_type == "LOTE" && new_quantity > 0.0 {
            update_remaining_lot(tx, &item, branch_id, user_id, new_quantity)?;
            insert_sold_lot_fragment(tx, &item, product_id, branch_id, consumed, sale_id, user_id)?;
        } else {
            let new_state = if new_quantity <= 0.0 {
                "VENDIDO"
            } else {
                "DISPONIBLE"
            };
            let stored_quantity = if item.trace_type == "LOTE" && new_state == "VENDIDO" {
                consumed
            } else {
                new_quantity
            };
            tx.execute(
                "
                UPDATE producto_trazabilidad
                SET cantidad = ?1,
                    estado = ?2,
                    referencia_tipo = 'VENTA',
                    referencia_id = ?3,
                    usuario_id = ?4,
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = ?5 AND sucursal_id = ?6
                ",
                params![
                    stored_quantity,
                    new_state,
                    sale_id,
                    user_id,
                    item.id,
                    branch_id
                ],
            )?;
        }
        remaining = round_quantity((remaining - consumed).max(0.0));
    }

    if remaining > 0.0 {
        return Err(AppError::Validation(format!(
            "No hay trazabilidad disponible suficiente para el producto {product_id}."
        )));
    }
    Ok(())
}

pub(crate) fn reserve_for_transfer(
    tx: &Transaction<'_>,
    product_id: &str,
    origin_branch_id: &str,
    quantity: f64,
    transfer_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    reserve_available_traces(
        tx,
        product_id,
        origin_branch_id,
        quantity,
        "TRASPASO",
        transfer_id,
        user_id,
        "TRASP",
        "traspasar",
    )
}

pub(crate) fn reserve_for_layaway(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    layaway_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    reserve_available_traces(
        tx, product_id, branch_id, quantity, "APARTADO", layaway_id, user_id, "APARTADO", "apartar",
    )
}

pub(crate) fn release_layaway(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    layaway_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    transition_layaway_traces(
        tx,
        product_id,
        branch_id,
        quantity,
        layaway_id,
        user_id,
        "DISPONIBLE",
        "APARTADO_CANCELADO",
    )
}

pub(crate) fn complete_layaway(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    layaway_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    transition_layaway_traces(
        tx,
        product_id,
        branch_id,
        quantity,
        layaway_id,
        user_id,
        "VENDIDO",
        "APARTADO_LIQUIDADO",
    )
}

#[allow(clippy::too_many_arguments)]
fn reserve_available_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    reference_type: &str,
    reference_id: &str,
    user_id: &str,
    identifier_tag: &str,
    action_name: &str,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    let mut remaining = round_quantity(quantity);
    let traces = load_available_traces(tx, product_id, branch_id)?;

    for item in traces {
        if remaining <= 0.0 {
            break;
        }
        let available = round_quantity(item.quantity.max(0.0));
        if available <= 0.0 {
            continue;
        }
        let reserved = trace_quantity(product_id, &item.trace_type, remaining, available)?;
        let origin_remainder = round_quantity((available - reserved).max(0.0));

        if item.trace_type == "LOTE" && origin_remainder > 0.0 {
            update_remaining_lot(tx, &item, branch_id, user_id, origin_remainder)?;
            insert_reserved_lot_fragment(
                tx,
                &item,
                product_id,
                branch_id,
                reserved,
                reference_type,
                reference_id,
                user_id,
                identifier_tag,
            )?;
        } else {
            let affected = tx.execute(
                "
                UPDATE producto_trazabilidad
                SET referencia_tipo = ?1,
                    referencia_id = ?2,
                    usuario_id = ?3,
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = ?4
                  AND sucursal_id = ?5
                  AND estado = 'DISPONIBLE'
                  AND (
                    referencia_tipo IS NULL
                    OR referencia_tipo NOT IN ('TRASPASO', 'APARTADO')
                  )
                ",
                params![reference_type, reference_id, user_id, item.id, branch_id],
            )?;
            if affected != 1 {
                return Err(AppError::Conflict(format!(
                    "La traza {} cambió antes de completar la reserva.",
                    item.identifier,
                )));
            }
        }
        remaining = round_quantity((remaining - reserved).max(0.0));
    }

    if remaining > 0.0 {
        return Err(AppError::Validation(format!(
            "No hay trazabilidad disponible suficiente para {action_name} el producto {product_id}."
        )));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn transition_layaway_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    layaway_id: &str,
    user_id: &str,
    final_state: &str,
    final_reference_type: &str,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    let mut traces = load_reserved_traces(tx, product_id, branch_id, "APARTADO", layaway_id)?;
    if traces.is_empty() {
        if final_state == "DISPONIBLE" {
            // Apartados creados antes de integrar trazabilidad no tienen reserva que liberar.
            return Ok(());
        }
        reserve_for_layaway(tx, product_id, branch_id, quantity, layaway_id, user_id)?;
        traces = load_reserved_traces(tx, product_id, branch_id, "APARTADO", layaway_id)?;
    }
    let reserved_total = round_quantity(
        traces
            .iter()
            .map(|trace| trace.quantity.max(0.0))
            .sum::<f64>(),
    );
    if (reserved_total - round_quantity(quantity)).abs() > 0.0001 {
        return Err(AppError::Conflict(format!(
            "La trazabilidad reservada del producto {product_id} no coincide con el apartado."
        )));
    }

    for item in traces {
        let affected = tx.execute(
            "
            UPDATE producto_trazabilidad
            SET estado = ?1,
                referencia_tipo = ?2,
                usuario_id = ?3,
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?4
              AND sucursal_id = ?5
              AND estado = 'DISPONIBLE'
              AND referencia_tipo = 'APARTADO'
              AND referencia_id = ?6
            ",
            params![
                final_state,
                final_reference_type,
                user_id,
                item.id,
                branch_id,
                layaway_id
            ],
        )?;
        if affected != 1 {
            return Err(AppError::Conflict(format!(
                "La traza {} cambió antes de actualizar el apartado.",
                item.identifier
            )));
        }
    }
    Ok(())
}

pub(crate) fn receive_transfer(
    tx: &Transaction<'_>,
    product_id: &str,
    origin_branch_id: &str,
    destination_branch_id: &str,
    quantity: f64,
    transfer_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    let traces = load_transfer_traces(tx, product_id, origin_branch_id, transfer_id)?;
    let reserved_total = round_quantity(
        traces
            .iter()
            .map(|trace| trace.quantity.max(0.0))
            .sum::<f64>(),
    );
    if (reserved_total - round_quantity(quantity)).abs() > 0.0001 {
        return Err(AppError::Conflict(format!(
            "La trazabilidad reservada del producto {product_id} no coincide con la cantidad del traspaso."
        )));
    }

    for item in traces {
        let affected = tx.execute(
            "
            UPDATE producto_trazabilidad
            SET sucursal_id = ?1,
                usuario_id = ?2,
                referencia_tipo = 'TRASPASO_RECIBIDO',
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?3
              AND sucursal_id = ?4
              AND estado = 'DISPONIBLE'
              AND referencia_tipo = 'TRASPASO'
              AND referencia_id = ?5
            ",
            params![
                destination_branch_id,
                user_id,
                item.id,
                origin_branch_id,
                transfer_id
            ],
        )?;
        if affected != 1 {
            return Err(AppError::Conflict(format!(
                "La traza {} cambió antes de recibir el traspaso.",
                item.identifier
            )));
        }
    }
    Ok(())
}

pub(crate) fn discard_for_adjustment(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    reference_type: &str,
    reference_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    if reference_type.trim().is_empty()
        || reference_id.trim().is_empty()
        || user_id.trim().is_empty()
    {
        return Err(AppError::Validation(
            "La baja trazable necesita referencia y usuario.".to_string(),
        ));
    }

    let mut remaining = round_quantity(quantity);
    let traces = load_available_traces(tx, product_id, branch_id)?;
    for item in traces {
        if remaining <= 0.0 {
            break;
        }
        let available = round_quantity(item.quantity.max(0.0));
        if available <= 0.0 {
            continue;
        }
        let discarded = trace_quantity(product_id, &item.trace_type, remaining, available)?;
        let available_remainder = round_quantity((available - discarded).max(0.0));

        if item.trace_type == "LOTE" && available_remainder > 0.0 {
            update_remaining_lot(tx, &item, branch_id, user_id, available_remainder)?;
            insert_discarded_lot_fragment(
                tx,
                &item,
                product_id,
                branch_id,
                discarded,
                reference_type,
                reference_id,
                user_id,
            )?;
        } else {
            let affected = tx.execute(
                "
                UPDATE producto_trazabilidad
                SET cantidad = ?1,
                    estado = 'BAJA',
                    referencia_tipo = ?2,
                    referencia_id = ?3,
                    usuario_id = ?4,
                    sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = ?5
                  AND sucursal_id = ?6
                  AND estado = 'DISPONIBLE'
                  AND (
                    referencia_tipo IS NULL
                    OR referencia_tipo NOT IN ('TRASPASO', 'APARTADO')
                  )
                ",
                params![
                    discarded,
                    reference_type,
                    reference_id,
                    user_id,
                    item.id,
                    branch_id
                ],
            )?;
            if affected != 1 {
                return Err(AppError::Conflict(format!(
                    "La traza {} cambió antes de registrar la baja.",
                    item.identifier
                )));
            }
        }
        remaining = round_quantity((remaining - discarded).max(0.0));
    }

    if remaining > 0.0 {
        return Err(AppError::Validation(format!(
            "No hay trazabilidad disponible suficiente para dar de baja el producto {product_id}."
        )));
    }
    Ok(())
}

pub(crate) fn ensure_available_capacity(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity_to_enable: f64,
    excluded_trace_id: Option<&str>,
) -> Result<(), AppError> {
    validate_quantity(product_id, quantity_to_enable)?;
    let stock = tx
        .query_row(
            "
            SELECT stock
            FROM inventario_sucursal
            WHERE producto_id = ?1
              AND sucursal_id = ?2
              AND eliminado = 0
            ",
            params![product_id, branch_id],
            |row| row.get::<_, f64>(0),
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Validation(
                "El producto no está activo en el inventario de la sucursal.".to_string(),
            )
        })?;
    let enabled: f64 = tx.query_row(
        "
        SELECT COALESCE(SUM(cantidad), 0)
        FROM producto_trazabilidad
        WHERE producto_id = ?1
          AND sucursal_id = ?2
          AND eliminado = 0
          AND estado = 'DISPONIBLE'
          AND (
            referencia_tipo IS NULL
            OR referencia_tipo NOT IN ('TRASPASO', 'APARTADO')
          )
          AND (?3 IS NULL OR id <> ?3)
        ",
        params![product_id, branch_id, excluded_trace_id],
        |row| row.get(0),
    )?;
    let projected = round_quantity(enabled + quantity_to_enable);
    if !stock.is_finite() || projected > round_quantity(stock) + 0.0001 {
        return Err(AppError::Conflict(format!(
            "La trazabilidad disponible del producto {product_id} superaría el stock real de la sucursal."
        )));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn restore_from_sale(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    sale_id: &str,
    user_id: &str,
    final_state: &str,
    final_reference_type: Option<&str>,
    final_reference_id: Option<&str>,
) -> Result<(), AppError> {
    if !product_requires_traceability(tx, product_id)? {
        return Ok(());
    }
    validate_quantity(product_id, quantity)?;
    validate_final_state(final_state)?;
    let mut remaining = round_quantity(quantity);
    let traces = load_sale_traces(tx, product_id, branch_id, sale_id)?;

    for item in traces {
        if remaining <= 0.0 {
            break;
        }
        let current = round_quantity(item.quantity.max(0.0));
        if item.trace_type == "LOTE" && current > 0.0 {
            let restored = remaining.min(current);
            let sold_remainder = round_quantity((current - restored).max(0.0));
            if sold_remainder > 0.0 {
                tx.execute(
                    "
                    UPDATE producto_trazabilidad
                    SET cantidad = ?1,
                        estado = 'VENDIDO',
                        usuario_id = ?2,
                        sincronizado = 0,
                        updated_at = datetime('now')
                    WHERE id = ?3 AND sucursal_id = ?4
                    ",
                    params![sold_remainder, user_id, item.id, branch_id],
                )?;
                insert_restored_lot_fragment(
                    tx,
                    &item,
                    product_id,
                    branch_id,
                    restored,
                    user_id,
                    final_state,
                    final_reference_type,
                    final_reference_id,
                )?;
            } else {
                update_restored_trace(
                    tx,
                    &item.id,
                    branch_id,
                    restored,
                    user_id,
                    final_state,
                    final_reference_type,
                    final_reference_id,
                )?;
            }
            remaining = round_quantity((remaining - restored).max(0.0));
            continue;
        }

        let restored = if item.trace_type == "SERIAL" {
            if remaining + 0.0001 < 1.0 {
                return Err(AppError::Validation(format!(
                    "El producto {product_id} está trazado por seriales y no admite fracciones."
                )));
            }
            1.0
        } else {
            remaining
        };
        update_restored_trace(
            tx,
            &item.id,
            branch_id,
            round_quantity(current + restored),
            user_id,
            final_state,
            final_reference_type,
            final_reference_id,
        )?;
        remaining = round_quantity((remaining - restored).max(0.0));
    }

    if remaining > 0.0 {
        return Err(AppError::Validation(format!(
            "No se encontraron trazas suficientes para revertir el producto {product_id}."
        )));
    }
    Ok(())
}

fn product_requires_traceability(tx: &Transaction<'_>, product_id: &str) -> Result<bool, AppError> {
    let required = tx
        .query_row(
            "
            SELECT COALESCE(requiere_trazabilidad, 0)
            FROM productos
            WHERE id = ?1 AND eliminado = 0
            ",
            [product_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or(0);
    Ok(required != 0)
}

fn load_available_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
) -> Result<Vec<TraceStock>, AppError> {
    let mut statement = tx.prepare(
        "
        SELECT id, tipo, identificador, cantidad
        FROM producto_trazabilidad
        WHERE producto_id = ?1
          AND sucursal_id = ?2
          AND eliminado = 0
          AND estado = 'DISPONIBLE'
          AND (
            referencia_tipo IS NULL
            OR referencia_tipo NOT IN ('TRASPASO', 'APARTADO')
          )
        ORDER BY datetime(fecha) ASC, updated_at ASC
        ",
    )?;
    let rows = statement.query_map(params![product_id, branch_id], map_trace)?;
    let traces = collect_traces(rows)?;
    Ok(traces)
}

fn load_reserved_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    reference_type: &str,
    reference_id: &str,
) -> Result<Vec<TraceStock>, AppError> {
    let mut statement = tx.prepare(
        "
        SELECT id, tipo, identificador, cantidad
        FROM producto_trazabilidad
        WHERE producto_id = ?1
          AND sucursal_id = ?2
          AND eliminado = 0
          AND estado = 'DISPONIBLE'
          AND referencia_tipo = ?3
          AND referencia_id = ?4
        ORDER BY datetime(fecha) ASC, updated_at ASC
        ",
    )?;
    let rows = statement.query_map(
        params![product_id, branch_id, reference_type, reference_id],
        map_trace,
    )?;
    collect_traces(rows)
}

fn load_transfer_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    origin_branch_id: &str,
    transfer_id: &str,
) -> Result<Vec<TraceStock>, AppError> {
    let mut statement = tx.prepare(
        "
        SELECT id, tipo, identificador, cantidad
        FROM producto_trazabilidad
        WHERE producto_id = ?1
          AND sucursal_id = ?2
          AND eliminado = 0
          AND estado = 'DISPONIBLE'
          AND referencia_tipo = 'TRASPASO'
          AND referencia_id = ?3
        ORDER BY datetime(fecha) ASC, updated_at ASC
        ",
    )?;
    let rows = statement.query_map(
        params![product_id, origin_branch_id, transfer_id],
        map_trace,
    )?;
    let traces = collect_traces(rows)?;
    Ok(traces)
}

fn load_sale_traces(
    tx: &Transaction<'_>,
    product_id: &str,
    branch_id: &str,
    sale_id: &str,
) -> Result<Vec<TraceStock>, AppError> {
    let mut statement = tx.prepare(
        "
        SELECT id, tipo, identificador, cantidad
        FROM producto_trazabilidad
        WHERE producto_id = ?1
          AND sucursal_id = ?2
          AND eliminado = 0
          AND referencia_tipo = 'VENTA'
          AND referencia_id = ?3
        ORDER BY datetime(fecha) ASC, updated_at ASC
        ",
    )?;
    let rows = statement.query_map(params![product_id, branch_id, sale_id], map_trace)?;
    let traces = collect_traces(rows)?;
    Ok(traces)
}

fn collect_traces(
    rows: rusqlite::MappedRows<'_, impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<TraceStock>>,
) -> Result<Vec<TraceStock>, AppError> {
    let mut traces = Vec::new();
    for row in rows {
        traces.push(row?);
    }
    Ok(traces)
}

fn map_trace(row: &rusqlite::Row<'_>) -> rusqlite::Result<TraceStock> {
    Ok(TraceStock {
        id: row.get(0)?,
        trace_type: row.get(1)?,
        identifier: row.get(2)?,
        quantity: row.get(3)?,
    })
}

fn trace_quantity(
    product_id: &str,
    trace_type: &str,
    remaining: f64,
    available: f64,
) -> Result<f64, AppError> {
    if trace_type == "SERIAL" {
        if remaining + 0.0001 < 1.0 {
            return Err(AppError::Validation(format!(
                "El producto {product_id} está trazado por seriales y no admite fracciones."
            )));
        }
        Ok(1.0)
    } else {
        Ok(available.min(remaining))
    }
}

fn update_remaining_lot(
    tx: &Transaction<'_>,
    item: &TraceStock,
    branch_id: &str,
    user_id: &str,
    quantity: f64,
) -> Result<(), AppError> {
    let affected = tx.execute(
        "
        UPDATE producto_trazabilidad
        SET cantidad = ?1,
            estado = 'DISPONIBLE',
            usuario_id = ?2,
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?3 AND sucursal_id = ?4
        ",
        params![quantity, user_id, item.id, branch_id],
    )?;
    if affected != 1 {
        return Err(AppError::Conflict(format!(
            "La traza {} cambió antes de completar la operación.",
            item.identifier
        )));
    }
    Ok(())
}

fn insert_sold_lot_fragment(
    tx: &Transaction<'_>,
    item: &TraceStock,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    sale_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO producto_trazabilidad (
            id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
            referencia_tipo, referencia_id, usuario_id, fecha, observaciones,
            sync_uuid, sincronizado, updated_at, eliminado
        )
        VALUES (
            ?1, ?2, ?3, 'LOTE', ?4, ?5, 'VENDIDO', 'VENTA', ?6, ?7,
            datetime('now'), ?8, ?9, 0, datetime('now'), 0
        )
        ",
        params![
            generate_uuid_like(),
            product_id,
            branch_id,
            format!("{}#VENTA-{}", item.identifier, sale_id),
            quantity,
            sale_id,
            user_id,
            format!("Salida parcial de lote {}", item.identifier),
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_reserved_lot_fragment(
    tx: &Transaction<'_>,
    item: &TraceStock,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    reference_type: &str,
    reference_id: &str,
    user_id: &str,
    identifier_tag: &str,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO producto_trazabilidad (
            id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
            referencia_tipo, referencia_id, usuario_id, fecha, observaciones,
            sync_uuid, sincronizado, updated_at, eliminado
        )
        VALUES (
            ?1, ?2, ?3, 'LOTE', ?4, ?5, 'DISPONIBLE', ?6, ?7, ?8,
            datetime('now'), ?9, ?10, 0, datetime('now'), 0
        )
        ",
        params![
            generate_uuid_like(),
            product_id,
            branch_id,
            format!("{}#{}-{}", item.identifier, identifier_tag, reference_id),
            quantity,
            reference_type,
            reference_id,
            user_id,
            format!("Reserva parcial de lote {}", item.identifier),
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_discarded_lot_fragment(
    tx: &Transaction<'_>,
    item: &TraceStock,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    reference_type: &str,
    reference_id: &str,
    user_id: &str,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO producto_trazabilidad (
            id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
            referencia_tipo, referencia_id, usuario_id, fecha, observaciones,
            sync_uuid, sincronizado, updated_at, eliminado
        )
        VALUES (
            ?1, ?2, ?3, 'LOTE', ?4, ?5, 'BAJA', ?6, ?7, ?8,
            datetime('now'), ?9, ?10, 0, datetime('now'), 0
        )
        ",
        params![
            generate_uuid_like(),
            product_id,
            branch_id,
            format!("{}#BAJA-{}", item.identifier, reference_id),
            quantity,
            reference_type,
            reference_id,
            user_id,
            format!("Baja parcial de lote {}", item.identifier),
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_restored_lot_fragment(
    tx: &Transaction<'_>,
    item: &TraceStock,
    product_id: &str,
    branch_id: &str,
    quantity: f64,
    user_id: &str,
    final_state: &str,
    final_reference_type: Option<&str>,
    final_reference_id: Option<&str>,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO producto_trazabilidad (
            id, producto_id, sucursal_id, tipo, identificador, cantidad, estado,
            referencia_tipo, referencia_id, usuario_id, fecha, observaciones,
            sync_uuid, sincronizado, updated_at, eliminado
        )
        VALUES (
            ?1, ?2, ?3, 'LOTE', ?4, ?5, ?6, ?7, ?8, ?9,
            datetime('now'), ?10, ?11, 0, datetime('now'), 0
        )
        ",
        params![
            generate_uuid_like(),
            product_id,
            branch_id,
            format!("{}#RET-{}", item.identifier, generate_uuid_like()),
            quantity,
            final_state,
            final_reference_type,
            final_reference_id,
            user_id,
            format!("Reintegro parcial de lote {}", item.identifier),
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn update_restored_trace(
    tx: &Transaction<'_>,
    trace_id: &str,
    branch_id: &str,
    quantity: f64,
    user_id: &str,
    final_state: &str,
    final_reference_type: Option<&str>,
    final_reference_id: Option<&str>,
) -> Result<(), AppError> {
    tx.execute(
        "
        UPDATE producto_trazabilidad
        SET cantidad = ?1,
            estado = ?2,
            usuario_id = ?3,
            referencia_tipo = COALESCE(?6, referencia_tipo),
            referencia_id = COALESCE(?7, referencia_id),
            sincronizado = 0,
            updated_at = datetime('now')
        WHERE id = ?4 AND sucursal_id = ?5
        ",
        params![
            quantity,
            final_state,
            user_id,
            trace_id,
            branch_id,
            final_reference_type,
            final_reference_id
        ],
    )?;
    Ok(())
}

fn validate_quantity(product_id: &str, quantity: f64) -> Result<(), AppError> {
    if !quantity.is_finite() || quantity <= 0.0 {
        return Err(AppError::Validation(format!(
            "La cantidad de trazabilidad para el producto {product_id} debe ser mayor a cero."
        )));
    }
    Ok(())
}

fn validate_final_state(state: &str) -> Result<(), AppError> {
    if matches!(state, "DISPONIBLE" | "DEVUELTO" | "GARANTIA" | "BAJA") {
        Ok(())
    } else {
        Err(AppError::Validation(
            "El estado final de trazabilidad no es válido.".to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn schema(conn: &Connection, trace_type: &str, quantity: f64) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE productos (
                id TEXT PRIMARY KEY,
                requiere_trazabilidad INTEGER,
                eliminado INTEGER
            );
            CREATE TABLE producto_trazabilidad (
                id TEXT PRIMARY KEY,
                producto_id TEXT,
                sucursal_id TEXT,
                tipo TEXT,
                identificador TEXT,
                cantidad REAL,
                estado TEXT,
                referencia_tipo TEXT,
                referencia_id TEXT,
                usuario_id TEXT,
                fecha TEXT,
                observaciones TEXT,
                sync_uuid TEXT,
                sincronizado INTEGER,
                updated_at TEXT,
                eliminado INTEGER
            );
            CREATE TABLE inventario_sucursal (
                producto_id TEXT,
                sucursal_id TEXT,
                stock REAL,
                precio_distribuidor REAL NOT NULL DEFAULT 0,
                precio_mayoreo REAL NOT NULL DEFAULT 0,
                precio_medio_mayoreo REAL NOT NULL DEFAULT 0,
                eliminado INTEGER,
                PRIMARY KEY (producto_id, sucursal_id)
            );
            INSERT INTO productos VALUES ('PROD-1', 1, 0);
            ",
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO producto_trazabilidad (
                id, producto_id, sucursal_id, tipo, identificador, cantidad,
                estado, fecha, sync_uuid, sincronizado, updated_at, eliminado
            ) VALUES (
                'TRACE-1', 'PROD-1', 'SUC-1', ?1, 'IDENT-1', ?2,
                'DISPONIBLE', '2026-06-15T08:00:00', 'SYNC-1', 1,
                '2026-06-15T08:00:00', 0
            )
            ",
            params![trace_type, quantity],
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO inventario_sucursal
                (producto_id, sucursal_id, stock, precio_distribuidor, precio_mayoreo, precio_medio_mayoreo, eliminado)
            VALUES ('PROD-1', 'SUC-1', ?1, 0.0, 0.0, 0.0, 0)
            ",
            [quantity],
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    #[test]
    fn serial_rejects_fractional_sale_without_changes() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let result = consume_for_sale(&tx, "PROD-1", "SUC-1", 0.5, "V-1", "USR-1");
        assert!(result.is_err());
        tx.rollback().map_err(|error| error.to_string())?;
        let state: String = conn
            .query_row(
                "SELECT estado FROM producto_trazabilidad WHERE id = 'TRACE-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(state, "DISPONIBLE");
        Ok(())
    }

    #[test]
    fn partial_lot_sale_and_restore_preserve_total_quantity() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 10.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        consume_for_sale(&tx, "PROD-1", "SUC-1", 3.0, "V-1", "USR-1")
            .map_err(|error| error.to_string())?;
        restore_from_sale(
            &tx,
            "PROD-1",
            "SUC-1",
            3.0,
            "V-1",
            "USR-1",
            "DISPONIBLE",
            None,
            None,
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        let total: f64 = conn
            .query_row(
                "
                SELECT SUM(cantidad)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1' AND estado = 'DISPONIBLE'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(total, 10.0);
        Ok(())
    }

    #[test]
    fn reserved_serial_cannot_be_sold_and_moves_only_when_received() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        reserve_for_transfer(&tx, "PROD-1", "SUC-1", 1.0, "TRASP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        let sale_result = consume_for_sale(&tx, "PROD-1", "SUC-1", 1.0, "V-1", "USR-1");
        assert!(sale_result.is_err());

        receive_transfer(&tx, "PROD-1", "SUC-1", "SUC-2", 1.0, "TRASP-1", "USR-2")
            .map_err(|error| error.to_string())?;

        let (branch_id, reference_type, reference_id): (String, String, String) = tx
            .query_row(
                "
                SELECT sucursal_id, referencia_tipo, referencia_id
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(branch_id, "SUC-2");
        assert_eq!(reference_type, "TRASPASO_RECIBIDO");
        assert_eq!(reference_id, "TRASP-1");
        consume_for_sale(&tx, "PROD-1", "SUC-2", 1.0, "V-2", "USR-2")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let final_state: String = conn
            .query_row(
                "SELECT estado FROM producto_trazabilidad WHERE id = 'TRACE-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(final_state, "VENDIDO");
        Ok(())
    }

    #[test]
    fn partial_lot_transfer_preserves_origin_remainder() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 10.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        reserve_for_transfer(&tx, "PROD-1", "SUC-1", 3.0, "TRASP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        receive_transfer(&tx, "PROD-1", "SUC-1", "SUC-2", 3.0, "TRASP-1", "USR-2")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let origin_quantity: f64 = conn
            .query_row(
                "
                SELECT SUM(cantidad)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1'
                  AND sucursal_id = 'SUC-1'
                  AND estado = 'DISPONIBLE'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let destination_quantity: f64 = conn
            .query_row(
                "
                SELECT SUM(cantidad)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1'
                  AND sucursal_id = 'SUC-2'
                  AND estado = 'DISPONIBLE'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(origin_quantity, 7.0);
        assert_eq!(destination_quantity, 3.0);
        Ok(())
    }

    #[test]
    fn layaway_reservation_blocks_sale_and_cancellation_releases_trace() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        reserve_for_layaway(&tx, "PROD-1", "SUC-1", 1.0, "AP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        assert!(consume_for_sale(&tx, "PROD-1", "SUC-1", 1.0, "V-1", "USR-1").is_err());

        release_layaway(&tx, "PROD-1", "SUC-1", 1.0, "AP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        consume_for_sale(&tx, "PROD-1", "SUC-1", 1.0, "V-2", "USR-1")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let trace: (String, String) = conn
            .query_row(
                "
                SELECT estado, referencia_tipo
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(trace, ("VENDIDO".to_string(), "VENTA".to_string()));
        Ok(())
    }

    #[test]
    fn liquidated_layaway_consumes_reserved_trace() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 5.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        reserve_for_layaway(&tx, "PROD-1", "SUC-1", 2.0, "AP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        complete_layaway(&tx, "PROD-1", "SUC-1", 2.0, "AP-1", "USR-1")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let available: f64 = conn
            .query_row(
                "
                SELECT COALESCE(SUM(cantidad), 0)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1' AND estado = 'DISPONIBLE'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let consumed: (f64, String) = conn
            .query_row(
                "
                SELECT COALESCE(SUM(cantidad), 0), MIN(referencia_tipo)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1' AND estado = 'VENDIDO'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(available, 3.0);
        assert_eq!(consumed, (2.0, "APARTADO_LIQUIDADO".to_string()));
        Ok(())
    }

    #[test]
    fn legacy_layaway_without_reservation_can_be_cancelled() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        release_layaway(&tx, "PROD-1", "SUC-1", 1.0, "AP-LEGACY", "USR-1")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let trace: (String, Option<String>) = conn
            .query_row(
                "
                SELECT estado, referencia_tipo
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(trace, ("DISPONIBLE".to_string(), None));
        Ok(())
    }

    #[test]
    fn legacy_layaway_without_reservation_is_reconciled_when_liquidated() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        complete_layaway(&tx, "PROD-1", "SUC-1", 1.0, "AP-LEGACY", "USR-1")
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let trace: (String, String, String) = conn
            .query_row(
                "
                SELECT estado, referencia_tipo, referencia_id
                FROM producto_trazabilidad
                WHERE id = 'TRACE-1'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(
            trace,
            (
                "VENDIDO".to_string(),
                "APARTADO_LIQUIDADO".to_string(),
                "AP-LEGACY".to_string(),
            )
        );
        Ok(())
    }

    #[test]
    fn partial_lot_discard_preserves_available_and_discarded_quantities() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 10.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        discard_for_adjustment(
            &tx,
            "PROD-1",
            "SUC-1",
            3.0,
            "MERMA_AJUSTE",
            "MERMA-1",
            "USR-1",
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let available: f64 = conn
            .query_row(
                "
                SELECT SUM(cantidad)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1' AND estado = 'DISPONIBLE'
                ",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let discarded: (f64, String) = conn
            .query_row(
                "
                SELECT SUM(cantidad), MIN(referencia_id)
                FROM producto_trazabilidad
                WHERE producto_id = 'PROD-1' AND estado = 'BAJA'
                ",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(available, 7.0);
        assert_eq!(discarded, (3.0, "MERMA-1".to_string()));
        Ok(())
    }

    #[test]
    fn serial_discard_keeps_affected_quantity_for_audit() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "SERIAL", 1.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        discard_for_adjustment(
            &tx,
            "PROD-1",
            "SUC-1",
            1.0,
            "MERMA_AJUSTE",
            "MERMA-1",
            "USR-1",
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;

        let trace: (String, f64) = conn
            .query_row(
                "SELECT estado, cantidad FROM producto_trazabilidad WHERE id = 'TRACE-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(trace, ("BAJA".to_string(), 1.0));
        Ok(())
    }

    #[test]
    fn insufficient_traceability_can_be_rolled_back_without_partial_discard() -> Result<(), String>
    {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 2.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let result = discard_for_adjustment(
            &tx,
            "PROD-1",
            "SUC-1",
            3.0,
            "MERMA_AJUSTE",
            "MERMA-1",
            "USR-1",
        );
        assert!(result.is_err());
        tx.rollback().map_err(|error| error.to_string())?;

        let trace: (String, f64) = conn
            .query_row(
                "SELECT estado, cantidad FROM producto_trazabilidad WHERE id = 'TRACE-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(trace, ("DISPONIBLE".to_string(), 2.0));
        Ok(())
    }

    #[test]
    fn available_traceability_cannot_exceed_inventory_stock() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        schema(&conn, "LOTE", 2.0)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let result = ensure_available_capacity(&tx, "PROD-1", "SUC-1", 1.0, None);
        assert!(result.is_err());
        ensure_available_capacity(&tx, "PROD-1", "SUC-1", 2.0, Some("TRACE-1"))
            .map_err(|error| error.to_string())?;
        tx.rollback().map_err(|error| error.to_string())?;
        Ok(())
    }
}
