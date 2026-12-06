export interface PaddleCheckoutTotals {
  subtotal?: number;
  discount?: number;
  tax?: number;
  total?: number;
  balance?: number;
}

export interface PaddleCheckoutItemSummary {
  price_id?: string;
  price_name?: string;
  quantity?: number;
  product?: {
    name?: string;
    description?: string;
  };
  totals?: PaddleCheckoutTotals;
  formatted_totals?: {
    subtotal?: string;
    discount?: string;
    tax?: string;
    total?: string;
  };
  billing_cycle?: {
    interval?: string;
    frequency?: number;
  } | null;
}

export interface PaddleCheckoutEventData {
  id?: string;
  transaction_id?: string;
  status?: string;
  currency_code?: string;
  customer?: {
    email?: string | null;
  } | null;
  payment?: {
    method_details?: {
      type?: string | null;
      card?: {
        type?: string | null;
        last4?: string | null;
      } | null;
    } | null;
  } | null;
  discount?: {
    id?: string;
    code?: string;
  } | null;
  items?: PaddleCheckoutItemSummary[];
  totals?: PaddleCheckoutTotals;
  recurring_totals?: PaddleCheckoutTotals | null;
  formatted_totals?: {
    subtotal?: string;
    discount?: string;
    tax?: string;
    total?: string;
  };
  formatted_recurring_totals?: {
    subtotal?: string;
    discount?: string;
    tax?: string;
    total?: string;
  } | null;
}

interface PaddleGlobal {
  Environment?: {
    set: (env: 'sandbox' | 'production') => void;
  };
  Initialize?: (options: {
    token: string;
    checkout?: {
      settings?: Record<string, any>;
    };
    eventCallback?: (event: { name?: string; data?: any; error?: any }) => void;
  }) => void;
  Update?: (options: {
    token?: string;
    checkout?: {
      settings?: Record<string, any>;
    };
    eventCallback?: (event: { name?: string; data?: any; error?: any }) => void;
  }) => void;
  Checkout?: {
    open: (options: {
      transactionId: string;
      settings?: {
        displayMode?: 'overlay' | 'inline';
        variant?: 'one-page' | 'multi-page';
        theme?: 'light' | 'dark';
        locale?: string;
        frameTarget?: string;
        frameInitialHeight?: string | number;
        frameStyle?: string;
        successUrl?: string;
        showAddDiscounts?: boolean;
        allowDiscountRemoval?: boolean;
      };
    }) => void;
  };
}

declare global {
  interface Window {
    Paddle?: PaddleGlobal;
  }
}

const PADDLE_SCRIPT_URL = 'https://cdn.paddle.com/paddle/v2/paddle.js';

let paddleScriptPromise: Promise<PaddleGlobal> | null = null;
let initializedKey: string | null = null;
let activeEventHandlers: {
  onLoaded?: (data?: PaddleCheckoutEventData) => void;
  onUpdated?: (data?: PaddleCheckoutEventData, eventName?: string) => void;
  onCompleted?: (data?: PaddleCheckoutEventData) => void;
  onClosed?: () => void;
  onPaymentFailed?: (message: string) => void;
  onValidationError?: (message: string) => void;
  onError?: (message: string) => void;
} = {};

/**
 * Normalizes Paddle.js error/warning payloads across top-level (`event.detail`, `event.errors`)
 * and nested (`event.error`, `event.data`) shapes into a clear, field-specific user message.
 */
function formatPaddleClientMessage(event: any, fallback: string): string {
  const errorEntries: Array<{ field?: string; message?: string }> = [];
  if (Array.isArray(event?.errors)) errorEntries.push(...event.errors);
  if (Array.isArray(event?.error?.errors)) errorEntries.push(...event.error.errors);
  if (Array.isArray(event?.data?.errors)) errorEntries.push(...event.data.errors);

  const rawDetail = String(
    event?.error?.detail ||
      event?.error?.message ||
      event?.detail ||
      event?.message ||
      event?.data?.error?.detail ||
      event?.data?.detail ||
      ''
  ).trim();

  const rawCode = String(event?.code || event?.error?.code || '').trim().toLowerCase();
  const combinedText = [
    rawCode,
    rawDetail,
    ...errorEntries.map((e) => `${e?.field || ''} ${e?.message || ''}`),
  ]
    .join(' ')
    .toLowerCase();

  if (
    combinedText.includes('postal_code') ||
    combinedText.includes('postal code') ||
    combinedText.includes('zip') ||
    combinedText.includes('postcode')
  ) {
    return 'Please enter a valid ZIP / PIN / postal code for the selected country.';
  }
  if (combinedText.includes('email')) {
    return 'Please enter a valid email address.';
  }
  if (combinedText.includes('country')) {
    return 'Please select a valid billing country.';
  }
  if (
    combinedText.includes('discount') ||
    combinedText.includes('coupon') ||
    combinedText.includes('promo')
  ) {
    return 'The discount code entered is invalid or cannot be applied to this order.';
  }
  if (
    combinedText.includes('tax_identifier') ||
    combinedText.includes('tax number') ||
    combinedText.includes('vat') ||
    combinedText.includes('gst')
  ) {
    return 'Please enter a valid tax / VAT / GST registration number.';
  }
  if (
    combinedText.includes('card') ||
    combinedText.includes('cvv') ||
    combinedText.includes('cvc') ||
    combinedText.includes('expir')
  ) {
    return 'Please check your card details and try again.';
  }

  const firstEntryMsg = String(errorEntries[0]?.message || '').trim();
  if (firstEntryMsg) return firstEntryMsg;
  if (rawDetail && rawDetail.toLowerCase() !== 'invalid request.') return rawDetail;
  if (rawCode === 'validation' || rawDetail.toLowerCase() === 'invalid request.') {
    return 'Please check your input fields (such as ZIP / PIN code, country, email, or card details) and try again.';
  }
  return rawDetail || fallback;
}

function loadPaddleScript(): Promise<PaddleGlobal> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Paddle Checkout requires a browser environment.'));
  }
  if (window.Paddle?.Checkout && window.Paddle?.Initialize) {
    return Promise.resolve(window.Paddle);
  }
  if (paddleScriptPromise) {
    return paddleScriptPromise;
  }

  paddleScriptPromise = new Promise<PaddleGlobal>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PADDLE_SCRIPT_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => {
        if (window.Paddle) resolve(window.Paddle);
        else {
          paddleScriptPromise = null;
          reject(new Error('Paddle.js loaded without initializing window.Paddle.'));
        }
      });
      existing.addEventListener('error', () => {
        paddleScriptPromise = null;
        reject(new Error('Failed to load Paddle Checkout script. Check network/adblockers.'));
      });
      return;
    }

    const script = document.createElement('script');
    script.src = PADDLE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Paddle) resolve(window.Paddle);
      else {
        paddleScriptPromise = null;
        reject(new Error('Paddle.js loaded without initializing window.Paddle.'));
      }
    };
    script.onerror = () => {
      paddleScriptPromise = null;
      reject(new Error('Failed to load Paddle Checkout script. Check network/adblockers.'));
    };
    document.head.appendChild(script);
  });

  return paddleScriptPromise;
}

/**
 * Loads Paddle.js once and renders an inline checkout iframe inside a dedicated payment page container.
 */
export async function openPaddleInlineCheckout(params: {
  transactionId: string;
  customerAuthToken?: string | null;
  environment: 'sandbox' | 'production';
  clientToken: string;
  frameTarget: string;
  frameInitialHeight?: string | number;
  theme?: 'light' | 'dark';
  variant?: 'one-page' | 'multi-page';
  successUrl?: string;
  showAddDiscounts?: boolean;
  allowDiscountRemoval?: boolean;
  onLoaded?: (data?: PaddleCheckoutEventData) => void;
  onUpdated?: (data?: PaddleCheckoutEventData, eventName?: string) => void;
  onCompleted?: (data?: PaddleCheckoutEventData) => void;
  onClosed?: () => void;
  onPaymentFailed?: (message: string) => void;
  onValidationError?: (message: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  const cleanToken = String(params.clientToken || '').trim();
  if (!cleanToken) {
    throw new Error('Checkout client token is not configured on the server yet.');
  }

  activeEventHandlers = {
    onLoaded: params.onLoaded,
    onUpdated: params.onUpdated,
    onCompleted: params.onCompleted,
    onClosed: params.onClosed,
    onPaymentFailed: params.onPaymentFailed,
    onValidationError: params.onValidationError,
    onError: params.onError,
  };

  const paddle = await loadPaddleScript();
  const inlineSettings = {
    displayMode: 'inline' as const,
    variant: params.variant ?? ('one-page' as const),
    theme: params.theme ?? ('light' as const),
    locale: 'en',
    frameTarget: params.frameTarget,
    frameInitialHeight: String(params.frameInitialHeight ?? 340),
    frameStyle: 'width: 100%; min-width: 312px; background-color: transparent; border: none;',
    ...(params.successUrl ? { successUrl: params.successUrl } : {}),
    ...(typeof params.showAddDiscounts === 'boolean'
      ? { showAddDiscounts: params.showAddDiscounts }
      : {}),
    ...(typeof params.allowDiscountRemoval === 'boolean'
      ? { allowDiscountRemoval: params.allowDiscountRemoval }
      : {}),
  };

  let hasLoadedCheckout = false;
  const handleEvent = (event: any) => {
    const name = String(event?.name || event?.type || '').trim();
    if (name === 'checkout.loaded') {
      hasLoadedCheckout = true;
      activeEventHandlers.onLoaded?.(event.data);
    } else if (name === 'checkout.completed') {
      activeEventHandlers.onCompleted?.(event.data);
    } else if (name === 'checkout.closed') {
      activeEventHandlers.onClosed?.();
    } else if (name === 'checkout.payment.failed') {
      const msg = formatPaddleClientMessage(
        event,
        'Payment attempt failed or was declined. Please check your card details or try another method.'
      );
      activeEventHandlers.onPaymentFailed?.(msg);
    } else if (name === 'checkout.warning') {
      const msg = formatPaddleClientMessage(
        event,
        'Please check the entered billing details and try again.'
      );
      activeEventHandlers.onValidationError?.(msg);
    } else if (name === 'checkout.error') {
      const codeLower = String(event?.code || event?.error?.code || '').toLowerCase();
      const isValidationOnly =
        hasLoadedCheckout ||
        codeLower === 'validation' ||
        Array.isArray(event?.errors) ||
        Array.isArray(event?.error?.errors);
      if (isValidationOnly) {
        const msg = formatPaddleClientMessage(
          event,
          'Please check the entered details (ZIP / PIN code, country, email, or card) and try again.'
        );
        activeEventHandlers.onValidationError?.(msg);
      } else {
        const msg = formatPaddleClientMessage(
          event,
          'Unable to load payment form. Please return to Billing & Plans and try again.'
        );
        activeEventHandlers.onError?.(msg);
      }
    } else if (name.startsWith('checkout.')) {
      activeEventHandlers.onUpdated?.(event?.data, name);
    }
  };

  const nextKey = `${params.environment}:${cleanToken}:${params.frameTarget}:${params.showAddDiscounts ?? 'default'}:${params.allowDiscountRemoval ?? 'default'}`;
  if (!initializedKey) {
    if (params.environment === 'sandbox' && paddle.Environment?.set) {
      paddle.Environment.set('sandbox');
    }
    paddle.Initialize?.({
      token: cleanToken,
      checkout: { settings: inlineSettings },
      eventCallback: handleEvent,
    });
    initializedKey = nextKey;
  } else if (initializedKey !== nextKey && paddle.Update) {
    paddle.Update({
      token: cleanToken,
      checkout: { settings: inlineSettings },
      eventCallback: handleEvent,
    });
    initializedKey = nextKey;
  }

  if (!paddle.Checkout?.open) {
    throw new Error('Paddle Checkout failed to initialize in the browser.');
  }

  paddle.Checkout.open({
    transactionId: params.transactionId,
    ...(params.customerAuthToken ? { customerAuthToken: params.customerAuthToken } : {}),
    settings: inlineSettings,
  });
}
