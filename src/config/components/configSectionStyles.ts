import type { Theme } from '@mui/material/styles';

export const configPanelSx = {
  p: { xs: 2.5, md: 3 },
  borderRadius: '20px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
  boxShadow: (theme: Theme) =>
    theme.palette.mode === 'dark' ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
  overflow: 'hidden',
};

export const configSectionHeaderSx = {
  display: 'flex',
  alignItems: { xs: 'flex-start', sm: 'center' },
  justifyContent: 'space-between',
  gap: 2,
  flexWrap: 'wrap',
  mb: 3,
};

export const configIconBadgeSx = {
  width: 44,
  height: 44,
  borderRadius: '14px',
  display: 'grid',
  placeItems: 'center',
  bgcolor: 'action.hover',
  color: 'primary.main',
  flex: '0 0 auto',
};

export const configActionButtonSx = {
  minHeight: 42,
  fontWeight: 600,
};
