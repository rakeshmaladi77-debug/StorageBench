import { useState } from 'react';
import { ARCHITECTURE_DIMENSIONS } from '../data/benchmarkModel';

export function ArchitectureExplorer() {
  const [selectedId, setSelectedId] = useState<string>(ARCHITECTURE_DIMENSIONS[0].id);
  const active =
    ARCHITECTURE_DIMENSIONS.find((d) => d.id === selectedId) ?? ARCHITECTURE_DIMENSIONS[0];

  return (
    <section id="architecture" className="py-14 border-t border-slate-200">
      <div className="max-w-3xl mb-8">
        <p className="text-xs font-medium text-slate-500">02. Storage Engine Internals</p>
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1 text-balance">
          Why LSM-Trees and B+Trees Diverge at Terabyte Scale
        </h2>
        <p className="text-sm sm:text-base text-slate-600 mt-2 leading-relaxed">
          Performance differences on large datasets stem from disk I/O patterns, index organization,
          and sharding topology rather than query syntax alone.
        </p>
      </div>

      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label="Architectural comparison dimensions"
        className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl mb-6 w-fit"
      >
        {ARCHITECTURE_DIMENSIONS.map((dim) => {
          const isSelected = dim.id === active.id;
          return (
            <button
              key={dim.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedId(dim.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {dim.title}
            </button>
          );
        })}
      </div>

      {/* Main Comparison Surface (Single elevation, clean internal dividers) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200">
          <p className="text-sm text-slate-700 leading-relaxed">{active.summary}</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Apache HBase Column */}
          <div className="p-6 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-600" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-slate-900">
                    Apache HBase · {active.hbaseTitle}
                  </h3>
                </div>
              </div>

              <ul className="space-y-2.5 text-sm text-slate-600 leading-relaxed">
                {active.hbaseDetails.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span className="text-sky-600 font-mono text-xs mt-1 shrink-0" aria-hidden="true">
                      —
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <p className="mt-4 text-xs font-mono text-sky-800 bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
                {active.hbaseComplexity}
              </p>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-500 mb-2">{active.hbaseCodeLabel}</p>
              <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-4 overflow-x-auto leading-relaxed">
                <code>{active.hbaseCode}</code>
              </pre>
            </div>
          </div>

          {/* MySQL InnoDB Column */}
          <div className="p-6 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rotate-45 bg-amber-600" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-slate-900">
                    MySQL InnoDB · {active.mysqlTitle}
                  </h3>
                </div>
              </div>

              <ul className="space-y-2.5 text-sm text-slate-600 leading-relaxed">
                {active.mysqlDetails.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span className="text-amber-600 font-mono text-xs mt-1 shrink-0" aria-hidden="true">
                      —
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <p className="mt-4 text-xs font-mono text-amber-900 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                {active.mysqlComplexity}
              </p>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-500 mb-2">{active.mysqlCodeLabel}</p>
              <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-4 overflow-x-auto leading-relaxed">
                <code>{active.mysqlCode}</code>
              </pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
