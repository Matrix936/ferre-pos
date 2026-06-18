import { Suspense, lazy } from 'react';
import { Box, Skeleton } from '@mui/material';
import type { ChartDatum } from './SimpleCharts';

interface ChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  formatValue?: (value: number) => string;
  height?: number;
}

const LazyBarChart = lazy(() =>
  import('./SimpleCharts').then((module) => ({ default: module.SimpleBarChart })),
);

const LazyDonutChart = lazy(() =>
  import('./SimpleCharts').then((module) => ({ default: module.SimpleDonutChart })),
);

function ChartFallback({ height = 260 }: { height?: number }) {
  return (
    <Box
      sx={{
        minHeight: height + 92,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
        p: 2,
      }}
    >
      <Skeleton width="44%" height={28} />
      <Skeleton width="28%" height={18} sx={{ mb: 2 }} />
      <Skeleton variant="rounded" height={height} />
    </Box>
  );
}

export function SimpleBarChart(props: ChartProps) {
  return (
    <Suspense fallback={<ChartFallback height={props.height} />}>
      <LazyBarChart {...props} />
    </Suspense>
  );
}

export function SimpleDonutChart(props: ChartProps) {
  return (
    <Suspense fallback={<ChartFallback height={props.height} />}>
      <LazyDonutChart {...props} />
    </Suspense>
  );
}
