import React, { useState, useEffect } from 'react';
import { Activity, ShieldCheck, Database, Cpu, Sparkles, RefreshCw, AlertCircle } from 'lucide-react';
import { api } from './services/api';
import BrandConfiguration from './components/BrandConfiguration';
import QueryImportSection from './components/QueryImportSection';
import VisibilityDashboard from './components/VisibilityDashboard';
import CompetitorComparison from './components/CompetitorComparison';
import ResponseViewer from './components/ResponseViewer';
import IntegrationExportModal from './components/IntegrationExportModal';

export default function App() {
  // Brand Configuration State
  const [targetBrand, setTargetBrand] = useState('Bata');
  const [competitors, setCompetitors] = useState(['Nike', 'Puma', 'Adidas', 'Campus']);
  const [provider, setProvider] = useState('gemini-2.5-flash');

  // Query & Analysis State
  const [importedQueries, setImportedQueries] = useState([]);
  const [analysisId, setAnalysisId] = useState('');
  const [analysisStatus, setAnalysisStatus] = useState(null);
  const [metricsData, setMetricsData] = useState(null);
  const [responsesData, setResponsesData] = useState([]);

  // UI & Loading States
  const [health, setHealth] = useState(null);
  const [importLoading, setImportLoading] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [alertMsg, setAlertMsg] = useState(null);

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [modalType, setModalType] = useState('agent3');
  const [modalData, setModalData] = useState(null);

  // Fetch Health on Mount
  useEffect(() => {
    checkHealth();
  }, []);

  const checkHealth = async () => {
    try {
      const h = await api.getHealth();
      setHealth(h);
    } catch (err) {
      console.error("Health check error:", err);
      setHealth({ status: 'offline', database: 'disconnected' });
    }
  };

  const showAlert = (type, message) => {
    setAlertMsg({ type, message });
    setTimeout(() => setAlertMsg(null), 5000);
  };

  // 1. Import Queries Handler
  const handleImportQueries = async () => {
    if (!targetBrand.trim()) {
      showAlert('error', 'Please enter a target brand.');
      return;
    }
    if (importedQueries.length === 0) {
      showAlert('error', 'Please load or upload benchmark queries from Agent 1.');
      return;
    }

    setImportLoading(true);
    try {
      const res = await api.importQueries({
        target_brand: targetBrand,
        competitor_brands: competitors,
        provider: provider,
        queries: importedQueries
      });

      setAnalysisId(res.analysis_id);
      showAlert('success', `Imported ${res.imported_query_count} benchmark queries successfully! Analysis ID: ${res.analysis_id}`);
      
      // Update analysis status
      const statusRes = await api.getAnalysisStatus(res.analysis_id);
      setAnalysisStatus(statusRes);
    } catch (err) {
      const msg = err.response?.data?.detail || err.message;
      showAlert('error', `Import failed: ${msg}`);
    } finally {
      setImportLoading(false);
    }
  };

  // 2. Run Analysis Handler
  const handleRunAnalysis = async () => {
    if (!analysisId) {
      showAlert('error', 'Please import queries first.');
      return;
    }

    setIsRunning(true);
    try {
      const statusRes = await api.runAnalysis(analysisId);
      setAnalysisStatus(statusRes);

      // Fetch visibility metrics
      const visRes = await api.getVisibilityMetrics(analysisId);
      setMetricsData(visRes);

      // Fetch detailed responses
      const respRes = await api.getResponses(analysisId);
      setResponsesData(respRes);

      showAlert('success', 'Analysis completed successfully! Visibility metrics calculated.');
    } catch (err) {
      const msg = err.response?.data?.detail || err.message;
      showAlert('error', `Execution failed: ${msg}`);
      // Refresh status anyway to show partial counts
      if (analysisId) {
        try {
          const s = await api.getAnalysisStatus(analysisId);
          setAnalysisStatus(s);
        } catch (_) {}
      }
    } finally {
      setIsRunning(false);
    }
  };

  // 3. Retry Failed Analysis Handler
  const handleRetryAnalysis = async () => {
    if (!analysisId) return;
    setIsRunning(true);
    try {
      const statusRes = await api.retryAnalysis(analysisId);
      setAnalysisStatus(statusRes);

      const visRes = await api.getVisibilityMetrics(analysisId);
      setMetricsData(visRes);

      const respRes = await api.getResponses(analysisId);
      setResponsesData(respRes);

      showAlert('success', 'Failed operations retried and metrics updated.');
    } catch (err) {
      const msg = err.response?.data?.detail || err.message;
      showAlert('error', `Retry failed: ${msg}`);
    } finally {
      setIsRunning(false);
    }
  };

  // Open Agent 3 Export Modal
  const handleOpenAgent3Modal = async () => {
    if (!analysisId) return;
    try {
      const data = await api.getAgent3Integration(analysisId);
      setModalData(data);
      setModalType('agent3');
      setModalOpen(true);
    } catch (err) {
      showAlert('error', 'Failed to fetch Agent 3 payload: ' + (err.response?.data?.detail || err.message));
    }
  };

  // Open Agent 4 Export Modal
  const handleOpenAgent4Modal = async () => {
    if (!analysisId) return;
    try {
      const data = await api.getAgent4Integration(analysisId);
      setModalData(data);
      setModalType('agent4');
      setModalOpen(true);
    } catch (err) {
      showAlert('error', 'Failed to fetch Agent 4 payload: ' + (err.response?.data?.detail || err.message));
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Header */}
      <header className="border-b border-white/10 bg-slate-900/60 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-indigo-600 flex items-center justify-center font-black text-white text-lg shadow-lg shadow-cyan-500/20">
              S
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-base tracking-tight text-white">SearchShift</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 border border-cyan-500/30">
                  Agent 2: Visibility & Retrieval
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">Explainable Multi-Agent Framework for AI Search Brand Optimization</p>
            </div>
          </div>

          {/* Health & Status Indicators */}
          <div className="flex items-center gap-3 text-xs">
            {health && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-800/80 border border-white/5 font-mono text-[11px]">
                <span className={`w-2 h-2 rounded-full ${health.status === 'ok' ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                <span className="text-slate-300">API: {health.status}</span>
                <span className="text-slate-600">•</span>
                <span className={health.gemini_configured ? "text-cyan-400" : "text-amber-400"}>
                  {health.gemini_configured ? "Gemini: Live Key" : "Gemini: Offline Mode"}
                </span>
              </div>
            )}
            <button
              onClick={checkHealth}
              title="Refresh Health"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Alert Notification Toast */}
      {alertMsg && (
        <div className="fixed top-16 right-6 z-50 animate-bounce">
          <div className={`p-4 rounded-xl border flex items-center gap-3 shadow-2xl text-xs font-medium ${
            alertMsg.type === 'error'
              ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
          }`}>
            {alertMsg.type === 'error' ? <AlertCircle className="w-4 h-4 text-rose-400" /> : <ShieldCheck className="w-4 h-4 text-emerald-400" />}
            <span>{alertMsg.message}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full">
        {/* Module A: Brand Configuration */}
        <BrandConfiguration
          targetBrand={targetBrand}
          setTargetBrand={setTargetBrand}
          competitors={competitors}
          setCompetitors={setCompetitors}
          provider={provider}
          setProvider={setProvider}
          disabled={isRunning}
        />

        {/* Module B: Query Import from Agent 1 */}
        <QueryImportSection
          importedQueries={importedQueries}
          setImportedQueries={setImportedQueries}
          onImportClick={handleImportQueries}
          importLoading={importLoading}
          analysisId={analysisId}
          disabled={isRunning}
        />

        {/* Module C, H, I: Visibility Dashboard */}
        <VisibilityDashboard
          analysisId={analysisId}
          analysisStatus={analysisStatus}
          metricsData={metricsData}
          onRunAnalysis={handleRunAnalysis}
          onRetryAnalysis={handleRetryAnalysis}
          isRunning={isRunning}
          onOpenAgent3Modal={handleOpenAgent3Modal}
          onOpenAgent4Modal={handleOpenAgent4Modal}
        />

        {/* Module I: Competitor Comparison */}
        <CompetitorComparison metricsData={metricsData} />

        {/* Module D, E, F, G: Response & Explainability Viewer */}
        <ResponseViewer responses={responsesData} targetBrand={targetBrand} />
      </main>

      {/* Integration Export Modal */}
      <IntegrationExportModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        type={modalType}
        analysisId={analysisId}
        data={modalData}
      />

      {/* Footer */}
      <footer className="border-t border-white/5 py-6 text-center text-xs text-slate-500 bg-slate-950/50">
        <p>SearchShift – Multi-Agent Framework: Agent 1 (Query & Intent) → <strong>Agent 2 (Visibility & Retrieval)</strong> → Agent 3 (Evidence & Freshness) → Agent 4 (Diagnosis & Recommendation)</p>
      </footer>
    </div>
  );
}
