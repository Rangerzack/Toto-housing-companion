// St. Cloud pilot check: runs each test household through the assistant's
// screen (the shared matcher) and compares with what a person reading the
// rules expects. Exits non-zero on any mismatch, and calls out any
// "Likely eligible" that should not be.
//
//   deno run --allow-read --allow-net scripts/pilot_check.ts \
//     --households tests/fixtures/pilot_households.json \
//     [--snapshot tests/fixtures/pilot_snapshot.json]   # offline
import { screen, liveScreenDeps, type ScreenDeps } from '../supabase/functions/toto-assistant/screen.ts';

function arg(name: string): string | undefined {
  const i = Deno.args.indexOf(name);
  return i >= 0 ? Deno.args[i + 1] : undefined;
}

export async function runPilot(households: any[], deps: ScreenDeps) {
  const rows: string[][] = [];
  let failures = 0;
  for (const h of households) {
    const out = await screen(h.profile, 'utility', deps);
    if (h.expect === 'county_required') {
      const ok = 'error' in out && out.error === 'county_required';
      if (!ok) failures++;
      rows.push([ok ? 'PASS' : 'FAIL', h.name, '(asks for county)', 'county_required', ok ? 'county_required' : 'screened']);
      continue;
    }
    const got = 'results' in out ? Object.fromEntries(out.results.map((r) => [r.program_id, r.label])) : {};
    for (const [program, want] of Object.entries(h.expect as Record<string, string>)) {
      const actual = got[program] ?? 'hidden';
      const ok = actual === want;
      if (!ok) failures++;
      const flag = !ok && actual === 'Likely eligible' ? ' <- LIKELY THAT SHOULD NOT BE' : '';
      rows.push([ok ? 'PASS' : 'FAIL', h.name, program, want, actual + flag]);
    }
  }
  return { rows, failures };
}

if (import.meta.main) {
  const households = JSON.parse(await Deno.readTextFile(arg('--households') ?? 'tests/fixtures/pilot_households.json')).households;
  let deps: ScreenDeps = liveScreenDeps;
  const snapshotPath = arg('--snapshot');
  if (snapshotPath) {
    const snap = JSON.parse(await Deno.readTextFile(snapshotPath));
    deps = {
      catalogue: () => Promise.resolve({ programs: snap.programs, proportionalStandards: new Set(snap.proportional) }),
      limits: () => Promise.resolve(new Map(Object.entries(snap.limits) as [string, number][])),
    };
  }
  const { rows, failures } = await runPilot(households, deps);
  for (const r of rows) console.log(r.join(' | '));
  console.log(failures ? `\n${failures} mismatch(es).` : '\nAll pilot households match.');
  Deno.exit(failures ? 1 : 0);
}
