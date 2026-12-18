import { Component, HostListener, inject } from '@angular/core';
import { Router, NavigationStart, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../services/auth.service';
import {
  CommentNotification,
  NotificationsService
} from '../../services/notifications.service';

@Component({
  selector: 'app-navbar',
  standalone: true,
  templateUrl: './navbar.component.html',
  imports: [CommonModule, RouterModule],
  styleUrls: ['./navbar.component.css']
})
export class NavbarComponent {
  authService = inject(AuthService);
  notificationsService = inject(NotificationsService);
  router = inject(Router);

  isMenuOpen = false;
  isUserMenuOpen = false;
  isNotificationsOpen = false;

  constructor() {
    this.router.events.subscribe(event => {
      if (event instanceof NavigationStart) {
        this.closeAllMenus();
      }
    });
  }

  toggleMenu(event?: Event): void {
    event?.stopPropagation();
    this.isMenuOpen = !this.isMenuOpen;
    this.isUserMenuOpen = false;
    this.isNotificationsOpen = false;
  }

  toggleUserMenu(event?: Event): void {
    event?.stopPropagation();
    this.isUserMenuOpen = !this.isUserMenuOpen;
    this.isMenuOpen = false;
    this.isNotificationsOpen = false;
  }

  toggleNotifications(event?: Event): void {
    event?.stopPropagation();
    this.isNotificationsOpen = !this.isNotificationsOpen;
    this.isMenuOpen = false;
    this.isUserMenuOpen = false;

    if (this.isNotificationsOpen) {
      void this.notificationsService.refresh();
    }
  }

  openNotification(item: CommentNotification): void {
    this.notificationsService.dismiss(item.key);
    this.closeAllMenus();
    this.router.navigate(['/calendar'], {
      queryParams: { entryId: item.entryId }
    });
  }

  clearAllNotifications(event: Event): void {
    event.stopPropagation();
    this.notificationsService.dismissAll();
  }

  closeAllMenus(): void {
    this.isMenuOpen = false;
    this.isUserMenuOpen = false;
    this.isNotificationsOpen = false;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;

    const clickedInsideUserMenu = target.closest('.user-dropdown');
    const clickedInsideNotifications = target.closest('.notifications-dropdown');
    const clickedInsideDrawer = target.closest('.drawer') || target.closest('.menu-toggle');

    if (!clickedInsideUserMenu) {
      this.isUserMenuOpen = false;
    }

    if (!clickedInsideNotifications) {
      this.isNotificationsOpen = false;
    }

    if (!clickedInsideDrawer) {
      this.isMenuOpen = false;
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeAllMenus();
  }
}
