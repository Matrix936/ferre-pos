import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Role } from "../types";

interface RoleGuardProps {
  children: React.ReactNode;
  allowedRoles: Role[];
}

export function RoleGuard({ children, allowedRoles }: RoleGuardProps) {
  const { user, isAuthenticated } = useAuth();

  // Mientras AuthProvider resuelve la sesión inicial, evitamos un parpadeo de rutas.
  if (!isAuthenticated || !user) {
    return null;
  }

  const normalizedRole = String(user.role).trim().toUpperCase() as Role;

  if (!allowedRoles.includes(normalizedRole)) {
    return <Navigate to="/" replace state={{ permissionDenied: true }} />;
  }

  return <>{children}</>;
}
