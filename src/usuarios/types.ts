import { Role } from '../auth/types';

export interface Usuario {
  id: string;
  email: string;
  nombre: string;
  role: Role;
  sucursalId: string;
  activo: boolean;
  emailVerificado?: boolean;
}

export interface AutorizacionSucursal {
  usuarioId: string;
  sucursalId: string;
  sucursalNombre: string;
  autorizadoPor: string;
  autorizadoPorNombre: string;
  creadoEn: string;
}
