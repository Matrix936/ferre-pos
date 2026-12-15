export const PASSWORD_POLICY_ADMIN_ERROR =
  'La contraseña de un administrador debe tener al menos 8 caracteres, con letras y números.';

export const PASSWORD_POLICY_USER_ERROR =
  'La contraseña debe tener al menos 6 caracteres.';

export const PASSWORD_POLICY_RECOVERY_HINT =
  'Mínimo 6 caracteres; si eres administrador, mínimo 8 con letras y números.';

export function isAdminRole(role?: string | null): boolean {
  const normalized = role?.trim().toUpperCase() ?? '';
  return normalized === 'ADMIN' || normalized === 'SUPERADMIN';
}

export function getPasswordPolicyHint(role?: string | null): string {
  if (!role) return PASSWORD_POLICY_RECOVERY_HINT;
  return isAdminRole(role)
    ? 'Mínimo 8 caracteres, con letras y números.'
    : 'Mínimo 6 caracteres.';
}

/**
 * Replica en el frontend la política D-11 del backend (solo ayuda UX; el backend valida siempre).
 * Devuelve el mensaje de error si no cumple, o null si es válida.
 */
export function validatePasswordPolicy(
  role: string | null | undefined,
  password: string,
): string | null {
  const trimmed = password.trim();
  if (isAdminRole(role)) {
    const hasLetter = /\p{L}/u.test(trimmed);
    const hasDigit = /\d/.test(trimmed);
    if (trimmed.length < 8 || !hasLetter || !hasDigit) {
      return PASSWORD_POLICY_ADMIN_ERROR;
    }
    return null;
  }

  if (trimmed.length < 6) {
    return PASSWORD_POLICY_USER_ERROR;
  }
  return null;
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailFormat(email: string): boolean {
  return EMAIL_FORMAT_REGEX.test(email.trim());
}
