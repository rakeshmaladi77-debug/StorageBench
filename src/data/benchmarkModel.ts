export type WorkloadId =
  | 'write_heavy'
  | 'point_lookup'
  | 'range_scan'
  | 'complex_joins'
  | 'balanced_oltp';

export type MetricView = 'throughput' | 'latency' | 'writeAmp';

export interface WorkloadProfile {
  id: WorkloadId;
  name: string;
  shortLabel: string;
  pattern: string;
  description: string;
  ycsbEquivalent: string;
  hbaseMechanism: string;
  mysqlMechanism: string;
}

export interface SimulationConfig {
  scaleIndex: number; // 0..7 mapping to SCALE_POINTS
  workload: WorkloadId;
  clusterNodes: number; // 1..32
  ramPerNodeGb: number; // 16..256
  syncDurability: boolean;
}

export interface ScalePoint {
  index: number;
  rowsLabel: string;
  rowsCount: number;
  rawSizeGb: number;
  sizeLabel: string;
}

export interface EngineMetrics {
  throughputOps: number;
  p50LatencyMs: number;
  p99LatencyMs: number;
  writeAmp: number;
  storageTb: number;
  bufferHitPct: number;
  bottleneck: string;
}

export interface ScaleComparisonPoint {
  scale: ScalePoint;
  hbase: EngineMetrics;
  mysql: EngineMetrics;
}

export const SCALE_POINTS: ScalePoint[] = [
  { index: 0, rowsLabel: '1M', rowsCount: 1_000_000, rawSizeGb: 1, sizeLabel: '1 GB' },
  { index: 1, rowsLabel: '10M', rowsCount: 10_000_000, rawSizeGb: 10, sizeLabel: '10 GB' },
  { index: 2, rowsLabel: '50M', rowsCount: 50_000_000, rawSizeGb: 50, sizeLabel: '50 GB' },
  { index: 3, rowsLabel: '100M', rowsCount: 100_000_000, rawSizeGb: 100, sizeLabel: '100 GB' },
  { index: 4, rowsLabel: '500M', rowsCount: 500_000_000, rawSizeGb: 500, sizeLabel: '500 GB' },
  { index: 5, rowsLabel: '1B', rowsCount: 1_000_000_000, rawSizeGb: 1000, sizeLabel: '1 TB' },
  { index: 6, rowsLabel: '5B', rowsCount: 5_000_000_000, rawSizeGb: 5000, sizeLabel: '5 TB' },
  { index: 7, rowsLabel: '10B', rowsCount: 10_000_000_000, rawSizeGb: 10000, sizeLabel: '10 TB' },
];

export const WORKLOAD_PROFILES: WorkloadProfile[] = [
  {
    id: 'write_heavy',
    name: 'Write-Heavy Ingestion',
    shortLabel: '95% Write / 5% Read',
    pattern: '95% Put · 5% Get',
    description:
      'High-velocity event streams, IoT telemetry, and append-heavy audit logs where sustained ingest throughput dominates.',
    ycsbEquivalent: 'YCSB Workload A (Ingest Variant)',
    hbaseMechanism:
      'Sequential append to HLog (WAL) + in-memory MemStore sorted skip-list; zero random disk seeks on write.',
    mysqlMechanism:
      'In-place B+Tree leaf mutation triggers page splits, doublewrite buffer flushes, and secondary index updates.',
  },
  {
    id: 'point_lookup',
    name: 'Primary Key Point Lookup',
    shortLabel: '95% Get / 5% Put',
    pattern: '95% Get · 5% Put',
    description:
      'Direct row retrieval by primary identifier (user profiles, session state, feature stores) with tight tail-latency SLAs.',
    ycsbEquivalent: 'YCSB Workload B / C',
    hbaseMechanism:
      'Client caches RegionServer location via Meta; Bloom filters prune HFiles and BlockCache serves hot 64KB blocks.',
    mysqlMechanism:
      '3–4 level Clustered B+Tree traversal inside InnoDB Buffer Pool; sub-millisecond in RAM, degrades on page misses.',
  },
  {
    id: 'range_scan',
    name: 'Time-Series & Prefix Scan',
    shortLabel: '100% Range Scan',
    pattern: '100% Ordered Scan',
    description:
      'Scanning 1,000+ contiguous rows by composite key prefix (e.g., tenantId_timestamp) across multi-terabyte history.',
    ycsbEquivalent: 'YCSB Workload E (Extended)',
    hbaseMechanism:
      'RowKeys sorted lexicographically in contiguous HFiles enable sequential HDFS block streaming across RegionServers.',
    mysqlMechanism:
      'Clustered PK scans stay fast if hot; secondary index scans incur random bookmark lookups into primary pages.',
  },
  {
    id: 'complex_joins',
    name: 'Relational Joins & Aggregates',
    shortLabel: 'Multi-Table Joins',
    pattern: 'Joins · Group By · ACID',
    description:
      'Normalized multi-table OLTP queries using foreign keys, secondary index predicates, and multi-row transactions.',
    ycsbEquivalent: 'TPC-C / Relational OLTP',
    hbaseMechanism:
      'No native server-side joins or secondary indexes; forces full region scans, coprocessor overhead, or client joins.',
    mysqlMechanism:
      'Cost-based query optimizer picks composite B+Tree index intersections, hash/nested-loop joins, and MVCC snapshots.',
  },
  {
    id: 'balanced_oltp',
    name: 'Balanced Read / Update Mix',
    shortLabel: '50% Read / 50% Update',
    pattern: '50% Get · 50% Update',
    description:
      'Mixed operational traffic mutating existing records while reading current state concurrently across growing tables.',
    ycsbEquivalent: 'YCSB Workload A',
    hbaseMechanism:
      'Updates write new timestamped cell versions into MemStore; background compaction merges tombstones asynchronously.',
    mysqlMechanism:
      'Row-level locking + Undo log MVCC; ultra-fast while working set fits in Buffer Pool, IOPS-bound once spilled.',
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Analytical performance model grounded in LSM-Tree vs B+Tree asymptotic complexity,
 * InnoDB Buffer Pool working-set saturation, and HDFS RegionServer horizontal sharding.
 */
export function computeMetricsAtScale(
  scale: ScalePoint,
  config: Omit<SimulationConfig, 'scaleIndex'>
): { hbase: EngineMetrics; mysql: EngineMetrics } {
  const { workload, clusterNodes, ramPerNodeGb, syncDurability } = config;
  const datasetGb = scale.rawSizeGb;

  // Working set (~22% of raw data + B+Tree indexes ~0.45x raw data for MySQL)
  const mysqlTotalFootprintGb = datasetGb * 1.55;
  const mysqlHotWorkingSetGb = datasetGb * 0.28 + datasetGb * 0.18; // hot pages + index upper levels
  const mysqlEffectiveRamGb = ramPerNodeGb * 0.72; // InnoDB buffer pool ~72% of primary node RAM
  const mysqlRamRatio = mysqlEffectiveRamGb / Math.max(1, mysqlHotWorkingSetGb);
  const mysqlHitPct = clamp(Math.round((1 - Math.exp(-2.6 * mysqlRamRatio)) * 1000) / 10, 8.5, 99.8);

  // HBase BlockCache + OS PageCache across all distributed RegionServers
  const hbaseClusterRamGb = clusterNodes * ramPerNodeGb * 0.65;
  const hbaseHotWorkingSetGb = datasetGb * 0.22;
  const hbaseRamRatio = hbaseClusterRamGb / Math.max(1, hbaseHotWorkingSetGb);
  const hbaseHitPct = clamp(Math.round((1 - Math.exp(-2.4 * hbaseRamRatio)) * 1000) / 10, 22.0, 99.4);

  const durabilityFactorHBase = syncDurability ? 1.0 : 1.38;
  const durabilityFactorMySQL = syncDurability ? 1.0 : 1.45;

  // Effective scaling across cluster nodes
  // HBase scales near-linearly with RegionServers (0.87 exponent accounts for ZooKeeper/Meta coordination)
  const hbaseNodeFactor = Math.pow(clusterNodes, 0.87);
  // MySQL single-primary writes cap near 1.0x (slight penalty for semi-sync replication); reads scale sub-linearly via replicas
  const mysqlReadNodeFactor = 1 + Math.log2(clusterNodes) * 0.65;
  const mysqlWriteNodeFactor = syncDurability && clusterNodes > 1 ? 0.92 : 1.0;

  let hbaseOps = 0;
  let mysqlOps = 0;
  let hbaseP50 = 1.2;
  let hbaseP99 = 4.5;
  let mysqlP50 = 0.6;
  let mysqlP99 = 2.0;
  let hbaseWriteAmp = 6.5;
  let mysqlWriteAmp = 14.0;
  let hbaseBottleneck = '';
  let mysqlBottleneck = '';

  const diskPenaltyMySQL = Math.pow(Math.max(1, mysqlHotWorkingSetGb / Math.max(1, mysqlEffectiveRamGb)), 0.78);
  const diskPenaltyHBase = Math.pow(Math.max(1, hbaseHotWorkingSetGb / Math.max(1, hbaseClusterRamGb)), 0.28);

  switch (workload) {
    case 'write_heavy': {
      // HBase: ~18,500 ops/sec per node sustained sequential MemStore + WAL, minor decay at multi-TB compaction
      const compactionDrag = 1 + Math.log10(Math.max(1, datasetGb)) * 0.08;
      hbaseOps = Math.round((18_500 * hbaseNodeFactor * durabilityFactorHBase) / compactionDrag);
      hbaseP50 = Number((1.1 * compactionDrag * (syncDurability ? 1 : 0.65)).toFixed(2));
      hbaseP99 = Number((5.2 * compactionDrag * (syncDurability ? 1 : 0.7)).toFixed(1));
      hbaseWriteAmp = Number((5.8 + Math.log10(Math.max(1, datasetGb)) * 1.4).toFixed(1));
      hbaseBottleneck =
        datasetGb >= 1000
          ? 'Minor/Major HFile compaction I/O bandwidth'
          : 'WAL sync & MemStore flush cadence';

      // MySQL: Fast when B+Tree fits in RAM (~22,000 ops/sec on single node), collapses when random page splits hit disk
      const splitPenalty = Math.pow(diskPenaltyMySQL, 1.15);
      mysqlOps = Math.round((22_000 * mysqlWriteNodeFactor * durabilityFactorMySQL) / splitPenalty);
      mysqlP50 = Number((0.7 * Math.pow(splitPenalty, 0.85)).toFixed(2));
      mysqlP99 = Number((2.8 * Math.pow(splitPenalty, 1.32)).toFixed(1));
      mysqlWriteAmp = Number((11.5 + Math.min(34, (splitPenalty - 1) * 8.5)).toFixed(1));
      mysqlBottleneck =
        mysqlHitPct < 75
          ? 'Buffer Pool miss -> B+Tree random page splits & doublewrite I/O'
          : 'Redo log fsync & InnoDB primary mutex contention';
      break;
    }

    case 'point_lookup': {
      // HBase: ~24,000 ops/sec per node with BlockCache + Bloom filter O(1) prune
      hbaseOps = Math.round((24_000 * hbaseNodeFactor) / Math.pow(diskPenaltyHBase, 0.85));
      hbaseP50 = Number((1.4 * Math.pow(diskPenaltyHBase, 0.5)).toFixed(2));
      hbaseP99 = Number((4.8 * Math.pow(diskPenaltyHBase, 0.9)).toFixed(1));
      hbaseWriteAmp = 3.2;
      hbaseBottleneck =
        hbaseHitPct < 70
          ? 'BlockCache eviction -> HFile multi-level Bloom + HDFS seek'
          : 'RegionServer RPC queue & HDFS short-circuit read';

      // MySQL: Blazing fast in RAM (~42,000 ops/sec), drops steeply once Buffer Pool misses force random 16KB page reads
      mysqlOps = Math.round((42_000 * mysqlReadNodeFactor) / Math.pow(diskPenaltyMySQL, 1.05));
      mysqlP50 = Number((0.45 * Math.pow(diskPenaltyMySQL, 0.8)).toFixed(2));
      mysqlP99 = Number((1.6 * Math.pow(diskPenaltyMySQL, 1.25)).toFixed(1));
      mysqlWriteAmp = 4.5;
      mysqlBottleneck =
        mysqlHitPct < 80
          ? 'InnoDB Buffer Pool saturation -> Random 16KB disk reads'
          : 'Single-node TCP / B+Tree latch traversal in RAM';
      break;
    }

    case 'range_scan': {
      // HBase: Contiguous HFile sequential scan across RegionServers
      hbaseOps = Math.round((9_200 * hbaseNodeFactor) / Math.pow(diskPenaltyHBase, 0.55));
      hbaseP50 = Number((3.4 * Math.pow(diskPenaltyHBase, 0.45)).toFixed(2));
      hbaseP99 = Number((11.5 * Math.pow(diskPenaltyHBase, 0.7)).toFixed(1));
      hbaseWriteAmp = 2.0;
      hbaseBottleneck = 'Sequential HFile block decompression & network serialization';

      // MySQL: Fast on hot clustered PK; degrades heavily on multi-TB cold scans or non-covering secondary index lookups
      const scanPenalty = Math.pow(diskPenaltyMySQL, 0.95) * (1 + Math.log10(Math.max(1, datasetGb)) * 0.14);
      mysqlOps = Math.round((11_500 * mysqlReadNodeFactor) / scanPenalty);
      mysqlP50 = Number((2.2 * scanPenalty).toFixed(2));
      mysqlP99 = Number((8.5 * Math.pow(scanPenalty, 1.18)).toFixed(1));
      mysqlWriteAmp = 2.2;
      mysqlBottleneck =
        mysqlHitPct < 75
          ? 'Cold clustered leaf page reads & read-ahead thrashing'
          : 'InnoDB page-level scan & MVCC visibility check';
      break;
    }

    case 'complex_joins': {
      // HBase lacks native server-side joins -> requires full/partial region scans + client merge
      const joinScalePenalty = 1 + Math.pow(datasetGb / 10, 0.72);
      hbaseOps = Math.max(12, Math.round((1_800 * Math.pow(clusterNodes, 0.65)) / joinScalePenalty));
      hbaseP50 = Number((18.0 * joinScalePenalty).toFixed(1));
      hbaseP99 = Number((65.0 * Math.pow(joinScalePenalty, 1.1)).toFixed(1));
      hbaseWriteAmp = 1.5;
      hbaseBottleneck = 'No native joins -> full Region scan + client-side hash merge';

      // MySQL dominates relational joins via composite B+Tree indexes and query optimizer
      const mysqlJoinPenalty = Math.pow(diskPenaltyMySQL, 0.72) * (1 + Math.log10(Math.max(1, datasetGb)) * 0.18);
      mysqlOps = Math.round((8_400 * mysqlReadNodeFactor) / mysqlJoinPenalty);
      mysqlP50 = Number((2.8 * mysqlJoinPenalty).toFixed(2));
      mysqlP99 = Number((9.8 * Math.pow(mysqlJoinPenalty, 1.12)).toFixed(1));
      mysqlWriteAmp = 3.0;
      mysqlBottleneck =
        mysqlHitPct < 70
          ? 'Temp table disk spill & secondary index random lookups'
          : 'Nested-loop / hash join CPU & composite index probe';
      break;
    }

    case 'balanced_oltp': {
      // HBase: 50% read / 50% update
      hbaseOps = Math.round((16_200 * hbaseNodeFactor * (syncDurability ? 1 : 1.25)) / Math.pow(diskPenaltyHBase, 0.7));
      hbaseP50 = Number((1.6 * Math.pow(diskPenaltyHBase, 0.5)).toFixed(2));
      hbaseP99 = Number((6.4 * Math.pow(diskPenaltyHBase, 0.85)).toFixed(1));
      hbaseWriteAmp = Number((5.2 + Math.log10(Math.max(1, datasetGb)) * 1.1).toFixed(1));
      hbaseBottleneck =
        datasetGb >= 1000
          ? 'LSM compaction tombstones + BlockCache churn'
          : 'MemStore flush + Bloom filter lookup coordination';

      // MySQL: 50% read / 50% update -> strong in RAM, drops quickly when updates dirty pages beyond Buffer Pool
      const oltpPenalty = Math.pow(diskPenaltyMySQL, 1.08);
      mysqlOps = Math.round((26_000 * Math.min(mysqlWriteNodeFactor * 1.35, mysqlReadNodeFactor * 0.75) * (syncDurability ? 1 : 1.28)) / oltpPenalty);
      mysqlP50 = Number((0.65 * Math.pow(oltpPenalty, 0.85)).toFixed(2));
      mysqlP99 = Number((2.4 * Math.pow(oltpPenalty, 1.28)).toFixed(1));
      mysqlWriteAmp = Number((10.0 + Math.min(28, (oltpPenalty - 1) * 7.2)).toFixed(1));
      mysqlBottleneck =
        mysqlHitPct < 78
          ? 'Dirty page flush stall & B+Tree random read-modify-write'
          : 'Row lock contention & Undo/Redo log flushing';
      break;
    }
  }

  // Storage footprint in TB
  const hbaseStorageTb = Number(((datasetGb * 0.64) / 1000).toFixed(3)); // Snappy block compression + sparse columns
  const mysqlStorageTb = Number((mysqlTotalFootprintGb / 1000).toFixed(3)); // Fixed schema + B+Tree fill factor + indexes

  return {
    hbase: {
      throughputOps: Math.max(10, hbaseOps),
      p50LatencyMs: hbaseP50,
      p99LatencyMs: Math.min(2500, hbaseP99),
      writeAmp: hbaseWriteAmp,
      storageTb: hbaseStorageTb,
      bufferHitPct: hbaseHitPct,
      bottleneck: hbaseBottleneck,
    },
    mysql: {
      throughputOps: Math.max(10, mysqlOps),
      p50LatencyMs: mysqlP50,
      p99LatencyMs: Math.min(2500, mysqlP99),
      writeAmp: mysqlWriteAmp,
      storageTb: mysqlStorageTb,
      bufferHitPct: mysqlHitPct,
      bottleneck: mysqlBottleneck,
    },
  };
}

export function computeFullCurve(
  config: Omit<SimulationConfig, 'scaleIndex'>
): ScaleComparisonPoint[] {
  return SCALE_POINTS.map((scale) => {
    const { hbase, mysql } = computeMetricsAtScale(scale, config);
    return { scale, hbase, mysql };
  });
}

export interface ArchitectureDimension {
  id: string;
  title: string;
  summary: string;
  hbaseTitle: string;
  hbaseDetails: string[];
  hbaseComplexity: string;
  mysqlTitle: string;
  mysqlDetails: string[];
  mysqlComplexity: string;
  hbaseCodeLabel: string;
  hbaseCode: string;
  mysqlCodeLabel: string;
  mysqlCode: string;
}

export const ARCHITECTURE_DIMENSIONS: ArchitectureDimension[] = [
  {
    id: 'storage_write',
    title: 'Storage Engine & Write Path',
    summary:
      'HBase turns every random mutation into a sequential append via LSM-Trees; MySQL InnoDB mutates fixed 16KB B+Tree pages in place.',
    hbaseTitle: 'Log-Structured Merge Tree (LSM-Tree)',
    hbaseDetails: [
      'Writes append sequentially to the HDFS Write-Ahead Log (HLog) and insert into a sorted in-memory MemStore.',
      'Once MemStore reaches 128 MB, it flushes sequentially as an immutable sorted HFile to HDFS.',
      'Deletes and updates never overwrite disk blocks in place; they append timestamped tombstones or new cell versions.',
    ],
    hbaseComplexity: 'O(1) amortized append · Zero random disk seeks',
    mysqlTitle: 'Clustered B+Tree (InnoDB)',
    mysqlDetails: [
      'Writes modify 16KB leaf pages inside the InnoDB Buffer Pool and record changes in the Redo Log.',
      'Inserting out-of-order keys splits B+Tree pages (~50% full), triggering cascading parent node updates.',
      'Dirty pages flush via the Doublewrite Buffer to prevent torn pages, multiplying random write I/O once RAM saturates.',
    ],
    mysqlComplexity: 'O(log N) page lookup · Random I/O on cache miss',
    hbaseCodeLabel: 'HBase Shell · Wide-Column Put',
    hbaseCode: `put 'events', 't042#20261201#9912', 'm:cpu', '78.4'
put 'events', 't042#20261201#9912', 'm:mem', '64.1'
# Sparse: unpopulated columns consume 0 bytes`,
    mysqlCodeLabel: 'MySQL 8.0 · InnoDB Insert',
    mysqlCode: `INSERT INTO events (tenant_id, ts, event_id, cpu, mem)
VALUES (42, '2026-12-01 21:30:00', 9912, 78.4, 64.1)
ON DUPLICATE KEY UPDATE cpu = VALUES(cpu);`,
  },
  {
    id: 'read_indexing',
    title: 'Read Path & Indexing',
    summary:
      'MySQL excels at multi-index ad-hoc predicates; HBase optimizes deterministic RowKey lookups using Bloom filters and BlockCache.',
    hbaseTitle: 'RowKey Ordering + Bloom Filters',
    hbaseDetails: [
      'Only the lexicographically sorted RowKey is natively indexed; secondary access requires composite keys or external indexes.',
      'Per-HFile Bloom filters eliminate unnecessary disk seeks for non-existent keys in O(1) memory checks.',
      'Reads merge MemStore + overlapping HFiles on the RegionServer, caching hot 64KB blocks in BlockCache.',
    ],
    hbaseComplexity: 'Fast PK & prefix scans · Expensive ad-hoc filters',
    mysqlTitle: 'Clustered PK + Secondary B+Trees',
    mysqlDetails: [
      'Table rows live directly inside the Primary Key B+Tree leaves (Clustered Index).',
      'Secondary indexes store (indexed_col -> primary_key), supporting arbitrary WHERE filters and covering index scans.',
      'If a secondary index is not covering, InnoDB executes a second B+Tree traversal per matched row.',
    ],
    mysqlComplexity: '3–4 tree levels for 1B rows · High secondary index flexibility',
    hbaseCodeLabel: 'HBase Scan · Lexicographical Prefix',
    hbaseCode: `scan 'events', {
  ROWPREFIXFILTER => 't042#20261201',
  COLUMNS => ['m:cpu', 'm:mem'],
  LIMIT => 1000
}`,
    mysqlCodeLabel: 'MySQL DDL · Composite Secondary Index',
    mysqlCode: `CREATE INDEX idx_tenant_ts ON events (tenant_id, ts);
SELECT cpu, mem FROM events
WHERE tenant_id = 42 AND ts >= '2026-12-01'
ORDER BY ts LIMIT 1000;`,
  },
  {
    id: 'scaling_sharding',
    title: 'Scaling & Sharding Topology',
    summary:
      'HBase distributes Regions automatically across commodity nodes; MySQL requires manual sharding or external proxies beyond single-node capacity.',
    hbaseTitle: 'Automatic Region Splitting on HDFS',
    hbaseDetails: [
      'Tables split automatically into Regions (~10 GB default) assigned dynamically to RegionServers by HMaster.',
      'Adding nodes rebalances Regions without application code changes, scaling write and read IOPS horizontally.',
      'Salted or hashed RowKey prefixes prevent single-RegionServer write hotspotting on monotonic timestamps.',
    ],
    hbaseComplexity: 'Linear horizontal writes & reads across 10–1,000+ nodes',
    mysqlTitle: 'Vertical Scale + Read Replicas / Vitess',
    mysqlDetails: [
      'Single primary node handles all writes; adding NVMe, RAM, and CPU cores scales vertically up to hardware ceilings.',
      'Async/semi-sync read replicas scale read-heavy traffic, but introduce replication lag under heavy write bursts.',
      'Horizontal write scaling requires manual application sharding or middleware like Vitess / ProxySQL.',
    ],
    mysqlComplexity: 'Single-primary write ceiling · Sub-linear replica reads',
    hbaseCodeLabel: 'HBase Pre-Splitting · Avoid Hotspots',
    hbaseCode: `create 'events', {NAME => 'm', COMPRESSION => 'SNAPPY'},
  {SPLITS => ['04|', '08|', '12|', '16|', '20|']}`,
    mysqlCodeLabel: 'MySQL Range Partitioning (Single Node)',
    mysqlCode: `ALTER TABLE events PARTITION BY RANGE (UNIX_TIMESTAMP(ts)) (
  PARTITION p202611 VALUES LESS THAN (1796083200),
  PARTITION p202612 VALUES LESS THAN (MAXVALUE)
);`,
  },
  {
    id: 'acid_consistency',
    title: 'Consistency, ACID & Transactions',
    summary:
      'MySQL provides full multi-row ACID transactions via MVCC; HBase guarantees strong single-row consistency (CP) without cross-row joins.',
    hbaseTitle: 'Single-Row Atomicity & CP Model',
    hbaseDetails: [
      'Every mutation to a single RowKey (across multiple column families) is strictly atomic and strongly consistent.',
      'Each cell stores explicit millisecond timestamps, enabling built-in multi-version history without extra schema.',
      'Cross-row transactions and foreign-key constraints are omitted by design to avoid distributed 2PC overhead.',
    ],
    hbaseComplexity: 'Row-level ACID · Strong CP consistency per Region',
    mysqlTitle: 'Full Multi-Row ACID + MVCC',
    mysqlDetails: [
      'InnoDB guarantees Atomicity, Consistency, Isolation (Repeatable Read default), and Durability across arbitrary tables.',
      'Undo logs maintain MVCC snapshots so readers never block writers and writers never block readers.',
      'Foreign keys, unique constraints, and complex rollbacks are enforced natively inside the storage engine.',
    ],
    mysqlComplexity: 'Full multi-table ACID · Lock & Undo overhead at scale',
    hbaseCodeLabel: 'HBase CheckAndMutate (Atomic Single-Row)',
    hbaseCode: `table.checkAndMutate(rowKey, "m")
  .qualifier("status").ifEquals("PENDING")
  .thenPut(new Put(rowKey).addColumn("m", "status", "DONE"));`,
    mysqlCodeLabel: 'MySQL Multi-Table ACID Transaction',
    mysqlCode: `START TRANSACTION;
UPDATE accounts SET balance = balance - 250 WHERE id = 101;
INSERT INTO ledger (account_id, delta) VALUES (101, -250);
COMMIT;`,
  },
  {
    id: 'compaction_fragmentation',
    title: 'Maintenance: Compaction vs Page Splits',
    summary:
      'Both engines pay a deferred maintenance tax: HBase compacts immutable HFiles while InnoDB purges undo logs and fragments B+Tree pages.',
    hbaseTitle: 'Minor & Major HFile Compaction',
    hbaseDetails: [
      'As MemStores flush, dozens of small HFiles accumulate, slowing reads until Minor Compaction merges them.',
      'Major Compaction rewrites all HFiles in a Region into one sorted file, purging expired TTLs and delete tombstones.',
      'Unthrottled Major Compactions can spike disk & network I/O, causing tail-latency hiccups unless scheduled off-peak.',
    ],
    hbaseComplexity: 'Predictable background merge · Tune compaction queues',
    mysqlTitle: 'B+Tree Fragmentation & InnoDB Purge',
    mysqlDetails: [
      'Random UUID inserts and frequent deletes leave B+Tree leaf pages 40–65% fragmented, bloating RAM and disk.',
      'Long-running transactions stall the Undo Purge thread, causing history list length growth and query slowdown.',
      'Reclaiming space requires online `OPTIMIZE TABLE` rebuilds, which are operationally heavy on multi-TB tables.',
    ],
    mysqlComplexity: 'Gradual page bloat · Heavy multi-TB OPTIMIZE ops',
    hbaseCodeLabel: 'HBase TTL + Compaction Control',
    hbaseCode: `alter 'events', {NAME => 'm', TTL => 7776000,
  BLOOMFILTER => 'ROW', BLOCKSIZE => '65536'}
major_compact 'events'`,
    mysqlCodeLabel: 'MySQL Fragmentation Inspection',
    mysqlCode: `SELECT table_name,
  ROUND(data_free / 1024 / 1024, 1) AS fragmented_mb
FROM information_schema.tables
WHERE table_schema = 'prod' ORDER BY data_free DESC;`,
  },
];

export interface BenchmarkRow {
  id: string;
  category: 'Writes' | 'Reads' | 'Scans' | 'Joins & ACID';
  workload: string;
  scale: '10M Rows (10 GB)' | '500M Rows (500 GB)' | '5B Rows (5 TB)';
  hbaseOps: number;
  mysqlOps: number;
  hbaseP99Ms: number;
  mysqlP99Ms: number;
  winner: 'HBase' | 'MySQL';
  keyFactor: string;
}

export const BENCHMARK_MATRIX: BenchmarkRow[] = [
  {
    id: 'w-10m',
    category: 'Writes',
    workload: 'Batch & Stream Ingestion (95% Put)',
    scale: '10M Rows (10 GB)',
    hbaseOps: 112_000,
    mysqlOps: 23_400,
    hbaseP99Ms: 4.8,
    mysqlP99Ms: 3.1,
    winner: 'HBase',
    keyFactor: '8-node HBase RegionServers parallelize sequential MemStore + WAL appends.',
  },
  {
    id: 'w-500m',
    category: 'Writes',
    workload: 'Batch & Stream Ingestion (95% Put)',
    scale: '500M Rows (500 GB)',
    hbaseOps: 104_500,
    mysqlOps: 4_850,
    hbaseP99Ms: 6.2,
    mysqlP99Ms: 44.0,
    winner: 'HBase',
    keyFactor: 'MySQL Buffer Pool saturates; random B+Tree page splits hit disk IOPS.',
  },
  {
    id: 'w-5b',
    category: 'Writes',
    workload: 'Batch & Stream Ingestion (95% Put)',
    scale: '5B Rows (5 TB)',
    hbaseOps: 96_200,
    mysqlOps: 890,
    hbaseP99Ms: 8.4,
    mysqlP99Ms: 215.0,
    winner: 'HBase',
    keyFactor: 'InnoDB write amplification (>32x) vs HBase horizontal RegionServer sharding.',
  },
  {
    id: 'r-10m',
    category: 'Reads',
    workload: 'Point Lookup by Primary Key (95% Get)',
    scale: '10M Rows (10 GB)',
    hbaseOps: 141_000,
    mysqlOps: 92_000,
    hbaseP99Ms: 4.1,
    mysqlP99Ms: 1.5,
    winner: 'MySQL',
    keyFactor: 'Single-hop InnoDB Buffer Pool B+Tree lookup achieves lowest p99 latency in RAM.',
  },
  {
    id: 'r-500m',
    category: 'Reads',
    workload: 'Point Lookup by Primary Key (95% Get)',
    scale: '500M Rows (500 GB)',
    hbaseOps: 128_000,
    mysqlOps: 14_200,
    hbaseP99Ms: 5.9,
    mysqlP99Ms: 28.5,
    winner: 'HBase',
    keyFactor: 'Distributed BlockCache + Bloom filters outlast single-node MySQL Buffer Pool.',
  },
  {
    id: 'r-5b',
    category: 'Reads',
    workload: 'Point Lookup by Primary Key (95% Get)',
    scale: '5B Rows (5 TB)',
    hbaseOps: 109_400,
    mysqlOps: 2_350,
    hbaseP99Ms: 9.8,
    mysqlP99Ms: 148.0,
    winner: 'HBase',
    keyFactor: 'Cold 16KB random page reads bottleneck MySQL; HBase scales cache across nodes.',
  },
  {
    id: 's-10m',
    category: 'Scans',
    workload: 'Ordered Key-Prefix Range Scan (1,000 rows)',
    scale: '10M Rows (10 GB)',
    hbaseOps: 54_000,
    mysqlOps: 26_500,
    hbaseP99Ms: 10.2,
    mysqlP99Ms: 6.4,
    winner: 'HBase',
    keyFactor: 'Both scan fast in memory; MySQL holds tighter p99, HBase leads aggregate throughput.',
  },
  {
    id: 's-500m',
    category: 'Scans',
    workload: 'Ordered Key-Prefix Range Scan (1,000 rows)',
    scale: '500M Rows (500 GB)',
    hbaseOps: 49_800,
    mysqlOps: 5_100,
    hbaseP99Ms: 13.4,
    mysqlP99Ms: 41.2,
    winner: 'HBase',
    keyFactor: 'Contiguous 64KB HFile block streaming outperforms cold InnoDB range reads.',
  },
  {
    id: 's-5b',
    category: 'Scans',
    workload: 'Ordered Key-Prefix Range Scan (1,000 rows)',
    scale: '5B Rows (5 TB)',
    hbaseOps: 43_200,
    mysqlOps: 1_120,
    hbaseP99Ms: 18.6,
    mysqlP99Ms: 175.0,
    winner: 'HBase',
    keyFactor: 'Parallel RegionServer prefix scans stream directly from HDFS data nodes.',
  },
  {
    id: 'j-10m',
    category: 'Joins & ACID',
    workload: '3-Table Join + Secondary Index Filter',
    scale: '10M Rows (10 GB)',
    hbaseOps: 4_100,
    mysqlOps: 19_400,
    hbaseP99Ms: 68.0,
    mysqlP99Ms: 7.2,
    winner: 'MySQL',
    keyFactor: 'InnoDB query optimizer + composite indexes eliminate full-table scans.',
  },
  {
    id: 'j-500m',
    category: 'Joins & ACID',
    workload: '3-Table Join + Secondary Index Filter',
    scale: '500M Rows (500 GB)',
    hbaseOps: 240,
    mysqlOps: 4_200,
    hbaseP99Ms: 780.0,
    mysqlP99Ms: 36.5,
    winner: 'MySQL',
    keyFactor: 'HBase lacks native server-side joins; client/coprocessor scans explode latency.',
  },
  {
    id: 'j-5b',
    category: 'Joins & ACID',
    workload: '3-Table Join + Secondary Index Filter',
    scale: '5B Rows (5 TB)',
    hbaseOps: 32,
    mysqlOps: 1_050,
    hbaseP99Ms: 2150.0,
    mysqlP99Ms: 162.0,
    winner: 'MySQL',
    keyFactor: 'Relational indexes keep MySQL viable; HBase requires Apache Phoenix or pre-joining.',
  },
];

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function generateReportCsv(config: SimulationConfig): string {
  const curve = computeFullCurve(config);
  const workload = WORKLOAD_PROFILES.find((w) => w.id === config.workload);
  const headers = [
    'Scale Rows',
    'Raw Dataset Size',
    'Workload',
    'Cluster Nodes',
    'RAM per Node (GB)',
    'HBase Throughput (ops/s)',
    'MySQL Throughput (ops/s)',
    'HBase p99 Latency (ms)',
    'MySQL p99 Latency (ms)',
    'HBase Write Amp (x)',
    'MySQL Write Amp (x)',
    'HBase Storage (TB)',
    'MySQL Storage (TB)',
    'HBase Bottleneck',
    'MySQL Bottleneck',
  ];

  const rows = curve.map((pt) => [
    pt.scale.rowsLabel,
    pt.scale.sizeLabel,
    workload?.name ?? config.workload,
    config.clusterNodes,
    config.ramPerNodeGb,
    pt.hbase.throughputOps,
    pt.mysql.throughputOps,
    pt.hbase.p99LatencyMs,
    pt.mysql.p99LatencyMs,
    pt.hbase.writeAmp,
    pt.mysql.writeAmp,
    pt.hbase.storageTb,
    pt.mysql.storageTb,
    `"${pt.hbase.bottleneck}"`,
    `"${pt.mysql.bottleneck}"`,
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
