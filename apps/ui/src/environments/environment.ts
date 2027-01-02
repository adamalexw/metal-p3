// This file can be replaced during build by using the `fileReplacements` array.
// `ng build --prod` replaces `environment.ts` with `environment.prod.ts`.
// The list of file replacements can be found in `angular.json`.

export const environment = {
  production: false,
  baseFolderLocation: 'm:/mp3',
  api: `http://${window.location.hostname}:3333/api/`,
  wsUrl: 'http://localhost:3333',
  take: 65,
};
