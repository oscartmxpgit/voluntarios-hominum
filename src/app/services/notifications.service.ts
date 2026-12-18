import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CalendarService } from './calendar.service';
import { AuthService } from './auth.service';

export interface CommentNotification {
  key: string;
  entryId: number | string;
  entryLabel: string;
  authorName: string;
  commentText: string;
  timestamp: string;
  startDatetime?: string;
}

@Injectable({
  providedIn: 'root'
})
export class NotificationsService {
  private calendarService = inject(CalendarService);
  private authService = inject(AuthService);

  private readonly notificationsSignal = signal<CommentNotification[]>([]);
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isRefreshing = false;

  readonly notifications = this.notificationsSignal.asReadonly();
  readonly unreadCount = computed(() => this.notificationsSignal().length);

  constructor() {
    effect(() => {
      const user = this.authService.user();
      this.stopPolling();

      if (!user?.id) {
        this.notificationsSignal.set([]);
        return;
      }

      void this.refresh();
      this.pollTimer = setInterval(() => {
        void this.refresh();
      }, 60_000);
    });
  }

  async refresh(): Promise<void> {
    const user = this.authService.user();
    if (!user?.id || this.isRefreshing) {
      return;
    }

    this.isRefreshing = true;
    try {
      const entries = await this.calendarService.getAllEvents();
      const myEntries = entries.filter(
        (e: any) => String(e.volunteer_id) === String(user.id)
      );

      const seenMap = this.loadSeenMap(user.id);
      const isFirstSnapshot = Object.keys(seenMap).length === 0;
      const currentUserFullName = `${user.firstName ?? ''} ${user.lastName ?? ''}`
        .trim()
        .toLowerCase();

      const items: CommentNotification[] = [];
      const initialSnapshot: Record<string, string> = {};

      for (const entry of myEntries as any[]) {
        const comments = Array.isArray(entry.comments) ? entry.comments : [];
        const entryLabel = entry.patient_name || entry.title || `Registro #${entry.id}`;

        for (const c of comments) {
          const commentId = c.id ?? `${c.created_at}-${c.comment}`;
          const key = `${entry.id}:${commentId}`;
          const version = String(c.updated_at || c.created_at || c.comment || '');
          const authorName = c.comment_author_name || 'Coordinación';

          const isOwnComment =
            currentUserFullName.length > 0 &&
            authorName.trim().toLowerCase() === currentUserFullName;

          if (isOwnComment) {
            continue;
          }

          initialSnapshot[key] = version;

          // Already dismissed for this exact comment version
          if (!isFirstSnapshot && seenMap[key] === version) {
            continue;
          }

          if (!isFirstSnapshot) {
            items.push({
              key,
              entryId: entry.id,
              entryLabel,
              authorName,
              commentText: c.comment || '',
              timestamp: version || new Date().toISOString(),
              startDatetime: entry.start_datetime
            });
          }
        }
      }

      if (isFirstSnapshot) {
        this.saveSeenMap(user.id, initialSnapshot);
        this.notificationsSignal.set([]);
        return;
      }

      items.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

      this.notificationsSignal.set(items.slice(0, 30));
    } catch (err) {
      console.error('Error al actualizar notificaciones de observaciones:', err);
    } finally {
      this.isRefreshing = false;
    }
  }

  dismiss(key: string): void {
    const user = this.authService.user();
    if (!user?.id) return;

    const current = this.notificationsSignal();
    const target = current.find(n => n.key === key);
    if (!target) return;

    const seenMap = this.loadSeenMap(user.id);
    seenMap[key] = target.timestamp;
    this.saveSeenMap(user.id, seenMap);

    this.notificationsSignal.set(current.filter(n => n.key !== key));
  }

  dismissAll(): void {
    const user = this.authService.user();
    if (!user?.id) return;

    const current = this.notificationsSignal();
    if (current.length === 0) return;

    const seenMap = this.loadSeenMap(user.id);
    for (const item of current) {
      seenMap[item.key] = item.timestamp;
    }
    this.saveSeenMap(user.id, seenMap);

    this.notificationsSignal.set([]);
  }

  private storageKey(userId: string | number): string {
    return `hominum_obs_seen_v1_${userId}`;
  }

  private loadSeenMap(userId: string | number): Record<string, string> {
    try {
      const raw = localStorage.getItem(this.storageKey(userId));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  private saveSeenMap(userId: string | number, map: Record<string, string>): void {
    try {
      localStorage.setItem(this.storageKey(userId), JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
