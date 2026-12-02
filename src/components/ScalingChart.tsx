import { useMemo, useState } from 'react';
import {
  MetricView,
  ScaleComparisonPoint,
  formatNumber,
} from '../data/benchmarkModel';

interface ScalingChartProps {
  curve: ScaleComparisonPoint[];
  selectedScaleIndex: number;
  onSelectScale: (index: number) => void;
  metricView: MetricView;
  onChangeMetricView: (view: MetricView) => void;
}

const CHART_WIDTH = 760;
const CHART_HEIGHT = 310;
const PAD = { top: 24, right: 28, bottom: 44, left: 66 };

export function ScalingChart({
  curve,
  selectedScaleIndex,
  onSelectScale,
  metricView,
  onChangeMetricView,
}: ScalingChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const activeIndex = hoveredIndex ?? selectedScaleIndex;

  const plotW = CHART_WIDTH - PAD.left - PAD.right;
  const plotH = CHART_HEIGHT - PAD.top - PAD.bottom;

  const { maxVal, yTicks, getValue, formatVal, unitLabel, crossoverIndex } = useMemo(() => {
    const getter = (pt: ScaleComparisonPoint, engine: 'hbase' | 'mysql') => {
      if (metricView === 'throughput') return pt[engine].throughputOps;
      if (metricView === 'latency') return pt[engine].p99LatencyMs;
      return pt[engine].writeAmp;
    };

    const allValues = curve.flatMap((pt) => [getter(pt, 'hbase'), getter(pt, 'mysql')]);
    const rawMax = Math.max(...allValues, 10);
    const niceMax =
      metricView === 'throughput'
        ? Math.ceil(rawMax / 20_000) * 20_000 || Math.ceil(rawMax * 1.15)
        : metricView === 'latency'
          ? Math.ceil(rawMax / 25) * 25 || Math.ceil(rawMax * 1.15)
          : Math.ceil(rawMax / 5) * 5;

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(niceMax * t));

    // Find first index where HBase overtakes MySQL (higher throughput, or lower latency/writeAmp)
    let crossIdx: number | null = null;
    for (let i = 1; i < curve.length; i++) {
      const prevH = getter(curve[i - 1], 'hbase');
      const prevM = getter(curve[i - 1], 'mysql');
      const currH = getter(curve[i], 'hbase');
      const currM = getter(curve[i], 'mysql');
      if (metricView === 'throughput') {
        if (prevH <= prevM && currH > currM) {
          crossIdx = i;
          break;
        }
      } else {
        if (prevH >= prevM && currH < currM) {
          crossIdx = i;
          break;
        }
      }
    }

    const fmt = (v: number) => {
      if (metricView === 'throughput') return `${formatNumber(v)} ops/s`;
      if (metricView === 'latency') return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ms`;
      return `${v.toFixed(1)}×`;
    };

    const unit =
      metricView === 'throughput'
        ? 'Throughput (ops/sec, higher is better)'
        : metricView === 'latency'
          ? 'p99 Tail Latency (ms, lower is better)'
          : 'Write Amplification Factor (×, lower is better)';

    return {
      maxVal: niceMax,
      yTicks: ticks,
      getValue: getter,
      formatVal: fmt,
      unitLabel: unit,
      crossoverIndex: crossIdx,
    };
  }, [curve, metricView]);

  const xFor = (idx: number) => PAD.left + (idx / (curve.length - 1)) * plotW;
  const yFor = (val: number) => PAD.top + plotH - (Math.min(val, maxVal) / maxVal) * plotH;

  const hbasePath = curve
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(getValue(pt, 'hbase')).toFixed(1)}`)
    .join(' ');
  const mysqlPath = curve
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(getValue(pt, 'mysql')).toFixed(1)}`)
    .join(' ');

  const activePoint = curve[activeIndex];
  const activeHVal = getValue(activePoint, 'hbase');
  const activeMVal = getValue(activePoint, 'mysql');

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Scaling Trajectory Across Dataset Size
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{unitLabel}</p>
        </div>

        <div
          role="tablist"
          aria-label="Chart metric view"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          {(
            [
              { id: 'throughput', label: 'Throughput' },
              { id: 'latency', label: 'p99 Latency' },
              { id: 'writeAmp', label: 'Write Amp' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={metricView === tab.id}
              onClick={() => onChangeMetricView(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricView === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Dual-coded Legend + Active Point Readout */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-2 border-b border-slate-100 text-xs">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="inline-block w-3 h-3 rounded-full bg-sky-600 shrink-0" aria-hidden="true" />
            <span className="font-medium text-slate-800">Apache HBase (LSM-Tree)</span>
            <span className="font-mono tabular-nums font-semibold text-sky-700">
              {formatVal(activeHVal)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block w-3 h-3 rotate-45 bg-amber-600 shrink-0" aria-hidden="true" />
            <span className="font-medium text-slate-800">MySQL InnoDB (B+Tree)</span>
            <span className="font-mono tabular-nums font-semibold text-amber-700">
              {formatVal(activeMVal)}
            </span>
          </div>
        </div>

        <div className="text-slate-500 font-mono tabular-nums">
          Inspecting: <span className="text-slate-900 font-semibold">{activePoint.scale.rowsLabel} rows</span>{' '}
          ({activePoint.scale.sizeLabel})
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="w-full h-auto min-w-[540px] select-none"
          role="img"
          aria-label={`Line chart comparing HBase and MySQL ${metricView} from 1M to 10B rows`}
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={CHART_WIDTH - PAD.right}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />
                <text
                  x={PAD.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[11px] font-mono tabular-nums"
                >
                  {metricView === 'throughput'
                    ? formatNumber(tick)
                    : metricView === 'latency'
                      ? `${tick}ms`
                      : `${tick}×`}
                </text>
              </g>
            );
          })}

          {/* Crossover Threshold Marker */}
          {crossoverIndex !== null && (
            <g>
              <line
                x1={xFor(crossoverIndex)}
                y1={PAD.top}
                x2={xFor(crossoverIndex)}
                y2={CHART_HEIGHT - PAD.bottom}
                stroke="#0f172a"
                strokeWidth={1}
                strokeDasharray="4 4"
                opacity={0.35}
              />
              <text
                x={Math.min(xFor(crossoverIndex) + 6, CHART_WIDTH - PAD.right - 125)}
                y={PAD.top + 12}
                className="fill-slate-700 text-[10px] font-medium"
              >
                Scale crossover ({curve[crossoverIndex].scale.rowsLabel})
              </text>
            </g>
          )}

          {/* Selected / Active vertical guide */}
          <line
            x1={xFor(activeIndex)}
            y1={PAD.top}
            x2={xFor(activeIndex)}
            y2={CHART_HEIGHT - PAD.bottom}
            stroke="#94a3b8"
            strokeWidth={1.5}
          />

          {/* Curves */}
          <path
            d={mysqlPath}
            fill="none"
            stroke="#d97706"
            strokeWidth={2.5}
            strokeDasharray="6 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={hbasePath}
            fill="none"
            stroke="#0284c7"
            strokeWidth={2.75}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Data Points & Interactive Hit Targets */}
          {curve.map((pt, i) => {
            const cx = xFor(i);
            const hy = yFor(getValue(pt, 'hbase'));
            const my = yFor(getValue(pt, 'mysql'));
            const isSelected = i === selectedScaleIndex;
            const isHovered = i === activeIndex;

            return (
              <g
                key={pt.scale.rowsLabel}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
                onClick={() => onSelectScale(i)}
              >
                {/* Invisible wide column hit area */}
                <rect
                  x={cx - plotW / (curve.length * 2)}
                  y={PAD.top}
                  width={plotW / curve.length}
                  height={plotH + PAD.bottom}
                  fill="transparent"
                />

                {/* MySQL Diamond marker */}
                <polygon
                  points={`${cx},${my - (isHovered ? 6 : 4.5)} ${cx + (isHovered ? 6 : 4.5)},${my} ${cx},${my + (isHovered ? 6 : 4.5)} ${cx - (isHovered ? 6 : 4.5)},${my}`}
                  fill={isSelected || isHovered ? '#d97706' : '#ffffff'}
                  stroke="#d97706"
                  strokeWidth={2}
                />

                {/* HBase Circle marker */}
                <circle
                  cx={cx}
                  cy={hy}
                  r={isHovered ? 6 : 4.5}
                  fill={isSelected || isHovered ? '#0284c7' : '#ffffff'}
                  stroke="#0284c7"
                  strokeWidth={2}
                />

                {/* X-axis Labels */}
                <text
                  x={cx}
                  y={CHART_HEIGHT - PAD.bottom + 18}
                  textAnchor="middle"
                  className={`text-[11px] font-mono tabular-nums ${
                    isSelected ? 'fill-slate-900 font-semibold' : 'fill-slate-500'
                  }`}
                >
                  {pt.scale.rowsLabel}
                </text>
                <text
                  x={cx}
                  y={CHART_HEIGHT - PAD.bottom + 32}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {pt.scale.sizeLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Bottleneck comparison footer for inspected scale */}
      <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="flex items-start gap-2.5">
          <span className="mt-1 inline-block w-2 h-2 rounded-full bg-sky-600 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-semibold text-slate-900">HBase Primary Constraint: </span>
            <span className="text-slate-600">{activePoint.hbase.bottleneck}</span>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <span className="mt-1 inline-block w-2 h-2 rotate-45 bg-amber-600 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-semibold text-slate-900">MySQL Primary Constraint: </span>
            <span className="text-slate-600">{activePoint.mysql.bottleneck}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
