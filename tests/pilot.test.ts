// The St. Cloud pilot check, offline against the stored snapshot.
import { assertEquals } from 'jsr:@std/assert@1';
import { runPilot } from '../scripts/pilot_check.ts';

Deno.test('all ten St. Cloud pilot households get the expected results', async () => {
  const households = JSON.parse(await Deno.readTextFile(new URL('./fixtures/pilot_households.json', import.meta.url))).households;
  const snap = JSON.parse(await Deno.readTextFile(new URL('./fixtures/pilot_snapshot.json', import.meta.url)));
  const { rows, failures } = await runPilot(households, {
    catalogue: () => Promise.resolve({ programs: snap.programs, proportionalStandards: new Set(snap.proportional) }),
    limits: () => Promise.resolve(new Map(Object.entries(snap.limits) as [string, number][])),
  });
  assertEquals(failures, 0, rows.filter((r) => r[0] === 'FAIL').map((r) => r.join(' | ')).join('\n'));
});
