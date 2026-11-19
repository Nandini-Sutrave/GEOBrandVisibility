import React, { useState } from 'react';
import { Eye, Filter, ExternalLink, Quote, Sparkles, AlertCircle, CheckCircle } from 'lucide-react';

export default function ResponseViewer({ responses, targetBrand }) {
  const [selectedBrand, setSelectedBrand] = useState('ALL');
  const [selectedSentiment, setSelectedSentiment] = useState('ALL');
  const [selectedRecommendation, setSelectedRecommendation] = useState('ALL');

  if (!responses || responses.length === 0) return null;

  // Filter responses
  const filteredResponses = responses.filter(r => {
    if (selectedBrand !== 'ALL') {
      const mentionsThis = r.mentioned_brands?.some(b => b.toLowerCase() === selectedBrand.toLowerCase());
      if (!mentionsThis) return false;
    }
    if (selectedSentiment !== 'ALL') {
      const hasSentiment = r.brand_mentions?.some(m => m.sentiment === selectedSentiment);
      if (!hasSentiment) return false;
    }
    if (selectedRecommendation !== 'ALL') {
      const hasRec = r.brand_mentions?.some(m => m.recommendation_status === selectedRecommendation);
      if (!hasRec) return false;
    }
    return true;
  });

  // Highlight brand mentions in raw text
  const renderHighlightedText = (text, mentions) => {
    if (!text) return null;
    if (!mentions || mentions.length === 0) return <span>{text}</span>;

    // Build regex of unique brand names
    const brandNames = Array.from(new Set(mentions.map(m => m.brand_name).filter(Boolean)));
    if (brandNames.length === 0) return <span>{text}</span>;

    const pattern = new RegExp(`\\b(${brandNames.map(b => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi');
    const parts = text.split(pattern);

    return parts.map((part, i) => {
      const isBrand = brandNames.some(b => b.toLowerCase() === part.toLowerCase());
      if (isBrand) {
        const isTarget = part.toLowerCase() === (targetBrand || '').toLowerCase();
        return (
          <span
            key={i}
            className={`font-semibold px-1 rounded ${
              isTarget
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                : "bg-violet-500/20 text-violet-300 border border-violet-500/40"
            }`}
          >
            {part}
          </span>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <div className="glass-panel p-6 rounded-2xl border border-white/10 mb-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <Eye className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white tracking-tight">5. Response & Explainability Viewer</h2>
            <p className="text-xs text-slate-400">Inspect original AI responses, exact verbatim evidence excerpts, sentiment classifications, and citations.</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-400 mr-1">
            <Filter className="w-3.5 h-3.5" />
            <span>Filter:</span>
          </div>

          <select
            value={selectedSentiment}
            onChange={(e) => setSelectedSentiment(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-slate-300 focus:outline-none"
          >
            <option value="ALL">All Sentiments</option>
            <option value="positive">Positive</option>
            <option value="neutral">Neutral</option>
            <option value="mixed">Mixed</option>
            <option value="negative">Negative</option>
          </select>

          <select
            value={selectedRecommendation}
            onChange={(e) => setSelectedRecommendation(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/10 text-xs text-slate-300 focus:outline-none"
          >
            <option value="ALL">All Recommendations</option>
            <option value="explicitly_recommended">Explicitly Recommended</option>
            <option value="not_recommended">Not Recommended</option>
            <option value="unclear">Unclear</option>
          </select>
        </div>
      </div>

      {/* Response Cards */}
      <div className="space-y-6">
        {filteredResponses.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-xl">
            No responses match the selected filters.
          </div>
        ) : (
          filteredResponses.map((r, idx) => (
            <div key={idx} className="glass-card p-5 rounded-xl border border-white/10 space-y-4">
              {/* Query Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/5">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-bold text-cyan-400 px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30">
                    {r.query_id}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    Resp ID: {r.response_id}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-slate-300 border border-white/10">
                    {r.provider}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className={`px-2 py-0.5 rounded font-medium ${
                    r.generation_status === 'succeeded' ? 'text-emerald-400 bg-emerald-500/10' : 'text-rose-400 bg-rose-500/10'
                  }`}>
                    Gen: {r.generation_status}
                  </span>
                  <span className={`px-2 py-0.5 rounded font-medium ${
                    r.extraction_status === 'succeeded' ? 'text-cyan-400 bg-cyan-500/10' : 'text-amber-400 bg-amber-500/10'
                  }`}>
                    Ext: {r.extraction_status}
                  </span>
                </div>
              </div>

              {/* Query Text */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1">
                  Query Prompt:
                </span>
                <p className="text-sm font-semibold text-white">
                  "{r.query_text}"
                </p>
              </div>

              {/* Raw Response with Highlights */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-white/5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                  Original AI Generated Response:
                </span>
                <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                  {renderHighlightedText(r.raw_response, r.brand_mentions)}
                </p>
              </div>

              {/* Brand Mention Classifications & Evidence */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-2.5">
                  Brand Explainability & Evidence Analysis:
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {r.brand_mentions?.filter(m => m.mention_status === 'mentioned').map((bm, bIdx) => (
                    <div
                      key={bIdx}
                      className={`p-3 rounded-lg border text-xs ${
                        bm.brand_name.toLowerCase() === (targetBrand || '').toLowerCase()
                          ? "bg-cyan-950/20 border-cyan-500/30"
                          : "bg-slate-900/60 border-white/5"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-white flex items-center gap-1.5">
                          {bm.brand_name}
                          {bm.brand_name.toLowerCase() === (targetBrand || '').toLowerCase() && (
                            <span className="text-[10px] text-cyan-400 font-normal">(Target)</span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            bm.sentiment === 'positive' ? 'bg-emerald-500/20 text-emerald-300' :
                            bm.sentiment === 'negative' ? 'bg-rose-500/20 text-rose-300' :
                            bm.sentiment === 'mixed' ? 'bg-amber-500/20 text-amber-300' :
                            'bg-slate-800 text-slate-400'
                          }`}>
                            {bm.sentiment}
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            bm.recommendation_status === 'explicitly_recommended'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-slate-800 text-slate-400'
                          }`}>
                            {bm.recommendation_status === 'explicitly_recommended' ? 'Recommended' : 'Not Recommended'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 text-[11px] text-slate-400 mb-2">
                        <span>Mention Order: <strong className="text-white">#{bm.first_mention_position ?? 'N/A'}</strong></span>
                        <span>Explicit Rank: <strong className="text-white">{bm.explicit_rank ? `#${bm.explicit_rank}` : 'None'}</strong></span>
                      </div>

                      {bm.evidence_excerpt && (
                        <div className="p-2 rounded bg-black/30 border border-white/5 flex items-start gap-1.5 text-[11px] text-slate-300 italic">
                          <Quote className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0 mt-0.5" />
                          <span>"{bm.evidence_excerpt}"</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Citations */}
              {r.citations && r.citations.length > 0 && (
                <div className="pt-2 border-t border-white/5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-2">
                    Source Grounding Citations ({r.citations.length}):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {r.citations.map((c, cIdx) => (
                      <a
                        key={cIdx}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          c.references_target_brand
                            ? "bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
                            : "bg-slate-900 text-slate-300 border-white/10 hover:bg-slate-800"
                        }`}
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                        <span className="truncate max-w-[220px]" title={c.title || c.url}>
                          {c.domain || c.url}
                        </span>
                        {c.references_target_brand && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-200">
                            References Target
                          </span>
                        )}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
