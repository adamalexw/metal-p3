import { Routes } from '@angular/router';

export const RELEASE_RADAR_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./release-radar-shell.component').then((m) => m.ReleaseRadarShellComponent),
  },
  {
    path: 'ignored-genres',
    loadComponent: () => import('./ignored-genres-shell.component').then((m) => m.IgnoredGenresShellComponent),
  },
];
