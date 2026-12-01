interface PaddleGlobal {
  Environment?: {
    set: (env: 'sandbox' | 'production') => void;
  };
  Initialize?: (options: {
    token: string;
    eventCallback?: (event: { name?: string; data?: any }) => void;
  }) => void;
  Update?: (options: {
    token?: string;
    eventCallback?: (event: { name?: string; data?: any }) => void;
  }) => void;
  Checkout?: {
    open: (options: {
      transactionId: string;
      settings?: {
        displayMode?: 'overlay' | 'inline';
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
  onCompleted?: () => void;
  onClosed?: () => void;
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
 * Loads Paddle.js once and initializes it for the active sandbox/production client token.
 */
export async function ensurePaddleInitialized(params: {
  environment: 'sandbox' | 'production';
  clientToken: string;
  onCompleted?: () => void;
  onClosed?: () => void;
}): Promise<PaddleGlobal> {
  const cleanToken = String(params.clientToken || '').trim();
  if (!cleanToken) {
    throw new Error('Paddle Client Token is not configured on the server yet.');
  }

  activeEventHandlers = {
    onCompleted: params.onCompleted,
    onClosed: params.onClosed,
  };

  const paddle = await loadPaddleScript();
  const nextKey = `${params.environment}:${cleanToken}`;

  if (initializedKey !== nextKey) {
    if (params.environment === 'sandbox' && paddle.Environment?.set) {
      paddle.Environment.set('sandbox');
    }
    paddle.Initialize?.({
      token: cleanToken,
      eventCallback: (event) => {
        if (event?.name === 'checkout.completed') {
          activeEventHandlers.onCompleted?.();
        } else if (event?.name === 'checkout.closed') {
          activeEventHandlers.onClosed?.();
        }
      },
    });
    initializedKey = nextKey;
  }

  return paddle;
}

/**
 * Opens the Paddle.js overlay checkout modal for a server-generated transaction ID (`txn_...`).
 */
export async function openPaddleCheckoutOverlay(params: {
  transactionId: string;
  environment: 'sandbox' | 'production';
  clientToken: string;
  successUrl?: string;
  onCompleted?: () => void;
  onClosed?: () => void;
}): Promise<void> {
  const paddle = await ensurePaddleInitialized({
    environment: params.environment,
    clientToken: params.clientToken,
    onCompleted: params.onCompleted,
    onClosed: params.onClosed,
  });

  if (!paddle.Checkout?.open) {
    throw new Error('Paddle Checkout failed to initialize in the browser.');
  }

  paddle.Checkout.open({
    transactionId: params.transactionId,
    settings: {
      displayMode: 'overlay',
      ...(params.successUrl ? { successUrl: params.successUrl } : {}),
    },
  });
}
