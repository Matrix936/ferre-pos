use crate::money::round_money;
use crate::{iva_rate_from_porcentaje, normalize_iva_porcentaje, DEFAULT_IVA_PORCENTAJE};
use serde::Deserialize;

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LabelOptionsInput {
    pub(crate) mostrar_negocio: bool,
    pub(crate) mostrar_descripcion: bool,
    pub(crate) mostrar_codigo_barras: bool,
    pub(crate) mostrar_clave: bool,
    pub(crate) mostrar_precio: bool,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LabelItemInput {
    pub(crate) descripcion: String,
    pub(crate) codigo_barras: Option<String>,
    pub(crate) codigo_proveedor: Option<String>,
    pub(crate) clave_producto: Option<String>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_venta: f64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LabelPrintPayloadInput {
    pub(crate) negocio: String,
    pub(crate) cantidad_por_producto: i64,
    pub(crate) options: LabelOptionsInput,
    pub(crate) productos: Vec<LabelItemInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TicketProductoInput {
    pub(crate) descripcion: String,
    pub(crate) marca: Option<String>,
    #[serde(default)]
    pub(crate) unidad: Option<String>,
    pub(crate) cantidad: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_unitario: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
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
    pub(crate) direccion: Option<String>,
    pub(crate) logo_bytes: Option<Vec<u8>>,
    pub(crate) empresa_nombre: Option<String>,
    pub(crate) rfc: Option<String>,
    pub(crate) telefono: Option<String>,
pub(crate) metodo_pago: String,
    pub(crate) estado: Option<String>,
    #[serde(default)]
    pub(crate) cliente: Option<String>,
    pub(crate) productos: Vec<TicketProductoInput>,
    pub(crate) subtotal: f64,
    pub(crate) descuento: f64,
    pub(crate) total: f64,
    pub(crate) recibido: Option<f64>,
    pub(crate) cambio: Option<f64>,
    pub(crate) anticipo: Option<f64>,
    pub(crate) saldo_pendiente: Option<f64>,
    pub(crate) fecha_vencimiento: Option<String>,
    pub(crate) mensaje: Option<String>,
    pub(crate) mostrar_subtotal_iva: Option<bool>,
    pub(crate) iva_porcentaje: Option<f64>,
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
    let rounded = round_money(value);
    let cents = (rounded * 100.0).round() as i64;
    let negative = cents < 0;
    let abs_cents = cents.unsigned_abs();
    let whole = abs_cents / 100;
    let frac = abs_cents % 100;
    let whole_str = whole.to_string();
    let mut grouped = String::with_capacity(whole_str.len() + whole_str.len() / 3);
    for (idx, ch) in whole_str.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    let whole_formatted: String = grouped.chars().rev().collect();
    if negative {
        format!("-${whole_formatted}.{frac:02}")
    } else {
        format!("${whole_formatted}.{frac:02}")
    }
}

pub(crate) fn split_iva_included(total: f64, iva_porcentaje: f64) -> (f64, f64) {
    if !total.is_finite() {
        return (0.0, 0.0);
    }
    let total_cents = (round_money(total) * 100.0).round() as i64;
    if total_cents == 0 {
        return (0.0, 0.0);
    }
    let normalized_pct = normalize_iva_porcentaje(iva_porcentaje);
    let rate = iva_rate_from_porcentaje(normalized_pct);
    if rate <= 0.0 {
        return (total_cents as f64 / 100.0, 0.0);
    }
    let subtotal_cents = ((total_cents as f64) / (1.0 + rate)).round() as i64;
    let iva_cents = total_cents - subtotal_cents;
    (subtotal_cents as f64 / 100.0, iva_cents as f64 / 100.0)
}

fn quantity_text(value: f64) -> String {
    if !value.is_finite() {
        return "0".to_string();
    }

    let mut text = format!("{:.3}", value);
    while text.contains('.') && text.ends_with('0') {
        text.pop();
    }
    if text.ends_with('.') {
        text.pop();
    }
    text
}

fn transliterate_label_text(input: &str) -> String {
    input
        .chars()
        .map(|ch| match ch {
            'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => 'A',
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'E',
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'I',
            'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => 'O',
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'U',
            'ñ' | 'Ñ' => 'N',
            'ç' | 'Ç' => 'C',
            '"' => '\'',
            '\n' | '\r' | '\t' => ' ',
            ch if ch.is_ascii_graphic() || ch == ' ' => ch.to_ascii_uppercase(),
            _ => ' ',
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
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

fn wrap_ticket_text_lines(value: &str, width: usize) -> Vec<String> {
    if width == 0 {
        return Vec::new();
    }

    let normalized = value
        .replace('\r', " ")
        .replace('\n', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if normalized.is_empty() {
        return Vec::new();
    }

    let mut lines = Vec::new();
    let mut current = String::new();

    for word in normalized.split_whitespace() {
        let word_len = word.chars().count();
        let candidate_len = if current.is_empty() {
            word_len
        } else {
            current.chars().count() + 1 + word_len
        };

        if candidate_len <= width {
            if !current.is_empty() {
                current.push(' ');
            }
            current.push_str(word);
            continue;
        }

        if !current.is_empty() {
            lines.push(current);
            current = String::new();
        }

        if word_len <= width {
            current.push_str(word);
            continue;
        }

        let chars = word.chars().collect::<Vec<_>>();
        let mut start = 0usize;
        while start < chars.len() {
            let end = (start + width).min(chars.len());
            lines.push(chars[start..end].iter().collect());
            start = end;
        }
    }

    if !current.is_empty() {
        lines.push(current);
    }

    lines
}

fn ticket_two_columns(left: &str, right: &str, width: usize) -> String {
    let right_len = right.chars().count();
    let max_left = width.saturating_sub(right_len + 1);
    let left = fit_text(left, max_left);
    let left_len = left.chars().count();
    let spaces = width.saturating_sub(left_len + right_len);
    format!("{left}{}{right}", " ".repeat(spaces))
}

fn ticket_two_columns_wrapped(left: &str, value: &str, width: usize) -> Vec<String> {
    // Igual que ticket_two_columns pero soporta valores largos: la primera línea
    // lleva la etiqueta y el valor alineado a la derecha; las líneas continuas del
    // valor envuelto quedan también alineadas a la derecha (terminan en el margen).
    // Se reserva espacio para la etiqueta al envolver, para que nunca se trunque.
    let label_len = left.chars().count();
    let value_width = width.saturating_sub(label_len + 1);
    let wrapped = wrap_ticket_text_lines(value, value_width);
    if wrapped.is_empty() {
        return Vec::new();
    }
    let mut lines = vec![ticket_two_columns(left, &wrapped[0], width)];
    for line in &wrapped[1..] {
        let len = line.chars().count();
        let padding = width.saturating_sub(len);
        lines.push(format!("{}{}", " ".repeat(padding), line));
    }
    lines
}

fn optional_ticket_text(value: &Option<String>, fallback: &str) -> String {
    value
        .as_ref()
        .map(|item| item.trim())
        .filter(|item| !item.is_empty())
        .unwrap_or(fallback)
        .to_string()
}

fn label_primary_code(producto: &LabelItemInput) -> String {
    producto
        .codigo_barras
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            producto
                .codigo_proveedor
                .as_ref()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
        })
        .or_else(|| {
            producto
                .clave_producto
                .as_ref()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("SIN-CODIGO")
        .to_string()
}

fn label_secondary_code(producto: &LabelItemInput) -> String {
    if let Some(value) = producto
        .clave_producto
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            producto
                .codigo_proveedor
                .as_ref()
                .map(|value| value.trim())
                .filter(|value| !value.is_empty())
        }) {
        value.to_string()
    } else {
        label_primary_code(producto)
    }
}

fn break_label_lines(value: &str, max_chars: usize, max_lines: usize) -> Vec<String> {
    if max_chars == 0 || max_lines == 0 {
        return Vec::new();
    }
    let normalized = transliterate_label_text(value);
    if normalized.is_empty() {
        return Vec::new();
    }
    let mut lines = Vec::new();
    let mut current = String::new();
    for word in normalized.split_whitespace() {
        let candidate_len = if current.is_empty() {
            word.chars().count()
        } else {
            current.chars().count() + 1 + word.chars().count()
        };
        if candidate_len <= max_chars {
            if !current.is_empty() {
                current.push(' ');
            }
            current.push_str(word);
            continue;
        }
        if !current.is_empty() {
            lines.push(current);
            if lines.len() == max_lines {
                return lines;
            }
            current = String::new();
        }
        if word.chars().count() > max_chars {
            let truncated = word.chars().take(max_chars).collect::<String>();
            lines.push(truncated);
            if lines.len() == max_lines {
                return lines;
            }
        } else {
            current.push_str(word);
        }
    }
    if !current.is_empty() && lines.len() < max_lines {
        lines.push(current);
    }
    lines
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

pub(crate) fn normalize_label_mode(value: &str) -> &'static str {
    match value.trim().to_ascii_uppercase().as_str() {
        "TSPL" => "TSPL",
        _ => "TEXTO",
    }
}

pub(crate) fn normalize_label_dimension_mm(value: i64, default_value: i64) -> i64 {
    value.clamp(20, 120).max(default_value.min(120))
}

pub(crate) fn normalize_label_gap_mm(value: i64) -> i64 {
    value.clamp(0, 10)
}

pub(crate) fn build_label_plain_text(
    payload: &LabelPrintPayloadInput,
) -> Result<String, String> {
    if payload.productos.is_empty() {
        return Err("No hay productos para imprimir etiquetas.".to_string());
    }
    let copies = payload.cantidad_por_producto.clamp(1, 500) as usize;
    let mut output = String::new();
    let negocio = transliterate_label_text(&payload.negocio);
    for producto in &payload.productos {
        if !producto.precio_venta.is_finite() || producto.precio_venta < 0.0 {
            return Err("La etiqueta contiene un precio inválido.".to_string());
        }
        let codigo = label_primary_code(producto);
        let clave = label_secondary_code(producto);
        for _ in 0..copies {
            if payload.options.mostrar_negocio && !negocio.is_empty() {
                output.push_str(&negocio);
                output.push('\n');
            }
            if payload.options.mostrar_descripcion {
                for line in break_label_lines(&producto.descripcion, 28, 2) {
                    output.push_str(&line);
                    output.push('\n');
                }
            }
            if payload.options.mostrar_codigo_barras {
                output.push_str(&format!("CODIGO: {}\n", transliterate_label_text(&codigo)));
            }
            if payload.options.mostrar_clave {
                output.push_str(&format!("CLAVE: {}\n", transliterate_label_text(&clave)));
            }
            if payload.options.mostrar_precio {
                output.push_str(&format!("PRECIO: {}\n", money_text(producto.precio_venta)));
            }
            output.push('\n');
        }
    }
    Ok(output)
}

pub(crate) fn build_label_tspl(
    payload: &LabelPrintPayloadInput,
    width_mm: i64,
    height_mm: i64,
    gap_mm: i64,
) -> Result<Vec<u8>, String> {
    if payload.productos.is_empty() {
        return Err("No hay productos para imprimir etiquetas.".to_string());
    }
    let copies = payload.cantidad_por_producto.clamp(1, 500);
    let width_mm = normalize_label_dimension_mm(width_mm, 50);
    let height_mm = normalize_label_dimension_mm(height_mm, 30);
    let gap_mm = normalize_label_gap_mm(gap_mm);
    let mut buffer = Vec::new();
    let negocio = transliterate_label_text(&payload.negocio);
    let width_dots = width_mm * 8;
    let left_x = 18i64;
    let right_margin = 18i64;
    let content_width = (width_dots - left_x - right_margin).max(120);
    let is_narrow = width_mm <= 40;

    for producto in &payload.productos {
        if !producto.precio_venta.is_finite() || producto.precio_venta < 0.0 {
            return Err("La etiqueta contiene un precio inválido.".to_string());
        }
        let codigo = transliterate_label_text(&label_primary_code(producto));
        let clave = transliterate_label_text(&label_secondary_code(producto));
        let descripcion_lines = if payload.options.mostrar_descripcion {
            break_label_lines(&producto.descripcion, 26, 2)
        } else {
            Vec::new()
        };

        let price_text = money_text(producto.precio_venta);
        let mut y = 14;
        buffer.extend_from_slice(
            format!(
                "SIZE {width_mm} mm,{height_mm} mm\r\nGAP {gap_mm} mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\n"
            )
            .as_bytes(),
        );
        if payload.options.mostrar_negocio && !negocio.is_empty() {
            buffer.extend_from_slice(
                format!("TEXT {left_x},{y},\"3\",0,1,1,\"{}\"\r\n", negocio).as_bytes(),
            );
            y += 24;
        }
        for line in descripcion_lines {
            buffer.extend_from_slice(
                format!("TEXT {left_x},{y},\"3\",0,1,1,\"{}\"\r\n", line).as_bytes(),
            );
            y += 22;
        }
        if payload.options.mostrar_codigo_barras {
            let barcode_x = left_x;
            let barcode_width = if is_narrow { 2 } else { 3 };
            let barcode_ratio = if content_width >= 280 { 4 } else { 3 };
            buffer.extend_from_slice(
                format!(
                    "BARCODE {barcode_x},{y},\"128\",46,1,0,{barcode_width},{barcode_ratio},\"{}\"\r\n",
                    codigo
                )
                .as_bytes(),
            );
            y += 56;
        }
        if payload.options.mostrar_clave {
            buffer.extend_from_slice(
                format!("TEXT {left_x},{y},\"2\",0,1,1,\"CLAVE: {}\"\r\n", clave).as_bytes(),
            );
        }
        if payload.options.mostrar_precio {
            let price_x = if is_narrow {
                left_x
            } else {
                (width_dots - 150).max(left_x + 90)
            };
            let price_y = if is_narrow {
                if payload.options.mostrar_codigo_barras {
                    y + 24
                } else if payload.options.mostrar_clave {
                    y + 22
                } else {
                    y
                }
            } else if payload.options.mostrar_codigo_barras {
                86
            } else {
                42
            };
            buffer.extend_from_slice(
                format!(
                    "TEXT {price_x},{price_y},\"4\",0,1,1,\"{}\"\r\n",
                    transliterate_label_text(&price_text)
                )
                .as_bytes(),
            );
        }
        buffer.extend_from_slice(format!("PRINT 1,{copies}\r\n").as_bytes());
    }

    Ok(buffer)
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
    let iva_porcentaje = normalize_iva_porcentaje(
        ticket
            .iva_porcentaje
            .unwrap_or(DEFAULT_IVA_PORCENTAJE),
    );
    let (subtotal_iva_incluido, iva_incluido) = split_iva_included(ticket.total, iva_porcentaje);
    let iva_label = if (iva_porcentaje.fract()).abs() < f64::EPSILON {
        format!("IVA {:.0}%", iva_porcentaje)
    } else {
        format!("IVA {:.2}%", iva_porcentaje)
    };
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

    let es_devolucion = ticket
        .titulo_documento
        .as_deref()
        .is_some_and(|t| t.to_ascii_uppercase().contains("DEVOLUCI"));

    buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("Fecha", &ticket.fecha, width),
    );
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns(if es_devolucion { "Usuario" } else { "Cajero" }, &ticket.cajero, width),
    );
    if let Some(cliente) = ticket
        .cliente
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        for line in ticket_two_columns_wrapped("Cliente", cliente, width) {
            escpos_text_line(&mut buffer, &line);
        }
    }
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns(if es_devolucion { "Reembolso" } else { "Pago" }, &metodo_pago, width),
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
        let descripcion_upper = producto.descripcion.to_uppercase();
        let description_lines = wrap_ticket_text_lines(&descripcion_upper, width);
        if description_lines.is_empty() {
            escpos_text_line(&mut buffer, "");
        } else {
            for line in description_lines {
                escpos_text_line(&mut buffer, &line);
            }
        }
        if let Some(marca) = producto
            .marca
            .as_ref()
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
        {
            let marca_upper = marca.to_uppercase();
            for line in wrap_ticket_text_lines(&marca_upper, width) {
                escpos_text_line(&mut buffer, &line);
            }
        }
        let cantidad = quantity_text(producto.cantidad);
        let cantidad_unidad = if let Some(unidad) = producto
            .unidad
            .as_ref()
            .map(|value| value.trim().to_uppercase())
            .filter(|value| !value.is_empty())
        {
            format!("{cantidad} {unidad}")
        } else {
            cantidad
        };
        let cantidad_precio = format!(
            "{} x {}",
            cantidad_unidad,
            money_text(producto.precio_unitario)
        );
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(&cantidad_precio, &money_text(producto.importe), width),
        );
    }

    escpos_text_line(&mut buffer, &separator);
    let mostrar_detalle = ticket.mostrar_subtotal_iva.unwrap_or(true);
    let descuento_cents = (round_money(ticket.descuento) * 100.0).round() as i64;
    if descuento_cents > 0 {
        let importe_bruto = round_money(ticket.total + ticket.descuento);
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Importe", &money_text(importe_bruto), width),
        );
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(
                "Descuento",
                &format!("-{}", money_text(ticket.descuento)),
                width,
            ),
        );
    }
    if mostrar_detalle {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(
                "Subtotal (sin IVA)",
                &money_text(subtotal_iva_incluido),
                width,
            ),
        );
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns(&iva_label, &money_text(iva_incluido), width),
        );
    }
    escpos_text_line(
        &mut buffer,
        &ticket_two_columns("TOTAL", &money_text(ticket.total), width),
    );
    if let Some(anticipo) = ticket.anticipo.filter(|a| *a > 0.0) {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Pago recibido", &money_text(anticipo), width),
        );
    }
    if let Some(saldo) = ticket.saldo_pendiente.filter(|s| *s > 0.0) {
        escpos_text_line(
            &mut buffer,
            &ticket_two_columns("Saldo pendiente", &money_text(saldo), width),
        );
        if let Some(vencimiento) = &ticket.fecha_vencimiento {
            escpos_text_line(
                &mut buffer,
                &ticket_two_columns("Vence", vencimiento, width),
            );
        }
    }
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
    if !es_devolucion {
        escpos_text_line(
            &mut buffer,
            &fit_text("Este ticket forma parte de la venta", width),
        );
        escpos_text_line(&mut buffer, &fit_text("global del dia.", width));
    }

    if let Some(mensaje) = ticket
        .mensaje
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, &fit_text(mensaje, width));
    }
    if let Some(direccion) = ticket
        .direccion
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, "");
        for line in wrap_ticket_text_lines(direccion, width) {
            escpos_text_line(&mut buffer, &line);
        }
    }
    if let Some(telefono) = ticket
        .telefono
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
    {
        escpos_text_line(&mut buffer, &fit_text(&format!("Tel.: {telefono}"), width));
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
            direccion: Some("Av. Principal 123, Centro".to_string()),
            logo_bytes: None,
            empresa_nombre: Some("Ferreteria".to_string()),
            rfc: Some("XAXX010101000".to_string()),
            telefono: Some("951 000 0000".to_string()),
metodo_pago: "EFECTIVO".to_string(),
            estado: Some("COMPLETADA".to_string()),
            cliente: None,
            productos: vec![TicketProductoInput {
                descripcion: "Martillo".to_string(),
                marca: Some("Prueba".to_string()),
                unidad: Some("pieza".to_string()),
                cantidad: 1.0,
                precio_unitario: 116.0,
                importe: 116.0,
            }],
            subtotal: 100.0,
            descuento: 0.0,
            total: 116.0,
            recibido: Some(200.0),
            cambio: Some(84.0),
            anticipo: None,
            saldo_pendiente: None,
            fecha_vencimiento: None,
            mensaje: Some("Gracias".to_string()),
            mostrar_subtotal_iva: Some(true),
            iva_porcentaje: None,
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

    fn valid_label_payload() -> LabelPrintPayloadInput {
        LabelPrintPayloadInput {
            negocio: "Ferre-Materiales La Mixteca".to_string(),
            cantidad_por_producto: 2,
            options: LabelOptionsInput {
                mostrar_negocio: true,
                mostrar_descripcion: true,
                mostrar_codigo_barras: true,
                mostrar_clave: true,
                mostrar_precio: true,
            },
            productos: vec![LabelItemInput {
                descripcion: "Martillo de prueba".to_string(),
                codigo_barras: Some("7500000000000".to_string()),
                codigo_proveedor: Some("MART-001".to_string()),
                clave_producto: Some("MART-001".to_string()),
                precio_venta: 99.9,
            }],
        }
    }

    #[test]
    fn label_plain_text_contains_key_fields() {
        let payload = valid_label_payload();
        let text = match build_label_plain_text(&payload) {
            Ok(value) => value,
            Err(err) => {
                assert!(false, "La etiqueta en texto debe ser válida: {err}");
                String::new()
            }
        };

        assert!(text.contains("FERRE-MATERIALES LA MIXTECA"));
        assert!(text.contains("MARTILLO DE PRUEBA"));
        assert!(text.contains("CLAVE: MART-001"));
        assert!(text.contains("PRECIO: $99.90"));
    }

    #[test]
    fn label_tspl_uses_requested_size() {
        let payload = valid_label_payload();
        let bytes = match build_label_tspl(&payload, 60, 40, 3) {
            Ok(value) => value,
            Err(err) => {
                assert!(false, "La etiqueta TSPL debe ser válida: {err}");
                Vec::new()
            }
        };
        let script = match String::from_utf8(bytes) {
            Ok(value) => value,
            Err(err) => {
                assert!(false, "TSPL debe ser texto ASCII válido: {err}");
                String::new()
            }
        };

        assert!(script.contains("SIZE 60 mm,40 mm"));
        assert!(script.contains("GAP 3 mm,0 mm"));
        assert!(script.contains("PRINT 1,2"));
    }

    #[test]
    fn cp850_preserves_common_spanish_characters() {
        assert_eq!(
            encode_cp850("áéíóúñÑ"),
            vec![0xA0, 0x82, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5]
        );
    }

    #[test]
    fn cliente_corto_queda_alineado_a_la_derecha() {
        let lines = ticket_two_columns_wrapped("Cliente", "JUAN PEREZ", 42);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].chars().count(), 42, "línea: {}", lines[0]);
        assert!(lines[0].starts_with("Cliente"), "línea: {}", lines[0]);
        assert!(lines[0].ends_with("PEREZ"), "el valor debe quedar al margen derecho: {}", lines[0]);
        assert_eq!(
            lines[0].trim_end(),
            lines[0],
            "la línea no debe tener espacios finales: {}",
            lines[0]
        );
    }

    #[test]
    fn cliente_largo_se_envuelve_y_continua_alineado_a_la_derecha() {
        let nombre = "JUAN CARLOS PEREZ GONZALEZ LOPEZ MARTINEZ HERNANDEZ RUIZ";
        let lines = ticket_two_columns_wrapped("Cliente", nombre, 42);
        assert!(lines.len() > 1, "un nombre largo debe envolverse en varias líneas");
        assert!(lines[0].starts_with("Cliente"), "línea 0: {}", lines[0]);
        for (index, line) in lines.iter().enumerate() {
            assert_eq!(
                line.chars().count(),
                42,
                "línea {index} debe medir exactamente el ancho del papel: {line}"
            );
            assert_eq!(
                line.trim_end(),
                line,
                "línea {index} no debe tener espacios finales: {line}"
            );
        }
    }

    #[test]
    fn ticket_imprime_cliente_alineado_a_la_derecha() {
        let mut ticket = valid_ticket();
        ticket.cliente = Some("JUAN CARLOS PEREZ".to_string());
        let bytes = valid_ticket_bytes(&ticket, false);

        let expected = ticket_two_columns_wrapped("Cliente", "JUAN CARLOS PEREZ", 42);
        assert_eq!(expected.len(), 1);
        let expected_bytes = encode_cp850(&expected[0]);
        assert!(
            bytes.windows(expected_bytes.len()).any(|window| window == expected_bytes),
            "el ticket debe contener la línea de cliente alineada a la derecha"
        );

        let old_left = encode_cp850("Cliente: JUAN CARLOS PEREZ");
        assert!(
            !bytes.windows(old_left.len()).any(|window| window == old_left),
            "el formato antiguo 'Cliente: nombre' pegado a la izquierda no debe existir"
        );
    }

    #[test]
    fn ot039_split_iva_included_cuadra_al_centavo_en_todos_los_casos() {
        let casos: [(f64, f64, f64, f64); 6] = [
            (10460.00, 16.0, 9017.24, 1442.76),
            (465.00, 16.0, 400.86, 64.14),
            (0.01, 16.0, 0.01, 0.00),
            (0.00, 16.0, 0.00, 0.00),
            (465.00, 0.0, 465.00, 0.00),
            (465.00, 8.0, 430.56, 34.44),
        ];

        for (total, tasa, expected_sub, expected_iva) in casos {
            let (sub, iva) = split_iva_included(total, tasa);
            let total_cents = (round_money(total) * 100.0).round() as i64;
            let sub_cents = (round_money(sub) * 100.0).round() as i64;
            let iva_cents = (round_money(iva) * 100.0).round() as i64;
            let expected_sub_cents = (expected_sub * 100.0).round() as i64;
            let expected_iva_cents = (expected_iva * 100.0).round() as i64;

            assert_eq!(
                sub_cents, expected_sub_cents,
                "subtotal incorrecto para total={total}, tasa={tasa}"
            );
            assert_eq!(
                iva_cents, expected_iva_cents,
                "iva incorrecto para total={total}, tasa={tasa}"
            );
            assert_eq!(
                sub_cents + iva_cents,
                total_cents,
                "S + I debe cuadrar al centavo con T para total={total}, tasa={tasa}"
            );
        }

        assert_eq!(money_text(10460.00), "$10,460.00");
        assert_eq!(money_text(9017.24), "$9,017.24");
        assert_eq!(money_text(0.01), "$0.01");
        assert_eq!(money_text(0.0), "$0.00");
    }

    #[test]
    fn ot039_ticket_termico_orden_pie_con_y_sin_descuento() {
        fn find_line_pos(bytes: &[u8], text: &str) -> Option<usize> {
            let needle = encode_cp850(text);
            bytes.windows(needle.len()).position(|window| window == needle)
        }

        // Caso 1: sin descuento, con subtotal e IVA visibles
        let mut ticket_sin_desc = valid_ticket();
        ticket_sin_desc.total = 465.00;
        ticket_sin_desc.descuento = 0.0;
        ticket_sin_desc.iva_porcentaje = Some(16.0);
        ticket_sin_desc.mostrar_subtotal_iva = Some(true);
        let bytes_sin_desc = valid_ticket_bytes(&ticket_sin_desc, false);

        assert!(
            find_line_pos(&bytes_sin_desc, "Importe").is_none(),
            "sin descuento no debe imprimir Importe"
        );
        assert!(
            find_line_pos(&bytes_sin_desc, "Descuento").is_none(),
            "sin descuento no debe imprimir Descuento"
        );
        let pos_sub = find_line_pos(
            &bytes_sin_desc,
            &ticket_two_columns("Subtotal (sin IVA)", "$400.86", 42),
        );
        let pos_iva = find_line_pos(
            &bytes_sin_desc,
            &ticket_two_columns("IVA 16%", "$64.14", 42),
        );
        let pos_total = find_line_pos(
            &bytes_sin_desc,
            &ticket_two_columns("TOTAL", "$465.00", 42),
        );
        assert!(pos_sub.is_some(), "debe incluir Subtotal (sin IVA) $400.86");
        assert!(pos_iva.is_some(), "debe incluir IVA 16% $64.14");
        assert!(pos_total.is_some(), "debe incluir TOTAL $465.00");
        assert!(
            pos_sub < pos_iva && pos_iva < pos_total,
            "orden esperado: Subtotal (sin IVA) -> IVA 16% -> TOTAL"
        );

        // Caso 2: con descuento, con subtotal e IVA visibles y apartado
        let mut ticket_con_desc = valid_ticket();
        ticket_con_desc.total = 10460.00;
        ticket_con_desc.descuento = 540.00;
        ticket_con_desc.iva_porcentaje = Some(16.0);
        ticket_con_desc.mostrar_subtotal_iva = Some(true);
        ticket_con_desc.anticipo = Some(2000.00);
        ticket_con_desc.saldo_pendiente = Some(8460.00);
        let bytes_con_desc = valid_ticket_bytes(&ticket_con_desc, false);

        let pos_imp = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("Importe", "$11,000.00", 42),
        );
        let pos_desc = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("Descuento", "-$540.00", 42),
        );
        let pos_sub2 = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("Subtotal (sin IVA)", "$9,017.24", 42),
        );
        let pos_iva2 = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("IVA 16%", "$1,442.76", 42),
        );
        let pos_total2 = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("TOTAL", "$10,460.00", 42),
        );
        let pos_anticipo = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("Pago recibido", "$2,000.00", 42),
        );
        let pos_saldo = find_line_pos(
            &bytes_con_desc,
            &ticket_two_columns("Saldo pendiente", "$8,460.00", 42),
        );
        assert!(pos_imp.is_some(), "con descuento debe incluir Importe $11,000.00");
        assert!(pos_desc.is_some(), "con descuento debe incluir Descuento -$540.00");
        assert!(pos_sub2.is_some(), "debe incluir Subtotal (sin IVA) $9,017.24");
        assert!(pos_iva2.is_some(), "debe incluir IVA 16% $1,442.76");
        assert!(pos_total2.is_some(), "debe incluir TOTAL $10,460.00");
        assert!(pos_anticipo.is_some(), "debe incluir Pago recibido $2,000.00");
        assert!(pos_saldo.is_some(), "debe incluir Saldo pendiente $8,460.00");
        assert!(
            pos_imp < pos_desc
                && pos_desc < pos_sub2
                && pos_sub2 < pos_iva2
                && pos_iva2 < pos_total2
                && pos_total2 < pos_anticipo
                && pos_anticipo < pos_saldo,
            "orden esperado: Importe -> Descuento -> Subtotal (sin IVA) -> IVA -> TOTAL -> Pago recibido -> Saldo pendiente"
        );

        // Caso 3: mostrar_subtotal_iva = false con descuento omite Subtotal e IVA pero conserva Importe, Descuento y TOTAL
        let mut ticket_sin_desglose = valid_ticket();
        ticket_sin_desglose.total = 465.00;
        ticket_sin_desglose.descuento = 35.00;
        ticket_sin_desglose.iva_porcentaje = Some(16.0);
        ticket_sin_desglose.mostrar_subtotal_iva = Some(false);
        let bytes_sin_desglose = valid_ticket_bytes(&ticket_sin_desglose, false);

        assert!(find_line_pos(&bytes_sin_desglose, "Subtotal (sin IVA)").is_none());
        assert!(find_line_pos(&bytes_sin_desglose, "IVA 16%").is_none());
        let p_imp = find_line_pos(
            &bytes_sin_desglose,
            &ticket_two_columns("Importe", "$500.00", 42),
        );
        let p_desc = find_line_pos(
            &bytes_sin_desglose,
            &ticket_two_columns("Descuento", "-$35.00", 42),
        );
        let p_tot = find_line_pos(
            &bytes_sin_desglose,
            &ticket_two_columns("TOTAL", "$465.00", 42),
        );
        assert!(p_imp.is_some() && p_desc.is_some() && p_tot.is_some());
        assert!(p_imp < p_desc && p_desc < p_tot);
    }
}
