use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};

use crate::errors::AppError;
use crate::validation::round_money;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductoConStock {
    pub(crate) id: String,
    pub(crate) codigo_barras: String,
    pub(crate) codigo_proveedor: String,
    pub(crate) proveedor_id: String,
    pub(crate) clave_producto: String,
    pub(crate) descripcion: String,
    pub(crate) marca: String,
    pub(crate) categoria: String,
    pub(crate) unidad: String,
    #[serde(default)]
    pub(crate) marca_id: String,
    #[serde(default)]
    pub(crate) categoria_id: String,
    #[serde(default)]
    pub(crate) unidad_id: String,
    pub(crate) precio_costo: f64,
    pub(crate) costo_promedio: f64,
    pub(crate) precio_venta: f64,
    pub(crate) sat_clave_prod_serv: String,
    pub(crate) sat_clave_unidad: String,
    pub(crate) sucursal_id: String,
    pub(crate) stock: f64,
    pub(crate) stock_minimo: f64,
    pub(crate) requiere_trazabilidad: bool,
    pub(crate) precio_original: Option<f64>,
    pub(crate) precio_descontado: Option<f64>,
    pub(crate) nombre_promo: Option<String>,
    pub(crate) promocion_id: Option<String>,
    #[serde(default)]
    pub(crate) promo_tipo_descuento: Option<String>,
    #[serde(default)]
    pub(crate) promo_valor: Option<f64>,
    #[serde(default)]
    pub(crate) mayoreo_apartir: f64,
    #[serde(default)]
    pub(crate) a_granel: bool,
    #[serde(default)]
    pub(crate) no_en_catalogo: bool,
    #[serde(default)]
    pub(crate) ventas_negativas: bool,
    #[serde(default)]
    pub(crate) caducidad: Option<String>,
    #[serde(default)]
    pub(crate) descripcion_catalogo: String,
    #[serde(default)]
    pub(crate) precio_contratista: f64,
    #[serde(default)]
    pub(crate) precio_constructor: f64,
    #[serde(default)]
    pub(crate) precio_empresa: f64,
    pub(crate) unidad_compra: String,
    pub(crate) unidad_venta: String,
    pub(crate) factor_conversion: f64,
    pub(crate) margen_mercado: String,
    pub(crate) caja_inner: f64,
    pub(crate) caja_master: f64,
    pub(crate) precio_base: f64,
    pub(crate) precio_minimo_venta: f64,
    pub(crate) es_alta_rotacion: bool,
    pub(crate) precio_distribuidor_con_iva: f64,
    pub(crate) precio_mayoreo_con_iva: f64,
    pub(crate) precio_publico_con_iva: f64,
    pub(crate) precio_medio_mayoreo_con_iva: f64,
    pub(crate) precio_distribuidor_sin_iva: f64,
    pub(crate) precio_mayoreo_sin_iva: f64,
    pub(crate) precio_publico_sin_iva: f64,
    pub(crate) precio_medio_mayoreo_sin_iva: f64,
    pub(crate) familia_codigo: String,
    pub(crate) familia_descripcion: String,
    pub(crate) peso_kg: f64,
    pub(crate) volumen_cm3: f64,
    #[serde(default)]
    pub(crate) tiene_caducidad: bool,
    #[serde(default)]
    pub(crate) ultima_fecha_ingreso: Option<String>,
    #[serde(default)]
    pub(crate) fecha_caducidad: Option<String>,
}

#[derive(Debug)]
struct ActivePromotion {
    id: String,
    nombre: String,
    tipo_descuento: String,
    valor: f64,
}

pub(crate) fn discounted_price(precio: f64, tipo_descuento: &str, valor: f64) -> f64 {
    let result = match tipo_descuento {
        "PORCENTAJE" => precio * (1.0 - (valor / 100.0)),
        "MONTO_FIJO" => precio - valor,
        _ => precio,
    };
    round_money(result.max(0.0))
}

pub(crate) fn precio_base_por_cantidad(product: &ProductoConStock, cantidad: f64, mayoreo_global: f64) -> (f64, String) {
    let mostrador = round_money(product.precio_venta);
    let umbral = if product.mayoreo_apartir > 0.0 { product.mayoreo_apartir } else { mayoreo_global };
    if umbral > 0.0 && cantidad >= umbral {
        let mejor_precio = [
            (product.precio_medio_mayoreo_con_iva, "MEDIO_MAYOREO"),
            (product.precio_mayoreo_con_iva, "MAYOREO"),
            (product.precio_distribuidor_con_iva, "DISTRIBUIDOR"),
        ]
        .into_iter()
        .map(|(precio, tipo)| (round_money(precio), tipo))
        .filter(|(precio, _)| *precio > 0.0 && *precio < mostrador)
        .min_by(|(a, _), (b, _)| a.total_cmp(b));
        if let Some((precio, tipo)) = mejor_precio {
            return (precio, tipo.to_string());
        }
    }
    (mostrador, "MOSTRADOR".to_string())
}

pub(crate) fn precio_por_tipo_cliente(product: &ProductoConStock, tipo_cliente: &str) -> (f64, String) {
    let precio = match tipo_cliente.trim().to_uppercase().as_str() {
        "CONTRATISTA" if product.precio_contratista > 0.0 => {
            (round_money(product.precio_contratista), "CONTRATISTA".to_string())
        }
        "CONSTRUCTOR" if product.precio_constructor > 0.0 => {
            (round_money(product.precio_constructor), "CONSTRUCTOR".to_string())
        }
        "EMPRESA" if product.precio_empresa > 0.0 => {
            (round_money(product.precio_empresa), "EMPRESA".to_string())
        }
        _ => (round_money(product.precio_venta), "MOSTRADOR".to_string()),
    };
    precio
}

fn find_active_promotion(
    conn: &Connection,
    producto_id: &str,
    categoria_id: &str,
    marca_id: &str,
    sucursal_id: &str,
    precio_venta: f64,
    costo_unitario: f64,
) -> Result<Option<ActivePromotion>, AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT pr.id, pr.nombre, pr.tipo_descuento, pr.valor
        FROM promociones pr
        INNER JOIN promocion_sucursales ps ON ps.promocion_id = pr.id
        WHERE ps.sucursal_id = ?1
          AND ps.eliminado = 0
          AND pr.activo = 1
          AND pr.eliminado = 0
          AND datetime('now') >= datetime(pr.fecha_inicio)
          AND datetime('now') <= datetime(pr.fecha_fin)
          AND (
            pr.producto_id = ?2
            OR (
              pr.producto_id IS NULL
              AND COALESCE(NULLIF(pr.categoria_id, ''), '') = ?3
            )
            OR (
              pr.producto_id IS NULL
              AND pr.categoria_id IS NULL
              AND COALESCE(NULLIF(pr.marca, ''), '') = ?4
            )
          )
        ORDER BY pr.updated_at DESC
        ",
    )?;

    let rows = stmt.query_map(params![sucursal_id, producto_id, categoria_id, marca_id], |row| {
        Ok(ActivePromotion {
            id: row.get(0)?,
            nombre: row.get(1)?,
            tipo_descuento: row.get(2)?,
            valor: row.get(3)?,
        })
    })?;

    let mut best: Option<ActivePromotion> = None;
    let mut best_price = f64::MAX;
    for item in rows {
        let promo = item?;
        let price = discounted_price(precio_venta, &promo.tipo_descuento, promo.valor);
        if price + 0.0001 < costo_unitario {
            continue;
        }
        if price < best_price {
            best_price = price;
            best = Some(promo);
        }
    }
    Ok(best)
}

pub(crate) fn apply_active_promotion(
    conn: &Connection,
    product: &mut ProductoConStock,
) -> Result<(), AppError> {
    let Some(promo) = find_active_promotion(
        conn,
        &product.id,
        &product.categoria_id,
        &product.marca_id,
        &product.sucursal_id,
        product.precio_venta,
        product.costo_promedio,
    )?
    else {
        return Ok(());
    };

    let original = round_money(product.precio_venta);
    let discounted = discounted_price(original, &promo.tipo_descuento, promo.valor);
    if discounted < original
        && discounted + 0.0001 >= product.costo_promedio
        && (product.precio_minimo_venta <= 0.0 || discounted + 0.0001 >= product.precio_minimo_venta)
    {
        product.precio_original = Some(original);
        product.precio_descontado = Some(discounted);
        product.nombre_promo = Some(promo.nombre);
        product.promocion_id = Some(promo.id);
        product.promo_tipo_descuento = Some(promo.tipo_descuento);
        product.promo_valor = Some(promo.valor);
        product.precio_venta = discounted;
    }
    Ok(())
}

pub(crate) fn map_producto_con_stock(row: &Row<'_>) -> rusqlite::Result<ProductoConStock> {
    Ok(ProductoConStock {
        id: row.get(0)?,
        codigo_barras: row.get(1)?,
        codigo_proveedor: row.get(2)?,
        proveedor_id: row.get(3)?,
        clave_producto: row.get(4)?,
        descripcion: row.get(5)?,
        marca: row.get(6)?,
        categoria: row.get(7)?,
        unidad: row.get(8)?,
        precio_costo: row.get(9)?,
        costo_promedio: row.get(10)?,
        precio_venta: row.get(11)?,
        sat_clave_prod_serv: row.get(12)?,
        sat_clave_unidad: row.get(13)?,
        sucursal_id: row.get(14)?,
        stock: row.get(15)?,
        stock_minimo: row.get(16)?,
        mayoreo_apartir: row.get(17)?,
        a_granel: row.get::<_, i64>(18)? == 1,
        no_en_catalogo: row.get::<_, i64>(19)? == 1,
        ventas_negativas: row.get::<_, i64>(20)? == 1,
        requiere_trazabilidad: row.get::<_, i64>(21)? == 1,
        caducidad: row.get(22)?,
        descripcion_catalogo: row.get(23)?,
        precio_contratista: row.get(24)?,
        precio_constructor: row.get(25)?,
        precio_empresa: row.get(26)?,
        unidad_compra: row.get(27)?,
        unidad_venta: row.get(28)?,
        factor_conversion: row.get(29)?,
        margen_mercado: row.get(30)?,
        caja_inner: row.get(31)?,
        caja_master: row.get(32)?,
        precio_base: row.get(33)?,
        precio_minimo_venta: row.get(34)?,
        es_alta_rotacion: row.get::<_, i64>(35)? == 1,
        precio_distribuidor_con_iva: row.get(36)?,
        precio_mayoreo_con_iva: row.get(37)?,
        precio_publico_con_iva: row.get(38)?,
        precio_medio_mayoreo_con_iva: row.get(39)?,
        precio_distribuidor_sin_iva: row.get(40)?,
        precio_mayoreo_sin_iva: row.get(41)?,
        precio_publico_sin_iva: row.get(42)?,
        precio_medio_mayoreo_sin_iva: row.get(43)?,
        familia_codigo: row.get(44)?,
        familia_descripcion: row.get(45)?,
        peso_kg: row.get(46)?,
        volumen_cm3: row.get(47)?,
        marca_id: row.get(48)?,
        categoria_id: row.get(49)?,
        unidad_id: row.get(50)?,
        tiene_caducidad: row.get::<_, i64>(51)? == 1,
        ultima_fecha_ingreso: row.get(52)?,
        fecha_caducidad: row.get(53)?,
        precio_original: None,
        precio_descontado: None,
        nombre_promo: None,
        promocion_id: None,
        promo_tipo_descuento: None,
        promo_valor: None,
    })
}

#[cfg(test)]
mod tests {
    use super::discounted_price;

    #[test]
    fn percentage_discount_is_rounded_to_cents() {
        assert_eq!(discounted_price(199.99, "PORCENTAJE", 15.0), 169.99);
    }

    #[test]
    fn fixed_discount_never_returns_negative_price() {
        assert_eq!(discounted_price(10.0, "MONTO_FIJO", 15.0), 0.0);
    }

    #[test]
    fn unknown_discount_type_preserves_price() {
        assert_eq!(discounted_price(25.5, "OTRO", 10.0), 25.5);
    }
}
