use crate::errors::AppError;
use serde::Serialize;

#[derive(Debug, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SatCatalogItem {
    pub codigo: &'static str,
    pub descripcion: &'static str,
}

pub(crate) const SAT_REGIMENES_FISCALES: &[SatCatalogItem] = &[
    SatCatalogItem { codigo: "601", descripcion: "General de Ley Personas Morales" },
    SatCatalogItem { codigo: "603", descripcion: "Personas Morales con Fines no Lucrativos" },
    SatCatalogItem { codigo: "605", descripcion: "Sueldos y Salarios e Ingresos Asimilados a Salarios" },
    SatCatalogItem { codigo: "606", descripcion: "Arrendamiento" },
    SatCatalogItem { codigo: "607", descripcion: "Régimen de Enajenación o Adquisición de Bienes" },
    SatCatalogItem { codigo: "608", descripcion: "Demás ingresos" },
    SatCatalogItem { codigo: "610", descripcion: "Residentes en el Extranjero sin Establecimiento Permanente en México" },
    SatCatalogItem { codigo: "611", descripcion: "Ingresos por Dividendos (socios y accionistas)" },
    SatCatalogItem { codigo: "612", descripcion: "Personas Físicas con Actividades Empresariales y Profesionales" },
    SatCatalogItem { codigo: "614", descripcion: "Ingresos por intereses" },
    SatCatalogItem { codigo: "615", descripcion: "Régimen de los ingresos por obtención de premios" },
    SatCatalogItem { codigo: "616", descripcion: "Sin obligaciones fiscales" },
    SatCatalogItem { codigo: "620", descripcion: "Sociedades Cooperativas de Producción que optan por diferir sus ingresos" },
    SatCatalogItem { codigo: "621", descripcion: "Incorporación Fiscal" },
    SatCatalogItem { codigo: "622", descripcion: "Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras" },
    SatCatalogItem { codigo: "623", descripcion: "Opcional para Grupos de Sociedades" },
    SatCatalogItem { codigo: "624", descripcion: "Coordinados" },
    SatCatalogItem { codigo: "625", descripcion: "Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas" },
    SatCatalogItem { codigo: "626", descripcion: "Régimen Simplificado de Confianza" },
];

pub(crate) const SAT_CLAVES_UNIDAD: &[SatCatalogItem] = &[
    SatCatalogItem { codigo: "H87", descripcion: "Pieza" },
    SatCatalogItem { codigo: "EA", descripcion: "Elemento" },
    SatCatalogItem { codigo: "XUN", descripcion: "Unidad" },
    SatCatalogItem { codigo: "KGM", descripcion: "Kilogramo" },
    SatCatalogItem { codigo: "GRM", descripcion: "Gramo" },
    SatCatalogItem { codigo: "TNE", descripcion: "Tonelada" },
    SatCatalogItem { codigo: "MTR", descripcion: "Metro" },
    SatCatalogItem { codigo: "CMT", descripcion: "Centímetro" },
    SatCatalogItem { codigo: "MMT", descripcion: "Milímetro" },
    SatCatalogItem { codigo: "LM", descripcion: "Metro lineal" },
    SatCatalogItem { codigo: "FOT", descripcion: "Pie" },
    SatCatalogItem { codigo: "INH", descripcion: "Pulgada" },
    SatCatalogItem { codigo: "MTK", descripcion: "Metro cuadrado" },
    SatCatalogItem { codigo: "MTQ", descripcion: "Metro cúbico" },
    SatCatalogItem { codigo: "LTR", descripcion: "Litro" },
    SatCatalogItem { codigo: "MLT", descripcion: "Mililitro" },
    SatCatalogItem { codigo: "GLL", descripcion: "Galón" },
    SatCatalogItem { codigo: "XBX", descripcion: "Caja" },
    SatCatalogItem { codigo: "XPK", descripcion: "Paquete" },
    SatCatalogItem { codigo: "XBG", descripcion: "Bolsa" },
    SatCatalogItem { codigo: "XRO", descripcion: "Rollo" },
    SatCatalogItem { codigo: "XSA", descripcion: "Saco" },
    SatCatalogItem { codigo: "XBO", descripcion: "Botella" },
    SatCatalogItem { codigo: "PR", descripcion: "Par" },
    SatCatalogItem { codigo: "SET", descripcion: "Conjunto" },
    SatCatalogItem { codigo: "KT", descripcion: "Kit" },
    SatCatalogItem { codigo: "DZN", descripcion: "Docena" },
    SatCatalogItem { codigo: "E48", descripcion: "Unidad de servicio" },
    SatCatalogItem { codigo: "ACT", descripcion: "Actividad" },
];

pub(crate) fn normalize_upper_trim(value: &str) -> String {
    value.trim().to_uppercase()
}

pub(crate) fn normalize_title_trim(value: &str) -> String {
    normalize_spaces(value).to_uppercase()
}

pub(crate) fn normalize_spaces(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn normalize_email_trim(value: &str) -> String {
    value.trim().to_lowercase()
}

pub(crate) fn build_full_name(
    nombres: &str,
    apellido_paterno: &str,
    apellido_materno: &str,
) -> String {
    [
        nombres.trim(),
        apellido_paterno.trim(),
        apellido_materno.trim(),
    ]
    .into_iter()
    .filter(|value| !value.is_empty())
    .collect::<Vec<_>>()
    .join(" ")
}

pub(crate) fn is_valid_role(role: &str) -> bool {
    matches!(role, "SUPERADMIN" | "ADMIN" | "USUARIO")
}

pub(crate) fn is_bcrypt_hash(value: &str) -> bool {
    value.starts_with("$2a$") || value.starts_with("$2b$") || value.starts_with("$2y$")
}

pub(crate) fn normalize_plain_trim(value: &str) -> String {
    normalize_spaces(value)
}

pub(crate) fn normalize_business_datetime_input(
    value: &str,
    field_name: &str,
) -> Result<String, AppError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(AppError::Validation(format!("La {} es obligatoria.", field_name)));
    }
    if value.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(AppError::Validation(format!(
            "La {} debe enviarse en formato ISO 8601, no como número suelto.",
            field_name
        )));
    }
    if value.len() < 10
        || value.as_bytes().get(4) != Some(&b'-')
        || value.as_bytes().get(7) != Some(&b'-')
    {
        return Err(AppError::Validation(format!(
            "La {} debe tener formato ISO 8601 válido.",
            field_name
        )));
    }

    let year = value
        .get(0..4)
        .and_then(|text| text.parse::<i32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe iniciar con un año válido.", field_name))
        })?;
    let month = value
        .get(5..7)
        .and_then(|text| text.parse::<u32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe incluir un mes válido.", field_name))
        })?;
    let day = value
        .get(8..10)
        .and_then(|text| text.parse::<u32>().ok())
        .ok_or_else(|| {
            AppError::Validation(format!("La {} debe incluir un día válido.", field_name))
        })?;

    if !(2000..=2200).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return Err(AppError::Validation(format!(
            "La {} está fuera del rango válido para el sistema.",
            field_name
        )));
    }

    Ok(value.to_string())
}

pub(crate) fn validate_exact_len(
    value: &str,
    expected: usize,
    message: &str,
) -> Result<(), AppError> {
    if value.chars().count() != expected {
        return Err(AppError::Validation(message.to_string()));
    }
    Ok(())
}

pub(crate) fn validate_digits_exact(
    value: &str,
    expected: usize,
    message: &str,
) -> Result<(), AppError> {
    validate_exact_len(value, expected, message)?;
    if !value.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(AppError::Validation(message.to_string()));
    }
    Ok(())
}

fn is_sat_rfc_letter(ch: char) -> bool {
    ch.is_ascii_uppercase() || ch == 'Ñ' || ch == '&'
}

pub(crate) fn validate_rfc_sat(rfc: &str) -> Result<(), AppError> {
    let clean = rfc.trim();
    if clean.chars().any(char::is_whitespace) {
        return Err(AppError::Validation(
            "El RFC no debe contener espacios.".to_string(),
        ));
    }
    let chars: Vec<char> = clean.chars().collect();
    let prefix_len = match chars.len() {
        12 => 3,
        13 => 4,
        _ => {
            return Err(AppError::Validation(
                "El RFC debe tener 12 caracteres (persona moral) o 13 (persona física).".to_string(),
            ));
        }
    };
    let valid_prefix = chars[..prefix_len].iter().copied().all(is_sat_rfc_letter);
    let valid_date = chars[prefix_len..prefix_len + 6]
        .iter()
        .all(char::is_ascii_digit);
    let valid_homoclave = chars[prefix_len + 6..]
        .iter()
        .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit());
    if !valid_prefix || !valid_date || !valid_homoclave {
        return Err(AppError::Validation(
            "El RFC no cumple con el formato oficial del SAT (ej. ABC010101AB1 o ABCD010101AB1)."
                .to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_regimen_fiscal_sat(regimen_fiscal: &str) -> Result<(), AppError> {
    let code = regimen_fiscal.trim();
    if !SAT_REGIMENES_FISCALES.iter().any(|item| item.codigo == code) {
        return Err(AppError::Validation(
            "El Régimen Fiscal no es válido según el catálogo SAT c_RegimenFiscal.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_codigo_postal_sat(codigo_postal: &str) -> Result<(), AppError> {
    validate_digits_exact(
        codigo_postal.trim(),
        5,
        "El Código Postal fiscal debe tener exactamente 5 dígitos.",
    )
}

pub(crate) fn validate_clave_unidad_sat(clave_sat: &str) -> Result<(), AppError> {
    let clean = clave_sat.trim();
    if clean.is_empty() {
        return Ok(());
    }
    let normalized = clean.to_uppercase();
    if !SAT_CLAVES_UNIDAD.iter().any(|item| item.codigo == normalized) {
        return Err(AppError::Validation(
            "La Clave de Unidad SAT no está en el catálogo permitido (Ej: H87, KGM, EA)."
                .to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_uuid_sat_like(uuid: &str) -> Result<(), AppError> {
    let uuid = uuid.trim();
    if uuid.len() < 10 || uuid.len() > 64 {
        return Err(AppError::Validation(
            "El UUID de la factura no tiene una longitud válida.".to_string(),
        ));
    }
    if !uuid
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
    {
        return Err(AppError::Validation(
            "El UUID de la factura contiene caracteres inválidos.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn round_quantity(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

pub(crate) fn normalize_page_args(page: i64, page_size: i64) -> (i64, i64) {
    let safe_page_size = page_size.clamp(10, 100);
    let safe_page = page.max(0);
    (safe_page, safe_page_size)
}

pub(crate) fn normalize_filter(value: &Option<String>) -> Option<String> {
    value
        .as_ref()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordPolicyConfig {
    pub min_admin: i64,
    pub requiere_letra_numero_admin: bool,
    pub min_usuario: i64,
}

impl Default for PasswordPolicyConfig {
    fn default() -> Self {
        Self {
            min_admin: 8,
            requiere_letra_numero_admin: true,
            min_usuario: 6,
        }
    }
}

pub(crate) fn validate_password_policy_config(
    policy: &PasswordPolicyConfig,
) -> Result<(), AppError> {
    if policy.min_usuario < 6 {
        return Err(AppError::Validation(
            "El mínimo de contraseña para USUARIO no puede ser menor a 6 caracteres.".to_string(),
        ));
    }
    if policy.min_admin < 6 {
        return Err(AppError::Validation(
            "El mínimo de contraseña para administradores no puede ser menor a 6 caracteres."
                .to_string(),
        ));
    }
    if policy.requiere_letra_numero_admin && policy.min_admin < 8 {
        return Err(AppError::Validation(
            "Cuando se exige letra y número para administradores, el mínimo no puede ser menor a 8 caracteres."
                .to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_password_policy_with_config(
    role: &str,
    password: &str,
    policy: &PasswordPolicyConfig,
) -> Result<(), AppError> {
    let trimmed = password.trim();
    let role_upper = role.trim().to_uppercase();
    let len = trimmed.chars().count();
    if matches!(role_upper.as_str(), "ADMIN" | "SUPERADMIN") {
        let floor = if policy.requiere_letra_numero_admin { 8 } else { 6 };
        let min_len = policy.min_admin.max(floor) as usize;
        if policy.requiere_letra_numero_admin {
            let has_letter = trimmed.chars().any(|ch| ch.is_alphabetic());
            let has_digit = trimmed.chars().any(|ch| ch.is_ascii_digit());
            if len < min_len || !has_letter || !has_digit {
                return Err(AppError::Validation(format!(
                    "La contraseña de un administrador debe tener al menos {min_len} caracteres, con letras y números."
                )));
            }
        } else if len < min_len {
            return Err(AppError::Validation(format!(
                "La contraseña de un administrador debe tener al menos {min_len} caracteres."
            )));
        }
        return Ok(());
    }

    let min_user = policy.min_usuario.max(6) as usize;
    if len < min_user {
        return Err(AppError::Validation(format!(
            "La contraseña debe tener al menos {min_user} caracteres."
        )));
    }

    Ok(())
}

#[cfg(test)]
pub(crate) fn validate_password_policy(role: &str, password: &str) -> Result<(), AppError> {
    validate_password_policy_with_config(role, password, &PasswordPolicyConfig::default())
}

pub(crate) const DEFAULT_ACCENT_COLOR: &str = "#0097B2";

fn srgb_channel_to_linear(channel: u8) -> f64 {
    let c = f64::from(channel) / 255.0;
    if c <= 0.03928 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

pub(crate) fn contrast_ratio_against_white(r: u8, g: u8, b: u8) -> f64 {
    let lum = 0.2126 * srgb_channel_to_linear(r)
        + 0.7152 * srgb_channel_to_linear(g)
        + 0.0722 * srgb_channel_to_linear(b);
    (1.0 + 0.05) / (lum + 0.05)
}

pub(crate) fn validate_accent_color(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_ACCENT_COLOR.to_string());
    }
    let upper = trimmed.to_uppercase();
    let bytes = upper.as_bytes();
    if bytes.len() != 7 || bytes[0] != b'#' || !bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::Validation(
            "El color de acento debe ser un código hexadecimal de 6 dígitos (ejemplo: #0097B2)."
                .to_string(),
        ));
    }
    let r = u8::from_str_radix(&upper[1..3], 16)
        .map_err(|_| AppError::Validation("Código hexadecimal inválido.".to_string()))?;
    let g = u8::from_str_radix(&upper[3..5], 16)
        .map_err(|_| AppError::Validation("Código hexadecimal inválido.".to_string()))?;
    let b = u8::from_str_radix(&upper[5..7], 16)
        .map_err(|_| AppError::Validation("Código hexadecimal inválido.".to_string()))?;
    let ratio = contrast_ratio_against_white(r, g, b);
    if ratio < 3.0 {
        return Err(AppError::Validation(format!(
            "El color {upper} tiene muy poco contraste sobre texto blanco ({ratio:.2}:1; mínimo 3.0:1). Elige un tono más oscuro."
        )));
    }
    Ok(upper)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_policy_enforces_admin_and_superadmin_rules() {
        for role in ["ADMIN", "SUPERADMIN", "admin", "superadmin"] {
            assert!(validate_password_policy(role, "123").is_err());
            assert!(validate_password_policy(role, "abcdefgh").is_err());
            assert!(validate_password_policy(role, "12345678").is_err());
            assert!(validate_password_policy(role, "   1234567a   ").is_ok());
            assert!(validate_password_policy(role, "abc12345").is_ok());
        }
    }

    #[test]
    fn password_policy_enforces_usuario_rules() {
        assert!(validate_password_policy("USUARIO", "12345").is_err());
        assert!(validate_password_policy("USUARIO", "     ").is_err());
        assert!(validate_password_policy("USUARIO", "123456").is_ok());
    }

    #[test]
    fn ot043a_sat_rfc_pattern_accepts_valid_and_rejects_invalid() {
        assert!(validate_rfc_sat("ABC010101AB1").is_ok());
        assert!(validate_rfc_sat("ABCD010101AB1").is_ok());
        assert!(validate_rfc_sat("XAXX010101000").is_ok());
        assert!(validate_rfc_sat("XEXX010101000").is_ok());
        assert!(validate_rfc_sat("Ñ&C010101AB1").is_ok());

        assert!(validate_rfc_sat("ABC").is_err());
        assert!(validate_rfc_sat("ABC01010AB12").is_err());
        assert!(validate_rfc_sat("1BC010101AB1").is_err());
        assert!(validate_rfc_sat("abc010101ab1").is_err());
        assert!(validate_rfc_sat("ABC 010101AB1").is_err());
    }

    #[test]
    fn ot043a_sat_regimen_fiscal_validates_against_catalog() {
        assert!(validate_regimen_fiscal_sat("601").is_ok());
        assert!(validate_regimen_fiscal_sat("626").is_ok());
        assert!(validate_regimen_fiscal_sat("999").is_err());
        assert!(validate_regimen_fiscal_sat("60A").is_err());
        assert!(validate_regimen_fiscal_sat("").is_err());
    }

    #[test]
    fn ot043a_sat_codigo_postal_requires_five_digits() {
        assert!(validate_codigo_postal_sat("68000").is_ok());
        assert!(validate_codigo_postal_sat("680").is_err());
        assert!(validate_codigo_postal_sat("ABC12").is_err());
        assert!(validate_codigo_postal_sat("7a100").is_err());
        assert!(validate_codigo_postal_sat("").is_err());
    }

    #[test]
    fn ot043a_sat_clave_unidad_allows_empty_and_validates_curated_list() {
        assert!(validate_clave_unidad_sat("").is_ok());
        assert!(validate_clave_unidad_sat("   ").is_ok());
        assert!(validate_clave_unidad_sat("KGM").is_ok());
        assert!(validate_clave_unidad_sat("EA").is_ok());
        assert!(validate_clave_unidad_sat("ZZ9").is_err());
    }
}
