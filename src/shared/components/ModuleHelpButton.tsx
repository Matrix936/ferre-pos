import { useMemo, useState } from 'react';
import {
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  HelpOutlined as HelpOutlineIcon,
  InfoOutlined as InfoOutlinedIcon,
  TaskAltOutlined as TaskAltOutlinedIcon,
} from '@mui/icons-material';
import { moduleHelpContent } from '../moduleHelp/moduleHelpContent';

interface ModuleHelpButtonProps {
  moduleId: string;
  size?: 'small' | 'medium';
}

export function ModuleHelpButton({ moduleId, size = 'small' }: ModuleHelpButtonProps) {
  const [open, setOpen] = useState(false);
  const content = useMemo(() => moduleHelpContent[moduleId], [moduleId]);

  if (!content) return null;

  return (
    <>
      <Tooltip title="¿Cómo funciona este módulo?">
        <IconButton
          size={size}
          onClick={() => setOpen(true)}
          sx={{
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: 'background.paper',
            color: 'text.secondary',
            '&:hover': {
              bgcolor: 'action.hover',
              borderColor: 'action.selected',
            },
          }}
        >
          <HelpOutlineIcon fontSize={size === 'small' ? 'small' : 'medium'} />
        </IconButton>
      </Tooltip>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pr: 6 }}>
          <InfoOutlinedIcon color="primary" />
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              {content.title}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Guía rápida del módulo
            </Typography>
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body1" sx={{ mb: 2 }}>
            {content.summary}
          </Typography>
          <List disablePadding>
            {content.points.map((point, index) => (
              <ListItem key={`${moduleId}-${index}`} disableGutters sx={{ alignItems: 'flex-start', py: 0.75 }}>
                <ListItemIcon sx={{ minWidth: 30, mt: 0.25 }}>
                  <TaskAltOutlinedIcon color="primary" fontSize="small" />
                </ListItemIcon>
                <ListItemText primary={<Typography variant="body2" color="text.primary">{point}</Typography>} />
              </ListItem>
            ))}
          </List>
        </DialogContent>
      </Dialog>
    </>
  );
}
