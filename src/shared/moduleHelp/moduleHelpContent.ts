export interface ModuleHelpContent {
  title: string;
  summary: string;
  points: string[];
}

export const moduleHelpContent: Record<string, ModuleHelpContent> = {
  dashboard: {
    title: 'Dashboard analítico',
    summary: 'Te da una vista rápida del negocio para detectar ventas, faltantes y focos rojos del día sin entrar módulo por módulo.',
    points: [
      'SUPERADMIN puede revisar todas las sucursales; ADMIN solo su propia sucursal.',
      'Úsalo para detectar bajo stock, ventas del periodo y movimientos que requieren atención.',
      'Si ves faltantes, el flujo correcto sigue en Reabasto, no directamente en Compras.',
    ],
  },
  ventas: {
    title: 'Punto de venta',
    summary: 'Aquí se cobran ventas de mostrador, cotizaciones rápidas y artículos diversos respetando caja, stock, promociones y listas de precio.',
    points: [
      'La caja debe estar abierta para cobrar ventas en efectivo o registrar movimientos ligados al cobro.',
      'Los precios reales y validaciones de stock se confirman en backend; la pantalla solo captura la operación.',
      'Usa atajos de teclado para trabajar rápido en mostrador y deja cotización cuando el cliente aún no confirma la compra.',
    ],
  },
  historial_ventas: {
    title: 'Historial de ventas',
    summary: 'Consulta tickets emitidos, revisa detalle, reimprime comprobantes y ejecuta cancelaciones o devoluciones autorizadas.',
    points: [
      'SUPERADMIN puede revisar global; ADMIN y USUARIO solo operaciones dentro de su alcance.',
      'Desde aquí puedes reimprimir ticket, abrir devoluciones y revisar apartados o cotizaciones relacionadas.',
      'Las cancelaciones afectan caja e inventario con validaciones defensivas en backend.',
    ],
  },
  historial_devoluciones: {
    title: 'Historial de devoluciones',
    summary: 'Muestra las devoluciones registradas para revisar qué salió de caja, qué regresó a inventario y por qué motivo.',
    points: [
      'Es útil para auditoría comercial, seguimiento de clientes y detección de incidencias repetidas.',
      'SUPERADMIN puede comparar sucursales; otros roles ven solo el alcance permitido.',
      'Las devoluciones deben reflejarse en dinero, stock y trazabilidad operativa.',
    ],
  },
  historial_cotizaciones: {
    title: 'Historial de cotizaciones',
    summary: 'Conserva propuestas comerciales emitidas para poder reimprimirlas, revisarlas o convertirlas a venta cuando el cliente confirme.',
    points: [
      'Sirve para dar seguimiento a oportunidades sin ensuciar el historial de ventas cobradas.',
      'Desde aquí puedes consultar folio, vigencia, cliente y detalle cotizado.',
      'Cuando una cotización se concreta, conviene convertirla en venta en lugar de recapturarla.',
    ],
  },
  historial_apartados: {
    title: 'Historial de apartados',
    summary: 'Reúne los apartados creados para revisar anticipos, saldo pendiente, vigencia y detalle de mercancía reservada.',
    points: [
      'Ayuda a confirmar qué mercancía está comprometida y cuánto falta por liquidar.',
      'También sirve para revisar pagos parciales y estatus antes de liberar o cancelar.',
      'El historial respeta el alcance del usuario y la sucursal correspondiente.',
    ],
  },
  compras: {
    title: 'Compras y entradas de almacén',
    summary: 'Registra mercancía realmente recibida con costo real, condición de pago y relación con proveedor y sucursal.',
    points: [
      'Compra directa: úsala cuando la mercancía ya llegó y quieres capturarla de inmediato.',
      'Si vienes de Reabasto, carga la orden aquí para ajustar cantidades y costo real antes de afectar inventario.',
      'Las cuentas pendientes de pago y vencimientos nacen de este módulo cuando la compra queda a crédito.',
    ],
  },
  productos: {
    title: 'Catálogo de productos',
    summary: 'Aquí se da de alta el producto maestro: descripción, proveedor, marca, categoría, unidad, precios base y banderas comerciales.',
    points: [
      'No mezcles aquí el stock por sucursal; ese control vive en Inventario por sucursal.',
      'Las claves SAT, mayoreo, granel y trazabilidad se definen aquí para que el resto del sistema las herede.',
      'Las bajas son lógicas para no romper historial ni sincronización.',
    ],
  },
  sucursales: {
    title: 'Sucursales',
    summary: 'Administra las sedes físicas del negocio para que ventas, inventario, caja y reportes sepan dónde ocurre cada operación.',
    points: [
      'Cada sucursal sirve como contenedor operativo para stock, caja, compras, traspasos y usuarios.',
      'El código postal de la sucursal también puede impactar facturación y emisión fiscal.',
      'Conviene dar de alta solo sucursales reales para no contaminar inventario ni reportes.',
    ],
  },
  proveedores: {
    title: 'Proveedores',
    summary: 'Concentra la información comercial de quienes te surten mercancía para compras, reabasto y control de cuentas.',
    points: [
      'Cada producto debe apuntar a un proveedor válido para mantener integridad y compras sugeridas útiles.',
      'Aquí puedes conservar teléfono, contacto y dirección para seguimiento operativo.',
      'Este catálogo alimenta compras, reabasto, cuentas y varios indicadores.',
    ],
  },
  marcas: {
    title: 'Marcas',
    summary: 'Mantiene ordenado el catálogo maestro por fabricante o línea comercial para buscar, vender y analizar mejor.',
    points: [
      'Sirve para clasificar productos, filtrar inventario y aplicar promociones por marca.',
      'Conviene mantener nombres consistentes para evitar duplicados como variantes de escritura.',
      'Este catálogo también alimenta indicadores y reabasto.',
    ],
  },
  categorias: {
    title: 'Categorías',
    summary: 'Agrupa productos por familia comercial para facilitar búsquedas, análisis e iniciativas de promoción.',
    points: [
      'Ayuda a ordenar el catálogo y a navegar inventario grande con más rapidez.',
      'Las promociones y reportes pueden apoyarse en esta clasificación.',
      'Es mejor mantener categorías claras y pocas, en lugar de microgrupos duplicados.',
    ],
  },
  unidades: {
    title: 'Unidades',
    summary: 'Define cómo se vende o controla cada producto: pieza, caja, set, kilo, metro y su clave SAT asociada cuando aplique.',
    points: [
      'Este catálogo impacta ventas, compras, etiquetas y facturación.',
      'Si una unidad requiere clave SAT, aquí es donde debe quedar homologada para heredarla al producto.',
      'Mantener nombres limpios evita errores en importaciones legacy y en productos a granel.',
    ],
  },
  mermas_ajustes: {
    title: 'Mermas y ajustes',
    summary: 'Registra bajas o correcciones de inventario cuando hay daño, pérdida, caducidad o diferencias de conteo físico.',
    points: [
      'Una merma descuenta mercancía; un ajuste puede sumar o restar según la realidad del almacén.',
      'Debe usarse con motivo claro porque afecta existencia y rentabilidad.',
      'Es preferible usarlo para correcciones reales, no para tapar errores operativos repetidos.',
    ],
  },
  traspasos: {
    title: 'Traspasos entre sucursales',
    summary: 'Mueve mercancía de una sucursal a otra con control de origen, destino, recepción y trazabilidad del movimiento.',
    points: [
      'El stock sale del origen y debe confirmarse en destino para cerrar bien el flujo.',
      'ADMIN solo puede operar movimientos permitidos dentro de su sucursal.',
      'Úsalo cuando una sucursal tiene sobrestock y otra necesita producto con urgencia.',
    ],
  },
  inventario_sucursal: {
    title: 'Inventario por sucursal',
    summary: 'Controla el comportamiento del producto dentro de cada sucursal: existencias, mínimos, costo, precio y operación comercial local.',
    points: [
      'Aquí vive el stock real disponible para venta y reabasto por sucursal.',
      'Usa este módulo para imprimir etiquetas, ajustar parámetros comerciales y revisar existencia actual.',
      'Las ventas, compras, traspasos y mermas terminan impactando esta tabla.',
    ],
  },
  inventario_consolidado: {
    title: 'Inventario consolidado',
    summary: 'Muestra una vista agrupada del stock total del negocio para comparar presencia del producto entre sucursales.',
    points: [
      'Sirve para análisis global, no para capturar movimientos operativos.',
      'La pestaña "Consolidado" agrupa el stock total del producto en todas las sucursales; expande una fila para ver el detalle.',
      'La pestaña "Stock crítico" lista productos con existencia por debajo de su stock mínimo.',
      'Ayuda a detectar sobrestock en una sucursal y faltantes en otra.',
      'Úsalo como soporte para traspasos y decisiones de reabasto.',
    ],
  },
  reabasto: {
    title: 'Reabasto sugerido',
    summary: 'Detecta faltantes y arma órdenes sugeridas para reponer inventario con más criterio y menos captura manual.',
    points: [
      'Reabasto no recibe mercancía por sí solo; genera la orden y la manda a Compras para recepción real.',
      'Las sugerencias consideran stock, mínimos y rotación reciente.',
      'Cuando la orden se recibe en Compras, el inventario se actualiza y la orden cambia de estado.',
    ],
  },
  apartados: {
    title: 'Apartados',
    summary: 'Reserva mercancía para un cliente, registra anticipo y controla el saldo pendiente hasta liquidar o cancelar.',
    points: [
      'El apartado compromete stock desde la sucursal seleccionada.',
      'Los anticipos y liquidaciones deben respetar caja y permisos del usuario.',
      'Su historial también se consulta desde ventas para no duplicar flujos.',
    ],
  },
  promociones: {
    title: 'Promociones y descuentos',
    summary: 'Crea reglas comerciales por producto, categoría o marca para que el POS aplique descuentos automáticamente cuando corresponda.',
    points: [
      'Las promociones deben respetar margen y no vender por debajo del costo si el candado financiero así lo impide.',
      'Pueden segmentarse por sucursal y vigencia.',
      'El punto de venta muestra el motivo del descuento para que el cajero entienda por qué cambió el precio.',
    ],
  },
  clientes: {
    title: 'Clientes y crédito',
    summary: 'Administra datos del cliente, datos fiscales, tipo de precio y comportamiento de crédito dentro de la ferretería.',
    points: [
      'Aquí se controla el límite, saldo y elegibilidad para operaciones a crédito.',
      'Los datos fiscales se usan para CFDI y deben mantenerse correctos antes de facturar.',
      'Los tipos de cliente ayudan a decidir qué lista de precio usar en venta y cotización.',
    ],
  },
  usuarios: {
    title: 'Gestión de usuarios',
    summary: 'Administra cuentas internas, roles, sucursales y estado de acceso del personal.',
    points: [
      'SUPERADMIN controla todo; ADMIN solo puede operar usuarios permitidos dentro de su sucursal.',
      'Puedes bloquear acceso sin borrar historial del trabajador.',
      'Los permisos reales se validan en backend aunque la interfaz oculte acciones.',
    ],
  },
  caja: {
    title: 'Caja',
    summary: 'Abre turno, registra ingresos o egresos y cierra sesión de caja con corte y diferencia final.',
    points: [
      'El monto esperado se calcula desde movimientos y ventas, no desde estados temporales del frontend.',
      'No debe venderse ni cancelarse efectivo con caja cerrada.',
      'Las diferencias de corte y devoluciones deben quedar auditadas.',
    ],
  },
  turnos: {
    title: 'Turnos de caja',
    summary: 'Consulta aperturas, cortes y diferencias históricas por usuario, fecha y sucursal.',
    points: [
      'Sirve para revisar disciplina operativa y detectar descuadres.',
      'Puedes filtrar por estado, usuario y periodo.',
      'Complementa Caja, pero no sustituye la captura operativa del turno.',
    ],
  },
  configuracion: {
    title: 'Configuración del sistema',
    summary: 'Centraliza apariencia, periféricos, sincronización, migración e identidad fiscal del sistema.',
    points: [
      'Aquí se define cómo imprime Ferre-POS, cómo se sincroniza y qué datos fiscales usa.',
      'Algunas secciones son sensibles y conviene restringirlas a administración.',
      'Los cambios aquí impactan a varios módulos, así que deben hacerse con cuidado.',
    ],
  },
  operacion_general: {
    title: 'Operación general',
    summary: 'Define la sucursal del equipo y los parámetros comerciales globales por sucursal.',
    points: [
      '"Sucursal del equipo" es local de esta computadora: no se sincroniza y limita los usuarios del login.',
      '"Sucursal a configurar" indica sobre qué sucursal se aplican estos parámetros.',
      'El stock mínimo y el IVA solo aplican hacia adelante (inventario y compras nuevas).',
    ],
  },
  reglas_mostrador: {
    title: 'Reglas de mostrador',
    summary: 'Controla políticas de precio, autorizaciones automáticas de USUARIO y límites de artículo diverso.',
    points: [
      'Con 0 se desactivan los topes de artículo diverso (por línea y acumulado).',
      'La auto-autorización de cancelaciones/devoluciones requiere el interruptor activo y un monto mayor a 0.',
      'Si la auto-autorización no alcanza, el sistema pedirá autorización de ADMIN o SUPERADMIN.',
    ],
  },
  correo_recuperacion: {
    title: 'Correo y recuperación',
    summary: 'Configura SMTP para verificación de cuenta, recuperación de contraseña y avisos automáticos.',
    points: [
      'Usa el puerto 587 (TLS) o 465 (SSL) según tu proveedor de correo.',
      'Para Gmail se recomienda una contraseña de aplicación y evitar espacios en la clave.',
      'Usa "Probar conexión" para validar el envío antes de guardar.',
    ],
  },
  importador_legacy: {
    title: 'Importador legacy',
    summary: 'Permite cargar catálogos o archivos heredados para poblar Ferre-POS sin recapturar todo manualmente.',
    points: [
      'Conviene revisarlo en entorno de pruebas antes de mezclar datos con operación real.',
      'La homologación correcta de columnas y catálogos evita errores de proveedor, marca, unidad o precio.',
      'Es una herramienta de migración; no debe usarse como captura diaria de inventario.',
    ],
  },
  actualizar_catalogo_truper: {
    title: 'Asistente para actualizar catálogo Truper',
    summary: 'Asistente en 4 pasos para actualizar el catálogo de productos Truper desde los archivos oficiales de Truper.',
    points: [
      'Paso 1 (Archivos): carga catalogo.csv (obligatorio) y catalogoDun.csv (opcional, para códigos de caja DUN-14).',
      'Paso 2 (Alcance): elige si actualizas solo el catálogo general o también las sucursales seleccionadas.',
      'Paso 3 (Revisión): el asistente detecta ambigüedades y te deja revisar los cambios antes de aplicar; nada se modifica todavía.',
      'Paso 4 (Aplicar): al confirmar se actualizan productos, precios y costos, y se registra auditoría de los cambios.',
    ],
  },
  alinear_costos_truper: {
    title: 'Alinear costos con catálogo Truper',
    summary: 'Corrige el costo de los productos que difieren del catálogo Truper para mantener tu inventario consistente.',
    points: [
      'Usa "Actualizar revisión" para volver a comparar el inventario contra el catálogo Truper.',
      'La alineación solo cambia el costo hacia adelante; no modifica ventas ni compras pasadas.',
      'Revisa las filas marcadas y confirma la alineación para aplicar los nuevos costos.',
    ],
  },
  perifericos: {
    title: 'Periféricos e impresión',
    summary: 'Define qué impresoras usará el sistema y cómo se comportarán tickets, etiquetas y pruebas de impresión.',
    points: [
      'Aquí eliges la impresora predeterminada de tickets y de etiquetas.',
      'También puedes ajustar ancho de papel, densidad y otros parámetros del formato térmico.',
      'Si el hardware cambia, este es el primer módulo que conviene revisar.',
    ],
  },
  sincronizacion: {
    title: 'Sincronización y respaldos',
    summary: 'Controla la conexión con Supabase, el estado de sincronización y las acciones de respaldo o restauración del sistema.',
    points: [
      'Úsalo para vigilar pendientes por subir o bajar y para detectar errores de nube.',
      'Las acciones de restaurar o subir base completa son delicadas y deben ejecutarse con respaldo previo.',
      'Este módulo no sustituye la operación local-first: el POS debe seguir vendiendo aunque no haya internet.',
    ],
  },
  perfil: {
    title: 'Mi perfil',
    summary: 'Permite al usuario actualizar sus datos personales y credenciales sin tocar configuraciones administrativas.',
    points: [
      'Aquí puedes ajustar nombre, correo y contraseña de tu propia cuenta.',
      'Los cambios sensibles, como contraseña o correo, deben confirmarse antes de guardarse.',
      'No es el módulo para cambiar roles ni sucursal; eso se controla desde Usuarios.',
    ],
  },
  auditoria: {
    title: 'Auditoría',
    summary: 'Concentra la bitácora de operaciones sensibles para entender quién hizo qué, cuándo y desde qué sucursal.',
    points: [
      'Úsala para revisar cancelaciones, aprobaciones, cierres con diferencia y cambios críticos.',
      'Es una herramienta de control, no de captura.',
      'Ayuda a detectar abuso operativo y a reconstruir incidentes.',
    ],
  },
  rentabilidad: {
    title: 'Rentabilidad',
    summary: 'Mide utilidad bruta, margen y productos o familias que más aportan al negocio.',
    points: [
      'Sirve para ver si vendes mucho pero ganas poco.',
      'Las promociones, costos y mermas afectan directamente este indicador.',
      'Conviene revisarlo por sucursal, periodo y familia comercial.',
    ],
  },
  indicador_ventas: {
    title: 'Indicador de ventas',
    summary: 'Analiza comportamiento comercial por periodo, método de pago, usuario, categoría o proveedor.',
    points: [
      'Úsalo para detectar picos, caídas y desempeño del mostrador.',
      'Filtra por sucursal para comparar operación local contra el total del negocio.',
      'No debe inflarse con cancelaciones ni movimientos no cobrados.',
    ],
  },
  indicador_inventario: {
    title: 'Indicador de inventario',
    summary: 'Te ayuda a vigilar valor de inventario, riesgo de agotados y exceso de mercancía inmóvil.',
    points: [
      'La tabla inferior lista los productos con stock bajo (existencia igual o menor a su mínimo) para decidir reposición.',
      'Las tarjetas y la gráfica resumen el total de la consulta: en rango, bajo, sin stock y sobreinventario.',
      'Es ideal para decidir reabasto, traspasos o limpieza de catálogo.',
      'Combínalo con Reabasto para actuar sobre faltantes reales.',
      'Muestra inventario como decisión gerencial, no como captura operativa.',
    ],
  },
  indicador_financiero: {
    title: 'Indicador financiero',
    summary: 'Resume flujo por caja, compras, crédito y cobranza para entender liquidez operativa.',
    points: [
      'Te deja ver hacia dónde se va el dinero y cómo se reparte por método de pago.',
      'Es útil para comparar ventas cobradas contra compras a crédito o cartera vencida.',
      'Debe leerse junto con Caja y Clientes para una historia completa.',
    ],
  },
};
