import sqlite3

DB = r'C:\Users\freea\Proyectos\ferre-pos\src-tauri\respaldos\ferre_pos_respaldo_descifrado_1783264516.db'
conn = sqlite3.connect(DB)
conn.row_factory = sqlite3.Row
cursor = conn.cursor()

# Try to find any user with "Samantha" or "Cruz" or "Ramirez"
print("=== SEARCH for user name fragments ===")
for term in ['Samantha', 'Cruz', 'Ramirez', 'Ramírez', 'sam', 'cruz']:
    cursor.execute("SELECT id, nombre, email, role FROM usuarios WHERE nombre LIKE ? COLLATE NOCASE", (f'%{term}%',))
    rows = cursor.fetchall()
    if rows:
        print(f"  Term '{term}': {[dict(r) for r in rows]}")
    else:
        print(f"  Term '{term}': (no results)")

print()

# Search in all sessions for date containing 11/07 or 2026-07-11
print("=== SESSIONS near July 11, 2026 ===")
cursor.execute("""
    SELECT cs.*, u.nombre as usuario_nombre
    FROM cajas_sesiones cs
    LEFT JOIN usuarios u ON u.id = cs.usuario_id
    WHERE cs.fecha_apertura >= '2026-07-10' AND cs.fecha_apertura < '2026-07-13'
    ORDER BY cs.fecha_apertura
""")
rows = cursor.fetchall()
if rows:
    for row in rows:
        print(dict(row))
else:
    print("  No sessions found in that range")

# Search sessions with partial match on date
print()
print("=== SESSIONS with '11' in date ===")
cursor.execute("SELECT cs.*, u.nombre as usuario_nombre FROM cajas_sesiones cs LEFT JOIN usuarios u ON u.id = cs.usuario_id WHERE cs.fecha_apertura LIKE '%11%'")
rows = cursor.fetchall()
for row in rows:
    print(dict(row))

# Search ALL sessions around any time
print()
print("=== ALL sessions sorted ===")
cursor.execute("""
    SELECT cs.id, cs.fecha_apertura, cs.fecha_cierre, cs.usuario_id, 
           u.nombre as usuario_nombre, cs.sucursal_id, cs.estado,
           cs.monto_inicial, cs.monto_final_real, cs.monto_esperado
    FROM cajas_sesiones cs
    LEFT JOIN usuarios u ON u.id = cs.usuario_id
    ORDER BY cs.fecha_apertura
""")
rows = cursor.fetchall()
for row in rows:
    print(dict(row))

print()
print("=== ALL ventas ===")
cursor.execute("SELECT * FROM ventas ORDER BY fecha")
rows = cursor.fetchall()
for row in rows:
    print(dict(row))

print()
print("=== ALL caja_movimientos ===")
cursor.execute("SELECT * FROM caja_movimientos ORDER BY sesion_id")
rows = cursor.fetchall()
for row in rows:
    print(dict(row))

conn.close()
