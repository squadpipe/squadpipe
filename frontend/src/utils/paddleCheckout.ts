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
  onUpdated?: (data?: PaddleCheckoutEventData) => void;
  onCompleted?: (data?: PaddleCheckoutEventData) => void;
  onClosed?: () => void;
  onPaymentFailed?: (message: string) => void;
  onError?: (message: string) => void;
} = {};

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
  environment: 'sandbox' | 'production';
  clientToken: string;
  frameTarget: string;
  frameInitialHeight?: string | number;
  theme?: 'light' | 'dark';
  variant?: 'one-page' | 'multi-page';
  successUrl?: string;
  onLoaded?: (data?: PaddleCheckoutEventData) => void;
  onUpdated?: (data?: PaddleCheckoutEventData) => void;
  onCompleted?: (data?: PaddleCheckoutEventData) => void;
  onClosed?: () => void;
  onPaymentFailed?: (message: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  const cleanToken = String(params.clientToken || '').trim();
  if (!cleanToken) {
    throw new Error('Paddle Client Token is not configured on the server yet.');
  }

  activeEventHandlers = {
    onLoaded: params.onLoaded,
    onUpdated: params.onUpdated,
    onCompleted: params.onCompleted,
    onClosed: params.onClosed,
    onPaymentFailed: params.onPaymentFailed,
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
  };

  const handleEvent = (event: { name?: string; data?: any; error?: any }) => {
    const name = event?.name || '';
    if (name === 'checkout.loaded') {
      activeEventHandlers.onLoaded?.(event.data);
    } else if (name === 'checkout.completed') {
      activeEventHandlers.onCompleted?.(event.data);
    } else if (name === 'checkout.closed') {
      activeEventHandlers.onClosed?.();
    } else if (name === 'checkout.payment.failed') {
      const msg =
        String(event?.error?.detail || event?.error?.message || event?.data?.error?.detail || '').trim() ||
        'Payment attempt failed or was declined. Please check your card details or try another method.';
      activeEventHandlers.onPaymentFailed?.(msg);
    } else if (name === 'checkout.error') {
      const msg =
        String(event?.error?.detail || event?.error?.message || '').trim() ||
        'Unable to render Paddle payment form.';
      activeEventHandlers.onError?.(msg);
    } else if (name.startsWith('checkout.') && event?.data) {
      activeEventHandlers.onUpdated?.(event.data);
    }
  };

  const nextKey = `${params.environment}:${cleanToken}:${params.frameTarget}`;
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
    settings: inlineSettings,
  });
}
