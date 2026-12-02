import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import { EngineMetrics, ScalePoint, WorkloadId } from '../data/benchmarkModel';

interface EnginePathVisualizerProps {
  workload: WorkloadId;
  scale: ScalePoint;
  hbaseMetrics: EngineMetrics;
  mysqlMetrics: EngineMetrics;
}

interface StepNode {
  title: string;
  hbaseStage: string;
  hbaseDetail: string;
  hbaseCost: string;
  mysqlStage: string;
  mysqlDetail: string;
  mysqlCost: string;
}

function getPipelineSteps(
  workload: WorkloadId,
  scale: ScalePoint,
  hbase: EngineMetrics,
  mysql: EngineMetrics
): StepNode[] {
  const isColdMysql = mysql.bufferHitPct < 75;

  if (workload === 'write_heavy' || workload === 'balanced_oltp') {
    return [
      {
        title: '1. Client Routing',
        hbaseStage: 'ZooKeeper + Meta Cache',
        hbaseDetail: 'Routes RowKey directly to target RegionServer shard.',
        hbaseCost: '0.1 ms',
        mysqlStage: 'Primary Connection Pool',
        mysqlDetail: 'Routes write query to single primary InnoDB coordinator.',
        mysqlCost: '0.1 ms',
      },
      {
        title: '2. Durability Log',
        hbaseStage: 'HLog (HDFS Sequential WAL)',
        hbaseDetail: 'Appends mutation sequentially to distributed WAL blocks.',
        hbaseCost: '0.6 ms',
        mysqlStage: 'InnoDB Redo + Undo Log',
        mysqlDetail: 'Records transaction Redo entry & MVCC Undo pointer.',
        mysqlCost: isColdMysql ? '1.8 ms' : '0.4 ms',
      },
      {
        title: '3. Memory Structure',
        hbaseStage: 'MemStore (Skip-List RAM)',
        hbaseDetail: 'Inserts sorted key-value cell in RAM; O(1) amortized.',
        hbaseCost: '0.2 ms',
        mysqlStage: `Buffer Pool (${mysql.bufferHitPct}% hit)`,
        mysqlDetail: isColdMysql
          ? 'Evicts cold 16KB pages to load target B+Tree leaf page.'
          : 'Mutates cached 16KB B+Tree leaf page directly in RAM.',
        mysqlCost: isColdMysql ? `${(mysql.p99LatencyMs * 0.45).toFixed(1)} ms` : '0.3 ms',
      },
      {
        title: '4. Disk Persistence',
        hbaseStage: 'Async HFile Flush & Compaction',
        hbaseDetail: `Flushes immutable 64KB blocks to HDFS (${hbase.writeAmp}× write amp).`,
        hbaseCost: `${hbase.p99LatencyMs} ms p99`,
        mysqlStage: 'Page Split + Doublewrite Flush',
        mysqlDetail: isColdMysql
          ? `Random page splits + secondary index writes (${mysql.writeAmp}× write amp).`
          : `Background checkpoint flushes dirty pages (${mysql.writeAmp}× write amp).`,
        mysqlCost: `${mysql.p99LatencyMs} ms p99`,
      },
    ];
  }

  if (workload === 'complex_joins') {
    return [
      {
        title: '1. Query Parse & Plan',
        hbaseStage: 'Client Scan Builder',
        hbaseDetail: 'No SQL optimizer; client dispatches parallel Region scanners.',
        hbaseCost: '0.4 ms',
        mysqlStage: 'Cost-Based Query Optimizer',
        mysqlDetail: 'Selects composite B+Tree join order & index intersection.',
        mysqlCost: '0.2 ms',
      },
      {
        title: '2. Index Lookup',
        hbaseStage: 'RowKey Prefix Only',
        hbaseDetail: `No native secondary index across ${scale.rowsLabel} rows; scans Regions.`,
        hbaseCost: `${(hbase.p99LatencyMs * 0.45).toFixed(1)} ms`,
        mysqlStage: 'Secondary B+Tree Probe',
        mysqlDetail: `Traverses 3–4 B+Tree levels (${mysql.bufferHitPct}% Buffer Pool hit).`,
        mysqlCost: isColdMysql ? `${(mysql.p99LatencyMs * 0.4).toFixed(1)} ms` : '0.9 ms',
      },
      {
        title: '3. Join Execution',
        hbaseStage: 'Client / Coprocessor Hash Join',
        hbaseDetail: 'Streams raw rows over network to merge foreign keys.',
        hbaseCost: `${(hbase.p99LatencyMs * 0.4).toFixed(1)} ms`,
        mysqlStage: 'InnoDB Nested-Loop / Hash Join',
        mysqlDetail: 'Executes join inside engine using cached index pages.',
        mysqlCost: isColdMysql ? `${(mysql.p99LatencyMs * 0.35).toFixed(1)} ms` : '1.8 ms',
      },
      {
        title: '4. Result Assembly',
        hbaseStage: 'Client Aggregation',
        hbaseDetail: 'High network serialization & GC pressure at large scale.',
        hbaseCost: `${hbase.p99LatencyMs} ms p99`,
        mysqlStage: 'Streaming Result Set',
        mysqlDetail: 'Returns ordered, joined projection with ACID snapshot.',
        mysqlCost: `${mysql.p99LatencyMs} ms p99`,
      },
    ];
  }

  // Point lookup or range scan
  return [
    {
      title: '1. Metadata Routing',
      hbaseStage: 'Client Meta Location Cache',
      hbaseDetail: `Pinpoints exact RegionServer among ${scale.rowsLabel} rows.`,
      hbaseCost: '0.2 ms',
      mysqlStage: 'InnoDB Index Root Lookup',
      mysqlDetail: 'Reads pinned B+Tree root page in Buffer Pool.',
      mysqlCost: '0.1 ms',
    },
    {
      title: '2. Negative Filter / Branch',
      hbaseStage: 'In-Memory Bloom Filters',
      hbaseDetail: 'Prunes HFiles that cannot contain the target RowKey.',
      hbaseCost: '0.3 ms',
      mysqlStage: 'B+Tree Internal Nodes',
      mysqlDetail: 'Walks 3–4 internal branch levels to locate leaf page.',
      mysqlCost: '0.3 ms',
    },
    {
      title: '3. Cache Check',
      hbaseStage: `BlockCache (${hbase.bufferHitPct}% hit)`,
      hbaseDetail: 'Checks LRU/BucketCache for 64KB compressed data block.',
      hbaseCost: `${(hbase.p50LatencyMs * 0.6).toFixed(1)} ms`,
      mysqlStage: `Buffer Pool (${mysql.bufferHitPct}% hit)`,
      mysqlDetail: isColdMysql
        ? 'Cache miss forces random 16KB page read from NVMe/SSD.'
        : 'Serves 16KB leaf page directly from primary RAM.',
      mysqlCost: isColdMysql ? `${(mysql.p99LatencyMs * 0.65).toFixed(1)} ms` : '0.3 ms',
    },
    {
      title: '4. Data Retrieval',
      hbaseStage: 'MemStore + HFile Merge',
      hbaseDetail: 'Returns latest timestamped cell or sequential prefix stream.',
      hbaseCost: `${hbase.p99LatencyMs} ms p99`,
      mysqlStage: 'MVCC Row Read',
      mysqlDetail: 'Verifies transaction visibility and returns row columns.',
      mysqlCost: `${mysql.p99LatencyMs} ms p99`,
    },
  ];
}

export function EnginePathVisualizer({
  workload,
  scale,
  hbaseMetrics,
  mysqlMetrics,
}: EnginePathVisualizerProps) {
  const [activeStep, setActiveStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);

  const steps = getPipelineSteps(workload, scale, hbaseMetrics, mysqlMetrics);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setActiveStep((prev) => (prev + 1) % steps.length);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [isPlaying, steps.length]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Execution Path Simulation ({scale.rowsLabel} Rows · {scale.sizeLabel})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Step-by-step storage engine traversal showing where latency and I/O accumulate
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pause
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Play
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveStep((prev) => (prev + 1) % steps.length);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
            Step
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveStep(0);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {/* Step Selector Rail */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-5">
        {steps.map((step, idx) => {
          const isCurrent = idx === activeStep;
          return (
            <button
              key={step.title}
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setActiveStep(idx);
              }}
              className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                isCurrent
                  ? 'border-slate-900 bg-slate-900 text-white font-semibold'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span className="block truncate">{step.title}</span>
            </button>
          );
        })}
      </div>

      {/* Side-by-Side Execution Flow Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* HBase Path */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/60">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-600" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-900">Apache HBase (LSM-Tree)</span>
            </div>
            <span className="text-xs font-mono tabular-nums font-semibold text-sky-700">
              {steps[activeStep].hbaseCost}
            </span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{steps[activeStep].hbaseStage}</p>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            {steps[activeStep].hbaseDetail}
          </p>
        </div>

        {/* MySQL Path */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/60">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rotate-45 bg-amber-600" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-900">MySQL InnoDB (B+Tree)</span>
            </div>
            <span className="text-xs font-mono tabular-nums font-semibold text-amber-700">
              {steps[activeStep].mysqlCost}
            </span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{steps[activeStep].mysqlStage}</p>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            {steps[activeStep].mysqlDetail}
          </p>
        </div>
      </div>
    </div>
  );
}
