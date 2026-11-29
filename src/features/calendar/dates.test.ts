import { addDays, dayKey, isoWeekday, minutesOfDay, mondayOf, parisInstant } from './dates';

describe('dates du calendrier (Europe/Paris)', () => {
  it('heure d’hiver : 21:30 à Paris = 20:30 UTC', () => expect(parisInstant('2026-11-30', '21:30').toISOString()).toBe('2026-11-30T20:30:00.000Z'));
  it('heure d’été : 21:30 à Paris = 19:30 UTC', () => expect(parisInstant('2026-07-01', '21:30').toISOString()).toBe('2026-07-01T19:30:00.000Z'));
  it('jour et minutes à Paris', () => {
    const d = new Date('2026-11-30T23:30:00Z');
    expect(dayKey(d)).toBe('2026-12-01'); expect(minutesOfDay(d)).toBe(30);
  });
  it('lundi de la semaine et jour ISO', () => { expect(mondayOf('2026-11-29')).toBe('2026-11-23'); expect(isoWeekday('2026-11-29')).toBe(7); expect(addDays('2026-12-31', 1)).toBe('2027-01-01'); });
});
