import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();

const read = (relativePath) =>
  readFileSync(resolve(root, relativePath), 'utf8').replace(/\r\n/g, '\n');
const readIfExists = (relativePath) => {
  const absolutePath = resolve(root, relativePath);
  return existsSync(absolutePath)
    ? readFileSync(absolutePath, 'utf8').replace(/\r\n/g, '\n')
    : null;
};

const failures = [];

const requireText = (source, text, description) => {
  if (!source.includes(text)) failures.push(description);
};

const rejectText = (source, text, description) => {
  if (source.includes(text)) failures.push(description);
};

const pollingHook = read('src/shared/hooks/useSerialPolling.ts');
const topbar = read('src/layout/components/Topbar.tsx');
const sidebar = read('src/layout/components/Sidebar.tsx');
const authContext = read('src/auth/context/AuthContext.tsx');
const catalogosContext = read('src/catalogos/context/CatalogosContext.tsx');
const nuevaVenta = read('src/ventas/components/NuevaVenta.tsx');
const facturacionHub = readIfExists('src/facturacion/components/FacturacionHub.tsx')
  ?? readIfExists('src/facturacion/views/FacturacionHub.tsx');
const apartadosLifecycleSource =
  readIfExists('src/apartados/components/ApartadosView.tsx')
  ?? readIfExists('src/ventas/components/HistorialApartadosModal.tsx');

requireText(
  pollingHook,
  'const controller = new AbortController();',
  'useSerialPolling debe cancelar la tarea activa al desmontarse.',
);
requireText(
  pollingHook,
  "document.addEventListener('visibilitychange'",
  'useSerialPolling debe pausar o reanudar tareas según la visibilidad.',
);
requireText(
  pollingHook,
  "document.removeEventListener('visibilitychange'",
  'useSerialPolling debe limpiar el listener de visibilidad.',
);
requireText(
  pollingHook,
  'window.clearTimeout(timeoutId)',
  'useSerialPolling debe limpiar el timeout pendiente.',
);

requireText(
  topbar,
  'useSerialPolling(loadSyncStatus, 15000)',
  'Topbar debe consultar el estado de sincronización con polling serial.',
);
requireText(
  topbar,
  'useSerialPolling(loadNotificaciones, 15000)',
  'Topbar debe consultar notificaciones con polling serial.',
);

const topbarIntervals = topbar.match(/\bsetInterval\s*\(/g) ?? [];
if (topbarIntervals.length !== 1) {
  failures.push('Topbar solo debe conservar el intervalo local del reloj.');
}
requireText(
  topbar,
  'window.clearInterval(intervalId)',
  'Topbar debe limpiar el intervalo del reloj.',
);

requireText(
  sidebar,
  'useSerialPolling(fetchCajaActual, 5000',
  'Sidebar debe consultar la caja con polling serial.',
);
rejectText(
  sidebar,
  'setInterval(',
  'Sidebar no debe usar setInterval para consultar el estado de caja.',
);

requireText(
  authContext,
  'sessionRequestIdRef.current !== requestId',
  'AuthContext debe ignorar respuestas tardías de sesión.',
);
requireText(
  authContext,
  'sessionRequestIdRef.current += 1',
  'AuthContext debe invalidar consultas pendientes al cambiar la sesión.',
);

requireText(
  catalogosContext,
  "const isAdministrativeRole = ['SUPERADMIN', 'ADMIN'].includes(",
  'CatalogosContext debe distinguir roles administrativos.',
);
requireText(
  catalogosContext,
  'if (!isAdministrativeRole)',
  'CatalogosContext debe evitar catálogos administrativos para USUARIO.',
);
requireText(
  catalogosContext,
  'requestIdRef.current === requestId',
  'CatalogosContext debe ignorar respuestas tardías.',
);

requireText(
  nuevaVenta,
  'mountedRef.current && cajaRequestIdRef.current === requestId',
  'NuevaVenta debe ignorar respuestas tardías al verificar caja.',
);
requireText(
  nuevaVenta,
  "window.removeEventListener('keydown', handleKeyDown)",
  'NuevaVenta debe limpiar el listener global de teclado.',
);

if (facturacionHub) {
  requireText(
    facturacionHub,
    'active = false;',
    'FacturacionHub debe limpiar su bandera active al desmontarse.',
  );
}

if (apartadosLifecycleSource && apartadosLifecycleSource.includes('let active = true')) {
  requireText(
    apartadosLifecycleSource,
    'active = false;',
    'El flujo de apartados debe limpiar sus banderas active al desmontarse.',
  );
}

if (failures.length > 0) {
  console.error('Falló la verificación de ciclo de vida React:');
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log('Ciclo de vida React verificado: polling serial, cleanup y respuestas tardías protegidas.');
