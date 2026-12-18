import React, { useState } from "react";
import { alpha, Box } from "@mui/material";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidebar-collapsed") !== "true";
    } catch {
      return true;
    }
  });

  const closeSidebar = () => {
    // No colapsar al navegar; el usuario controla el estado con la hamburguesa.
  };

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sidebar-collapsed", String(!next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  return (
    <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden', bgcolor: 'background.default', fontFamily: (theme) => theme.typography.fontFamily }}>
      <Sidebar isOpen={sidebarOpen} onClose={closeSidebar} />
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Topbar onToggleSidebar={toggleSidebar} />
        <Box
          component="main"
          sx={{
            flex: 1,
            overflowX: 'hidden',
            overflowY: 'auto',
            backgroundImage: (theme) =>
              `radial-gradient(circle at 0% 0%, ${alpha(theme.palette.primary.main, 0.1)} 0%, transparent 55%)`,
          }}
        >
          <Box sx={{ width: '100%', minHeight: '100%', p: { xs: 2, md: 3 } }}>
            {children}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
