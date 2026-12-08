import assert from 'node:assert/strict';
import test from 'node:test';
import { isWithinSaleSchedule, parseSaleSchedule } from '../../packages/domain/src/sale-schedule.js';
const daily = { enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], windows: [{ start: '06:00', end: '22:00' }] };
test('sale schedule is opt-in and invalid stored settings fail closed', () => {
  assert.equal(isWithinSaleSchedule(null), true); assert.equal(isWithinSaleSchedule({ enabled: false }), true);
  assert.equal(isWithinSaleSchedule({ enabled: true }), false);
});
test('Shanghai schedule includes opening and excludes closing independent of host timezone', () => {
  assert.equal(isWithinSaleSchedule(daily, new Date('2026-12-08T22:00:00Z')), true);
  assert.equal(isWithinSaleSchedule(daily, new Date('2026-12-08T21:59:59Z')), false);
  assert.equal(isWithinSaleSchedule(daily, new Date('2026-12-08T14:00:00Z')), false);
});
test('overnight schedule is attributed to the starting day including date boundaries', () => {
  const schedule = { ...daily, from: '2026-12-08', to: '2026-12-08', weekdays: [2], windows: [{ start: '22:00', end: '02:00' }] };
  assert.equal(isWithinSaleSchedule(schedule, new Date('2026-12-08T17:00:00Z')), true);
  assert.equal(isWithinSaleSchedule(schedule, new Date('2026-12-08T18:00:00Z')), false);
  assert.equal(isWithinSaleSchedule(schedule, new Date('2026-12-07T17:00:00Z')), false);
});
test('multiple windows do not permit hours in gaps', () => {
  const schedule = { ...daily, windows: [{ start: '06:00', end: '08:00' }, { start: '16:00', end: '18:00' }] };
  assert.equal(isWithinSaleSchedule(schedule, new Date('2026-12-08T01:00:00Z')), false);
  assert.equal(isWithinSaleSchedule(schedule, new Date('2026-12-08T09:00:00Z')), true);
});
test('sale schedule rejects invalid dates, reverse ranges, duplicate weekdays and invalid hours', () => {
  for (const schedule of [{ ...daily, from: '2026-02-30' }, { ...daily, from: '2026-12-08', to: '2026-12-07' }, { ...daily, weekdays: [1, 1] }, { ...daily, windows: [{ start: '24:00', end: '06:00' }] }, { ...daily, windows: [{ start: '06:00', end: '06:00' }] }]) assert.throws(() => parseSaleSchedule(schedule));
});
