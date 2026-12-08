import * as StellarSDK from '@stellar/stellar-sdk';
import { getHorizonServer, resolveConfig } from '../config';
import { PocketPayError, SDKConfig } from '../types';
import { classifySubmitError } from '../errors';
import { ErrorCode, ERROR_CODES } from '../errors/codes';
import { emitDiagnosticsEvent } from '../diagnostics/hooks';

function withRequestTimeout<T>(
  label: string,
  timeoutMs: number,
  promise: Promise<T>,
  stage: 'submission' | 'confirmation'
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const spec = ERROR_CODES[ErrorCode.TX_STATUS_UNKNOWN];
        reject(
          new PocketPayError(`${label} timed out after ${timeoutMs}ms`, ErrorCode.TX_STATUS_UNKNOWN, {
            category: spec.category,
            safeMessage: spec.safeMessage,
            timeout: { stage, operation: label, timeoutMs },
          })
        );
      }, timeoutMs);
    }),
  ]);
}

export interface IdempotencyOptions {
  /** Maximum number of poll attempts (default: 10) */
  maxPollAttempts?: number;
  /** Delay between poll attempts in milliseconds (default: 2000) */
  pollIntervalMs?: number;
}

/**
 * Submits a transaction to Horizon with idempotency handling.
 * If a timeout or network error occurs during submission, it polls Horizon
 * to check if the transaction eventually succeeded, up until the transaction's
 * maxTime bounds or maximum poll attempts.
 *
 * @param transaction - The transaction to submit (Transaction or FeeBumpTransaction)
 * @param options - Polling interval and max attempts configuration
 * @param config - Optional SDK config overrides
 * @returns The successful submission transaction response from Horizon
 */
export async function submitTransactionIdempotently(
  transaction: StellarSDK.Transaction | StellarSDK.FeeBumpTransaction,
  options: IdempotencyOptions = {},
  config?: Partial<SDKConfig>
): Promise<any> {
  const cfg = resolveConfig(config);
  const txHash = transaction.hash().toString('hex');
  const server = getHorizonServer(config);

  emitDiagnosticsEvent('transaction', 'transaction.submit.started', {
    txHash,
    operationCount:
      'operations' in transaction ? transaction.operations.length : undefined,
  });

  try {
    const result = await withRequestTimeout(
      'Horizon transaction submission',
      cfg.timeout,
      server.submitTransaction(transaction),
      'submission',
    );
    emitDiagnosticsEvent('transaction', 'transaction.submit.succeeded', {
      txHash: (result as { hash?: string })?.hash ?? txHash,
      ledger: (result as { ledger?: number })?.ledger,
    });
    return result;
  } catch (error) {
    const classified = classifySubmitError(error, txHash);

    emitDiagnosticsEvent('transaction', 'transaction.submit.failed', {
      txHash,
      code: classified.code,
      retryable: classified.retryable,
    });

    // If the status is unknown (timeout/network error), we poll for the status instead of throwing immediately.
    if (classified.code === 'TX_STATUS_UNKNOWN') {
      emitDiagnosticsEvent('transaction', 'transaction.submit.polling', {
        txHash,
      });
      return await pollTransactionStatus(transaction, options, config);
    }

    throw classified;
  }
}

/**
 * Polls Horizon for the status of a transaction by its hash.
 * If not found, continues polling until the transaction's maxTime is reached,
 * or maxPollAttempts is exceeded.
 *
 * @param transaction - The transaction to check status for
 * @param options - Polling options (maxPollAttempts, pollIntervalMs)
 * @param config - Optional SDK config overrides
 * @returns The transaction record from Horizon once successfully found
 */
export async function pollTransactionStatus(
  transaction: StellarSDK.Transaction | StellarSDK.FeeBumpTransaction,
  options: IdempotencyOptions = {},
  config?: Partial<SDKConfig>
): Promise<any> {
  const cfg = resolveConfig(config);
  const txHash = transaction.hash().toString('hex');
  const server = getHorizonServer(config);
  const maxPollAttempts = options.maxPollAttempts ?? 10;
  const pollIntervalMs = options.pollIntervalMs ?? 2000;

  // Retrieve maxTime from the transaction's timeBounds (handle both Transaction & FeeBumpTransaction)
  let maxTime: bigint | undefined;
  if ('timeBounds' in transaction && transaction.timeBounds) {
    maxTime = BigInt(transaction.timeBounds.maxTime);
  } else if ('innerTransaction' in transaction && (transaction as any).innerTransaction?.timeBounds) {
    maxTime = BigInt((transaction as any).innerTransaction.timeBounds.maxTime);
  }

  if (typeof (server as any).transactions !== 'function') {
    throw new PocketPayError(
      'Horizon server does not support transaction status polling.',
      'TX_STATUS_UNKNOWN',
      504,
      undefined,
      txHash,
      false
    );
  }

  for (let attempt = 1; attempt <= maxPollAttempts; attempt++) {
    try {
      // Query Horizon for the transaction details before checking local expiration
      // so a transaction that confirmed just before maxTime is still surfaced.
      const txRecord = await withRequestTimeout(
        'Horizon transaction status poll',
        cfg.timeout,
        server.transactions().transaction(txHash).call(),
        'confirmation',
      );
      if (txRecord) {
        if ((txRecord as any).successful === false) {
          throw new PocketPayError(
            `Transaction ${txHash} failed on-chain`,
            ErrorCode.TX_FAILED,
            400,
            undefined,
            txHash,
            false
          );
        }
        return txRecord;
      }
    } catch (error: any) {
      if (
        error instanceof PocketPayError &&
        (error.code === ErrorCode.TX_FAILED || error.code === ErrorCode.TX_EXPIRED)
      ) {
        throw error;
      }
      // Horizon returns 404 (Not Found) if the transaction hasn't been included in a ledger yet.
      const isNotFound = error?.response?.status === 404 || error?.status === 404;
      if (isNotFound && maxTime && maxTime > 0n) {
        const nowInSeconds = BigInt(Math.floor(Date.now() / 1000));
        if (nowInSeconds > maxTime) {
          throw new PocketPayError(
            `Transaction expired on-chain (maxTime bounds exceeded: ${maxTime.toString()})`,
            'TX_EXPIRED',
            400,
            undefined,
            txHash,
            false
          );
        }
      }
      // Non-404 poll errors (e.g. transient 5xx or timeout) leave status unknown; continue polling.
    }

    // Wait before the next poll attempt
    if (attempt < maxPollAttempts) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  throw new PocketPayError(
    `Failed to determine transaction status after ${maxPollAttempts} attempts.`,
    'TX_STATUS_UNKNOWN',
    504,
    undefined,
    txHash,
    false
  );
}
