const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Formatea un objeto Date como YYYY-MM-DD en la zona horaria local de la terminal.
 */
export function fechaLocalInput(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Convierte un rango de fechas locales (YYYY-MM-DD) en límites UTC ISO-8601:
 * - Inicio: 00:00:00.000 hora local -> toISOString()
 * - Fin: inicio del día siguiente hora local menos 1 ms -> toISOString()
 */
export function rangoDiaLocalIso(
  fechaInicio?: string | null,
  fechaFin?: string | null,
): { fechaInicio?: string; fechaFin?: string } {
  const inicioTrim = fechaInicio?.trim() ?? '';
  const finTrim = fechaFin?.trim() ?? '';

  let isoInicio: string | undefined;
  if (inicioTrim) {
    const start = new Date(`${inicioTrim}T00:00:00`);
    if (Number.isFinite(start.getTime())) {
      isoInicio = start.toISOString();
    }
  }

  let isoFin: string | undefined;
  if (finTrim) {
    const finBase = new Date(`${finTrim}T00:00:00`);
    if (Number.isFinite(finBase.getTime())) {
      const nextDay = new Date(
        finBase.getFullYear(),
        finBase.getMonth(),
        finBase.getDate() + 1,
        0,
        0,
        0,
        0,
      );
      isoFin = new Date(nextDay.getTime() - 1).toISOString();
    }
  }

  return { fechaInicio: isoInicio, fechaFin: isoFin };
}
