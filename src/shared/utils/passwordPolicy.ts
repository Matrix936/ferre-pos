import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

export interface PasswordPolicyConfig {
  minAdmin: number;
  requiereLetraNumeroAdmin: boolean;
  minUsuario: number;
}

export async function fetchPasswordPolicy(): Promise<PasswordPolicyConfig> {
  return invoke<PasswordPolicyConfig>('get_password_policy');
}

export function usePasswordPolicy(enabled = true): PasswordPolicyConfig | null {
  const [policy, setPolicy] = useState<PasswordPolicyConfig | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    fetchPasswordPolicy()
      .then((loaded) => {
        if (active) setPolicy(loaded);
      })
      .catch(() => {
        if (active) setPolicy(null);
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  return policy;
}

export function isAdminRole(role?: string | null): boolean {
  const normalized = role?.trim().toUpperCase() ?? '';
  return normalized === 'ADMIN' || normalized === 'SUPERADMIN';
}

export function getPasswordPolicyHint(
  role?: string | null,
  policy?: PasswordPolicyConfig | null,
): string {
  if (!policy) {
    return 'La contraseña se validará según la política configurada por la empresa.';
  }
  const adminSuffix = policy.requiereLetraNumeroAdmin ? ' con letras y números' : '';
  if (!role) {
    return `Mínimo ${policy.minUsuario} caracteres; si eres administrador, mínimo ${policy.minAdmin}${adminSuffix}.`;
  }
  return isAdminRole(role)
    ? `Mínimo ${policy.minAdmin} caracteres${policy.requiereLetraNumeroAdmin ? ', con letras y números' : ''}.`
    : `Mínimo ${policy.minUsuario} caracteres.`;
}

/**
 * Replica en el frontend la política de contraseñas leída del backend (solo ayuda UX;
 * el backend valida siempre). Devuelve el mensaje de error si no cumple, o null si es válida.
 */
export function validatePasswordPolicy(
  role: string | null | undefined,
  password: string,
  policy?: PasswordPolicyConfig | null,
): string | null {
  if (!policy) return null;
  const trimmed = password.trim();
  if (isAdminRole(role)) {
    const hasLetter = /\p{L}/u.test(trimmed);
    const hasDigit = /\d/.test(trimmed);
    if (policy.requiereLetraNumeroAdmin) {
      if (trimmed.length < policy.minAdmin || !hasLetter || !hasDigit) {
        return `La contraseña de un administrador debe tener al menos ${policy.minAdmin} caracteres, con letras y números.`;
      }
      return null;
    }
    if (trimmed.length < policy.minAdmin) {
      return `La contraseña de un administrador debe tener al menos ${policy.minAdmin} caracteres.`;
    }
    return null;
  }

  if (trimmed.length < policy.minUsuario) {
    return `La contraseña debe tener al menos ${policy.minUsuario} caracteres.`;
  }
  return null;
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailFormat(email: string): boolean {
  return EMAIL_FORMAT_REGEX.test(email.trim());
}
