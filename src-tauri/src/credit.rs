use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;

use crate::authorization;
use crate::db::DbPool;
use crate::errors::{map_write_error, AppError};
use crate::ids::generate_uuid_like;
use crate::money::{cents_to_money, money_to_cents, normalize_money};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreditPaymentInput {
    pub(crate) id: String,
    pub(crate) cliente_id: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) monto: f64,
    pub(crate) fecha: String,
    pub(crate) usuario_id: String,
    #[serde(default)]
    pub(crate) operacion_id: Option<String>,
}

fn validate_payment(input: &CreditPaymentInput) -> Result<(), AppError> {
    if input.id.trim().is_empty()
        || input.cliente_id.trim().is_empty()
        || input.fecha.trim().is_empty()
        || input.usuario_id.trim().is_empty()
    {
        return Err(AppError::Validation(
            "Datos incompletos para registrar abono.".to_string(),
        ));
    }
    normalize_money(input.monto, "El abono", false)?;
    Ok(())
}

pub(crate) fn register_payment(
    pool: DbPool,
    actor_id: String,
    actor_branch_id: String,
    input: CreditPaymentInput,
) -> Result<(), AppError> {
    validate_payment(&input)?;
    if actor_id != input.usuario_id {
        return Err(AppError::Auth(
            "No puedes registrar abonos a nombre de otro usuario.".to_string(),
        ));
    }
    let amount = normalize_money(input.monto, "El abono", false)?;

    let mut conn = pool.get()?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    authorization::require_active_user_in_branch(&tx, &actor_id, &actor_branch_id)?;

    let op_id = input
        .operacion_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(op_id) = op_id {
        let existing: Option<(String, f64, String)> = tx
            .query_row(
                "SELECT cliente_id, monto, usuario_id FROM creditos_abonos WHERE id = ?1",
                [op_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        if let Some((existing_cliente, existing_monto, existing_usuario)) = existing {
            if existing_cliente == input.cliente_id
                && money_to_cents(existing_monto) == money_to_cents(amount)
                && existing_usuario == input.usuario_id
            {
                return Ok(());
            }
            return Err(AppError::Conflict(
                "El identificador de operación ya fue utilizado para un abono con datos distintos."
                    .to_string(),
            ));
        }
    }
    let abono_id = op_id.unwrap_or(&input.id);

    let cash_session_id = tx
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
            params![actor_id, actor_branch_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or_else(|| {
            AppError::Conflict("No puedes registrar abonos sin una caja ABIERTA.".to_string())
        })?;

    tx.execute(
        "
        INSERT INTO creditos_abonos (
            id, cliente_id, monto, fecha, usuario_id,
            sync_uuid, sincronizado, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, datetime('now'))
        ",
        params![
            abono_id,
            input.cliente_id,
            amount,
            input.fecha,
            input.usuario_id,
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "abono"))?;

    decrease_customer_debt(&tx, &input.cliente_id, amount, "el registro del abono")?;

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
            cash_session_id,
            amount,
            format!("ABONO A CRÉDITO CLIENTE #{}", input.cliente_id),
            "ABONO_CREDITO",
            generate_uuid_like()
        ],
    )
    .map_err(|error| map_write_error(error, "movimiento de caja"))?;

    tx.commit()?;
    Ok(())
}

pub(crate) fn decrease_customer_debt(
    tx: &Transaction<'_>,
    customer_id: &str,
    amount: f64,
    operation: &str,
) -> Result<(), AppError> {
    let amount_cents = money_to_cents(amount);
    if amount_cents <= 0 {
        return Err(AppError::Validation(
            "El importe a descontar del saldo debe ser mayor a cero.".to_string(),
        ));
    }

    let current_balance = tx
        .query_row(
            "
            SELECT saldo_deudor
            FROM clientes
            WHERE id = ?1
              AND eliminado = 0
            ",
            [customer_id],
            |row| row.get::<_, f64>(0),
        )
        .optional()?
        .ok_or_else(|| AppError::Conflict("El cliente no existe o fue eliminado.".to_string()))?;
    let current_balance_cents = money_to_cents(current_balance);

    if amount_cents > current_balance_cents {
        return Err(AppError::Conflict(format!(
            "No se puede completar {operation}: el importe a revertir ({:.2}) supera el saldo pendiente del cliente ({:.2}). Parte de la venta ya fue abonada y debe resolverse mediante una devolución o nota de crédito explícita.",
            cents_to_money(amount_cents),
            cents_to_money(current_balance_cents)
        )));
    }

    let affected = tx
        .execute(
            "
            UPDATE clientes
            SET saldo_deudor = ROUND(saldo_deudor - ?1, 2),
                sincronizado = 0,
                updated_at = datetime('now')
            WHERE id = ?2
              AND eliminado = 0
              AND CAST(ROUND(saldo_deudor * 100.0) AS INTEGER) >= ?3
            ",
            params![cents_to_money(amount_cents), customer_id, amount_cents],
        )
        .map_err(|error| map_write_error(error, "cliente"))?;

    if affected != 1 {
        return Err(AppError::Conflict(
            "El saldo del cliente cambió durante la operación. Actualiza la información e intenta de nuevo."
                .to_string(),
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use r2d2_sqlite::SqliteConnectionManager;
    use rusqlite::Connection;

    fn connection_with_customer(balance: f64, deleted: bool) -> Result<Connection, String> {
        let conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE clientes (
                id TEXT PRIMARY KEY,
                saldo_deudor REAL NOT NULL,
                sincronizado INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            ",
        )
        .map_err(|error| error.to_string())?;
        conn.execute(
            "
            INSERT INTO clientes (id, saldo_deudor, sincronizado, eliminado)
            VALUES ('CLI-1', ?1, 1, ?2)
            ",
            params![balance, i64::from(deleted)],
        )
        .map_err(|error| error.to_string())?;
        Ok(conn)
    }

    #[test]
    fn decreases_debt_without_losing_cents() -> Result<(), String> {
        let mut conn = connection_with_customer(150.35, false)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        decrease_customer_debt(&tx, "CLI-1", 50.15, "la devolución")
            .map_err(|error| error.to_string())?;

        let balance: f64 = tx
            .query_row(
                "SELECT saldo_deudor FROM clientes WHERE id = 'CLI-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(money_to_cents(balance), 10_020);
        Ok(())
    }

    #[test]
    fn rejects_reversal_larger_than_pending_debt_without_writing() -> Result<(), String> {
        let mut conn = connection_with_customer(40.00, false)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        let result = decrease_customer_debt(&tx, "CLI-1", 100.00, "la cancelación");
        assert!(result.is_err());

        let balance: f64 = tx
            .query_row(
                "SELECT saldo_deudor FROM clientes WHERE id = 'CLI-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        assert_eq!(money_to_cents(balance), 4_000);
        Ok(())
    }

    #[test]
    fn rejects_deleted_customer() -> Result<(), String> {
        let mut conn = connection_with_customer(100.00, true)?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;

        assert!(decrease_customer_debt(&tx, "CLI-1", 10.00, "la devolución").is_err());
        Ok(())
    }

    #[test]
    fn payment_updates_debt_and_cash_atomically() -> Result<(), String> {
        let pool = credit_test_pool()?;

        register_payment(
            pool.clone(),
            "USR-1".to_string(),
            "SUC-1".to_string(),
            CreditPaymentInput {
                id: "AB-1".to_string(),
                cliente_id: "CLI-1".to_string(),
                monto: 100.25,
                fecha: "2026-06-15 09:00:00".to_string(),
                usuario_id: "USR-1".to_string(),
                operacion_id: None,
            },
        )
        .map_err(|error| error.to_string())?;

        let conn = pool.get().map_err(|error| error.to_string())?;
        let balance: f64 = conn
            .query_row(
                "SELECT saldo_deudor FROM clientes WHERE id = 'CLI-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let payment_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM creditos_abonos", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let cash_amount: f64 = conn
            .query_row(
                "SELECT monto FROM caja_movimientos WHERE motivo = 'ABONO A CRÉDITO CLIENTE #CLI-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;

        assert_eq!(money_to_cents(balance), 15_025);
        assert_eq!(payment_count, 1);
        assert_eq!(money_to_cents(cash_amount), 10_025);
        Ok(())
    }

    #[test]
    fn rejected_payment_rolls_back_insert_and_cash_movement() -> Result<(), String> {
        let pool = credit_test_pool()?;

        let result = register_payment(
            pool.clone(),
            "USR-1".to_string(),
            "SUC-1".to_string(),
            CreditPaymentInput {
                id: "AB-OVER".to_string(),
                cliente_id: "CLI-1".to_string(),
                monto: 300.00,
                fecha: "2026-06-15 09:00:00".to_string(),
                usuario_id: "USR-1".to_string(),
                operacion_id: None,
            },
        );
        assert!(result.is_err());

        let conn = pool.get().map_err(|error| error.to_string())?;
        let balance: f64 = conn
            .query_row(
                "SELECT saldo_deudor FROM clientes WHERE id = 'CLI-1'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        let payment_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM creditos_abonos", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        let movement_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM caja_movimientos", [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())?;

        assert_eq!(money_to_cents(balance), 25_050);
        assert_eq!(payment_count, 0);
        assert_eq!(movement_count, 0);
        Ok(())
    }

    fn credit_test_pool() -> Result<DbPool, String> {
        let manager = SqliteConnectionManager::memory().with_init(|conn| {
            conn.execute_batch(
                "
                PRAGMA foreign_keys = ON;
                CREATE TABLE usuarios (
                    id TEXT PRIMARY KEY,
                    role TEXT NOT NULL,
                    sucursal_id TEXT NOT NULL,
                    activo INTEGER NOT NULL DEFAULT 1,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE clientes (
                    id TEXT PRIMARY KEY,
                    saldo_deudor REAL NOT NULL,
                    sincronizado INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT,
                    eliminado INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE cajas_sesiones (
                    id TEXT PRIMARY KEY,
                    usuario_id TEXT NOT NULL,
                    sucursal_id TEXT NOT NULL,
                    estado TEXT NOT NULL,
                    fecha_apertura TEXT NOT NULL
                );
                CREATE TABLE creditos_abonos (
                    id TEXT PRIMARY KEY,
                    cliente_id TEXT NOT NULL,
                    monto REAL NOT NULL,
                    fecha TEXT NOT NULL,
                    usuario_id TEXT NOT NULL,
                    sync_uuid TEXT NOT NULL,
                    sincronizado INTEGER NOT NULL,
                    updated_at TEXT
                );
                CREATE TABLE caja_movimientos (
                    id TEXT PRIMARY KEY,
                    sesion_id TEXT NOT NULL,
                    tipo TEXT NOT NULL,
                    monto REAL NOT NULL,
                    motivo TEXT NOT NULL,
                    origen TEXT NOT NULL DEFAULT 'MANUAL',
                    afecta_efectivo INTEGER NOT NULL,
                    sync_uuid TEXT NOT NULL,
                    sincronizado INTEGER NOT NULL,
                    updated_at TEXT
                );
                INSERT INTO usuarios VALUES ('USR-1', 'ADMIN', 'SUC-1', 1, 0);
                INSERT INTO clientes VALUES ('CLI-1', 250.50, 1, NULL, 0);
                INSERT INTO cajas_sesiones
                    VALUES ('CAJA-1', 'USR-1', 'SUC-1', 'ABIERTA', '2026-06-15 08:00:00');
                ",
            )
        });
        r2d2::Pool::builder()
            .max_size(1)
            .build(manager)
            .map_err(|error| error.to_string())
    }
}
