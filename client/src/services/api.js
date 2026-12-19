import axios from 'axios';

const getBaseURL = () => {
  let url = (import.meta.env.VITE_API_URL || '/api').trim();
  if (url.startsWith('http')) {
    url = url.replace(/\/+$/, '');
    if (!url.endsWith('/api')) {
      url = `${url}/api`;
    }
  }
  return url;
};

const api = axios.create({
  baseURL: getBaseURL(),
  headers: {
    'Content-Type': 'application/json',
  },
});

export const fetchLeaderboard = async (params = {}) => {
  const response = await api.get('/leaderboard', { params });
  return response.data;
};

export const fetchCommunityStats = async (batch) => {
  const params = {};
  if (batch && batch !== 'All') params.batch = batch;
  const response = await api.get('/leaderboard/stats', { params });
  return response.data;
};

export const submitUserProfile = async (userData) => {
  const adminSecret = sessionStorage.getItem('leadboard_admin_secret');
  const headers = adminSecret ? { 'x-admin-secret': adminSecret } : {};
  const response = await api.post('/users/submit', userData, { headers });
  return response.data;
};

export const fetchUserPosts = async (userId) => {
  const response = await api.get(`/users/${userId}/posts`);
  return response.data;
};

export const checkJobStatus = async (jobId) => {
  const response = await api.get(`/users/job-status/${jobId}`);
  return response.data;
};

export const fetchBadgesCatalog = async () => {
  const response = await api.get('/users/badges/catalog');
  return response.data;
};

export const verifyAdminSecret = async (secret) => {
  const response = await api.get('/users/admin/verify', {
    headers: { 'x-admin-secret': secret },
  });
  return response.data;
};

export const resyncUser = async (userId, secret) => {
  const response = await api.post(`/users/${encodeURIComponent(userId)}/resync`, {}, {
    headers: { 'x-admin-secret': secret },
  });
  return response.data;
};

export const updateUser = async (userId, data, secret) => {
  const response = await api.put(`/users/${encodeURIComponent(userId)}`, data, {
    headers: { 'x-admin-secret': secret },
  });
  return response.data;
};

export const deleteUser = async (userId, secret) => {
  const response = await api.delete(`/users/${encodeURIComponent(userId)}`, {
    headers: { 'x-admin-secret': secret },
  });
  return response.data;
};

export default api;

