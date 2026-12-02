import { useMemo, useState } from 'react';

type DataVolume = 'under_500gb' | '500gb_5tb' | 'over_5tb';
type QueryShape = 'append_pk' | 'prefix_timeseries' | 'adhoc_joins';
type ConsistencyNeed = 'row_atomic' | 'multi_table_acid';
type SchemaStyle = 'sparse_wide' | 'normalized_fixed';

export function DecisionMatrix() {
  const [volume, setVolume] = useState<DataVolume>('over_5tb');
  const [queryShape, setQueryShape] = useState<QueryShape>('prefix_timeseries');
  const [consistency, setConsistency] = useState<ConsistencyNeed>('row_atomic');
  const [schemaStyle, setSchemaStyle] = useState<SchemaStyle>('sparse_wide');

  const recommendation = useMemo(() => {
    let hbaseScore = 0;
    let mysqlScore = 0;
    const reasons: string[] = [];

    if (volume === 'under_500gb') {
      mysqlScore += 3;
      reasons.push('Dataset fits comfortably inside NVMe/Buffer Pool on a single MySQL primary.');
    } else if (volume === '500gb_5tb') {
      hbaseScore += 2;
      mysqlScore += 1;
      reasons.push('Multi-terabyte volume approaches InnoDB single-node RAM & backup ceilings.');
    } else {
      hbaseScore += 4;
      reasons.push('Petabyte / 5TB+ footprint requires horizontal HDFS RegionServer sharding.');
    }

    if (queryShape === 'append_pk') {
      hbaseScore += 2;
      mysqlScore += 1;
      reasons.push('High-velocity writes & PK lookups map directly to LSM-Tree MemStore + Bloom filters.');
    } else if (queryShape === 'prefix_timeseries') {
      hbaseScore += 3;
      reasons.push('Ordered RowKey prefix scans stream contiguous 64KB HFile blocks without secondary index overhead.');
    } else {
      mysqlScore += 4;
      reasons.push('Ad-hoc joins and arbitrary WHERE filters require MySQL cost-based optimizer & B+Tree secondary indexes.');
    }

    if (consistency === 'multi_table_acid') {
      mysqlScore += 4;
      reasons.push('Multi-table ACID transactions and foreign keys cannot be enforced natively by HBase.');
    } else {
      hbaseScore += 2;
      reasons.push('Single-row atomicity aligns with HBase CP Region consistency without 2PC overhead.');
    }

    if (schemaStyle === 'sparse_wide') {
      hbaseScore += 2;
      reasons.push('Sparse wide columns avoid null-padding waste and online ALTER TABLE locks.');
    } else {
      mysqlScore += 2;
      reasons.push('Rigid relational schema benefits from strict SQL constraints and compact fixed row types.');
    }

    const isHybrid =
      consistency === 'multi_table_acid' && (volume === 'over_5tb' || queryShape === 'prefix_timeseries');

    if (isHybrid) {
      return {
        engine: 'Hybrid Architecture (MySQL + HBase)',
        accentClass: 'text-slate-900',
        summary:
          'Keep transactional state, billing, and user metadata in MySQL InnoDB; offload high-volume immutable event/time-series history to HBase.',
        guidance:
          'Design HBase RowKeys as <salt_byte>|<tenant_id>|<reverse_timestamp> to prevent hotspotting, and store only the foreign tenant_id reference back to MySQL.',
        reasons,
      };
    }

    if (hbaseScore > mysqlScore) {
      return {
        engine: 'Apache HBase',
        accentClass: 'text-sky-700',
        summary:
          'Optimal fit for sustained write throughput, multi-terabyte horizontal scale, and deterministic RowKey/prefix access.',
        guidance:
          'Pre-split Regions with a salted or hashed RowKey prefix, enable SNAPPY block compression, and configure ROW Bloom filters on read-heavy column families.',
        reasons,
      };
    }

    return {
      engine: 'MySQL 8.0 (InnoDB)',
      accentClass: 'text-amber-700',
      summary:
        'Optimal fit for relational integrity, multi-table ACID transactions, ad-hoc secondary indexes, and sub-millisecond in-RAM reads.',
      guidance:
        'Size innodb_buffer_pool_size to 70–75% of RAM, use covering composite B+Tree indexes to avoid bookmark lookups, and add read replicas before sharding.',
      reasons,
    };
  }, [volume, queryShape, consistency, schemaStyle]);

  return (
    <section id="decision-matrix" className="py-14 border-t border-slate-200">
      <div className="max-w-2xl mb-8">
        <p className="text-xs font-medium text-slate-500">04. Architecture Selector</p>
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1 text-balance">
          Match Your Workload Constraints to an Engine
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          Select your expected scale, query access patterns, and consistency requirements to
          evaluate trade-offs.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Constraint Selectors */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div>
            <p className="text-xs font-semibold text-slate-800 mb-2.5">1. Expected Dataset Size</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'under_500gb', label: '< 500 GB (< 500M rows)' },
                  { id: '500gb_5tb', label: '500 GB – 5 TB' },
                  { id: 'over_5tb', label: '5 TB – 100+ TB (10B+ rows)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVolume(opt.id)}
                  className={`px-3 py-2.5 text-xs font-medium rounded-lg border text-left transition-colors cursor-pointer ${
                    volume === opt.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-800 mb-2.5">2. Primary Query Pattern</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'append_pk', label: 'High-rate Writes & PK Get' },
                  { id: 'prefix_timeseries', label: 'Time-Series Prefix Scans' },
                  { id: 'adhoc_joins', label: 'Ad-Hoc Filters & Joins' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setQueryShape(opt.id)}
                  className={`px-3 py-2.5 text-xs font-medium rounded-lg border text-left transition-colors cursor-pointer ${
                    queryShape === opt.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-semibold text-slate-800 mb-2.5">
                3. Transactional Consistency
              </p>
              <div className="flex flex-col gap-2">
                {(
                  [
                    { id: 'row_atomic', label: 'Single-Row Atomic (CP)' },
                    { id: 'multi_table_acid', label: 'Multi-Table ACID + Foreign Keys' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConsistency(opt.id)}
                    className={`px-3 py-2.5 text-xs font-medium rounded-lg border text-left transition-colors cursor-pointer ${
                      consistency === opt.id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-800 mb-2.5">4. Schema Shape</p>
              <div className="flex flex-col gap-2">
                {(
                  [
                    { id: 'sparse_wide', label: 'Sparse / Dynamic Columns' },
                    { id: 'normalized_fixed', label: 'Normalized Fixed Tables' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSchemaStyle(opt.id)}
                    className={`px-3 py-2.5 text-xs font-medium rounded-lg border text-left transition-colors cursor-pointer ${
                      schemaStyle === opt.id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Recommendation Output */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Recommended Architecture</p>
            <h3 className={`text-xl font-bold mt-1 ${recommendation.accentClass}`}>
              {recommendation.engine}
            </h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">{recommendation.summary}</p>

            <div className="mt-5 pt-5 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-800 mb-2.5">Key Drivers</p>
              <ul className="space-y-2 text-xs text-slate-600 leading-relaxed">
                {recommendation.reasons.map((r) => (
                  <li key={r} className="flex items-start gap-2">
                    <span className="font-mono text-slate-400 shrink-0">—</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-800">Implementation Guidance</p>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{recommendation.guidance}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
