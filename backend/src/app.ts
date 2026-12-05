import express, { Request, Response } from 'express';
import cors from 'cors';
import routes from './routes';
import { errorHandler } from './middlewares/errorHandler.middleware';
import {
  createCorsOriginChecker,
  securityHeadersMiddleware,
  webhookRateLimiter,
} from './middlewares/security.middleware';
import { sanitizeErrorMessage } from './utils/errorSanitizer';
import { paymentGatewayService } from './services/billing/paymentGateway.service';
import platformAdminRoutes from './platform-admin/platformAdmin.routes';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeadersMiddleware);
app.use(
  cors({
    origin: createCorsOriginChecker(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Platform-Admin-Key',
      'X-Upload-Mode',
    ],
    exposedHeaders: ['X-User-Role', 'X-Rate-Masked'],
  })
);

// Payment gateway webhooks require unparsed raw JSON bytes BEFORE express.json() for HMAC signature checks.
const paymentWebhookHandler =
  (explicitProvider?: string) => async (req: Request, res: Response) => {
    const providerParam = explicitProvider || String(req.params.provider || '').trim();
    try {
      const result = await paymentGatewayService.handleWebhook({
        providerParam,
        rawBody: Buffer.isBuffer(req.body) ? req.body : String(req.body || ''),
        headers: req.headers,
      });
      console.log('[PaymentWebhook] Processed:', {
        provider: providerParam || 'dynamic',
        action: result.action,
        tenantId: result.tenantId,
        deduplicated: Boolean(result.deduplicated),
      });
      res.status(200).json({ success: true, received: true, ...result });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      console.error(`[PaymentWebhook] Rejected (${status}):`, error?.message || error);
      res.status(status).json({
        success: false,
        message: sanitizeErrorMessage(
          error?.message,
          status >= 500 ? 'Webhook processing failed.' : 'Invalid webhook request.',
          status >= 500
        ),
      });
    }
  };

app.post(
  '/api/v1/webhooks/paddle',
  webhookRateLimiter,
  express.raw({ type: 'application/json', limit: '1mb' }),
  paymentWebhookHandler('paddle')
);
app.post(
  '/api/v1/webhooks/dodopayments',
  webhookRateLimiter,
  express.raw({ type: 'application/json', limit: '1mb' }),
  paymentWebhookHandler('dodopayments')
);
app.post(
  '/api/v1/webhooks/payments/:provider',
  webhookRateLimiter,
  express.raw({ type: 'application/json', limit: '1mb' }),
  paymentWebhookHandler()
);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Prevent internal database, ORM, or stack traces from leaking in API error responses
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && !Array.isArray(body)) {
      const sanitized = { ...body };
      const isServerError = res.statusCode >= 500;
      const fallback = isServerError
        ? 'Something went wrong while processing your request.'
        : 'Unable to complete this request.';

      if (typeof sanitized.message === 'string') {
        sanitized.message = sanitizeErrorMessage(sanitized.message, fallback, isServerError);
      }
      if (typeof sanitized.error === 'string') {
        sanitized.error = sanitizeErrorMessage(sanitized.error, fallback, isServerError);
      }
      if ('stack' in sanitized) {
        delete sanitized.stack;
      }
      return originalJson(sanitized);
    }
    return originalJson(body);
  }) as any;
  next();
});

// Dedicated Platform Admin API route (intentionally separated from customer /api/v1/*)
app.use('/api/platform-admin', platformAdminRoutes);
// Keep /platform-admin alias for direct backend calls & backwards compatibility
app.use('/platform-admin', platformAdminRoutes);

// Root API v1 router
app.use('/api/v1', routes);

// Global Error Handler
app.use(errorHandler);

export default app;

