use crate::errors::AppError;
use serde::Deserialize;

fn parse_decimal_text(value: &str) -> Option<f64> {
    let raw = value
        .trim()
        .replace(['$', ' '], "");
    if raw.is_empty() {
        return None;
    }

    let last_comma = raw.rfind(',');
    let last_dot = raw.rfind('.');

    let normalized = match (last_comma, last_dot) {
        (Some(comma), Some(dot)) => {
            if comma > dot {
                raw.replace('.', "").replace(',', ".")
            } else {
                raw.replace(',', "")
            }
        }
        (Some(comma), None) => {
            let decimals = raw.len().saturating_sub(comma + 1);
            if decimals == 1 || decimals == 2 {
                raw.replace(',', ".")
            } else {
                raw.replace(',', "")
            }
        }
        (None, Some(_)) | (None, None) => raw,
    };

    normalized.parse::<f64>().ok()
}

pub fn parse_money_text(value: &str) -> Option<f64> {
    parse_decimal_text(value)
}

pub fn parse_quantity_text(value: &str) -> Option<f64> {
    parse_decimal_text(value)
}

pub fn money_to_cents(value: f64) -> i64 {
    match try_money_to_cents(value) {
        Ok(cents) => cents,
        Err(_) if !value.is_finite() => 0,
        Err(_) if value.is_sign_negative() => i64::MIN,
        Err(_) => i64::MAX,
    }
}

pub fn try_money_to_cents(value: f64) -> Result<i64, AppError> {
    if !value.is_finite() {
        return Err(AppError::Validation("El valor monetario no es un número finito.".to_string()));
    }
    let cents = (value * 100.0).round();
    if !(i64::MIN as f64..=i64::MAX as f64).contains(&cents) {
        return Err(AppError::Validation("El valor monetario está fuera del rango permitido (i64).".to_string()));
    }
    Ok(cents as i64)
}

pub fn canonical_money(value: f64) -> Result<(f64, i64), AppError> {
    let cents = try_money_to_cents(value)?;
    Ok((cents_to_money(cents), cents))
}

pub fn cents_to_money(value: i64) -> f64 {
    value as f64 / 100.0
}

pub fn round_money(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

pub fn round_cost_4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

/// OT-047 (D-19): precio de venta con IVA convertido a base sin IVA.
pub fn precio_sin_iva(precio_con_iva: f64, iva_rate: f64) -> f64 {
    if iva_rate > 0.0 {
        precio_con_iva / (1.0 + iva_rate)
    } else {
        precio_con_iva
    }
}

/// OT-047 (D-19): costo efectivo para comparaciones de margen, rentabilidad y bajo costo.
/// La base interna guardada es siempre CON IVA:
/// - acredita_iva = true  => costo guardado / (1 + IVA)
/// - acredita_iva = false => costo guardado (con IVA)
pub fn costo_efectivo(costo_con_iva: f64, iva_rate: f64, acredita_iva: bool) -> f64 {
    if acredita_iva && iva_rate > 0.0 {
        costo_con_iva / (1.0 + iva_rate)
    } else {
        costo_con_iva
    }
}

/// OT-047 (D-19): compara precio de venta sin IVA contra el costo efectivo.
pub fn is_price_below_effective_cost(
    precio_con_iva: f64,
    costo_con_iva: f64,
    iva_rate: f64,
    acredita_iva: bool,
) -> bool {
    if costo_con_iva <= 0.0 {
        return false;
    }
    let sale_net = precio_sin_iva(precio_con_iva, iva_rate);
    let eff_cost = costo_efectivo(costo_con_iva, iva_rate, acredita_iva);
    sale_net + 0.000_5 < eff_cost
}

/// Desglosa un total CON IVA en centavos: subtotal = round(total / (1 + tasa)), iva = total - subtotal.
pub fn split_iva_included_cents(total_cents: i64, iva_rate: f64) -> (i64, i64) {
    if total_cents <= 0 || iva_rate <= 0.0 {
        return (total_cents.max(0), 0);
    }
    let subtotal_cents = (total_cents as f64 / (1.0 + iva_rate)).round() as i64;
    let iva_cents = (total_cents - subtotal_cents).max(0);
    (subtotal_cents, iva_cents)
}

/// Agrega IVA a un subtotal SIN IVA en centavos: total = round(subtotal * (1 + tasa)), iva = total - subtotal.
pub fn add_iva_cents(subtotal_cents: i64, iva_rate: f64) -> (i64, i64) {
    if subtotal_cents <= 0 || iva_rate <= 0.0 {
        return (0, subtotal_cents.max(0));
    }
    let total_cents = (subtotal_cents as f64 * (1.0 + iva_rate)).round() as i64;
    let iva_cents = (total_cents - subtotal_cents).max(0);
    (iva_cents, total_cents)
}

pub fn normalize_money(
    value: f64,
    field_name: &str,
    allow_zero: bool,
) -> Result<f64, AppError> {
    if !value.is_finite() {
        return Err(AppError::Validation(format!(
            "{field_name} debe ser un número válido."
        )));
    }
    if value < 0.0 || (!allow_zero && value <= 0.0) {
        let message = if allow_zero {
            format!("{field_name} no puede ser negativo.")
        } else {
            format!("{field_name} debe ser mayor que cero.")
        };
        return Err(AppError::Validation(message));
    }
    Ok(round_money(value))
}

pub fn sum_money_cents<I>(values: I) -> f64
where
    I: IntoIterator<Item = f64>,
{
    cents_to_money(values.into_iter().map(money_to_cents).sum::<i64>())
}

pub fn serialize_cents<S>(val: &f64, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    s.serialize_f64(round_money(*val))
}

pub fn deserialize_cents<'de, D>(d: D) -> Result<f64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum MoneyValue {
        Integer(i64),
        Float(f64),
        Text(String),
    }

    let value = match MoneyValue::deserialize(d)? {
        MoneyValue::Integer(number) => number as f64,
        MoneyValue::Float(number) => number,
        MoneyValue::Text(text) => parse_money_text(&text).ok_or_else(|| {
            serde::de::Error::custom("No se pudo interpretar el valor monetario recibido.")
        })?,
    };
    Ok(round_money(value))
}

pub fn serialize_cents_opt<S>(val: &Option<f64>, s: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    match val {
        Some(v) => s.serialize_some(&round_money(*v)),
        None => s.serialize_none(),
    }
}

pub fn deserialize_cents_opt<'de, D>(d: D) -> Result<Option<f64>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum MoneyValue {
        Integer(i64),
        Float(f64),
        Text(String),
    }

    let value: Option<MoneyValue> = Option::deserialize(d)?;
    value
        .map(|item| match item {
            MoneyValue::Integer(number) => Ok(number as f64),
            MoneyValue::Float(number) => Ok(number),
            MoneyValue::Text(text) => parse_money_text(&text).ok_or_else(|| {
                serde::de::Error::custom("No se pudo interpretar el valor monetario recibido.")
            }),
        })
        .transpose()
        .map(|item| item.map(round_money))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_money_text_treats_single_dot_as_decimal_and_preserves_mixed_formats() {
        assert_eq!(parse_money_text("0.125"), Some(0.125));
        assert_eq!(parse_money_text("1.500"), Some(1.5));
        assert_eq!(parse_money_text("1,500.25"), Some(1500.25));
        assert_eq!(parse_money_text("1.500,25"), Some(1500.25));
        assert_eq!(parse_money_text("$ 45,50"), Some(45.5));
        assert_eq!(parse_money_text("1,500"), Some(1500.0));
        assert_eq!(parse_money_text("   "), None);
    }

    #[test]
    fn parse_quantity_text_matches_decimal_rules() {
        assert_eq!(parse_quantity_text("0.125"), Some(0.125));
        assert_eq!(parse_quantity_text("1.500"), Some(1.5));
        assert_eq!(parse_quantity_text("1,500.25"), Some(1500.25));
        assert_eq!(parse_quantity_text("1.500,25"), Some(1500.25));
        assert_eq!(parse_quantity_text("1,500"), Some(1500.0));
        assert_eq!(parse_quantity_text(""), None);
    }
}
