const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

export const environment = {
  production: true,
  baseFolderLocation: 'm:/mp3',
  api: `http://${host}:3333/api/`,
  wsUrl: `http://${host}:3333`,
  take: 65,
};
