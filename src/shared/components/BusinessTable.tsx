import {
  Paper,
  TableContainer,
  Table,
  TableHead,
  TableRow,
  TableCell,
  type SxProps,
  type Theme,
} from '@mui/material';
import type { ReactNode } from 'react';

export interface BusinessTableHeader {
  label: string;
  align?: 'left' | 'center' | 'right';
  width?: number | string;
  sx?: SxProps<Theme>;
}

interface BusinessTableProps {
  headers: BusinessTableHeader[];
  children: ReactNode;
  size?: 'small' | 'medium';
  minWidth?: number | string;
  sx?: SxProps<Theme>;
  stickyHeader?: boolean;
  maxHeight?: number | string;
}

export function BusinessTable({
  headers,
  children,
  size = 'small',
  minWidth,
  sx,
  stickyHeader,
  maxHeight,
}: BusinessTableProps) {
  return (
    <TableContainer
      component={Paper}
      elevation={0}
      sx={{
        borderRadius: 2,
        border: '1px solid',
        borderColor: 'divider',
        overflow: 'hidden',
        maxHeight: stickyHeader ? maxHeight ?? 600 : undefined,
      }}
    >
      <Table
        size={size}
        stickyHeader={stickyHeader}
        sx={{ minWidth, ...sx }}
      >
        <TableHead>
          <TableRow>
            {headers.map((h, i) => (
              <TableCell
                key={i}
                align={h.align ?? 'center'}
                sx={{ fontWeight: 600, width: h.width, ...h.sx }}
              >
                {h.label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        {children}
      </Table>
    </TableContainer>
  );
}
