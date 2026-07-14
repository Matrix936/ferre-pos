use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::errors::AppError;
use crate::money::round_money;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PromocionAplicadaPreview {
    pub(crate) id: String,
    pub(crate) nombre: String,
    pub(crate) tipo_descuento: String,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) valor: f64,
    #[serde(default)]
    pub(crate) permite_perdida: bool,
}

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
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_costo: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) costo_promedio: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_venta: f64,
    pub(crate) sat_clave_prod_serv: String,
    pub(crate) sat_clave_unidad: String,
    pub(crate) sucursal_id: String,
    pub(crate) stock: f64,
    pub(crate) stock_minimo: f64,
    pub(crate) requiere_trazabilidad: bool,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) precio_original: Option<f64>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) precio_descontado: Option<f64>,
    pub(crate) nombre_promo: Option<String>,
    pub(crate) promocion_id: Option<String>,
    #[serde(default)]
    pub(crate) permite_perdida: bool,
    #[serde(default)]
    pub(crate) promo_tipo_descuento: Option<String>,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents_opt", serialize_with = "crate::money::serialize_cents_opt")]
    pub(crate) promo_valor: Option<f64>,
    #[serde(default)]
    pub(crate) promociones_activas: Vec<String>,
    #[serde(default)]
    pub(crate) promociones_aplicadas: Vec<PromocionAplicadaPreview>,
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
    pub(crate) unidad_compra: String,
    pub(crate) unidad_venta: String,
    pub(crate) factor_conversion: f64,
    pub(crate) margen_mercado: String,
    pub(crate) caja_inner: f64,
    pub(crate) caja_master: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_base: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_minimo_venta: f64,
    pub(crate) es_alta_rotacion: bool,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_distribuidor_con_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_mayoreo_con_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_publico_con_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_medio_mayoreo_con_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_distribuidor: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_mayoreo: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_medio_mayoreo: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_distribuidor_sin_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_mayoreo_sin_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
    pub(crate) precio_publico_sin_iva: f64,
    #[serde(default, deserialize_with = "crate::money::deserialize_cents", serialize_with = "crate::money::serialize_cents")]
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

#[derive(Debug, Clone)]
struct ActivePromotion {
    id: String,
    nombre: String,
    tipo_descuento: String,
    valor: f64,
    permite_perdida: bool,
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
        let precio_medio_mayoreo = round_money(product.precio_medio_mayoreo_con_iva);
        if precio_medio_mayoreo > 0.0 && precio_medio_mayoreo < mostrador {
            return (precio_medio_mayoreo, "MEDIO_MAYOREO".to_string());
        }
    }
    (mostrador, "MOSTRADOR".to_string())
}

pub(crate) fn precio_por_tipo_cliente(product: &ProductoConStock, tipo_cliente: &str) -> (f64, String) {
    match tipo_cliente {
        "MEDIO_MAYOREO" if product.precio_medio_mayoreo_con_iva > 0.0 => {
            (round_money(product.precio_medio_mayoreo_con_iva), "MEDIO_MAYOREO".to_string())
        }
        "MAYOREO" if product.precio_mayoreo_con_iva > 0.0 => {
            (round_money(product.precio_mayoreo_con_iva), "MAYOREO".to_string())
        }
        "DISTRIBUIDOR" if product.precio_distribuidor_con_iva > 0.0 => {
            (round_money(product.precio_distribuidor_con_iva), "DISTRIBUIDOR".to_string())
        }
        _ => (round_money(product.precio_venta), "MOSTRADOR".to_string()),
    }
}

fn find_active_promotions(
    conn: &Connection,
    producto_id: &str,
    categoria_id: &str,
    marca_id: &str,
    sucursal_id: &str,
    _precio_venta: f64,
    _costo_unitario: f64,
    _precio_minimo_venta: f64,
) -> Result<Vec<ActivePromotion>, AppError> {
    let mut stmt = conn.prepare(
        "
        SELECT pr.id, pr.nombre, pr.tipo_descuento, pr.valor,
               CASE
                 WHEN pr.permite_perdida = 1 OR ppp.promocion_id IS NOT NULL THEN 1
                 ELSE 0
               END AS permite_perdida
        FROM promociones pr
        INNER JOIN promocion_sucursales ps ON ps.promocion_id = pr.id
        LEFT JOIN promociones_perdida_permitida ppp
          ON ppp.promocion_id = pr.id
         AND ppp.producto_id = ?2
         AND ppp.sucursal_id = ?1
         AND ppp.eliminado = 0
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
        ORDER BY
          CASE
            WHEN pr.producto_id = ?2 THEN 0
            WHEN COALESCE(NULLIF(pr.categoria_id, ''), '') = ?3 THEN 1
            WHEN COALESCE(NULLIF(pr.marca, ''), '') = ?4 THEN 2
            ELSE 3
          END,
          pr.updated_at DESC
        ",
    )?;

    let rows = stmt.query_map(params![sucursal_id, producto_id, categoria_id, marca_id], |row| {
        Ok(ActivePromotion {
            id: row.get(0)?,
            nombre: row.get(1)?,
            tipo_descuento: row.get(2)?,
            valor: row.get(3)?,
            permite_perdida: row.get::<_, i64>(4)? != 0,
        })
    })?;

    let mut promos = Vec::new();
    for item in rows {
        promos.push(item?);
    }
    Ok(promos)
}

fn promociones_acumulables_para_sucursal(
    conn: &Connection,
    sucursal_id: &str,
) -> Result<bool, AppError> {
    let enabled = conn
        .query_row(
            "SELECT COALESCE(promociones_acumulables, 0) FROM configuracion_general WHERE sucursal_id = ?1",
            [sucursal_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or(0);
    Ok(enabled == 1)
}

pub(crate) fn apply_active_promotion(
    conn: &Connection,
    product: &mut ProductoConStock,
) -> Result<(), AppError> {
    let promociones = find_active_promotions(
        conn,
        &product.id,
        &product.categoria_id,
        &product.marca_id,
        &product.sucursal_id,
        product.precio_venta,
        product.costo_promedio,
        product.precio_minimo_venta,
    )?;
    if promociones.is_empty() {
        return Ok(());
    }

    let original = round_money(product.precio_venta);
    let promociones_acumulables =
        promociones_acumulables_para_sucursal(conn, &product.sucursal_id)?;
    let mut valid_promos: Vec<(ActivePromotion, f64)> = Vec::new();

    for promo in promociones {
        let discounted = discounted_price(original, &promo.tipo_descuento, promo.valor);
        if discounted >= original {
            continue;
        }
        if !promo.permite_perdida && discounted + 0.0001 < product.costo_promedio {
            continue;
        }
        if !promo.permite_perdida && product.precio_minimo_venta > 0.0 && discounted + 0.0001 < product.precio_minimo_venta {
            continue;
        }
        valid_promos.push((promo, discounted));
    }

    if valid_promos.is_empty() {
        return Ok(());
    }

    if promociones_acumulables {
        let mut current_price = original;
        let mut applied_promos: Vec<ActivePromotion> = Vec::new();

        for (promo, _) in valid_promos {
            let discounted = discounted_price(current_price, &promo.tipo_descuento, promo.valor);
            if discounted >= current_price {
                continue;
            }
            if !promo.permite_perdida && discounted + 0.0001 < product.costo_promedio {
                continue;
            }
            if !promo.permite_perdida && product.precio_minimo_venta > 0.0 && discounted + 0.0001 < product.precio_minimo_venta {
                continue;
            }
            current_price = discounted;
            applied_promos.push(promo);
        }

        if applied_promos.is_empty() {
            return Ok(());
        }

        product.promociones_activas = applied_promos
            .iter()
            .map(|promo| promo.nombre.clone())
            .collect();
        product.promociones_aplicadas = applied_promos
            .iter()
            .map(|promo| PromocionAplicadaPreview {
                id: promo.id.clone(),
                nombre: promo.nombre.clone(),
                tipo_descuento: promo.tipo_descuento.clone(),
                valor: promo.valor,
                permite_perdida: promo.permite_perdida,
            })
            .collect();
        product.precio_original = Some(original);
        product.precio_descontado = Some(current_price);
        product.nombre_promo = applied_promos.first().map(|promo| promo.nombre.clone());
        product.promocion_id = applied_promos.first().map(|promo| promo.id.clone());
        product.permite_perdida = applied_promos.iter().any(|promo| promo.permite_perdida);
        product.promo_tipo_descuento = applied_promos
            .first()
            .map(|promo| promo.tipo_descuento.clone());
        product.promo_valor = applied_promos.first().map(|promo| promo.valor);
        product.precio_venta = current_price;
        return Ok(());
    }

    let mut best_index = 0usize;
    let mut best_price = valid_promos[0].1;
    for (index, (_, discounted)) in valid_promos.iter().enumerate().skip(1) {
        if *discounted + 0.0001 < best_price {
            best_price = *discounted;
            best_index = index;
        }
    }

    let (promo, discounted) = &valid_promos[best_index];
    if *discounted < original
        && (promo.permite_perdida || (*discounted + 0.0001 >= product.costo_promedio
            && (product.precio_minimo_venta <= 0.0 || *discounted + 0.0001 >= product.precio_minimo_venta)))
    {
        product.promociones_activas = vec![promo.nombre.clone()];
        product.promociones_aplicadas = vec![PromocionAplicadaPreview {
            id: promo.id.clone(),
            nombre: promo.nombre.clone(),
            tipo_descuento: promo.tipo_descuento.clone(),
            valor: promo.valor,
            permite_perdida: promo.permite_perdida,
        }];
        product.precio_original = Some(original);
        product.precio_descontado = Some(*discounted);
        product.nombre_promo = Some(promo.nombre.clone());
        product.promocion_id = Some(promo.id.clone());
        product.permite_perdida = promo.permite_perdida;
        product.promo_tipo_descuento = Some(promo.tipo_descuento.clone());
        product.promo_valor = Some(promo.valor);
        product.precio_venta = *discounted;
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
        unidad_compra: row.get(24)?,
        unidad_venta: row.get(25)?,
        factor_conversion: row.get(26)?,
        margen_mercado: row.get(27)?,
        caja_inner: row.get(28)?,
        caja_master: row.get(29)?,
        precio_base: row.get(30)?,
        precio_minimo_venta: row.get(31)?,
        es_alta_rotacion: row.get::<_, i64>(32)? == 1,
        precio_distribuidor_con_iva: row.get(33)?,
        precio_mayoreo_con_iva: row.get(34)?,
        precio_publico_con_iva: row.get(35)?,
        precio_medio_mayoreo_con_iva: row.get(36)?,
        precio_distribuidor_sin_iva: row.get(37)?,
        precio_mayoreo_sin_iva: row.get(38)?,
        precio_publico_sin_iva: row.get(39)?,
        precio_medio_mayoreo_sin_iva: row.get(40)?,
        familia_codigo: row.get(41)?,
        familia_descripcion: row.get(42)?,
        peso_kg: row.get(43)?,
        volumen_cm3: row.get(44)?,
        marca_id: row.get(45)?,
        categoria_id: row.get(46)?,
        unidad_id: row.get(47)?,
        tiene_caducidad: row.get::<_, i64>(48)? == 1,
        ultima_fecha_ingreso: row.get(49)?,
        fecha_caducidad: row.get(50)?,
        precio_distribuidor: row.get(51)?,
        precio_mayoreo: row.get(52)?,
        precio_medio_mayoreo: row.get(53)?,
        precio_original: None,
        precio_descontado: None,
        nombre_promo: None,
        promocion_id: None,
        permite_perdida: false,
        promo_tipo_descuento: None,
        promo_valor: None,
        promociones_activas: Vec::new(),
        promociones_aplicadas: Vec::new(),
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
