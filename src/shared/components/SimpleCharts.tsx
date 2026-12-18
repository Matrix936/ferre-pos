import { Box, Paper, Stack, Typography, alpha, useTheme } from '@mui/material';
import BarChartOutlined from '@mui/icons-material/BarChartOutlined';
import { ReactNode, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ChartDatum {
  label: string;
  value: number;
  color?: string;
}

interface ChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  formatValue?: (value: number) => string;
  height?: number;
}

const defaultFormat = (value: number) => Number(value || 0).toLocaleString('es-MX');
const chartColors = ['#2563EB', '#16A34A', '#F59E0B', '#7C3AED', '#EF4444', '#0891B2'];

export function SimpleBarChart({ title, subtitle, data, formatValue = defaultFormat, height = 260 }: ChartProps) {
  const theme = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const cleanData = data.filter((item) => Number(item.value || 0) > 0).slice(0, 8);
  const accentTones = [1, 0.82, 0.66, 0.52, 0.4, 0.3];
  const chartData = cleanData.map((item, index) => ({
    ...item,
    color: item.color ?? alpha(theme.palette.primary.main, accentTones[index % accentTones.length]),
    shortLabel: shortenLabel(item.label),
  }));

  return (
    <ChartCard title={title} subtitle={subtitle}>
      {chartData.length === 0 ? (
        <EmptyChart height={height} />
      ) : !mounted ? (
        <Box sx={{ height }} />
      ) : (
        <Box sx={{ height }}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={chartData} layout="vertical" margin={{ top: 6, right: 14, left: 0, bottom: 2 }} barCategoryGap={12}>
              <CartesianGrid horizontal={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={165}
                axisLine={false}
                tickLine={false}
                tick={({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value?: string } }) => (
                  <text
                    x={Number(x ?? 0)}
                    y={Number(y ?? 0)}
                    dy={4}
                    textAnchor="end"
                    fill={theme.palette.text.secondary}
                    fontSize={12}
                    fontWeight={600}
                  >
                    {String(payload?.value ?? '')}
                  </text>
                )}
              />
              <Tooltip
                cursor={{ fill: alpha(theme.palette.primary.main, 0.06) }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0].payload as ChartDatum;
                  return <ChartTooltip label={item.label} value={formatValue(item.value)} />;
                }}
              />
              <Bar dataKey="value" radius={[0, 8, 8, 0]} maxBarSize={16}>
                {chartData.map((item) => (
                  <Cell key={item.label} fill={item.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}
    </ChartCard>
  );
}

export function SimpleDonutChart({ title, subtitle, data, formatValue = defaultFormat, height = 260 }: ChartProps) {
  const theme = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const cleanData = data
    .filter((item) => Number(item.value || 0) > 0)
    .map((item, index) => ({ ...item, color: item.color ?? chartColors[index % chartColors.length] }));
  const total = cleanData.reduce((sum, item) => sum + item.value, 0);

  return (
    <ChartCard title={title} subtitle={subtitle}>
      {total <= 0 ? (
        <EmptyChart height={height} />
      ) : !mounted ? (
        <Box sx={{ minHeight: height }} />
      ) : (
        <Box sx={{ minHeight: height, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '170px 1fr' }, gap: 2, alignItems: 'center' }}>
          <Box sx={{ height: 170, position: 'relative' }}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart>
                <Pie
                  data={cleanData}
                  dataKey="value"
                  nameKey="label"
                  innerRadius={54}
                  outerRadius={76}
                  paddingAngle={2}
                  stroke={theme.palette.background.paper}
                  strokeWidth={3}
                >
                  {cleanData.map((item) => (
                    <Cell key={item.label} fill={item.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as ChartDatum;
                    return <ChartTooltip label={item.label} value={formatValue(item.value)} />;
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
                textAlign: 'center',
              }}
            >
              <Box>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800 }}>
                  Total
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 900 }}>
                  {formatValue(total)}
                </Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={1}>
            {cleanData.map((item) => {
              const pct = total > 0 ? (item.value / total) * 100 : 0;
              return (
                <Box key={item.label} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: item.color, flexShrink: 0 }} />
                  <Typography variant="body2" sx={{ flex: 1, fontWeight: 700 }} noWrap>
                    {item.label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800 }}>
                    {pct.toFixed(0)}%
                  </Typography>
                </Box>
              );
            })}
          </Stack>
        </Box>
      )}
    </ChartCard>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <Paper
      elevation={0}
      sx={(theme) => ({
        p: 2.25,
        borderRadius: '20px',
        border: '1px solid',
        borderColor: 'divider',
        boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 4px 18px rgba(16,24,40,0.05)',
        height: '100%',
      })}
    >
      <Box sx={{ mb: 1.5 }}>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{
            display: 'block',
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          {title}
        </Typography>
        {subtitle && (
          <Typography variant="caption" color="text.secondary">
            {subtitle}
          </Typography>
        )}
      </Box>
      {children}
    </Paper>
  );
}

function ChartTooltip({ label, value }: { label: string; value: string }) {
  return (
    <Paper elevation={6} sx={{ px: 1.25, py: 1, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', maxWidth: 220 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 900 }}>
        {value}
      </Typography>
    </Paper>
  );
}

function EmptyChart({ height }: { height: number }) {
  return (
    <Box sx={{ minHeight: height, display: 'grid', placeItems: 'center' }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
        <BarChartOutlined sx={{ fontSize: 48, opacity: 0.25, color: 'text.secondary' }} />
        <Typography variant="body2" color="text.secondary">
          Sin datos para graficar.
        </Typography>
      </Box>
    </Box>
  );
}

function shortenLabel(label: string) {
  const clean = label.trim().replace(/\s+/g, ' ');
  if (clean.length <= 22) return clean;
  return `${clean.slice(0, 21).trimEnd()}…`;
}
