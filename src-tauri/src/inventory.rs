use rusqlite::{params, Transaction};

use crate::errors::AppError;
use crate::ids::generate_uuid_like;
use crate::money::round_money;

pub(crate) struct InventoryMovement<'a> {
    pub product_id: &'a str,
    pub branch_id: &'a str,
    pub movement_type: &'a str,
    pub reference_type: &'a str,
    pub reference_id: &'a str,
    pub quantity: f64,
    pub unit_cost: Option<f64>,
    pub user_id: Option<&'a str>,
    pub occurred_at: &'a str,
}

pub(crate) fn insert_inventory_movement(
    tx: &Transaction<'_>,
    movement: InventoryMovement<'_>,
) -> Result<(), AppError> {
    validate_inventory_movement(&movement)?;
    let unit_cost = match movement.unit_cost {
        Some(value) => Some(round_money(value)),
        None => None,
    };
    tx.execute(
        "
        INSERT INTO movimientos_inventario (
            uuid, producto_id, sucursal_id, tipo, referencia_tipo, referencia_id,
            cantidad, costo_unitario, usuario_id, fecha, sincronizado, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, datetime('now'))
        ",
        params![
            generate_uuid_like(),
            movement.product_id,
            movement.branch_id,
            movement.movement_type,
            movement.reference_type,
            movement.reference_id,
            movement.quantity,
            unit_cost,
            movement.user_id,
            movement.occurred_at
        ],
    )?;
    Ok(())
}

pub(crate) fn insertar_movimiento_inventario(
    tx: &Transaction<'_>,
    producto_id: &str,
    sucursal_id: &str,
    tipo: &str,
    referencia_tipo: &str,
    referencia_id: &str,
    cantidad: f64,
    costo_unitario: Option<f64>,
    usuario_id: Option<&str>,
    fecha: &str,
) -> Result<(), AppError> {
    insert_inventory_movement(
        tx,
        InventoryMovement {
            product_id: producto_id,
            branch_id: sucursal_id,
            movement_type: tipo,
            reference_type: referencia_tipo,
            reference_id: referencia_id,
            quantity: cantidad,
            unit_cost: costo_unitario,
            user_id: usuario_id,
            occurred_at: fecha,
        },
    )
}

fn validate_inventory_movement(movement: &InventoryMovement<'_>) -> Result<(), AppError> {
    if movement.product_id.trim().is_empty()
        || movement.branch_id.trim().is_empty()
        || movement.movement_type.trim().is_empty()
        || movement.reference_type.trim().is_empty()
        || movement.reference_id.trim().is_empty()
        || movement.occurred_at.trim().is_empty()
    {
        return Err(AppError::Validation(
            "El movimiento de inventario contiene datos incompletos.".to_string(),
        ));
    }
    if !movement.quantity.is_finite() || movement.quantity == 0.0 {
        return Err(AppError::Validation(
            "La cantidad del movimiento de inventario debe ser distinta de cero.".to_string(),
        ));
    }
    if movement
        .unit_cost
        .is_some_and(|value| !value.is_finite() || value < 0.0)
    {
        return Err(AppError::Validation(
            "El costo del movimiento de inventario no es válido.".to_string(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn invalid_inventory_movement_is_rejected_before_insert() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE movimientos_inventario (
                uuid TEXT PRIMARY KEY,
                producto_id TEXT,
                sucursal_id TEXT,
                tipo TEXT,
                referencia_tipo TEXT,
                referencia_id TEXT,
                cantidad REAL,
                costo_unitario REAL,
                usuario_id TEXT,
                fecha TEXT,
                sincronizado INTEGER,
                updated_at TEXT
            );
            ",
        )
        .map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let result = insert_inventory_movement(
            &tx,
            InventoryMovement {
                product_id: "PROD-1",
                branch_id: "SUC-1",
                movement_type: "VENTA",
                reference_type: "VENTA",
                reference_id: "VENTA-1",
                quantity: 0.0,
                unit_cost: Some(10.0),
                user_id: Some("USR-1"),
                occurred_at: "2026-06-15T10:00:00",
            },
        );
        assert!(result.is_err());
        Ok(())
    }

    #[test]
    fn valid_inventory_movement_is_pending_sync() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE movimientos_inventario (
                uuid TEXT PRIMARY KEY,
                producto_id TEXT,
                sucursal_id TEXT,
                tipo TEXT,
                referencia_tipo TEXT,
                referencia_id TEXT,
                cantidad REAL,
                costo_unitario REAL,
                usuario_id TEXT,
                fecha TEXT,
                sincronizado INTEGER,
                updated_at TEXT
            );
            ",
        )
        .map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        insert_inventory_movement(
            &tx,
            InventoryMovement {
                product_id: "PROD-1",
                branch_id: "SUC-1",
                movement_type: "COMPRA",
                reference_type: "COMPRA",
                reference_id: "COMPRA-1",
                quantity: 5.0,
                unit_cost: Some(12.5),
                user_id: Some("USR-1"),
                occurred_at: "2026-06-15T10:00:00",
            },
        )
        .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        let pending: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM movimientos_inventario WHERE sincronizado = 0",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(pending, 1);
        Ok(())
    }
}
