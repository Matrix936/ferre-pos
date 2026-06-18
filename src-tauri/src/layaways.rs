use rusqlite::{params, Transaction};

use crate::errors::AppError;
use crate::validation::round_money;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct RefundBreakdown {
    pub cash: f64,
    pub non_cash: f64,
}

pub(crate) fn refund_breakdown(
    tx: &Transaction<'_>,
    layaway_id: &str,
) -> Result<RefundBreakdown, AppError> {
    let (cash, non_cash): (f64, f64) = tx.query_row(
        "
        SELECT
            COALESCE(SUM(CASE WHEN metodo_pago = 'EFECTIVO' THEN monto ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN metodo_pago <> 'EFECTIVO' THEN monto ELSE 0 END), 0)
        FROM apartados_pagos
        WHERE apartado_id = ?1 AND eliminado = 0
        ",
        params![layaway_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(RefundBreakdown {
        cash: round_money(cash),
        non_cash: round_money(non_cash),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn refund_breakdown_separates_cash_from_electronic_payments() -> Result<(), String> {
        let mut conn = Connection::open_in_memory().map_err(|error| error.to_string())?;
        conn.execute_batch(
            "
            CREATE TABLE apartados_pagos (
                apartado_id TEXT NOT NULL,
                monto REAL NOT NULL,
                metodo_pago TEXT NOT NULL,
                eliminado INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO apartados_pagos VALUES
                ('AP-1', 100.10, 'EFECTIVO', 0),
                ('AP-1', 50.25, 'TARJETA', 0),
                ('AP-1', 25.15, 'TRANSFERENCIA', 0),
                ('AP-1', 999.00, 'EFECTIVO', 1),
                ('AP-2', 40.00, 'EFECTIVO', 0);
            ",
        )
        .map_err(|error| error.to_string())?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let result = refund_breakdown(&tx, "AP-1").map_err(|error| error.to_string())?;
        assert_eq!(
            result,
            RefundBreakdown {
                cash: 100.10,
                non_cash: 75.40,
            }
        );
        Ok(())
    }
}
