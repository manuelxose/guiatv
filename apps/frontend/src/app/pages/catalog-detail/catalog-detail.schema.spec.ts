import { madridIso } from './catalog-detail.component';

// C4: BroadcastEvent dates are Madrid wall-clock time with the offset of that instant.
describe('madridIso', () => {
  it('writes winter time at +01:00, summer time at +02:00, and rolls the date at midnight', () => {
    expect(madridIso('2026-12-09T20:45:00.000Z')).toBe('2026-12-09T21:45:00+01:00');
    expect(madridIso('2026-07-01T19:30:00.000Z')).toBe('2026-07-01T21:30:00+02:00');
    expect(madridIso('2026-12-09T23:30:00.000Z')).toBe('2026-12-10T00:30:00+01:00');
  });
});
