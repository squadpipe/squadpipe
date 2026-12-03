import { Router } from 'express';
import { requirePlatformAdmin } from '../middlewares/auth.middleware';
import {
  platformAdminAuthRateLimiter,
  platformAdminRateLimiter,
} from '../middlewares/security.middleware';
import { platformAdminController } from './platformAdmin.controller';

const router = Router();

// Public Platform Admin auth endpoints (Email OTP + Dev-only bypass)
router.get('/auth/config', platformAdminController.authConfig);
router.post('/auth/request-otp', platformAdminAuthRateLimiter, platformAdminController.requestOtp);
router.post('/auth/verify-otp', platformAdminAuthRateLimiter, platformAdminController.verifyOtp);
router.post('/auth/dev-login', platformAdminAuthRateLimiter, platformAdminController.devLogin);
router.post('/auth/logout', platformAdminController.logout);

// All operational Platform Admin Console routes require verified admin auth
router.use(requirePlatformAdmin);
router.use(platformAdminRateLimiter);

router.get('/auth/me', platformAdminController.me);
router.get('/overview', platformAdminController.overview);
router.get('/requests', platformAdminController.listRequests);
router.put('/requests/:requestId', platformAdminController.updateRequest);
router.get('/tenants', platformAdminController.listTenants);
router.get('/tenants/:tenantId', platformAdminController.getTenant);
router.post('/tenants/:tenantId/archive', platformAdminController.archiveTenant);
router.post('/tenants/:tenantId/restore', platformAdminController.restoreTenant);
router.delete('/tenants/:tenantId', platformAdminController.permanentlyDeleteTenant);
router.get('/tenants/:tenantId/ai-logs', platformAdminController.listTenantAiLogs);
router.get('/tenants/:tenantId/credit-purchases', platformAdminController.listTenantCreditPurchases);
router.get('/tenants/:tenantId/users', platformAdminController.listTenantUsers);
router.put('/tenants/:tenantId/custom-billing', platformAdminController.updateCustomBilling);
router.post('/tenants/:tenantId/trial-extend', platformAdminController.extendTrial);
router.post('/tenants/:tenantId/ai-toggle', platformAdminController.toggleAi);
router.post('/tenants/:tenantId/ai-credits', platformAdminController.grantAiCredits);
router.put('/tenants/:tenantId/ai-credits/:purchaseId', platformAdminController.adjustAiCreditGrant);
router.post('/tenants/:tenantId/users/:userId/verify-email', platformAdminController.bypassSignupVerification);
router.post('/tenants/:tenantId/sync-gateway', platformAdminController.syncGateway);
router.get('/webhooks', platformAdminController.listWebhooks);
router.get('/audit-logs', platformAdminController.listAuditLogs);

// Existing subscription catalog & entitlement endpoints
router.get('/plans', platformAdminController.listPlans);
router.post('/plans', platformAdminController.upsertPlan);
router.put('/plans/:code', platformAdminController.upsertPlanByCode);
router.get('/tenants/:tenantId/ai-entitlement', platformAdminController.getAiEntitlement);
router.put('/tenants/:tenantId/ai-entitlement', platformAdminController.saveAiEntitlement);

export default router;
