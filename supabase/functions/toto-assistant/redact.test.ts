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
  const text = 'We are 3 people, income $2,400 a month, rent 950, zip 56301, born in 1980, 2 kids';
  assertEquals(redact(text), text);
});

Deno.test('removes phone numbers people type', () => {
  for (const ph of ['320-555-0100', '(541) 555-0100', '541.555.0100', '+1 541 555 0100']) {
    assertEquals(redact(`call me at ${ph} ok`), 'call me at [removed] ok');
  }
});

Deno.test('removes birth dates after a word that says so', () => {
  assertEquals(redact('I was born 3/4/1980.'), 'I was born [removed].');
  assertEquals(redact('DOB: 1980-03-04'), 'DOB [removed]');
  assertEquals(redact('my birthday is March 4, 1980'), 'my birthday is [removed]');
});
