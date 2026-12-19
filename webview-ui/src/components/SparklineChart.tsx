import { Chip } from '@/components/base/badges/chip';
import type { HistoryPoint } from '../types';

interface SparklineChartProps {
  modelName: string;
  history: HistoryPoint[];
  percentage: number;
}

function fmtDuration(ms: number): string {
  if (ms <= 0) return '0m';
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h}h ${mm}m`;
}

export function SparklineChart({ modelName, history, percentage }: SparklineChartProps) {
  if (!history || history.length < 2) {
    return (
      <div className="flex h-20 items-center justify-center rounded-xl border border-separator-border bg-background-inner-default px-3">
        <span className="text-caption-1-medium text-text-tertiary">Collecting 24h samples</span>
      </div>
    );
  }

  const width = 240;
  const height = 80;
  const padL = 2;
  const padR = 4;
  const padT = 6;
  const padB = 6;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const minTime = history[0].timestamp;
  const maxTime = history[history.length - 1].timestamp;
  const timeRange = maxTime - minTime || 1;

  const points = history.map((h) => ({
    x: padL + ((h.timestamp - minTime) / timeRange) * chartW,
    y: padT + ((100 - h.percentage) / 100) * chartH,
    pct: h.percentage,
  }));

  const linePoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPoints = `${linePoints} ${points[points.length - 1].x.toFixed(1)},${padT + chartH} ${points[0].x.toFixed(1)},${padT + chartH}`;
  const lastP = points[points.length - 1];

  const strokeColor =
    percentage < 20 ? 'var(--color-rose-500)' : percentage < 50 ? 'var(--color-amber-500)' : 'var(--color-emerald-500)';

  const minPct = Math.min(...history.map((h) => h.percentage));
  const peakPct = Math.max(...history.map((h) => h.percentage));
  const cycleDrop = Math.max(0, peakPct - history[history.length - 1].percentage);

  const fmtTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  const hoursAgo = Math.round(timeRange / 3600000);
  const windowLabel = timeRange >= 60 * 60 * 1000 ? `${Math.max(1, hoursAgo)}h` : fmtDuration(timeRange);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption-1-medium text-text-tertiary tabular-nums">
          {windowLabel} window · {history.length} pts
        </span>
        <Chip variant="caption" color={cycleDrop >= 50 ? 'yellow' : 'neutral'} className="tabular-nums">
          {cycleDrop > 0 ? `Peak ${peakPct}% · -${cycleDrop}%` : `Min ${minPct}% · Peak ${peakPct}%`}
        </Chip>
      </div>

      <div className="w-full rounded-xl border border-separator-border bg-background-inner-default p-2">
        <div className="flex items-stretch gap-2">
          <div className="flex h-16 shrink-0 flex-col justify-between text-right text-caption-1-medium text-text-tertiary tabular-nums">
            <span>100%</span>
            <span>50%</span>
            <span>0%</span>
          </div>
          <div className="relative h-16 min-w-0 flex-1">
            <svg
              className="block h-full w-full"
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`24-hour quota trend for ${modelName}, currently ${percentage}% remaining`}
            >
              {[0, 50, 100].map((pct) => {
                const y = padT + ((100 - pct) / 100) * chartH;
                return (
                  <line
                    key={pct}
                    x1={0}
                    y1={y.toFixed(1)}
                    x2={width}
                    y2={y.toFixed(1)}
                    stroke="currentColor"
                    strokeOpacity={0.12}
                    strokeWidth={0.75}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              <polygon points={areaPoints} fill={strokeColor} fillOpacity={0.12} />
              <polyline
                points={linePoints}
                fill="none"
                stroke={strokeColor}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span
              aria-hidden
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                left: `${(lastP.x / width) * 100}%`,
                top: `${(lastP.y / height) * 100}%`,
                backgroundColor: strokeColor,
              }}
            />
          </div>
        </div>
        <div className="mt-1 flex justify-between ps-9 text-caption-1-medium text-text-tertiary tabular-nums">
          <span>{fmtTime(minTime)}</span>
          <span>{fmtTime(maxTime)}</span>
        </div>
      </div>
    </div>
  );
}
