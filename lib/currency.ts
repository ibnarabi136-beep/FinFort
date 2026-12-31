import type { CurrencyCode, CurrencyMode } from './types.ts';

export const CURRENCY_META: Record<
  CurrencyCode,
  {
    symbol: string;
    label: string;
    sheetFormatPattern: string;
    locale: string;
  }
> = {
  BDT: {
    symbol: '৳',
    label: 'BDT (৳)',
    sheetFormatPattern: '৳#,##0.00',
    locale: 'en-IN', // South Asian lakh/crore grouping (e.g. 1,25,000.00)
  },
  USD: {
    symbol: '$',
    label: 'USD ($)',
    sheetFormatPattern: '$#,##0.00',
    locale: 'en-US',
  },
};

export function convertDisplayAmount(
  rawAmount: number,
  currency: CurrencyCode,
  currencyMode: CurrencyMode,
  usdToBdtRate: number
): number {
  const safe = Number.isFinite(rawAmount) ? rawAmount : 0;
  if (currencyMode === 'convert_rate' && currency === 'USD') {
    const rate = usdToBdtRate > 0 ? usdToBdtRate : 120;
    return safe / rate;
  }
  return safe;
}

export function formatMoney(
  rawAmount: number,
  currency: CurrencyCode,
  currencyMode: CurrencyMode = 'format_only',
  usdToBdtRate = 120,
  options?: { showSign?: boolean; compact?: boolean; blankIfZero?: boolean }
): string {
  const converted = convertDisplayAmount(rawAmount, currency, currencyMode, usdToBdtRate);
  if (options?.blankIfZero && Math.abs(converted) < 0.0001) {
    return '—';
  }
  const meta = CURRENCY_META[currency];
  const isNeg = converted < -0.0001;
  const absVal = Math.abs(converted);

  if (options?.compact && absVal >= 1000) {
    if (currency === 'BDT') {
      if (absVal >= 10000000) {
        return `${isNeg ? '-' : ''}${meta.symbol} ${(absVal / 10000000).toFixed(2)}Cr`;
      }
      if (absVal >= 100000) {
        return `${isNeg ? '-' : ''}${meta.symbol} ${(absVal / 100000).toFixed(2)}L`;
      }
    } else if (absVal >= 1000000) {
      return `${isNeg ? '-' : ''}${meta.symbol} ${(absVal / 1000000).toFixed(2)}M`;
    }
    return `${isNeg ? '-' : ''}${meta.symbol} ${(absVal / 1000).toFixed(1)}k`;
  }

  const formatted = new Intl.NumberFormat(meta.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(absVal);

  const prefix = isNeg ? '-' : options?.showSign && converted > 0.0001 ? '+' : '';
  return `${prefix}${meta.symbol} ${formatted}`;
}

export function formatSupplierBalance(
  rawBalance: number,
  currency: CurrencyCode,
  currencyMode: CurrencyMode = 'format_only',
  usdToBdtRate = 120
): string {
  const absFormatted = formatMoney(Math.abs(rawBalance), currency, currencyMode, usdToBdtRate);
  if (rawBalance < -0.0001) {
    return `${absFormatted} Dr`;
  }
  if (rawBalance > 0.0001) {
    return `${absFormatted} Cr`;
  }
  return absFormatted;
}

/**
 * Generates a real Google Sheets API batchUpdate `repeatCell` request
 * applying currency formatting without turning stored values into strings.
 */
export function buildSheetCurrencyFormatRequest(
  sheetId: number,
  startRowIndex: number,
  endRowIndex: number,
  startColumnIndex: number,
  endColumnIndex: number,
  currency: CurrencyCode
) {
  const pattern = CURRENCY_META[currency].sheetFormatPattern;
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex,
        endRowIndex,
        startColumnIndex,
        endColumnIndex,
      },
      cell: {
        userEnteredFormat: {
          numberFormat: {
            type: 'CURRENCY',
            pattern,
          },
          horizontalAlignment: 'RIGHT',
        },
      },
      fields: 'userEnteredFormat.numberFormat,userEnteredFormat.horizontalAlignment',
    },
  };
}
