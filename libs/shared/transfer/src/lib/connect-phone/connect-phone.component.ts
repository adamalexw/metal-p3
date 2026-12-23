import { A11yModule } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, effect, inject, OnInit, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBarRef } from '@angular/material/snack-bar';
import { NotificationService } from '@metal-p3/shared/feedback';
import { AdbStatusService } from '../adb-status.service';
import { AdbService } from '../adb.service';

const DEFAULT_ADB_HOST = '192.168.86.20';

type ConnectPhoneModel = {
  host: string;
  port: number | null;
  code: string;
};

@Component({
  imports: [A11yModule, FormField, MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule],
  selector: 'app-connect-phone',
  templateUrl: './connect-phone.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectPhoneComponent implements OnInit {
  private readonly adbService = inject(AdbService);
  private readonly adbStatusService = inject(AdbStatusService);
  private readonly notificationService = inject(NotificationService);
  snackBarRef = inject(MatSnackBarRef);

  protected readonly model = signal<ConnectPhoneModel>({
    host: this.adbStatusService.clientIp() ?? DEFAULT_ADB_HOST,
    port: null,
    code: '',
  });

  protected readonly connectForm = form(this.model);
  protected readonly isWifi = signal<boolean | null>(null);
  protected readonly isTailscale = this.adbStatusService.isTailscale;
  protected readonly connectingWifi = signal(false);
  protected readonly submitting = signal(false);
  protected readonly deviceConnected = this.adbStatusService.deviceConnected;
  protected readonly transferEnabled = this.adbStatusService.transferEnabled;
  protected readonly queueCount = this.adbStatusService.queueCount;
  protected readonly clearingQueue = signal(false);

  constructor() {
    effect(() => {
      const detectedIp = this.adbStatusService.clientIp();
      if (detectedIp && !this.connectForm.host().dirty()) {
        this.model.update((m) => (m.host === detectedIp ? m : { ...m, host: detectedIp }));
      }
    });
  }

  ngOnInit() {
    this.adbStatusService.refresh();
    this.adbService.isWifiConnected().subscribe((connected) => this.isWifi.set(connected));
  }

  connectWifi() {
    this.connectingWifi.set(true);
    this.adbService.connectWifi().subscribe({
      next: ({ connected }) => {
        this.isWifi.set(connected);
        this.connectingWifi.set(false);
        this.adbStatusService.refresh();
      },
      error: (err) => {
        this.connectingWifi.set(false);
        const message = err?.error?.message ?? err?.message ?? JSON.stringify(err);
        this.notificationService.showError(`Failed to connect WiFi: ${message}`, 'Connect WiFi');
      },
    });
  }

  pairPhone() {
    const { host, port, code } = this.model();
    this.submitting.set(true);
    this.adbService.pairPhone(host, port ?? 0, code).subscribe({
      next: () => {
        this.submitting.set(false);
        this.adbStatusService.refreshAfterConnect();
        this.snackBarRef.dismissWithAction();
      },
      error: (err) => {
        this.submitting.set(false);
        this.notificationService.showError(`Failed to pair phone: ${JSON.stringify(err)}`, 'Pair Phone');
      },
    });
  }

  connectPhone() {
    const { host, port } = this.model();
    this.submitting.set(true);
    this.adbService.connectPhone(host, port ?? 0).subscribe({
      next: () => {
        this.submitting.set(false);
        this.adbStatusService.refreshAfterConnect();
        this.snackBarRef.dismissWithAction();
      },
      error: (err) => {
        this.submitting.set(false);
        this.notificationService.showError(`Failed to connect phone: ${JSON.stringify(err)}`, 'Connect Phone');
      },
    });
  }

  clearQueue() {
    this.clearingQueue.set(true);
    this.adbService.clearTransferQueue().subscribe({
      next: () => {
        this.clearingQueue.set(false);
        this.adbStatusService.refresh();
      },
      error: (err) => {
        this.clearingQueue.set(false);
        const message = err?.error?.message ?? err?.message ?? JSON.stringify(err);
        this.notificationService.showError(`Failed to clear queue: ${message}`, 'Clear Queue');
      },
    });
  }

  cancel() {
    this.snackBarRef.dismiss();
  }
}
