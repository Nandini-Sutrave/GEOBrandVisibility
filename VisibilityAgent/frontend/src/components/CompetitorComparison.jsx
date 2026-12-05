import React from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { BarChart3, Users, Star } from 'lucide-react';

export default function CompetitorComparison({ metricsData }) {
  if (!metricsData) return null;

  const targetBrand = metricsData.target_brand;
  const targetMetrics = metricsData.target_brand_metrics;
  const competitorMetrics = metricsData.competitor_metrics || [];

  const allBrandsMetrics = [
    ...(targetMetrics ? [targetMetrics] : []),
    ...competitorMetrics
  ];

  // Prepare chart data
  const chartData = allBrandsMetrics.map(b => ({
    name: b.brand_name,
    isTarget: b.is_target_brand,
    "Mention Rate (%)": b.mention_rate ?? 0,
    "Recommendation Rate (%)": b.recommendation_rate ?? 0,
    "Share of Voice (%)": b.share_of_voice ?? 0
  }));

  const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload && payload.length) {
      return (
        <div className="glass-panel p-3 rounded-lg border border-white/20 text-xs shadow-xl">
          <p className="font-bold text-white mb-1.5 flex items-center gap-1.5">
            {label} {label === targetBrand && <span className="text-[10px] text-cyan-400 font-normal">(Target Brand)</span>}
          </p>
          {payload.map((entry, index) => (
            <p key={`item-${index}`} className="flex justify-between gap-4 py-0.5" style={{ color: entry.color }}>
              <span>{entry.name}:</span>
              <span className="font-mono font-bold">{entry.value}%</span>
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="glass-panel p-6 rounded-2xl border border-white/10 mb-8">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/30 text-violet-400">
          <BarChart3 className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">4. Competitor Comparison</h2>
          <p className="text-xs text-slate-400">Side-by-side performance benchmarks between {targetBrand} and competitor brands.</p>
        </div>
      </div>

      {/* Visual Chart */}
      <div className="h-72 w-full mb-8 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 20, left: -10, bottom: 20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.3} />
            <XAxis dataKey="name" stroke="#94a3b8" tick={{ fill: '#cbd5e1', fontSize: 12 }} />
            <YAxis stroke="#94a3b8" tick={{ fill: '#cbd5e1', fontSize: 11 }} domain={[0, 100]} />
            <Tooltip content={<CustomTooltip />} />
            <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px' }} />
            <Bar dataKey="Mention Rate (%)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Recommendation Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
            <Bar dataKey="Share of Voice (%)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Tabular View */}
      <div className="overflow-x-auto rounded-xl border border-white/5 bg-slate-950/40">
        <table className="w-full text-left text-xs text-slate-300">
          <thead className="bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/5">
            <tr>
              <th className="px-4 py-3 font-semibold">Brand</th>
              <th className="px-4 py-3 font-semibold">Role</th>
              <th className="px-4 py-3 font-semibold">Mention Rate</th>
              <th className="px-4 py-3 font-semibold">Recommendation Rate</th>
              <th className="px-4 py-3 font-semibold">Share of Voice</th>
              <th className="px-4 py-3 font-semibold">Avg Position</th>
              <th className="px-4 py-3 font-semibold">Citation Rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {allBrandsMetrics.map((b, idx) => (
              <tr
                key={idx}
                className={b.is_target_brand ? "bg-cyan-500/[0.04] font-semibold" : "hover:bg-white/[0.02]"}
              >
                <td className="px-4 py-3 font-medium text-white flex items-center gap-1.5">
                  {b.is_target_brand && <Star className="w-3.5 h-3.5 text-cyan-400 fill-cyan-400" />}
                  {b.brand_name}
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                    b.is_target_brand
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                      : "bg-slate-800 text-slate-400 border border-white/10"
                  }`}>
                    {b.is_target_brand ? "Target" : "Competitor"}
                  </span>
                </td>
                <td className="px-4 py-3 font-mono font-medium text-cyan-400">
                  {b.mention_rate !== null ? `${b.mention_rate}%` : 'N/A'}
                </td>
                <td className="px-4 py-3 font-mono font-medium text-emerald-400">
                  {b.recommendation_rate !== null ? `${b.recommendation_rate}%` : 'N/A'}
                </td>
                <td className="px-4 py-3 font-mono font-medium text-violet-400">
                  {b.share_of_voice !== null ? `${b.share_of_voice}%` : 'N/A'}
                </td>
                <td className="px-4 py-3 font-mono text-slate-300">
                  {b.average_mention_position !== null ? `#${b.average_mention_position}` : 'N/A'}
                </td>
                <td className="px-4 py-3 font-mono text-rose-400">
                  {b.citation_rate !== null ? `${b.citation_rate}%` : 'N/A'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
