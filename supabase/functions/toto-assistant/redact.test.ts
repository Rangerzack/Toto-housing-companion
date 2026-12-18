import { assertEquals, assert } from 'jsr:@std/assert@1';
import { redact } from './redact.ts';

Deno.test('removes SSNs in common shapes', () => {
  for (const s of ['123-45-6789', '123456789', '123 45 6789']) {
    assertEquals(redact(`my ssn is ${s}`), 'my ssn is [removed]');
  }
});

Deno.test('removes Luhn-valid card numbers', () => {
  assertEquals(redact('card 4111 1111 1111 1111 thanks'), 'card [removed] thanks');
});

Deno.test('keeps a 16-digit number that is not a card', () => {
  assert(redact('order 1234567812345678').includes('1234567812345678'));
});

Deno.test('removes bank routing and account numbers', () => {
  assertEquals(redact('routing 021000021 and account number: 000123456789'), 'routing [removed] and account [removed]');
});

Deno.test('removes passwords and PINs', () => {
  assertEquals(redact('my password is hunter2!'), 'my password [removed]');
});

Deno.test('keeps ordinary numbers people need to share', () => {
  const text = 'We are 3 people, income $2,400 a month, rent 950, zip 56301, call 320-555-0100';
  assertEquals(redact(text), text);
});
