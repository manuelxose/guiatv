import { CommonModule } from '@angular/common';
import { Component, EventEmitter, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { AdminSystemService, StreamingOverview } from '../../../../services/admin-system.service';

/** Read-only view of the streaming platform behind the live player (D-027). */
@Component({
  selector: 'app-admin-streaming-section',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './admin-streaming-section.component.html',
})
export class AdminStreamingSectionComponent implements OnInit, OnDestroy {
  @Output() lastUpdatedChange = new EventEmitter<Date>();

  data: StreamingOverview | null = null;
  loading = false;
  error: string | null = null;

  private subs = new Subscription();

  private readonly systemService = inject(AdminSystemService);

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  load(): void {
    this.loading = true;
    this.error = null;
    this.subs.add(
      this.systemService.getStreamingOverview().subscribe({
        next: (data) => {
          this.data = data;
          this.loading = false;
          this.lastUpdatedChange.emit(new Date());
        },
        error: (e) => {
          this.error = e?.error?.error?.message || e?.error?.message || 'Failed to load the streaming platform';
          this.loading = false;
        },
      })
    );
  }
}
