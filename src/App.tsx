import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { ArchitectureExplorer } from './components/ArchitectureExplorer';
import { BenchmarkTable } from './components/BenchmarkTable';
import { DecisionMatrix } from './components/DecisionMatrix';
import { EnginePathVisualizer } from './components/EnginePathVisualizer';
import { ScalingChart } from './components/ScalingChart';
import { TopBar } from './components/TopBar';
import {
  MetricView,
  SCALE_POINTS,
  SimulationConfig,
  WORKLOAD_PROFILES,
  computeFullCurve,
  formatNumber,
  generateReportCsv,
} from './data/benchmarkModel';

const DEFAULT_CONFIG: SimulationConfig = {
  scaleIndex: 5, // 1B rows (1 TB)
  workload: 'write_heavy',
  clusterNodes: 8,
  ramPerNodeGb: 64,
  syncDurability: true,
};

export default function App() {
  const [config, setConfig] = useState<SimulationConfig>(DEFAULT_CONFIG);
  const [metricView, setMetricView] = useState<MetricView>('throughput');

  const curve = useMemo(
    () =>
      computeFullCurve({
        workload: config.workload,
        clusterNodes: config.clusterNodes,
        ramPerNodeGb: config.ramPerNodeGb,
        syncDurability: config.syncDurability,
      }),
    [config.workload, config.clusterNodes, config.ramPerNodeGb, config.syncDurability]
  );

  const selectedPoint = curve[config.scaleIndex] ?? curve[0];
  const activeWorkload =
    WORKLOAD_PROFILES.find((w) => w.id === config.workload) ?? WORKLOAD_PROFILES[0];

  const throughputRatio =
    selectedPoint.hbase.throughputOps >= selectedPoint.mysql.throughputOps
      ? `${(selectedPoint.hbase.throughputOps / Math.max(1, selectedPoint.mysql.throughputOps)).toFixed(1)}× faster HBase`
      : `${(selectedPoint.mysql.throughputOps / Math.max(1, selectedPoint.hbase.throughputOps)).toFixed(1)}× faster MySQL`;

  const latencyDelta =
    selectedPoint.hbase.p99LatencyMs <= selectedPoint.mysql.p99LatencyMs
      ? `${(selectedPoint.mysql.p99LatencyMs / Math.max(0.1, selectedPoint.hbase.p99LatencyMs)).toFixed(1)}× lower HBase p99`
      : `${(selectedPoint.hbase.p99LatencyMs / Math.max(0.1, selectedPoint.mysql.p99LatencyMs)).toFixed(1)}× lower MySQL p99`;

  const handleExportReport = () => {
    const csv = generateReportCsv(config);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hbase-vs-mysql-${config.workload}-${config.clusterNodes}nodes.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar onExportReport={handleExportReport} />

      <main className="max-w-[1280px] mx-auto px-6 pb-20">
        {/* Hero Header */}
        <section id="simulator" className="pt-10 pb-8">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Apache HBase 2.x (LSM-Tree)</span>
            <span aria-hidden="true">·</span>
            <span>MySQL 8.0 InnoDB (B+Tree)</span>
            <span aria-hidden="true">·</span>
            <span>1M to 10B Row Simulation</span>
          </div>

          <div className="mt-3 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="max-w-3xl">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
                HBase vs MySQL Performance on Large Datasets
              </h1>
              <p className="text-base text-slate-600 mt-2.5 leading-relaxed max-w-2xl">
                Explore where InnoDB&rsquo;s single-node B+Tree buffer pool saturates and how
                HBase&rsquo;s distributed LSM-Tree handles multi-terabyte write, lookup, scan, and
                join workloads.
              </p>
            </div>

            <div className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
              Active Workload: <span className="text-slate-900 font-medium">{activeWorkload.ycsbEquivalent}</span>
            </div>
          </div>

          {/* Two-Zone Interactive Simulator */}
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Zone: Visual Stage (Chart + Execution Path Visualizer) */}
            <div className="lg:col-span-8 space-y-6">
              <ScalingChart
                curve={curve}
                selectedScaleIndex={config.scaleIndex}
                onSelectScale={(idx) => setConfig((prev) => ({ ...prev, scaleIndex: idx }))}
                metricView={metricView}
                onChangeMetricView={setMetricView}
              />

              <EnginePathVisualizer
                workload={config.workload}
                scale={selectedPoint.scale}
                hbaseMetrics={selectedPoint.hbase}
                mysqlMetrics={selectedPoint.mysql}
              />
            </div>

            {/* Right Zone: Control & Telemetry Deck */}
            <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900">Simulation Parameters</h2>
                <button
                  type="button"
                  onClick={() => setConfig(DEFAULT_CONFIG)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Reset
                </button>
              </div>

              {/* Workload Selector */}
              <div>
                <p className="text-xs font-semibold text-slate-700 mb-2">Workload Profile</p>
                <div className="space-y-1.5">
                  {WORKLOAD_PROFILES.map((wf) => {
                    const active = wf.id === config.workload;
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, workload: wf.id }))}
                        className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          active
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">{wf.name}</span>
                          <span
                            className={`font-mono text-[11px] shrink-0 ${
                              active ? 'text-slate-300' : 'text-slate-400'
                            }`}
                          >
                            {wf.shortLabel}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                  {activeWorkload.description}
                </p>
              </div>

              {/* Scale Slider */}
              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="scale-slider" className="font-semibold text-slate-700">
                    Dataset Scale
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {selectedPoint.scale.rowsLabel} rows ({selectedPoint.scale.sizeLabel})
                  </span>
                </div>
                <input
                  id="scale-slider"
                  type="range"
                  min={0}
                  max={SCALE_POINTS.length - 1}
                  step={1}
                  value={config.scaleIndex}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, scaleIndex: Number(e.target.value) }))
                  }
                  className="w-full"
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
                  <span>1M (1 GB)</span>
                  <span>100M (100 GB)</span>
                  <span>10B (10 TB)</span>
                </div>
              </div>

              {/* Cluster Nodes Slider */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="nodes-slider" className="font-semibold text-slate-700">
                    Cluster Nodes
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {config.clusterNodes} {config.clusterNodes === 1 ? 'node' : 'nodes'}
                  </span>
                </div>
                <input
                  id="nodes-slider"
                  type="range"
                  min={1}
                  max={32}
                  step={1}
                  value={config.clusterNodes}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, clusterNodes: Number(e.target.value) }))
                  }
                  className="w-full"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  HBase shards writes across RegionServers; MySQL scales writes on 1 primary +{' '}
                  {Math.max(0, config.clusterNodes - 1)} read replicas.
                </p>
              </div>

              {/* RAM per Node Slider */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="ram-slider" className="font-semibold text-slate-700">
                    RAM per Node (Buffer Pool / Cache)
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {config.ramPerNodeGb} GB
                  </span>
                </div>
                <input
                  id="ram-slider"
                  type="range"
                  min={16}
                  max={256}
                  step={16}
                  value={config.ramPerNodeGb}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, ramPerNodeGb: Number(e.target.value) }))
                  }
                  className="w-full"
                />
              </div>

              {/* Durability Toggle */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div>
                  <p className="text-xs font-semibold text-slate-700">Sync Durability</p>
                  <p className="text-[11px] text-slate-500">HBase WAL flush &amp; InnoDB trx_commit=1</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.syncDurability}
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, syncDurability: !prev.syncDurability }))
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    config.syncDurability
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {config.syncDurability ? 'Strict Sync' : 'Async Flush'}
                </button>
              </div>

              {/* Compact Tabular Readout at Inspected Scale */}
              <div className="pt-4 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-900 mb-3">
                  Readout at {selectedPoint.scale.rowsLabel} Rows ({selectedPoint.scale.sizeLabel})
                </p>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 text-left font-medium">Metric</th>
                      <th className="py-1.5 text-right font-semibold text-sky-700">HBase</th>
                      <th className="py-1.5 text-right font-semibold text-amber-700">MySQL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    <tr>
                      <td className="py-2 font-sans text-slate-600">Throughput</td>
                      <td className="py-2 text-right font-semibold text-slate-900">
                        {formatNumber(selectedPoint.hbase.throughputOps)}/s
                      </td>
                      <td className="py-2 text-right font-semibold text-slate-900">
                        {formatNumber(selectedPoint.mysql.throughputOps)}/s
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-sans text-slate-600">p50 Latency</td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.hbase.p50LatencyMs} ms
                      </td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.mysql.p50LatencyMs} ms
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-sans text-slate-600">p99 Latency</td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.hbase.p99LatencyMs} ms
                      </td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.mysql.p99LatencyMs} ms
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-sans text-slate-600">Cache Hit Ratio</td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.hbase.bufferHitPct}%
                      </td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.mysql.bufferHitPct}%
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-sans text-slate-600">Write Amp</td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.hbase.writeAmp}×
                      </td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.mysql.writeAmp}×
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-sans text-slate-600">Disk Footprint</td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.hbase.storageTb} TB
                      </td>
                      <td className="py-2 text-right text-slate-800">
                        {selectedPoint.mysql.storageTb} TB
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </aside>
          </div>

          {/* Full-Width 4-Column Summary Strip below Hero Split */}
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Throughput Advantage</p>
              <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                {throughputRatio}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                At {selectedPoint.scale.rowsLabel} rows across {config.clusterNodes}{' '}
                {config.clusterNodes === 1 ? 'node' : 'nodes'}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Tail Latency (p99)</p>
              <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                {latencyDelta}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                HBase {selectedPoint.hbase.p99LatencyMs} ms vs MySQL{' '}
                {selectedPoint.mysql.p99LatencyMs} ms
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">MySQL Buffer Pool Hit</p>
              <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                {selectedPoint.mysql.bufferHitPct}%
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {selectedPoint.mysql.bufferHitPct < 75
                  ? 'Spilling to disk I/O (working set exceeds RAM)'
                  : 'Working set fits cleanly in primary RAM'}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Storage Efficiency</p>
              <p className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                {selectedPoint.hbase.storageTb} TB vs {selectedPoint.mysql.storageTb} TB
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Snappy HFile compression vs InnoDB + B+Tree indexes
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: Storage Engine Architecture */}
        <ArchitectureExplorer />

        {/* Section 3: Empirical Reference Benchmark Matrix */}
        <BenchmarkTable />

        {/* Section 4: Workload Decision Matrix */}
        <DecisionMatrix />
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <p>
            StorageBench · Analytical &amp; empirical comparison of Apache HBase (LSM-Tree) and
            MySQL 8.0 InnoDB (B+Tree) on large datasets.
          </p>
          <div className="flex items-center gap-6">
            <a href="#simulator" className="hover:text-slate-900 transition-colors">
              Simulator
            </a>
            <a href="#architecture" className="hover:text-slate-900 transition-colors">
              Architecture
            </a>
            <a href="#benchmarks" className="hover:text-slate-900 transition-colors">
              Benchmarks
            </a>
            <a href="#decision-matrix" className="hover:text-slate-900 transition-colors">
              Decision Matrix
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
