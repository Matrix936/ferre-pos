import { cloneElement, ReactElement } from 'react';
import { Box, Typography } from '@mui/material';

interface EmptyStateProps {
  icon: ReactElement;
  title: string;
  message?: string;
}

export function EmptyState({ icon, title, message }: EmptyStateProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.25, my: 4 }}>
      <Box sx={{ opacity: 0.2, lineHeight: 1, color: 'text.secondary' }}>
        {cloneElement(icon, { sx: { fontSize: 72 } } as any)}
      </Box>
      <Typography variant="body1" sx={{ fontWeight: 600, color: 'text.secondary' }}>{title}</Typography>
      {message && <Typography variant="caption" color="text.secondary">{message}</Typography>}
    </Box>
  );
}
