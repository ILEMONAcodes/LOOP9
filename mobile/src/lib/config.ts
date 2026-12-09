export const API_BASE_URL = 'https://timetracking-test-server.onrender.com';

export const apiUrl = (path: string) => `${API_BASE_URL}/api/v1${path.startsWith('/') ? path : `/${path}`}`;

export const CARTO_API_KEY = 'cb1_4wc4_1_2a10eb15615bb9a9534da9f9';
