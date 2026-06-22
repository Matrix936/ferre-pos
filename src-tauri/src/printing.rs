use crate::validation::round_money;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TicketProductoInput {
    pub(crate) descripcion: String,
    pub(crate) marca: Option<String>,
    pub(crate) cantidad: f64,
    pub(crate) precio_unitario: f64,
    pub(crate) importe: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TicketPayloadInput {
    pub(crate) titulo_documento: Option<String>,
    pub(crate) folio: String,
    pub(crate) fecha: String,
    pub(crate) cajero: String,
    pub(crate) sucursal: String,
    pub(crate) logo_bytes: Option<Vec<u8>>,
    pub(crate) empresa_nombre: Option<String>,
    pub(crate) rfc: Option<String>,
    pub(crate) regimen_fiscal: Option<String>,
    pub(crate) codigo_postal: Option<String>,
    pub(crate) metodo_pago: String,
    pub(crate) estado: Option<String>,
    pub(crate) productos: Vec<TicketProductoInput>,
    pub(crate) subtotal: f64,
    pub(crate) descuento: f64,
    pub(crate) total: f64,
    pub(crate) recibido: Option<f64>,
    pub(crate) cambio: Option<f64>,
    pub(crate) mensaje: Option<String>,
    pub(crate) mostrar_subtotal_iva: Option<bool>,
}

fn cp850_byte(ch: char) -> u8 {
    match ch {
        'á' => 0xA0,
        'é' => 0x82,
        'í' => 0xA1,
        'ó' => 0xA2,
        'ú' => 0xA3,
        'Á' => 0xB5,
        'É' => 0x90,
        'Í' => 0xD6,
        'Ó' => 0xE0,
        'Ú' => 0xE9,
        'ñ' => 0xA4,
        'Ñ' => 0xA5,
        'ü' => 0x81,
        'Ü' => 0x9A,
        '¿' => 0xA8,
        '¡' => 0xAD,
        '°' => 0xF8,
        'ç' => 0x87,
        'Ç' => 0x80,
        '$' => b'$',
        ch if ch.is_ascii() => ch as u8,
        _ => b' ',
    }
}

fn encode_cp850(text: &str) -> Vec<u8> {
    text.chars().map(cp850_byte).collect()
}

fn escpos_text_line(buffer: &mut Vec<u8>, text: &str) {
    buffer.extend_from_slice(&encode_cp850(text));
    buffer.push(b'\n');
}

fn money_text(value: f64) -> String {
    format!("${:.2}", round_money(value))
}

fn fit_text(value: &str, width: usize) -> String {
    let mut text = value.trim().replace('\n', " ");
    if text.chars().count() > width {
        text = text
            .chars()
            .take(width.saturating_sub(3))
            .collect::<String>();
        text.push_str("...");
    }
    text
}

fn ticket_two_columns(left: &str, right: &str, width: usize) -> String {
    let right_len = right.chars().count();
    let max_left = width.saturating_sub(right_len + 1);
    let left = fit_text(left, max_left);
    let left_len = left.chars().count();
    let spaces = width.saturating_sub(left_len + right_len);
    format!("{left}{}{right}", " ".repeat(spaces))
}

fn optional_ticket_text(value: &Option<String>, fallback: &str) -> String {
    value
        .as_ref()
        .map(|item| item.trim())
        .filter(|item| !item.is_empty())
        .unwrap_or(fallback)
        .to_string()
}

pub(crate) fn normalize_ticket_paper_width(value: i64) -> usize {
    match value {
        32 | 42 | 48 => value as usize,
        _ => 42,
    }
}

pub(crate) fn normalize_ticket_density(value: i64) -> u8 {
    value.clamp(0, 3) as u8
}

pub(crate) fn normalize_logo_width_dots(value: i64) -> i64 {
    value.clamp(160, 576)
}

pub(crate) fn build_ticket_escpos(
    ticket: &TicketPayloadInput,
    paper_width: usize,
    abrir_cajon: bool,
    ticket_density: u8,
) -> Result<Vec<u8>, String> {
    let width = match paper_width {
        32 | 42 | 48 => paper_width,
        _ => return Err("El ancho de papel debe ser 32, 42 o 48 caracteres.".to_string()),
    };
    if ticket.productos.is_empty() {
        return Err("El ticket no contiene productos.".to_string());
    }
    if ticket.productos.len() > 500 {
        return Err("El ticket excede el máximo de 500 partidas imprimibles.".to_string());
    }
    if ticket.productos.iter().any(|producto| {
        !producto.cantidad.is_finite()
            || producto.cantidad <= 0.0
            || !producto.precio_unitario.is_finite()
            || producto.precio_unitario < 0.0
            || !producto.importe.is_finite()
            || producto.importe < 0.0
    }) {
        return Err("El ticket contiene cantidades o importes inválidos.".to_string());
    }
    if !ticket.total.is_finite()
        || ticket.total < 0.0
        || !ticket.subtotal.is_finite()
        || ticket.subtotal < 0.0
        || !ticket.descuento.is_finite()
        || ticket.descuento < 0.0
        || ticket
            .recibido
            .is_some_and(|value| !value.is_finite() || value < 0.0)
        || ticket
            .cambio
            .is_some_and(|value| !value.is_finite() || value < 0.0)
    {
        return Err("El ticket contiene totales monetarios inválidos.".to_string());
    }
    if ticket
        .logo_bytes
        .as_ref()
        .is_some_and(|bytes| bytes.len() > 512 * 1024)
    {
        return Err("El logotipo del ticket excede el límite de 512 KB.".to_string());
    }

    let separator = "-".repeat(width);
    let mut buffer = Vec::new();

    if abrir_cajon {
        buffer.extend_from_slice(&[0x1B, 0x70, 0x00, 0x19, 0xFA]);
    }
    buffer.extend_from_slice(&[0x1B, 0x40]);
    buffer.extend_from_slice(&[0x1B, 0x74, 0x02]);
    buffer.extend_from_slice(&[0x1B, 0x47, 0x01]);
    buffer.extend_from_slice(&[0x1D, 0x45, ticket_density]);
    buffer.extend_from_slice(&[0x1B, 0x21, 0x00]);
    let _subtotal_recibido = ticket.subtotal;
    let subtotal_iva_incluido = round_money(ticket.total / 1.16);
    let iva_incluido = round_money(ticket.total - subtotal_iva_incluido);
    let metodo_pago = ticket.metodo_pago.trim().to_uppercase();

    buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);
    if let Some(logo_bytes) = &ticket.logo_bytes {
        if !logo_bytes.is_empty() {
            buffer.extend_from_slice(logo_bytes);
            buffer.push(b'\n');
        }
    }
    escpos_text_line(
        &mut buffer,
        &fit_text(
            &optional_ticket_text(&ticket.empresa_nombre, "FERRE-POS"),
            width,
        ),
    );
    escpos_text_line(
        &mut buffer,
        &fit_text(
            &format!(
                "RFC: {}",
                optional_ticket_text(&ticket.rfc, "SIN RFC CONFIGURADO")
            ),
            width,
        ),
    );
    escpos_text_line(
        &mut buffer,
        &fit_text(
            &format!(
                "Regimen Fiscal: {}",
                optional_ticket_text(&ticket.regimen_fiscal, "N/D")
            ),
            width,
        ),
    );
    escpos_text_line(
        &mut buffer,
        &fit_text(
            &format!(
                "C.P.: {}",
                optional_ticket_text(&ticket.codigo_postal, "N/D")
            ),
            width,
        ),
    );
    escpos_text_line(&mut buffer, &fit_text(&ticket.sucursal, width));
    if let Some(titulo) = ticket
        .titulo_documento
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, &fit_text(titulo, width));
    }
    escpos_text_line(&mut buffer, &fit_text(&format!("FOLIO: {}", ticket.folio), width));
    escpos_text_line(&mut buffer, &separator);

    buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("Fecha", &ticket.fecha, width),
    );
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("Cajero", &ticket.cajero, width),
    );
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("Pago", &metodo_pago, width),
    );
    if let Some(estado) = ticket
        .estado
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, &ticket_two_columns("Estado", estado, width));
    }
    escpos_text_line(&mut buffer, &separator);

    for producto in &ticket.productos {
        escpos_text_line(&mut buffer, &fit_text(&producto.descripcion, width));
        if let Some(marca) = producto
            .marca
            .as_ref()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
        {
            escpos_text_line(&mut buffer, &fit_text(marca, width));
        }
        let cantidad_precio = format!(
            "{:.3} x {}",
            producto.cantidad,
            money_text(producto.precio_unitario)
        );
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(&cantidad_precio, &money_text(producto.importe), width),
        );
    }

    escpos_text_line(&mut buffer, &separator);
    let mostrar_detalle = ticket.mostrar_subtotal_iva.unwrap_or(true);
    if mostrar_detalle {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Subtotal", &money_text(subtotal_iva_incluido), width),
        );
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("IVA 16%", &money_text(iva_incluido), width),
        );
    }
    if ticket.descuento > 0.0 {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(
                "Descuento",
                &format!("-{}", money_text(ticket.descuento)),
                width,
            ),
        );
    }
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("TOTAL", &money_text(ticket.total), width),
    );
    if let Some(recibido) = ticket.recibido {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Efectivo recibido", &money_text(recibido), width),
        );
    }
    if let Some(cambio) = ticket.cambio {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Cambio", &money_text(cambio), width),
        );
    }

    escpos_text_line(&mut buffer, &separator);
    if metodo_pago == "CREDITO" {
        escpos_text_line(&mut buffer, "AVISO DE CREDITO: Este comprobante");
        escpos_text_line(&mut buffer, "expira a los 30 dias naturales de su");
        escpos_text_line(&mut buffer, "expedicion. Pasada la fecha limite de");
        escpos_text_line(&mut buffer, "pago, se aplicara una penalizacion de");
        escpos_text_line(&mut buffer, "interes moratorio mensual sobre saldo.");
        escpos_text_line(&mut buffer, "");
        buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);
        escpos_text_line(&mut buffer, "__________________________________");
        escpos_text_line(&mut buffer, "       Firma de Conformidad");
        buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);
        escpos_text_line(&mut buffer, "");
    }

    buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);
    escpos_text_line(
        &mut buffer,
        &fit_text("Este ticket forma parte de la venta", width),
    );
    escpos_text_line(&mut buffer, &fit_text("global del dia.", width));

    if let Some(mensaje) = ticket
        .mensaje
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, &fit_text(mensaje, width));
    }
    buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);

    buffer.extend_from_slice(b"\n\n\n");
    buffer.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]);

    Ok(buffer)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_ticket() -> TicketPayloadInput {
        TicketPayloadInput {
            titulo_documento: None,
            folio: "TEST-1".to_string(),
            fecha: "2026-06-14 12:00".to_string(),
            cajero: "Caja".to_string(),
            sucursal: "Matriz".to_string(),
            logo_bytes: None,
            empresa_nombre: Some("Ferreteria".to_string()),
            rfc: Some("XAXX010101000".to_string()),
            regimen_fiscal: Some("601".to_string()),
            codigo_postal: Some("69000".to_string()),
            metodo_pago: "EFECTIVO".to_string(),
            estado: Some("COMPLETADA".to_string()),
            productos: vec![TicketProductoInput {
                descripcion: "Martillo".to_string(),
                marca: Some("Prueba".to_string()),
                cantidad: 1.0,
                precio_unitario: 116.0,
                importe: 116.0,
            }],
            subtotal: 100.0,
            descuento: 0.0,
            total: 116.0,
            recibido: Some(200.0),
            cambio: Some(84.0),
            mensaje: Some("Gracias".to_string()),
            mostrar_subtotal_iva: Some(true),
        }
    }

    fn valid_ticket_bytes(ticket: &TicketPayloadInput, abrir_cajon: bool) -> Vec<u8> {
        match build_ticket_escpos(ticket, 42, abrir_cajon, 2) {
            Ok(bytes) => bytes,
            Err(error) => {
                assert!(false, "El ticket de prueba debía ser válido: {error}");
                Vec::new()
            }
        }
    }

    #[test]
    fn ticket_rejects_invalid_products() {
        let mut ticket = valid_ticket();
        ticket.productos[0].cantidad = f64::NAN;

        let error = build_ticket_escpos(&ticket, 42, false, 2)
            .expect_err("Una cantidad no finita debe rechazarse");

        assert!(error.contains("cantidades o importes inválidos"));
    }

    #[test]
    fn ticket_rejects_oversized_logo() {
        let mut ticket = valid_ticket();
        ticket.logo_bytes = Some(vec![0; 512 * 1024 + 1]);

        let error = build_ticket_escpos(&ticket, 42, false, 2)
            .expect_err("Un logotipo excesivo debe rechazarse");

        assert!(error.contains("512 KB"));
    }

    #[test]
    fn drawer_command_is_only_emitted_when_requested() {
        let ticket = valid_ticket();
        let drawer_command = [0x1B, 0x70, 0x00, 0x19, 0xFA];

        let without_drawer = valid_ticket_bytes(&ticket, false);
        let with_drawer = valid_ticket_bytes(&ticket, true);

        assert!(!without_drawer
            .windows(drawer_command.len())
            .any(|window| window == drawer_command));
        assert!(with_drawer
            .windows(drawer_command.len())
            .any(|window| window == drawer_command));
    }

    #[test]
    fn cp850_preserves_common_spanish_characters() {
        assert_eq!(
            encode_cp850("áéíóúñÑ"),
            vec![0xA0, 0x82, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5]
        );
    }
}
