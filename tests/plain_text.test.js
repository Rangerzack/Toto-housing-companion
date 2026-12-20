// Run with: deno test tests/
import { assertEquals } from 'jsr:@std/assert@1';
import { plainProgramText } from '../web/plain-text.js';

Deno.test('income-limit shorthand reads as plain words', () => {
  assertEquals(
    plainProgramText('Jackson County renter; household income <=80% AMI; behind on rent'),
    'Jackson County renter; household income up to 80% of area median income; behind on rent',
  );
  assertEquals(
    plainProgramText('Very low-income household (~<=50% AMI); passes HAJC screening'),
    'Very low-income household (up to about 50% of area median income); passes HAJC screening',
  );
  assertEquals(plainProgramText('income <= 200% FPL'), 'income up to 200% of the federal poverty level');
  assertEquals(plainProgramText('at or below 60% SMI'), 'at or below 60% of state median income');
  assertEquals(plainProgramText('≥30% of AMI'), 'at least 30% of area median income');
});

Deno.test('text without shorthand and empty values pass through unchanged', () => {
  assertEquals(plainProgramText('Behind on rent or facing eviction'), 'Behind on rent or facing eviction');
  assertEquals(plainProgramText(''), '');
  assertEquals(plainProgramText(null), null);
  assertEquals(plainProgramText('Rent up to $1,200 (50% off)'), 'Rent up to $1,200 (50% off)');
});
