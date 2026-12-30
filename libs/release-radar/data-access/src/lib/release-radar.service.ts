import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API } from '@metal-p3/album/domain';
import {
  type IgnoredGenreDto,
  RELEASE_RADAR_SYNC_COMPLETE,
  RELEASE_RADAR_SYNC_ERROR,
  RELEASE_RADAR_SYNC_PROGRESS,
  type ReleaseRadarPageResponse,
  type ReleaseRadarQuery,
  type ReleaseRadarSyncProgress,
  type ReleaseRadarSyncResult,
  type ReleaseRadarSyncStartResponse,
} from '@metal-p3/release-radar/domain';
import { Socket } from 'ngx-socket-io';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root',
})
export class ReleaseRadarService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API);
  private readonly socket = inject(Socket);

  private readonly baseUrl = `${this.api}release-radar`;

  list(query: ReleaseRadarQuery): Observable<ReleaseRadarPageResponse> {
    let params = new HttpParams();
    if (query.skip !== undefined) params = params.set('skip', query.skip);
    if (query.take !== undefined) params = params.set('take', query.take);
    if (query.sortBy) params = params.set('sortBy', query.sortBy);
    if (query.sortDirection) params = params.set('sortDirection', query.sortDirection);
    return this.http.get<ReleaseRadarPageResponse>(this.baseUrl, { params });
  }

  sync(forceFull = false): Observable<ReleaseRadarSyncStartResponse> {
    return this.http.post<ReleaseRadarSyncStartResponse>(`${this.baseUrl}/sync`, { forceFull });
  }

  deleteItem(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  removeOwned(): Observable<{ removed: number }> {
    return this.http.delete<{ removed: number }>(`${this.baseUrl}/owned`);
  }

  getIgnoredGenres(): Observable<IgnoredGenreDto[]> {
    return this.http.get<IgnoredGenreDto[]>(`${this.baseUrl}/ignored-genres`);
  }

  createIgnoredGenre(name: string): Observable<IgnoredGenreDto> {
    return this.http.post<IgnoredGenreDto>(`${this.baseUrl}/ignored-genres`, { name });
  }

  updateIgnoredGenre(id: number, name: string): Observable<IgnoredGenreDto> {
    return this.http.put<IgnoredGenreDto>(`${this.baseUrl}/ignored-genres/${id}`, { name });
  }

  deleteIgnoredGenre(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/ignored-genres/${id}`);
  }

  syncProgress$(): Observable<ReleaseRadarSyncProgress> {
    return this.socket.fromEvent<ReleaseRadarSyncProgress>(RELEASE_RADAR_SYNC_PROGRESS);
  }

  syncComplete$(): Observable<ReleaseRadarSyncResult> {
    return this.socket.fromEvent<ReleaseRadarSyncResult>(RELEASE_RADAR_SYNC_COMPLETE);
  }

  syncError$(): Observable<string> {
    return this.socket.fromEvent<string>(RELEASE_RADAR_SYNC_ERROR);
  }
}
