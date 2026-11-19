import axios from 'axios';

const API_BASE = '/api';

const client = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json'
  }
});

export const api = {
  getHealth: async () => {
    const res = await client.get('/health');
    return res.data;
  },

  importQueries: async (payload) => {
    const res = await client.post('/import-queries', payload);
    return res.data;
  },

  importQueriesFile: async (formData) => {
    const res = await client.post('/import-queries/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return res.data;
  },

  runAnalysis: async (analysisId, retryFailedOnly = false) => {
    const res = await client.post('/run-analysis', {
      analysis_id: analysisId,
      retry_failed_only: retryFailedOnly
    });
    return res.data;
  },

  retryAnalysis: async (analysisId) => {
    const res = await client.post(`/analysis/${analysisId}/retry`);
    return res.data;
  },

  getAnalysisStatus: async (analysisId) => {
    const res = await client.get(`/analysis/${analysisId}`);
    return res.data;
  },

  getVisibilityMetrics: async (analysisId) => {
    const res = await client.get(`/visibility/${analysisId}`);
    return res.data;
  },

  getResponses: async (analysisId) => {
    const res = await client.get(`/responses/${analysisId}`);
    return res.data;
  },

  getCitations: async (analysisId) => {
    const res = await client.get(`/citations/${analysisId}`);
    return res.data;
  },

  getAgent3Integration: async (analysisId) => {
    const res = await client.get(`/integrations/agent3/${analysisId}`);
    return res.data;
  },

  getAgent4Integration: async (analysisId) => {
    const res = await client.get(`/integrations/agent4/${analysisId}`);
    return res.data;
  },

  downloadAgent3Export: (analysisId) => {
    window.open(`${API_BASE}/integrations/agent3/${analysisId}?export=true`, '_blank');
  },

  downloadAgent4Export: (analysisId) => {
    window.open(`${API_BASE}/integrations/agent4/${analysisId}?export=true`, '_blank');
  }
};
