const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
const server = isHttps ? window.location.origin : `http://${host}:3333`;

export const environment = {
  production: true,
  baseFolderLocation: 'm:/mp3',
  api: `${server}/api/`,
  wsUrl: server,
  take: 65,
};
