import React, { useState } from 'react';
import { Tag, Plus, X, Cpu, AlertCircle } from 'lucide-react';

export default function BrandConfiguration({
  targetBrand,
  setTargetBrand,
  competitors,
  setCompetitors,
  provider,
  setProvider,
  disabled = false
}) {
  const [newCompetitor, setNewCompetitor] = useState('');
  const [error, setError] = useState('');

  const handleAddCompetitor = (e) => {
    e.preventDefault();
    setError('');
    const clean = newCompetitor.trim();
    if (!clean) return;

    if (clean.toLowerCase() === targetBrand.trim().toLowerCase()) {
      setError(`"${clean}" is already set as the target brand!`);
      return;
    }

    const exists = competitors.some(c => c.toLowerCase() === clean.toLowerCase());
    if (exists) {
      setError(`"${clean}" is already in the competitor list.`);
      return;
    }

    setCompetitors([...competitors, clean]);
    setNewCompetitor('');
  };

  const handleRemoveCompetitor = (indexToRemove) => {
    if (disabled) return;
    setCompetitors(competitors.filter((_, idx) => idx !== indexToRemove));
  };

  return (
    <div className="glass-panel p-6 rounded-2xl border border-white/10 mb-8">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
          <Tag className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">1. Brand Configuration</h2>
          <p className="text-xs text-slate-400">Specify your target brand, key market competitors, and AI search provider.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Target Brand */}
        <div>
          <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
            Target Brand <span className="text-cyan-400">*</span>
          </label>
          <input
            type="text"
            value={targetBrand}
            onChange={(e) => {
              setError('');
              setTargetBrand(e.target.value);
            }}
            disabled={disabled}
            placeholder="e.g. Bata"
            className="w-full px-4 py-2.5 rounded-xl bg-slate-900/80 border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
          />
          <p className="mt-1.5 text-[11px] text-slate-500">The brand whose search visibility is being measured.</p>
        </div>

        {/* AI Provider */}
        <div>
          <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
            AI Search Provider
          </label>
          <div className="relative">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              disabled={disabled}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-900/80 border border-white/10 text-white focus:outline-none focus:border-cyan-500 transition-colors appearance-none"
            >
              <option value="gemini-2.5-flash">Google Gemini 2.5 Flash (Search Grounding)</option>
              <option value="gemini-1.5-pro">Google Gemini 1.5 Pro</option>
              <option value="gemini-1.5-flash">Google Gemini 1.5 Flash</option>
            </select>
            <Cpu className="w-4 h-4 text-slate-400 absolute right-3.5 top-3.5 pointer-events-none" />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">Official Google GenAI SDK engine for real query retrieval.</p>
        </div>

        {/* Competitor Input */}
        <div>
          <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
            Add Competitor
          </label>
          <form onSubmit={handleAddCompetitor} className="flex gap-2">
            <input
              type="text"
              value={newCompetitor}
              onChange={(e) => setNewCompetitor(e.target.value)}
              disabled={disabled}
              placeholder="e.g. Nike, Puma..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-slate-900/80 border border-white/10 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition-colors"
            />
            <button
              type="submit"
              disabled={disabled || !newCompetitor.trim()}
              className="px-4 py-2.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 font-medium transition-all disabled:opacity-40"
            >
              <Plus className="w-5 h-5" />
            </button>
          </form>
          {error && (
            <div className="flex items-center gap-1.5 mt-2 text-rose-400 text-xs">
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {/* Competitor Chips */}
      <div className="mt-5 pt-4 border-t border-white/5">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2.5">
          Configured Competitors ({competitors.length}):
        </span>
        {competitors.length === 0 ? (
          <p className="text-xs text-slate-500 italic">No competitors added yet. Add at least one competitor to compute Share of Voice.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {competitors.map((comp, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 border border-white/10 text-slate-200 text-xs font-medium group hover:border-slate-600 transition-colors"
              >
                {comp}
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCompetitor(idx)}
                    className="text-slate-400 hover:text-rose-400 transition-colors ml-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
