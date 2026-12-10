# H-002 — El checker anti-panic no excluye código de prueba
Afirmación: `scripts/check-rust-panics.mjs` marca `unwrap`/`expect`/`panic!` dentro de bloques `#[test]` y de módulos `#[cfg(test)]`. No hay ninguna lógica que los excluya (grep de "test" y "cfg" en el script solo encuentra `pattern.test(line)`).
Evidencia: qa falla con 54 hallazgos en authorization.rs, db_crypto.rs, lib.rs, products.rs, sales.rs y stock_operations.rs. Ejemplo: lib.rs:5069 está dentro de `fn login_por_usuario_respeta_autorizacion_y_sesion_de_terminal` (`#[test]`).
Estado: abierto. Tareas T-05 (checker) y T-06 (producción). No se sabe aún cuántos de los 54 son de producción.
