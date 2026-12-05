import React, { useState } from 'react';
import { X, Copy, Download, Check, FileJson, Layers, Share2 } from 'lucide-react';
import { api } from '../services/api';

export default function IntegrationExportModal({
  isOpen,
  onClose,
  type, // "agent3" or "agent4"
  analysisId,
  data
}) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const isAgent3 = type === 'agent3';
  const title = isAgent3
    ? "Agent 2 → Agent 3 Integration Contract (Evidence & Freshness Agent)"
    : "Agent 2 → Agent 4 Integration Contract (Diagnosis & Recommendation Agent)";

  const jsonString = JSON.stringify(data, null, 2);

  const handleCopy = () => {
    navigator.clipboard.writeText(jsonString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (isAgent3) {
      api.downloadAgent3Export(analysisId);
    } else {
      api.downloadAgent4Export(analysisId);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="glass-panel w-full max-w-4xl max-h-[85vh] rounded-2xl border border-white/20 flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-5 border-b border-white/10 bg-slate-900/80">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-xl ${isAgent3 ? "bg-cyan-500/20 text-cyan-400" : "bg-violet-500/20 text-violet-400"}`}>
              {isAgent3 ? <Share2 className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-white tracking-tight">{title}</h3>
              <p className="text-xs text-slate-400">
                {isAgent3
                  ? "Standardized response records and real citations for Agent 3 independent verification."
                  : "Consolidated brand visibility metrics and query-level analysis for Agent 4 final diagnosis."}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body / JSON Preview */}
        <div className="flex-1 p-5 overflow-y-auto bg-slate-950/70">
          <pre className="text-xs font-mono text-cyan-300 leading-relaxed whitespace-pre-wrap">
            {jsonString}
          </pre>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between p-4 border-t border-white/10 bg-slate-900/80">
          <span className="text-xs text-slate-400 font-mono">
            Endpoint: GET /api/integrations/{isAgent3 ? "agent3" : "agent4"}/{analysisId}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 text-xs font-semibold transition-all"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              {copied ? "Copied!" : "Copy JSON"}
            </button>
            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white text-xs font-semibold transition-all"
            >
              <Download className="w-4 h-4" />
              Download JSON File
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
