import React from 'react';
import { Play, RotateCcw, TrendingUp, Award, ListOrdered, PieChart, ExternalLink, CheckCircle2, AlertCircle, Share2, Layers } from 'lucide-react';
import MetricCard from './MetricCard';

export default function VisibilityDashboard({
  analysisId,
  analysisStatus,
  metricsData,
  onRunAnalysis,
  onRetryAnalysis,
  isRunning,
  onOpenAgent3Modal,
  onOpenAgent4Modal
}) {
  const targetMetrics = metricsData?.target_brand_metrics;
  const summary = metricsData?.summary || analysisStatus;

  const isCompleted = analysisStatus?.status === 'completed';
  const isPartiallyCompleted = analysisStatus?.status === 'partially_completed';
  const isFailed = analysisStatus?.status === 'failed';

  return (
    <div className="glass-panel p-6 rounded-2xl border border-white/10 mb-8">
      {/* Header and Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-extrabold text-white tracking-tight">3. Visibility & Retrieval Dashboard</h2>
            {analysisStatus && (
              <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${
                isCompleted
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                  : isPartiallyCompleted
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                  : isFailed
                  ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                  : "bg-cyan-500/10 text-cyan-400 border-cyan-500/30 animate-pulse"
              }`}>
                {analysisStatus.status.replace('_', ' ')}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Deterministic brand visibility metrics calculated directly from AI responses using benchmark mathematical formulas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {analysisId && (
            <button
              type="button"
              onClick={onRunAnalysis}
              disabled={isRunning}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-cyan-500/25 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
            >
              <Play className={`w-4 h-4 fill-current ${isRunning ? "animate-spin" : ""}`} />
              {isRunning ? "Collecting & Analyzing..." : "Run Analysis"}
            </button>
          )}

          {isPartiallyCompleted && (
            <button
              type="button"
              onClick={onRetryAnalysis}
              disabled={isRunning}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-xs font-semibold transition-all"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retry Failed Queries
            </button>
          )}

          {metricsData && (
            <>
              <button
                type="button"
                onClick={onOpenAgent3Modal}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition-all hover:border-cyan-400"
              >
                <Share2 className="w-4 h-4 text-cyan-400" />
                Export to Agent 3
              </button>

              <button
                type="button"
                onClick={onOpenAgent4Modal}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-violet-300 border border-violet-500/30 text-xs font-semibold transition-all hover:border-violet-400"
              >
                <Layers className="w-4 h-4 text-violet-400" />
                Export to Agent 4
              </button>
            </>
          )}
        </div>
      </div>

      {/* Execution Summary Statistics */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">Total Queries</span>
            <span className="text-xl font-extrabold text-white">{summary.total_queries ?? 0}</span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block mb-1">Gen Succeeded</span>
            <span className="text-xl font-extrabold text-emerald-400">{summary.successful_generations ?? summary.generation_success_count ?? 0}</span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 block mb-1">Gen Failed</span>
            <span className="text-xl font-extrabold text-rose-400">{summary.failed_generations ?? summary.generation_failure_count ?? 0}</span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 block mb-1">Ext Succeeded</span>
            <span className="text-xl font-extrabold text-cyan-400">{summary.successful_extractions ?? summary.extraction_success_count ?? 0}</span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block mb-1">Ext Failed</span>
            <span className="text-xl font-extrabold text-amber-400">{summary.failed_extractions ?? summary.extraction_failure_count ?? 0}</span>
          </div>
          <div className="glass-card p-3 rounded-xl border border-white/5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-400 block mb-1">N (Evaluated)</span>
            <span className="text-xl font-extrabold text-indigo-400">{summary.successfully_analyzed_responses ?? 0}</span>
          </div>
        </div>
      )}

      {/* Primary KPI Metric Cards */}
      {targetMetrics ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <MetricCard
            title="Mention Rate"
            value={targetMetrics.mention_rate}
            unit="%"
            description={`Responses mentioning ${metricsData.target_brand} at least once.`}
            formula="(Mentioned Responses / N) × 100"
            details={`Numerator: ${targetMetrics.numerator_metadata?.responses_mentioning || 0} / Denominator: ${targetMetrics.denominator_metadata?.N || 0}`}
            icon={TrendingUp}
            color="cyan"
          />

          <MetricCard
            title="Recommendation Rate"
            value={targetMetrics.recommendation_rate}
            unit="%"
            description={`Responses explicitly recommending ${metricsData.target_brand}.`}
            formula="(Explicit Recommendations / N) × 100"
            details={`Numerator: ${targetMetrics.numerator_metadata?.responses_recommending || 0} / Denominator: ${targetMetrics.denominator_metadata?.N || 0}`}
            icon={Award}
            color="emerald"
          />

          <MetricCard
            title="Avg Mention Position"
            value={targetMetrics.average_mention_position}
            unit=""
            description={`Average first-appearance rank across responses mentioning ${metricsData.target_brand}.`}
            formula="Sum of first positions / Mentioned responses"
            details={targetMetrics.average_mention_position ? `Rank avg over ${targetMetrics.numerator_metadata?.positions_counted || 0} mentions` : 'Not mentioned'}
            icon={ListOrdered}
            color="indigo"
          />

          <MetricCard
            title="Share of Voice"
            value={targetMetrics.share_of_voice}
            unit="%"
            description={`Presence share of ${metricsData.target_brand} among all tracked brands.`}
            formula="(Brand Presence / Total Tracked Presence) × 100"
            details={`Presence: ${targetMetrics.numerator_metadata?.brand_presence || 0} / Total: ${targetMetrics.denominator_metadata?.total_presence_count || 0}`}
            icon={PieChart}
            color="violet"
          />

          <MetricCard
            title="Citation Rate"
            value={targetMetrics.citation_rate}
            unit="%"
            description={`Responses with ≥ 1 citation referencing ${metricsData.target_brand}.`}
            formula="(Responses with Target Citation / N) × 100"
            details={`Responses with citation: ${targetMetrics.numerator_metadata?.responses_with_citation || 0} / N: ${targetMetrics.denominator_metadata?.N || 0}`}
            icon={ExternalLink}
            color="rose"
          />
        </div>
      ) : (
        <div className="p-12 text-center rounded-xl border border-white/5 bg-slate-900/30">
          <p className="text-sm font-semibold text-slate-300">Analysis has not been executed yet.</p>
          <p className="text-xs text-slate-500 mt-1">Click "Run Analysis" to retrieve AI responses from Gemini and compute visibility metrics.</p>
        </div>
      )}
    </div>
  );
}
