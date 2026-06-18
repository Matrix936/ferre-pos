use crate::errors::AppError;
use rusqlite::types::{Value, ValueRef};
use rusqlite::Connection;
use serde_json::{Map as JsonMap, Value as JsonValue};

pub(crate) fn value_ref_to_json(value: ValueRef<'_>) -> JsonValue {
    match value {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(value) => JsonValue::from(value),
        ValueRef::Real(value) => JsonValue::from(value),
        ValueRef::Text(value) => JsonValue::from(String::from_utf8_lossy(value).to_string()),
        ValueRef::Blob(value) => JsonValue::from(String::from_utf8_lossy(value).to_string()),
    }
}

pub(crate) fn json_to_sql_value(value: &JsonValue) -> Result<Value, AppError> {
    match value {
        JsonValue::Null => Ok(Value::Null),
        JsonValue::Bool(value) => Ok(Value::Integer(if *value { 1 } else { 0 })),
        JsonValue::Number(value) => {
            if let Some(value) = value.as_i64() {
                Ok(Value::Integer(value))
            } else if let Some(value) = value.as_f64() {
                Ok(Value::Real(value))
            } else {
                Err(AppError::Validation(
                    "Numero invalido en respaldo.".to_string(),
                ))
            }
        }
        JsonValue::String(value) => Ok(Value::Text(value.clone())),
        _ => Err(AppError::Validation(
            "El respaldo contiene valores no compatibles con SQLite.".to_string(),
        )),
    }
}

pub(crate) fn is_safe_identifier(identifier: &str) -> bool {
    !identifier.is_empty()
        && identifier
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

pub(crate) fn query_json_rows_with_local_ids(
    conn: &Connection,
    sql: &str,
) -> Result<Vec<(String, JsonValue)>, AppError> {
    let mut stmt = conn.prepare(sql)?;
    let column_names: Vec<String> = stmt
        .column_names()
        .iter()
        .map(|value| value.to_string())
        .collect();
    let rows = stmt.query_map([], |row| {
        let mut local_id = String::new();
        let mut object = JsonMap::new();
        for (index, name) in column_names.iter().enumerate() {
            let value = if name == "__local_id" {
                local_id = match row.get_ref(index)? {
                    ValueRef::Text(value) => String::from_utf8_lossy(value).to_string(),
                    ValueRef::Integer(value) => value.to_string(),
                    other => value_ref_to_json(other).to_string(),
                };
                continue;
            } else if name == "sincronizado" || name == "eliminado" {
                match row.get_ref(index)? {
                    ValueRef::Integer(value) => JsonValue::Bool(value != 0),
                    other => value_ref_to_json(other),
                }
            } else {
                value_ref_to_json(row.get_ref(index)?)
            };
            object.insert(name.clone(), value);
        }
        Ok((local_id, JsonValue::Object(object)))
    })?;

    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}
