use rusqlite::{params, Transaction};

use crate::errors::AppError;
use crate::ids::generate_uuid_like;

#[allow(clippy::too_many_arguments)]
pub(crate) fn record_with_id(
    tx: &Transaction<'_>,
    id: &str,
    entity_type: &str,
    entity_id: &str,
    action: &str,
    description: &str,
    user_id: &str,
    branch_id: Option<&str>,
    metadata_json: &str,
) -> Result<(), AppError> {
    tx.execute(
        "
        INSERT INTO bitacora_auditoria (
            id, entidad_tipo, entidad_id, accion, descripcion, usuario_id,
            sucursal_id, fecha, metadata_json, sync_uuid, sincronizado, updated_at, eliminado
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, datetime('now'), ?8, ?9, 0, datetime('now'), 0)
        ",
        params![
            id,
            entity_type,
            entity_id,
            action,
            description,
            user_id,
            branch_id,
            metadata_json,
            generate_uuid_like()
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn record(
    tx: &Transaction<'_>,
    entity_type: &str,
    entity_id: &str,
    action: &str,
    description: &str,
    user_id: &str,
    branch_id: Option<&str>,
    metadata_json: &str,
) -> Result<(), AppError> {
    record_with_id(
        tx,
        &generate_uuid_like(),
        entity_type,
        entity_id,
        action,
        description,
        user_id,
        branch_id,
        metadata_json,
    )
}
