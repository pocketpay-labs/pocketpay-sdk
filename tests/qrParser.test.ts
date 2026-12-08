import * as StellarSDK from '@stellar/stellar-sdk';
import { parseQRPayload } from '../src/payments/qrParser';

describe('QR Parser', () => {
  const validAddress = StellarSDK.Keypair.random().publicKey();
  const validIssuer = StellarSDK.Keypair.random().publicKey();

  test('parses valid QR payload', () => {
    const url = `pocketpay://pay?address=${validAddress}&amount=10.5&asset=USD:${validIssuer}&memo=hello&metadata=key1%3Avalue1%2Ckey2%3Avalue2`;
    const result = parseQRPayload(url);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.address).toBe(validAddress);
      expect(result.payload.amount).toBe('10.5');
      expect(result.payload.asset).toEqual({ code: 'USD', issuer: validIssuer });
      expect(result.payload.memo).toBe('hello');
      expect(result.payload.metadata).toEqual({ key1: 'value1', key2: 'value2' });
    }
  });

  test('returns structured validation errors on malformed payload', () => {
    const badUrl = 'pocketpay://pay?address=invalid&amount=abc';
    const result = parseQRPayload(badUrl);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const fields = result.errors.map((e) => e.field);
      expect(fields).toContain('address');
      expect(fields).toContain('amount');
    }
  });

  test('rejects unsupported URI schemes', () => {
    const result = parseQRPayload(`javascript:alert(1)?address=${validAddress}&amount=10`);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].code).toBe('INVALID_URI');
    }
  });

  test('rejects prototype-pollution keys in metadata', () => {
    const url = `pocketpay://pay?address=${validAddress}&amount=10&metadata=__proto__:polluted`;
    const result = parseQRPayload(url);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'metadata')).toBe(true);
    }
  });

  test('handles non-string input without throwing', () => {
    const result = parseQRPayload(null as unknown as string);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].code).toBe('INVALID_URI');
    }
  });

  test('parses standard SEP-0007 web+stellar:pay URI with destination, asset_code, asset_issuer, and memo_type', () => {
    const url = `web+stellar:pay?destination=${validAddress}&amount=25.5&asset_code=USDC&asset_issuer=${validIssuer}&memo=123456&memo_type=MEMO_ID`;
    const result = parseQRPayload(url);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.address).toBe(validAddress);
      expect(result.payload.amount).toBe('25.5');
      expect(result.payload.asset).toEqual({ code: 'USDC', issuer: validIssuer });
      expect(result.payload.memo).toBe('123456');
      expect(result.payload.memoType).toBe('id');
    }
  });

  test('rejects invalid memo value for specified SEP-0007 memo_type', () => {
    const url = `web+stellar:pay?destination=${validAddress}&amount=10&memo=not-a-number&memo_type=MEMO_ID`;
    const result = parseQRPayload(url);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'memo')).toBe(true);
    }
  });

  test('rejects conflicting address and destination parameters', () => {
    const url = `web+stellar:pay?address=${validAddress}&destination=${validIssuer}&amount=10`;
    const result = parseQRPayload(url);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'address' && e.reason === 'conflicting_parameters')).toBe(true);
    }
  });
});
