import React from 'react';
import { Info } from 'lucide-react';

export default function MetricCard({
  title,
  value,
  unit = "%",
  description,
  formula,
  details,
  icon: Icon,
  color = "cyan"
}) {
  const colorMap = {
    cyan: "from-cyan-500/20 to-cyan-500/5 text-cyan-400 border-cyan-500/30",
    indigo: "from-indigo-500/20 to-indigo-500/5 text-indigo-400 border-indigo-500/30",
    emerald: "from-emerald-500/20 to-emerald-500/5 text-emerald-400 border-emerald-500/30",
    violet: "from-violet-500/20 to-violet-500/5 text-violet-400 border-violet-500/30",
    rose: "from-rose-500/20 to-rose-500/5 text-rose-400 border-rose-500/30"
  };

  const displayVal = value !== null && value !== undefined ? `${value}${unit}` : "N/A";

  return (
    <div className={`glass-panel p-5 rounded-xl border bg-gradient-to-br ${colorMap[color] || colorMap.cyan} relative overflow-hidden group hover:border-white/20 transition-all`}>
      <div className="flex items-start justify-between mb-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          {title}
        </span>
        {Icon && (
          <div className="p-2 rounded-lg bg-white/5 border border-white/10">
            <Icon className="w-5 h-5" />
          </div>
        )}
      </div>

      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-3xl font-extrabold tracking-tight text-white">
          {displayVal}
        </span>
      </div>

      {description && (
        <p className="text-xs text-slate-400 leading-relaxed mb-2">
          {description}
        </p>
      )}

      {details && (
        <div className="text-[11px] text-slate-500 font-mono bg-black/20 px-2 py-1 rounded border border-white/5 inline-block">
          {details}
        </div>
      )}

      {formula && (
        <div className="mt-3 pt-2 border-t border-white/5 flex items-center gap-1.5 text-[10px] text-slate-500">
          <Info className="w-3 h-3 flex-shrink-0 text-slate-400" />
          <span className="truncate" title={formula}>{formula}</span>
        </div>
      )}
    </div>
  );
}
