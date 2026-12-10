# H-003 — check:rust-sql-mappers reporta register_sale
Afirmación: el checker reporta "consultas sin mapper central: register_sale".
Evidencia: salida de `npm run check:rust-sql-mappers` (2026-12-09). `register_sale` aparece en `src-tauri/src/lib.rs:96` (import desde sales.rs como register_sale_transaction) y `lib.rs:33674`, y se define en `sales.rs:234`.
Estado: abierto, tarea T-08. Falta verificar la regla del checker antes de decidir si es falso positivo o un SQL real sin mapper.
