import { ComponentFixture, DeferBlockState } from '@angular/core/testing';

/** Draws every `@defer` block. Without it, only the first test to open a page sees them arrive late: failures depend on test order. */
export async function renderDeferred(fixture: ComponentFixture<unknown>): Promise<void> {
  for (const block of await fixture.getDeferBlocks()) await block.render(DeferBlockState.Complete);
  fixture.detectChanges();
}
