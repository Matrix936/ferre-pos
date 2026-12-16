-- Esquema (sin datos) de la copia de producción de Matriz del 2026-10-11.
-- Extraído por la Arquitecta el 2026-12-16 desde sqlite_master, en solo lectura. No contiene filas.
-- Uso: fixture de la prueba de actualización de OT-049.

CREATE TABLE apartados (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NULL,
            cliente_nombre_rapido TEXT NOT NULL DEFAULT '',
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            fecha_vencimiento TEXT NULL,
            total REAL NOT NULL DEFAULT 0,
            anticipo_total REAL NOT NULL DEFAULT 0,
            saldo_pendiente REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ABIERTO' CHECK(estado IN ('ABIERTO', 'LIQUIDADO', 'CANCELADO')),
            motivo_cancelacion TEXT NULL,
            fecha_cancelacion TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)), folio TEXT NOT NULL DEFAULT '', nombre_referencia TEXT NOT NULL DEFAULT '', telefono_referencia TEXT NOT NULL DEFAULT '', observaciones TEXT NOT NULL DEFAULT '', tipo_precio TEXT NOT NULL DEFAULT 'MOSTRADOR',
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE apartados_pagos (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            monto REAL NOT NULL DEFAULT 0,
            metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO', 'TARJETA', 'TRANSFERENCIA')),
            caja_movimiento_id TEXT NULL,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (apartado_id) REFERENCES apartados(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (caja_movimiento_id) REFERENCES caja_movimientos(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

CREATE TABLE bitacora_auditoria (
            id TEXT PRIMARY KEY,
            entidad_tipo TEXT NOT NULL,
            entidad_id TEXT NOT NULL,
            accion TEXT NOT NULL,
            descripcion TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            metadata_json TEXT NOT NULL DEFAULT '{}',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE caja_movimientos (
            id TEXT PRIMARY KEY,
            sesion_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('INGRESO', 'EGRESO')),
            monto REAL NOT NULL DEFAULT 0,
            motivo TEXT NOT NULL DEFAULT '',
            afecta_efectivo INTEGER NOT NULL DEFAULT 1 CHECK(afecta_efectivo IN (0, 1)), sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL, origen TEXT NOT NULL DEFAULT 'MANUAL',
            FOREIGN KEY (sesion_id) REFERENCES cajas_sesiones(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE cajas_sesiones (
            id TEXT PRIMARY KEY,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha_apertura TEXT NOT NULL,
            monto_inicial REAL NOT NULL DEFAULT 0,
            fecha_cierre TEXT NULL,
            monto_final_real REAL NULL,
            monto_esperado REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL CHECK(estado IN ('ABIERTA', 'CERRADA')), sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE catalogo_dun (
            codigo TEXT NOT NULL PRIMARY KEY,
            dun14_inner TEXT NOT NULL DEFAULT '',
            dun14_master TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0
        );

CREATE TABLE categorias (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE clientes (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            nombres TEXT NOT NULL DEFAULT '',
            apellido_paterno TEXT NOT NULL DEFAULT '',
            apellido_materno TEXT NOT NULL DEFAULT '',
            telefono TEXT NOT NULL DEFAULT '',
            direccion TEXT NOT NULL DEFAULT '',
            limite_credito REAL NOT NULL DEFAULT 0,
            saldo_deudor REAL NOT NULL DEFAULT 0,
            tipo_cliente TEXT NOT NULL DEFAULT 'CONSUMIDOR' CHECK(tipo_cliente IN ('CONSUMIDOR', 'MEDIO_MAYOREO', 'MAYOREO', 'DISTRIBUIDOR')),
            dias_credito INTEGER NOT NULL DEFAULT 0
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE clientes_datos_fiscales (
            cliente_id TEXT PRIMARY KEY,
            rfc TEXT NOT NULL UNIQUE,
            razon_social TEXT NOT NULL,
            regimen_fiscal TEXT NOT NULL,
            codigo_postal TEXT NOT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE codigos_verificacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            tipo TEXT NOT NULL DEFAULT 'VERIFICACION',
            expira_en TEXT NOT NULL,
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE compras (
            id TEXT PRIMARY KEY,
            proveedor_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            subtotal_sin_iva REAL NOT NULL DEFAULT 0,
            iva_total REAL NOT NULL DEFAULT 0,
            total_con_iva REAL NOT NULL DEFAULT 0,
            iva_porcentaje REAL NOT NULL DEFAULT 16,
            total REAL NOT NULL DEFAULT 0,
            condicion_pago TEXT NOT NULL DEFAULT 'CONTADO',
            fecha_vencimiento TEXT NULL,
            estado_pago TEXT NOT NULL DEFAULT 'PENDIENTE',
            proyecto_id TEXT NULL, eliminado INTEGER NOT NULL DEFAULT 0, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE configuracion_general (
            sucursal_id TEXT PRIMARY KEY REFERENCES sucursales(id),
            mayoreo_global INTEGER NOT NULL DEFAULT 0,
            stock_minimo_default REAL NOT NULL DEFAULT 5,
            iva_porcentaje REAL NOT NULL DEFAULT 16,
            articulo_diverso_tope_linea REAL NOT NULL DEFAULT 0,
            articulo_diverso_tope_venta REAL NOT NULL DEFAULT 0,
            promociones_acumulables INTEGER NOT NULL DEFAULT 0 CHECK(promociones_acumulables IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        , permitir_precio_manual_todos INTEGER NOT NULL DEFAULT 1 CHECK(permitir_precio_manual_todos IN (0, 1)), smtp_host TEXT NOT NULL DEFAULT '', smtp_port TEXT NOT NULL DEFAULT '587', smtp_usuario TEXT NOT NULL DEFAULT '', smtp_password TEXT NOT NULL DEFAULT '', email_origen TEXT NOT NULL DEFAULT '', email_nombre_remitente TEXT NOT NULL DEFAULT '', permitir_cancelacion_usuario INTEGER NOT NULL DEFAULT 0 CHECK(permitir_cancelacion_usuario IN (0, 1)), monto_max_cancelacion_usuario REAL NOT NULL DEFAULT 0, permitir_devolucion_usuario INTEGER NOT NULL DEFAULT 0 CHECK(permitir_devolucion_usuario IN (0, 1)), monto_max_devolucion_usuario REAL NOT NULL DEFAULT 0, permitir_venta_bajo_costo_general INTEGER NOT NULL DEFAULT 0 CHECK(permitir_venta_bajo_costo_general IN (0, 1)));

CREATE TABLE cotizacion_detalles (
            id TEXT PRIMARY KEY,
            cotizacion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_unitario REAL NOT NULL DEFAULT 0,
            tipo_precio TEXT NOT NULL DEFAULT 'MOSTRADOR',
            sucursal_id TEXT NOT NULL DEFAULT '',
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')), producto_codigo TEXT NOT NULL DEFAULT '', producto_descripcion TEXT NOT NULL DEFAULT '', producto_marca TEXT NOT NULL DEFAULT '', producto_unidad TEXT NOT NULL DEFAULT '', precio_original REAL NOT NULL DEFAULT 0, descuento_unitario REAL NOT NULL DEFAULT 0, descuento_total REAL NOT NULL DEFAULT 0, promocion_id TEXT NOT NULL DEFAULT '', promocion_nombre TEXT NOT NULL DEFAULT '', promocion_tipo_descuento TEXT NOT NULL DEFAULT '', promocion_valor TEXT NOT NULL DEFAULT '0',
            FOREIGN KEY (cotizacion_id) REFERENCES cotizaciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE cotizaciones (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            vigencia_dias INTEGER NOT NULL DEFAULT 15,
            fecha_vencimiento TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'BORRADOR' CHECK(estado IN ('BORRADOR', 'ENVIADA', 'ACEPTADA', 'VENCIDA', 'CANCELADA')),
            observaciones TEXT NOT NULL DEFAULT '',
            venta_id TEXT NULL,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')), folio TEXT NOT NULL DEFAULT '', subtotal REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0, origen TEXT NOT NULL DEFAULT 'MODULO', motivo_cancelacion TEXT NOT NULL DEFAULT '', nombre_referencia TEXT NOT NULL DEFAULT '', telefono_referencia TEXT NOT NULL DEFAULT '', fecha_aceptacion TEXT NULL, fecha_cancelacion TEXT NULL, usuario_cancelo TEXT NULL,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

CREATE TABLE creditos_abonos (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            monto REAL NOT NULL DEFAULT 0,
            fecha TEXT NOT NULL,
            usuario_id TEXT NOT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_apartados (
            id TEXT PRIMARY KEY,
            apartado_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)), producto_descripcion TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (apartado_id) REFERENCES apartados(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_compras (
            id TEXT PRIMARY KEY,
            compra_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_costo_pactado REAL NOT NULL DEFAULT 0,
            costo_promedio_resultante REAL NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (compra_id) REFERENCES compras(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_devoluciones (
            id TEXT PRIMARY KEY,
            devolucion_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            reintegrar_stock INTEGER NOT NULL DEFAULT 1 CHECK(reintegrar_stock IN (0, 1)),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)), motivo TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (devolucion_id) REFERENCES devoluciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (detalle_venta_id) REFERENCES detalle_ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_ordenes_compra_sugeridas (
            id TEXT PRIMARY KEY,
            orden_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cantidad_sugerida REAL NOT NULL DEFAULT 0,
            cantidad_confirmada REAL NOT NULL DEFAULT 0,
            precio_costo_sugerido REAL NOT NULL DEFAULT 0,
            costo_promedio_sugerido REAL NOT NULL DEFAULT 0,
            ventas_30_dias REAL NOT NULL DEFAULT 0,
            origen TEXT NOT NULL DEFAULT 'SISTEMA',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (orden_id) REFERENCES ordenes_compra_sugeridas(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_traspasos (
            id TEXT PRIMARY KEY,
            traspaso_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (traspaso_id) REFERENCES traspasos(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE detalle_ventas (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            precio_venta_pactado REAL NOT NULL DEFAULT 0,
            costo_unitario_pactado REAL NOT NULL DEFAULT 0,
            tipo_precio_vendido TEXT NOT NULL DEFAULT 'MOSTRADOR',
            precio_original REAL NOT NULL DEFAULT 0,
            descuento_aplicado REAL NOT NULL DEFAULT 0,
            producto_descripcion TEXT NOT NULL DEFAULT '', unidad_venta TEXT NOT NULL DEFAULT '', sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE devoluciones (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_solicito_id TEXT NOT NULL,
            usuario_autorizo_id TEXT NOT NULL,
            motivo TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total_devuelto REAL NOT NULL DEFAULT 0,
            metodo_pago_original TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'REGISTRADA' CHECK(estado IN ('REGISTRADA', 'ANULADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_solicito_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE empresa_config_fiscal (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            rfc TEXT NOT NULL DEFAULT '',
            razon_social TEXT NOT NULL DEFAULT '',
            regimen_fiscal TEXT NOT NULL DEFAULT '',
            registro_patronal TEXT NULL,
            actualizado_at TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE facturas_emitidas (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL UNIQUE,
            uuid TEXT NULL,
            rfc_receptor TEXT NOT NULL,
            monto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'TIMBRADA', 'CANCELADA')),
            fecha_emision TEXT NOT NULL,
            pdf_path TEXT NULL,
            xml_path TEXT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE garantias (
            id TEXT PRIMARY KEY,
            venta_id TEXT NOT NULL,
            detalle_venta_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            cliente_id TEXT NULL,
            usuario_registro_id TEXT NOT NULL,
            usuario_resolvio_id TEXT NULL,
            fecha_registro TEXT NOT NULL,
            fecha_resolucion TEXT NULL,
            motivo TEXT NOT NULL,
            diagnostico TEXT NULL,
            solucion TEXT NULL,
            estado TEXT NOT NULL DEFAULT 'ABIERTA' CHECK(estado IN ('ABIERTA', 'RESUELTA', 'RECHAZADA')),
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (venta_id) REFERENCES ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (detalle_venta_id) REFERENCES detalle_ventas(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_registro_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_resolvio_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE inventario_sucursal (
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            stock REAL NOT NULL DEFAULT 0,
            stock_minimo REAL NOT NULL DEFAULT 5,
            costo_promedio REAL NOT NULL DEFAULT 0,
            precio_venta REAL NOT NULL DEFAULT 0,
            precio_contratista REAL NOT NULL DEFAULT 0,
            precio_constructor REAL NOT NULL DEFAULT 0,
            precio_empresa REAL NOT NULL DEFAULT 0, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0, tiene_caducidad INTEGER NOT NULL DEFAULT 0, ultima_fecha_ingreso TEXT NULL, fecha_caducidad TEXT NULL, precio_distribuidor REAL NOT NULL DEFAULT 0, precio_mayoreo REAL NOT NULL DEFAULT 0, precio_medio_mayoreo REAL NOT NULL DEFAULT 0,
            PRIMARY KEY (producto_id, sucursal_id),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE marcas (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE mermas_ajustes (
            id TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 0,
            tipo_movimiento TEXT NOT NULL CHECK(tipo_movimiento IN ('MERMA', 'AJUSTE', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
            motivo TEXT NOT NULL,
            fecha TEXT NOT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE movimientos_inventario (
            uuid TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('COMPRA', 'VENTA', 'CANCELACION_VENTA', 'TRASPASO_SALIDA', 'TRASPASO_ENTRADA', 'TRASPASO_RECHAZO', 'MERMA', 'AJUSTE_ENTRADA', 'AJUSTE_SALIDA')),
            referencia_tipo TEXT NOT NULL,
            referencia_id TEXT NOT NULL,
            cantidad REAL NOT NULL,
            costo_unitario REAL NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE notificaciones (
            id TEXT PRIMARY KEY,
            categoria TEXT NOT NULL,
            severidad TEXT NOT NULL CHECK(severidad IN ('INFO', 'WARNING', 'CRITICAL')),
            titulo TEXT NOT NULL,
            mensaje TEXT NOT NULL,
            entidad_tipo TEXT NULL,
            entidad_id TEXT NULL,
            event_key TEXT NOT NULL UNIQUE,
            leida INTEGER NOT NULL DEFAULT 0 CHECK(leida IN (0, 1)),
            creada_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE ordenes_compra_sugeridas (
            id TEXT PRIMARY KEY,
            sucursal_id TEXT NOT NULL,
            proveedor_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'CONFIRMADA' CHECK(estado IN ('SUGERIDA', 'CONFIRMADA', 'RECIBIDA', 'CANCELADA')),
            observaciones TEXT NOT NULL DEFAULT '',
            total_estimado REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE pagos_compras (
            id TEXT PRIMARY KEY,
            compra_id TEXT NOT NULL,
            monto REAL NOT NULL,
            fecha TEXT NOT NULL,
            metodo_pago TEXT NOT NULL DEFAULT 'EFECTIVO',
            afecta_caja INTEGER NOT NULL DEFAULT 1,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (compra_id) REFERENCES compras(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE perifericos_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            impresora_tickets TEXT NOT NULL DEFAULT '',
            impresora_etiquetas TEXT NOT NULL DEFAULT '',
            etiqueta_modo TEXT NOT NULL DEFAULT 'TEXTO',
            etiqueta_ancho_mm INTEGER NOT NULL DEFAULT 50,
            etiqueta_alto_mm INTEGER NOT NULL DEFAULT 30,
            etiqueta_gap_mm INTEGER NOT NULL DEFAULT 2,
            ticket_paper_width INTEGER NOT NULL DEFAULT 42,
            ticket_density INTEGER NOT NULL DEFAULT 2,
            ticket_logo_width_dots INTEGER NOT NULL DEFAULT 384,
            mostrar_subtotal_iva INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE presupuestos_obra (
            id TEXT PRIMARY KEY,
            proyecto_id TEXT NOT NULL,
            concepto TEXT NOT NULL,
            categoria TEXT NOT NULL DEFAULT 'MATERIALES' CHECK(categoria IN ('MATERIALES', 'MANO_OBRA', 'EQUIPO', 'OTROS')),
            monto_presupuestado REAL NOT NULL DEFAULT 0,
            monto_real REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE producto_trazabilidad (
            id TEXT PRIMARY KEY,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK(tipo IN ('SERIAL', 'LOTE')),
            identificador TEXT NOT NULL,
            cantidad REAL NOT NULL DEFAULT 1,
            estado TEXT NOT NULL DEFAULT 'DISPONIBLE' CHECK(estado IN ('DISPONIBLE', 'VENDIDO', 'DEVUELTO', 'GARANTIA', 'BAJA')),
            referencia_tipo TEXT NULL,
            referencia_id TEXT NULL,
            usuario_id TEXT NULL,
            fecha TEXT NOT NULL DEFAULT (datetime('now')),
            observaciones TEXT NOT NULL DEFAULT '',
            sync_uuid TEXT NOT NULL UNIQUE,
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

CREATE TABLE productos (
            id TEXT PRIMARY KEY,
            codigo_barras TEXT UNIQUE,
            codigo_proveedor TEXT NOT NULL DEFAULT '',
            proveedor_id TEXT NOT NULL,
            clave_producto TEXT NOT NULL DEFAULT '',
            descripcion TEXT NOT NULL,
            precio_costo REAL NOT NULL DEFAULT 0,
            costo_promedio REAL NOT NULL DEFAULT 0,
            precio_venta REAL NOT NULL DEFAULT 0,
            sat_clave_prod_serv TEXT NOT NULL DEFAULT '',
            sat_clave_unidad TEXT NOT NULL DEFAULT '',
            mayoreo_apartir REAL NOT NULL DEFAULT 0,
            a_granel INTEGER NOT NULL DEFAULT 0 CHECK(a_granel IN (0, 1)),
            no_en_catalogo INTEGER NOT NULL DEFAULT 0 CHECK(no_en_catalogo IN (0, 1)),
            ventas_negativas INTEGER NOT NULL DEFAULT 0 CHECK(ventas_negativas IN (0, 1)),
            requiere_trazabilidad INTEGER NOT NULL DEFAULT 0 CHECK(requiere_trazabilidad IN (0, 1)),
            caducidad TEXT NULL,
            descripcion_catalogo TEXT NOT NULL DEFAULT '',
            precio_contratista REAL NOT NULL DEFAULT 0,
            precio_constructor REAL NOT NULL DEFAULT 0,
            precio_empresa REAL NOT NULL DEFAULT 0, unidad_compra TEXT NOT NULL DEFAULT '', unidad_venta TEXT NOT NULL DEFAULT '', factor_conversion REAL NOT NULL DEFAULT 1.0, margen_mercado TEXT NOT NULL DEFAULT '', caja_inner REAL NOT NULL DEFAULT 0, caja_master REAL NOT NULL DEFAULT 0, precio_base REAL NOT NULL DEFAULT 0, precio_minimo_venta REAL NOT NULL DEFAULT 0, es_alta_rotacion INTEGER NOT NULL DEFAULT 0, precio_distribuidor_con_iva REAL NOT NULL DEFAULT 0, precio_mayoreo_con_iva REAL NOT NULL DEFAULT 0, precio_publico_con_iva REAL NOT NULL DEFAULT 0, precio_medio_mayoreo_con_iva REAL NOT NULL DEFAULT 0, precio_distribuidor_sin_iva REAL NOT NULL DEFAULT 0, precio_mayoreo_sin_iva REAL NOT NULL DEFAULT 0, precio_publico_sin_iva REAL NOT NULL DEFAULT 0, precio_medio_mayoreo_sin_iva REAL NOT NULL DEFAULT 0, familia_codigo TEXT NOT NULL DEFAULT '', familia_descripcion TEXT NOT NULL DEFAULT '', peso_kg REAL NOT NULL DEFAULT 0, volumen_cm3 REAL NOT NULL DEFAULT 0, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0, marca_id TEXT REFERENCES marcas(id), categoria_id TEXT REFERENCES categorias(id), unidad_id TEXT REFERENCES unidades(id), factor_conversion_reseteado INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (proveedor_id) REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE promocion_sucursales (
            promocion_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (promocion_id, sucursal_id),
            FOREIGN KEY (promocion_id) REFERENCES promociones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE promociones (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            tipo_descuento TEXT NOT NULL CHECK(tipo_descuento IN ('PORCENTAJE', 'MONTO_FIJO')),
            valor REAL NOT NULL CHECK(valor > 0),
            fecha_inicio TEXT NOT NULL,
            fecha_fin TEXT NOT NULL CHECK(fecha_fin >= fecha_inicio),
            activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1)),
            producto_id TEXT NULL,
            categoria_id TEXT NULL,
            marca TEXT NULL,
            permite_perdida INTEGER NOT NULL DEFAULT 0 CHECK(permite_perdida IN (0, 1)),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')), sincronizado INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE promociones_perdida_permitida (
            promocion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (promocion_id, producto_id, sucursal_id),
            FOREIGN KEY (promocion_id) REFERENCES promociones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE proveedores (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            contacto_nombre TEXT NOT NULL DEFAULT '',
            telefono TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '',
            direccion TEXT NOT NULL DEFAULT ''
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE proyectos (
            id TEXT PRIMARY KEY,
            cliente_id TEXT NOT NULL,
            nombre TEXT NOT NULL,
            descripcion TEXT NOT NULL DEFAULT '',
            ubicacion TEXT NOT NULL DEFAULT '',
            fecha_inicio TEXT NULL,
            fecha_fin_estimada TEXT NULL,
            presupuesto_total REAL NOT NULL DEFAULT 0,
            estado TEXT NOT NULL DEFAULT 'ACTIVO' CHECK(estado IN ('ACTIVO', 'COMPLETADO', 'CANCELADO')),
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE requisicion_detalles (
            id TEXT PRIMARY KEY,
            requisicion_id TEXT NOT NULL,
            producto_id TEXT NOT NULL,
            cantidad_solicitada REAL NOT NULL DEFAULT 0,
            cantidad_despachada REAL NOT NULL DEFAULT 0,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (requisicion_id) REFERENCES requisiciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (producto_id) REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE requisiciones (
            id TEXT PRIMARY KEY,
            sucursal_id TEXT NOT NULL,
            sucursal_bodega_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE', 'APROBADA', 'DESPACHADA', 'RECIBIDA', 'CANCELADA', 'DEVUELTA')),
            observaciones TEXT NOT NULL DEFAULT '',
            traspaso_id TEXT NULL,
            sync_uuid TEXT NOT NULL DEFAULT '',
            sincronizado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_bodega_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (traspaso_id) REFERENCES traspasos(id) ON UPDATE CASCADE ON DELETE SET NULL
        );

CREATE TABLE schema_migrations (
            migration TEXT PRIMARY KEY,
            applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE sucursales (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL,
            direccion TEXT NOT NULL,
            telefono TEXT NOT NULL DEFAULT '',
            codigo_postal TEXT NOT NULL DEFAULT ''
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE supabase_config (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            url TEXT NOT NULL DEFAULT '',
            anon_key TEXT NOT NULL DEFAULT '',
            is_connected INTEGER NOT NULL DEFAULT 0 CHECK(is_connected IN (0, 1))
        );

CREATE TABLE sync_full_pull_state (
            tabla TEXT PRIMARY KEY,
            ultimo_full_pull_epoch INTEGER NOT NULL DEFAULT 0
        );

CREATE TABLE sync_pull_cursor (
            tabla TEXT PRIMARY KEY,
            last_updated_at TEXT NOT NULL DEFAULT '1970-01-01',
            last_uuid TEXT NOT NULL DEFAULT '0'
        );

CREATE TABLE sync_runtime_status (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            ultimo_intento_at TEXT NULL,
            ultimo_exito_at TEXT NULL,
            ultimo_error_at TEXT NULL,
            ultimo_error TEXT NULL
        );

CREATE TABLE sync_watermark_seen (
            tabla TEXT PRIMARY KEY,
            last_remote_max_updated_at TEXT NOT NULL DEFAULT '',
            last_remote_count INTEGER NOT NULL DEFAULT -1,
            checked_at_epoch INTEGER NOT NULL DEFAULT 0
        );

CREATE TABLE tickets_espera (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            referencia TEXT NOT NULL,
            productos_json TEXT NOT NULL,
            total REAL NOT NULL DEFAULT 0,
            creado_en TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE tokens_recuperacion (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            token TEXT NOT NULL UNIQUE,
            expira_en TEXT NOT NULL DEFAULT (datetime('now', '+15 minutes')),
            usado INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE traspasos (
            id TEXT PRIMARY KEY,
            sucursal_origen_id TEXT NOT NULL,
            sucursal_destino_id TEXT NOT NULL,
            usuario_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            estado TEXT NOT NULL DEFAULT 'EN_TRANSITO' CHECK(estado IN ('EN_TRANSITO', 'RECIBIDO', 'RECHAZADO', 'CANCELADO')),
            usuario_recibio_id TEXT NULL,
            fecha_recepcion TEXT NULL,
            observaciones_recepcion TEXT NULL, requisicion_id TEXT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (sucursal_origen_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_destino_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_recibio_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE unidades (
            id TEXT PRIMARY KEY,
            nombre TEXT NOT NULL UNIQUE,
            clave_sat TEXT NOT NULL DEFAULT ''
        , sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), eliminado INTEGER NOT NULL DEFAULT 0);

CREATE TABLE usuarios (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            nombre TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('SUPERADMIN', 'ADMIN', 'USUARIO')),
            sucursal_id TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0, 1)),
            email_verificado INTEGER NOT NULL DEFAULT 0 CHECK(email_verificado IN (0, 1)),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)), sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE TABLE usuarios_sucursales_autorizadas (
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            autorizado_por TEXT NOT NULL,
            creado_en TEXT NOT NULL DEFAULT (datetime('now')),
            eliminado INTEGER NOT NULL DEFAULT 0 CHECK(eliminado IN (0, 1)),
            sincronizado INTEGER NOT NULL DEFAULT 0 CHECK(sincronizado IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (usuario_id, sucursal_id),
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE CASCADE,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE CASCADE
        );

CREATE TABLE ventas (
            id TEXT PRIMARY KEY,
            usuario_id TEXT NOT NULL,
            sucursal_id TEXT NOT NULL,
            fecha TEXT NOT NULL,
            total REAL NOT NULL DEFAULT 0,
            metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'CREDITO', 'APARTADO')),
            efectivo_recibido REAL NULL,
            cambio_entregado REAL NULL,
            cliente_id TEXT NULL,
            cliente_rapido_nombre TEXT NULL,
            cliente_rapido_telefono TEXT NULL,
            cliente_rapido_domicilio TEXT NULL,
            requiere_factura INTEGER NOT NULL DEFAULT 0 CHECK(requiere_factura IN (0, 1)),
            usuario_autorizo_diverso_id TEXT NULL,
            motivo_autorizacion_diverso TEXT NULL,
            usuario_autorizo_cancelacion_id TEXT NULL,
            motivo_cancelacion TEXT NULL,
            fecha_cancelacion TEXT NULL,
            estado TEXT NOT NULL DEFAULT 'COMPLETADA' CHECK(estado IN ('COMPLETADA', 'CANCELADA')),
            tipo_origen TEXT NOT NULL DEFAULT 'VENTA',
            fecha_vencimiento TEXT NULL,
            proyecto_id TEXT NULL, cotizacion_id TEXT NULL, sincronizado INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), sync_uuid TEXT NULL,
            FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (sucursal_id) REFERENCES sucursales(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_diverso_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            FOREIGN KEY (usuario_autorizo_cancelacion_id) REFERENCES usuarios(id) ON UPDATE CASCADE ON DELETE RESTRICT
        );

CREATE INDEX idx_abonos_cliente_fecha ON creditos_abonos(cliente_id, fecha);

CREATE INDEX idx_apartados_eliminado ON apartados(eliminado);

CREATE INDEX idx_apartados_pagos_apartado ON apartados_pagos(apartado_id, fecha);

CREATE INDEX idx_apartados_pagos_eliminado ON apartados_pagos(eliminado);

CREATE INDEX idx_apartados_pagos_sync_pending ON apartados_pagos(sincronizado, updated_at);

CREATE INDEX idx_apartados_sucursal_estado ON apartados(sucursal_id, estado, fecha);

CREATE INDEX idx_apartados_sync_pending ON apartados(sincronizado, updated_at);

CREATE INDEX idx_bitacora_auditoria_eliminado ON bitacora_auditoria(eliminado);

CREATE INDEX idx_bitacora_auditoria_sync_pending ON bitacora_auditoria(sincronizado, updated_at);

CREATE INDEX idx_bitacora_entidad ON bitacora_auditoria(entidad_tipo, entidad_id);

CREATE INDEX idx_bitacora_sucursal_fecha ON bitacora_auditoria(sucursal_id, fecha);

CREATE INDEX idx_caja_movimientos_sesion ON caja_movimientos(sesion_id);

CREATE INDEX idx_caja_movimientos_sesion_tipo_updated_at ON caja_movimientos(sesion_id, tipo, updated_at);

CREATE INDEX idx_caja_movimientos_sync_pending ON caja_movimientos(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_caja_movimientos_sync_uuid ON caja_movimientos(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE UNIQUE INDEX idx_cajas_sesiones_abierta_unica
        ON cajas_sesiones(usuario_id, sucursal_id)
        WHERE estado = 'ABIERTA';

CREATE INDEX idx_cajas_sesiones_sync_pending ON cajas_sesiones(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_cajas_sesiones_sync_uuid ON cajas_sesiones(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_cajas_sesiones_usuario_estado ON cajas_sesiones(usuario_id, sucursal_id, estado);

CREATE INDEX idx_catalogo_dun_eliminado ON catalogo_dun(eliminado);

CREATE INDEX idx_catalogo_dun_sync_pending ON catalogo_dun(sincronizado, updated_at);

CREATE INDEX idx_categorias_eliminado ON categorias(eliminado);

CREATE INDEX idx_categorias_nombre ON categorias(nombre);

CREATE INDEX idx_categorias_sync_pending ON categorias(sincronizado, updated_at);

CREATE INDEX idx_clientes_datos_fiscales_rfc ON clientes_datos_fiscales(rfc);

CREATE INDEX idx_clientes_datos_fiscales_sync_pending ON clientes_datos_fiscales(sincronizado, updated_at);

CREATE INDEX idx_clientes_eliminado ON clientes(eliminado);

CREATE INDEX idx_clientes_nombre ON clientes(nombre);

CREATE INDEX idx_clientes_sync_pending ON clientes(sincronizado, updated_at);

CREATE INDEX idx_compras_fecha ON compras(fecha);

CREATE INDEX idx_compras_proyecto_id ON compras(proyecto_id);

CREATE INDEX idx_compras_sucursal_fecha ON compras(sucursal_id, fecha);

CREATE INDEX idx_compras_sync_pending ON compras(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_compras_sync_uuid ON compras(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_configuracion_general_sync_pending ON configuracion_general(sincronizado, updated_at);

CREATE INDEX idx_cotizacion_detalles_cot ON cotizacion_detalles(cotizacion_id);

CREATE INDEX idx_cotizacion_detalles_sync_pending ON cotizacion_detalles(sincronizado, updated_at);

CREATE INDEX idx_cotizaciones_cliente_id ON cotizaciones(cliente_id);

CREATE INDEX idx_cotizaciones_estado ON cotizaciones(estado);

CREATE INDEX idx_cotizaciones_estado_sucursal ON cotizaciones(estado, sucursal_id);

CREATE INDEX idx_cotizaciones_sucursal ON cotizaciones(sucursal_id);

CREATE INDEX idx_cotizaciones_sync_pending ON cotizaciones(sincronizado, updated_at);

CREATE INDEX idx_creditos_abonos_sync_pending ON creditos_abonos(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_creditos_abonos_sync_uuid ON creditos_abonos(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_detalle_apartados_apartado ON detalle_apartados(apartado_id);

CREATE INDEX idx_detalle_apartados_eliminado ON detalle_apartados(eliminado);

CREATE INDEX idx_detalle_apartados_sync_pending ON detalle_apartados(sincronizado, updated_at);

CREATE INDEX idx_detalle_compras_compra ON detalle_compras(compra_id);

CREATE INDEX idx_detalle_compras_sync_pending ON detalle_compras(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_detalle_compras_sync_uuid ON detalle_compras(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_detalle_devoluciones_devolucion ON detalle_devoluciones(devolucion_id);

CREATE INDEX idx_detalle_devoluciones_eliminado ON detalle_devoluciones(eliminado);

CREATE INDEX idx_detalle_devoluciones_sync_pending ON detalle_devoluciones(sincronizado, updated_at);

CREATE INDEX idx_detalle_devoluciones_venta_detalle ON detalle_devoluciones(venta_id, detalle_venta_id);

CREATE INDEX idx_detalle_ordenes_compra_sugeridas_eliminado ON detalle_ordenes_compra_sugeridas(eliminado);

CREATE INDEX idx_detalle_ordenes_compra_sugeridas_orden ON detalle_ordenes_compra_sugeridas(orden_id);

CREATE INDEX idx_detalle_ordenes_compra_sugeridas_sync_pending ON detalle_ordenes_compra_sugeridas(sincronizado, updated_at);

CREATE INDEX idx_detalle_traspasos_sync_pending ON detalle_traspasos(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_detalle_traspasos_sync_uuid ON detalle_traspasos(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_detalle_traspasos_traspaso ON detalle_traspasos(traspaso_id);

CREATE INDEX idx_detalle_ventas_producto_venta ON detalle_ventas(producto_id, venta_id);

CREATE INDEX idx_detalle_ventas_sync_pending ON detalle_ventas(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_detalle_ventas_sync_uuid ON detalle_ventas(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_detalle_ventas_venta ON detalle_ventas(venta_id);

CREATE INDEX idx_devoluciones_eliminado ON devoluciones(eliminado);

CREATE INDEX idx_devoluciones_sucursal_fecha ON devoluciones(sucursal_id, fecha);

CREATE INDEX idx_devoluciones_sync_pending ON devoluciones(sincronizado, updated_at);

CREATE INDEX idx_devoluciones_venta ON devoluciones(venta_id);

CREATE UNIQUE INDEX idx_docs_id_sucursal ON detalle_ordenes_compra_sugeridas(id, sucursal_id);

CREATE INDEX idx_empresa_config_fiscal_sync_pending ON empresa_config_fiscal(sincronizado, updated_at);

CREATE INDEX idx_facturas_emitidas_estado_fecha ON facturas_emitidas(estado, fecha_emision);

CREATE INDEX idx_facturas_emitidas_fecha ON facturas_emitidas(fecha_emision);

CREATE INDEX idx_facturas_emitidas_sync_pending ON facturas_emitidas(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_facturas_emitidas_sync_uuid ON facturas_emitidas(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_facturas_emitidas_venta ON facturas_emitidas(venta_id);

CREATE INDEX idx_facturas_emitidas_venta_fecha ON facturas_emitidas(venta_id, fecha_emision);

CREATE INDEX idx_garantias_eliminado ON garantias(eliminado);

CREATE INDEX idx_garantias_sucursal_estado ON garantias(sucursal_id, estado, fecha_registro);

CREATE INDEX idx_garantias_sync_pending ON garantias(sincronizado, updated_at);

CREATE INDEX idx_garantias_venta ON garantias(venta_id);

CREATE INDEX idx_inventario_bajo_stock_scope
            ON inventario_sucursal(sucursal_id, eliminado, stock_minimo, stock);

CREATE INDEX idx_inventario_producto_sucursal_eliminado
            ON inventario_sucursal(producto_id, sucursal_id, eliminado);

CREATE INDEX idx_inventario_sucursal_eliminado ON inventario_sucursal(eliminado);

CREATE INDEX idx_inventario_sucursal_id ON inventario_sucursal(sucursal_id);

CREATE INDEX idx_inventario_sucursal_sync_pending ON inventario_sucursal(sincronizado, updated_at);

CREATE INDEX idx_marcas_eliminado ON marcas(eliminado);

CREATE INDEX idx_marcas_nombre ON marcas(nombre);

CREATE INDEX idx_marcas_sync_pending ON marcas(sincronizado, updated_at);

CREATE INDEX idx_mermas_ajustes_sync_pending ON mermas_ajustes(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_mermas_ajustes_sync_uuid ON mermas_ajustes(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_mermas_fecha ON mermas_ajustes(fecha);

CREATE INDEX idx_mermas_producto_fecha ON mermas_ajustes(producto_id, fecha);

CREATE INDEX idx_mermas_sucursal ON mermas_ajustes(sucursal_id);

CREATE INDEX idx_mermas_sucursal_fecha ON mermas_ajustes(sucursal_id, fecha);

CREATE INDEX idx_movimientos_inventario_producto_sucursal ON movimientos_inventario(producto_id, sucursal_id, fecha);

CREATE INDEX idx_movimientos_inventario_referencia ON movimientos_inventario(referencia_tipo, referencia_id);

CREATE INDEX idx_movimientos_inventario_sync_pending ON movimientos_inventario(sincronizado, updated_at);

CREATE INDEX idx_notificaciones_categoria ON notificaciones(categoria);

CREATE INDEX idx_notificaciones_leida_fecha ON notificaciones(leida, creada_at);

CREATE UNIQUE INDEX idx_ocs_id_sucursal ON ordenes_compra_sugeridas(id, sucursal_id);

CREATE INDEX idx_ordenes_compra_sugeridas_eliminado ON ordenes_compra_sugeridas(eliminado);

CREATE INDEX idx_ordenes_compra_sugeridas_proveedor ON ordenes_compra_sugeridas(proveedor_id, fecha);

CREATE INDEX idx_ordenes_compra_sugeridas_sucursal_estado ON ordenes_compra_sugeridas(sucursal_id, estado, fecha);

CREATE INDEX idx_ordenes_compra_sugeridas_sync_pending ON ordenes_compra_sugeridas(sincronizado, updated_at);

CREATE INDEX idx_pagos_compras_sync_pending ON pagos_compras(sincronizado, updated_at);

CREATE INDEX idx_presupuestos_obra_eliminado ON presupuestos_obra(eliminado);

CREATE INDEX idx_presupuestos_obra_sync_pending ON presupuestos_obra(sincronizado, updated_at);

CREATE INDEX idx_producto_trazabilidad_eliminado ON producto_trazabilidad(eliminado);

CREATE INDEX idx_producto_trazabilidad_producto ON producto_trazabilidad(producto_id, fecha);

CREATE INDEX idx_producto_trazabilidad_sucursal_estado ON producto_trazabilidad(sucursal_id, estado, fecha);

CREATE INDEX idx_producto_trazabilidad_sync_pending ON producto_trazabilidad(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_producto_trazabilidad_unico_activo ON producto_trazabilidad(producto_id, sucursal_id, tipo, identificador) WHERE eliminado = 0;

CREATE INDEX idx_productos_clave_producto ON productos(clave_producto);

CREATE INDEX idx_productos_clave_producto_nocase ON productos(clave_producto COLLATE NOCASE);

CREATE INDEX idx_productos_codigo_barras ON productos(codigo_barras);

CREATE INDEX idx_productos_codigo_barras_nocase ON productos(codigo_barras COLLATE NOCASE);

CREATE INDEX idx_productos_codigo_proveedor ON productos(codigo_proveedor);

CREATE INDEX idx_productos_codigo_proveedor_nocase ON productos(codigo_proveedor COLLATE NOCASE);

CREATE INDEX idx_productos_descripcion ON productos(descripcion);

CREATE INDEX idx_productos_descripcion_nocase ON productos(descripcion COLLATE NOCASE);

CREATE INDEX idx_productos_eliminado ON productos(eliminado);

CREATE INDEX idx_productos_sync_pending ON productos(sincronizado, updated_at);

CREATE INDEX idx_promocion_sucursales_sucursal ON promocion_sucursales(sucursal_id);

CREATE INDEX idx_promocion_sucursales_sync_pending ON promocion_sucursales(sincronizado, updated_at);

CREATE INDEX idx_promociones_categoria ON promociones(categoria_id);

CREATE INDEX idx_promociones_eliminado ON promociones(eliminado);

CREATE INDEX idx_promociones_perdida_permitida_eliminado ON promociones_perdida_permitida(eliminado);

CREATE INDEX idx_promociones_perdida_permitida_lookup ON promociones_perdida_permitida(promocion_id, producto_id, sucursal_id);

CREATE INDEX idx_promociones_perdida_permitida_sync_pending ON promociones_perdida_permitida(sincronizado, updated_at);

CREATE INDEX idx_promociones_producto ON promociones(producto_id);

CREATE INDEX idx_promociones_sync_pending ON promociones(sincronizado, updated_at);

CREATE INDEX idx_promociones_vigencia ON promociones(activo, fecha_inicio, fecha_fin, eliminado);

CREATE INDEX idx_proveedores_eliminado ON proveedores(eliminado);

CREATE INDEX idx_proveedores_sync_pending ON proveedores(sincronizado, updated_at);

CREATE INDEX idx_proyectos_eliminado ON proyectos(eliminado);

CREATE INDEX idx_proyectos_sync_pending ON proyectos(sincronizado, updated_at);

CREATE INDEX idx_requisicion_detalles_req ON requisicion_detalles(requisicion_id);

CREATE INDEX idx_requisiciones_estado ON requisiciones(estado);

CREATE INDEX idx_requisiciones_sucursal_id ON requisiciones(sucursal_id);

CREATE INDEX idx_sucursales_eliminado ON sucursales(eliminado);

CREATE INDEX idx_sucursales_sync_pending ON sucursales(sincronizado, updated_at);

CREATE INDEX idx_traspasos_destino_estado_fecha ON traspasos(sucursal_destino_id, estado, fecha);

CREATE INDEX idx_traspasos_estado_fecha ON traspasos(estado, fecha);

CREATE INDEX idx_traspasos_fecha ON traspasos(fecha);

CREATE INDEX idx_traspasos_origen_estado_fecha ON traspasos(sucursal_origen_id, estado, fecha);

CREATE INDEX idx_traspasos_requisicion_id ON traspasos(requisicion_id);

CREATE INDEX idx_traspasos_sync_pending ON traspasos(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_traspasos_sync_uuid ON traspasos(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE INDEX idx_unidades_eliminado ON unidades(eliminado);

CREATE INDEX idx_unidades_nombre ON unidades(nombre);

CREATE INDEX idx_unidades_sync_pending ON unidades(sincronizado, updated_at);

CREATE INDEX idx_usuarios_activo ON usuarios(activo, eliminado);

CREATE INDEX idx_usuarios_eliminado ON usuarios(eliminado);

CREATE INDEX idx_usuarios_sucursales_autorizadas_eliminado ON usuarios_sucursales_autorizadas(eliminado);

CREATE INDEX idx_usuarios_sucursales_autorizadas_sync_pending ON usuarios_sucursales_autorizadas(sincronizado, updated_at);

CREATE INDEX idx_usuarios_sync_pending ON usuarios(sincronizado, updated_at);

CREATE INDEX idx_ventas_cancelacion_usuario ON ventas(usuario_autorizo_cancelacion_id);

CREATE INDEX idx_ventas_cotizacion_id ON ventas(cotizacion_id);

CREATE INDEX idx_ventas_estado_fecha ON ventas(estado, fecha);

CREATE INDEX idx_ventas_estado_metodo_fecha ON ventas(estado, metodo_pago, fecha);

CREATE INDEX idx_ventas_estado_sucursal_fecha ON ventas(estado, sucursal_id, fecha);

CREATE INDEX idx_ventas_estado_usuario_fecha ON ventas(estado, usuario_id, fecha);

CREATE INDEX idx_ventas_proyecto_id ON ventas(proyecto_id);

CREATE INDEX idx_ventas_sucursal_fecha ON ventas(sucursal_id, fecha);

CREATE INDEX idx_ventas_sync_pending ON ventas(sincronizado, updated_at);

CREATE UNIQUE INDEX idx_ventas_sync_uuid ON ventas(sync_uuid) WHERE sync_uuid IS NOT NULL;

CREATE TRIGGER trg_apartados_mark_dirty
            AFTER UPDATE ON apartados
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE apartados
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_apartados_pagos_mark_dirty
            AFTER UPDATE ON apartados_pagos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE apartados_pagos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_bitacora_auditoria_mark_dirty
            AFTER UPDATE ON bitacora_auditoria
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE bitacora_auditoria
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_caja_movimientos_mark_dirty
            AFTER UPDATE ON caja_movimientos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE caja_movimientos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_cajas_sesiones_mark_dirty
            AFTER UPDATE ON cajas_sesiones
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE cajas_sesiones
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_catalogo_dun_mark_dirty
            AFTER UPDATE ON catalogo_dun
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE catalogo_dun
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE codigo = NEW.codigo;
            END;

CREATE TRIGGER trg_categorias_mark_dirty
            AFTER UPDATE ON categorias
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE categorias
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_clientes_datos_fiscales_mark_dirty
            AFTER UPDATE ON clientes_datos_fiscales
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE clientes_datos_fiscales
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE cliente_id = NEW.cliente_id;
            END;

CREATE TRIGGER trg_clientes_mark_dirty
            AFTER UPDATE ON clientes
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE clientes
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_compras_mark_dirty
            AFTER UPDATE ON compras
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE compras
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_configuracion_general_mark_dirty
            AFTER UPDATE ON configuracion_general
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE configuracion_general
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE sucursal_id = NEW.sucursal_id;
            END;

CREATE TRIGGER trg_cotizacion_detalles_mark_dirty
            AFTER UPDATE ON cotizacion_detalles
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE cotizacion_detalles
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_cotizaciones_mark_dirty
            AFTER UPDATE ON cotizaciones
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE cotizaciones
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_creditos_abonos_mark_dirty
            AFTER UPDATE ON creditos_abonos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE creditos_abonos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_apartados_mark_dirty
            AFTER UPDATE ON detalle_apartados
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_apartados
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_compras_mark_dirty
            AFTER UPDATE ON detalle_compras
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_compras
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_devoluciones_mark_dirty
            AFTER UPDATE ON detalle_devoluciones
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_devoluciones
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_ordenes_compra_sugeridas_mark_dirty
            AFTER UPDATE ON detalle_ordenes_compra_sugeridas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_ordenes_compra_sugeridas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_traspasos_mark_dirty
            AFTER UPDATE ON detalle_traspasos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_traspasos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_detalle_ventas_mark_dirty
            AFTER UPDATE ON detalle_ventas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE detalle_ventas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_devoluciones_mark_dirty
            AFTER UPDATE ON devoluciones
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE devoluciones
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_empresa_config_fiscal_mark_dirty
            AFTER UPDATE ON empresa_config_fiscal
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE empresa_config_fiscal
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_facturas_emitidas_mark_dirty
            AFTER UPDATE ON facturas_emitidas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE facturas_emitidas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_garantias_mark_dirty
            AFTER UPDATE ON garantias
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE garantias
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_inventario_sucursal_mark_dirty
            AFTER UPDATE ON inventario_sucursal
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE inventario_sucursal
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE producto_id = NEW.producto_id AND sucursal_id = NEW.sucursal_id;
            END;

CREATE TRIGGER trg_marcas_mark_dirty
            AFTER UPDATE ON marcas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE marcas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_mermas_ajustes_mark_dirty
            AFTER UPDATE ON mermas_ajustes
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE mermas_ajustes
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_movimientos_inventario_mark_dirty
            AFTER UPDATE ON movimientos_inventario
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE movimientos_inventario
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE uuid = NEW.uuid;
            END;

CREATE TRIGGER trg_ordenes_compra_sugeridas_mark_dirty
            AFTER UPDATE ON ordenes_compra_sugeridas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE ordenes_compra_sugeridas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_pagos_compras_mark_dirty
            AFTER UPDATE ON pagos_compras
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE pagos_compras
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_presupuestos_obra_mark_dirty
            AFTER UPDATE ON presupuestos_obra
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE presupuestos_obra
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_producto_trazabilidad_mark_dirty
            AFTER UPDATE ON producto_trazabilidad
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE producto_trazabilidad
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_productos_mark_dirty
            AFTER UPDATE ON productos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE productos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_promocion_sucursales_mark_dirty
            AFTER UPDATE ON promocion_sucursales
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE promocion_sucursales
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE promocion_id = NEW.promocion_id AND sucursal_id = NEW.sucursal_id;
            END;

CREATE TRIGGER trg_promociones_mark_dirty
            AFTER UPDATE ON promociones
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE promociones
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_promociones_perdida_permitida_mark_dirty
            AFTER UPDATE ON promociones_perdida_permitida
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE promociones_perdida_permitida
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE promocion_id = NEW.promocion_id AND producto_id = NEW.producto_id AND sucursal_id = NEW.sucursal_id;
            END;

CREATE TRIGGER trg_proveedores_mark_dirty
            AFTER UPDATE ON proveedores
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE proveedores
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_proyectos_mark_dirty
            AFTER UPDATE ON proyectos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE proyectos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_sucursales_mark_dirty
            AFTER UPDATE ON sucursales
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE sucursales
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_traspasos_mark_dirty
            AFTER UPDATE ON traspasos
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE traspasos
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_unidades_mark_dirty
            AFTER UPDATE ON unidades
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE unidades
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_usuarios_mark_dirty
            AFTER UPDATE ON usuarios
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE usuarios
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;

CREATE TRIGGER trg_usuarios_sucursales_autorizadas_mark_dirty
            AFTER UPDATE ON usuarios_sucursales_autorizadas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE usuarios_sucursales_autorizadas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE usuario_id = NEW.usuario_id AND sucursal_id = NEW.sucursal_id;
            END;

CREATE TRIGGER trg_ventas_mark_dirty
            AFTER UPDATE ON ventas
            WHEN NEW.sincronizado = OLD.sincronizado
            BEGIN
                UPDATE ventas
                SET sincronizado = 0,
                    updated_at = datetime('now')
                WHERE id = NEW.id;
            END;
