import express, { Router } from 'express';
import { EditorialOpsController } from '../controllers/EditorialOpsController';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { AuthService } from '../../domain/services/AuthService';
import { createAdminAccessGuard } from '../middlewares/adminAccessGuard';
import { humanEditorialReviewGuard } from '../middlewares/editorialReviewGuard';
import { strictRateLimit } from '../middlewares/rateLimit';

/**
 * M11-C AI editorial operations. Every route needs the admin role (session) or the admin key; lifting the
 * emergency stop also needs the separate editorial review key. Drafts and evidence never leave this router.
 */
export const createAdminEditorialRoutes = (controller: EditorialOpsController, authService: AuthService): Router => {
  const router = Router();
  router.use(createAdminAccessGuard(authService));

  router.get('/overview', asyncHandler(controller.overview));
  router.get('/posts/:id', asyncHandler(controller.post));
  router.patch('/posts/:id', strictRateLimit, asyncHandler(controller.updatePost));
  router.delete('/posts/:id', strictRateLimit, asyncHandler(controller.deletePost));
  router.post('/posts/:id/reject', strictRateLimit, asyncHandler(controller.rejectPost));
  router.post('/posts/:id/requeue', strictRateLimit, asyncHandler(controller.requeuePost));
  router.post('/policy/pause', strictRateLimit, asyncHandler(controller.pause));
  router.post('/policy/resume', strictRateLimit, humanEditorialReviewGuard, asyncHandler(controller.resume));
  router.post('/policy/daily-limit', strictRateLimit, humanEditorialReviewGuard, asyncHandler(controller.setDailyLimit));
  router.get('/providers', asyncHandler(controller.providerHealth));
  router.post('/search-console/run', strictRateLimit, asyncHandler(controller.searchConsoleRun));
  router.post('/search-console/indexing-request', strictRateLimit, asyncHandler(controller.recordIndexingRequest));
  router.post('/search-console/submit-guide-sitemap', strictRateLimit, asyncHandler(controller.submitGuideSitemap));
  router.get('/generation/settings', asyncHandler(controller.generationSettings));
  router.put('/generation/settings', strictRateLimit, asyncHandler(controller.updateGenerationSettings));
  router.post('/generation/requests', strictRateLimit, asyncHandler(controller.createGenerationRequest));
  router.post('/generation/discovery', strictRateLimit, asyncHandler(controller.createDiscoveryRequest));
  router.post('/generation/queue-actions', strictRateLimit, asyncHandler(controller.createQueueAction));
  router.post('/generation/requests/:id/cancel', strictRateLimit, asyncHandler(controller.cancelGenerationRequest));
  router.post('/generation/requests/:id/retry', strictRateLimit, asyncHandler(controller.retryGenerationRequest));
  router.get('/generation/runner/process', asyncHandler(controller.runnerProcessState));
  router.get('/generation/runner/logs', asyncHandler(controller.runnerProcessLogs));
  router.post('/generation/runner/process/start', strictRateLimit, asyncHandler(controller.startRunnerProcess));
  router.post('/generation/runner/process/stop', strictRateLimit, asyncHandler(controller.stopRunnerProcess));
  router.post('/generation/runner/process/restart', strictRateLimit, asyncHandler(controller.restartRunnerProcess));
  router.get('/generation/runner/work', asyncHandler(controller.runnerWork));
  router.post('/generation/runner/heartbeat', asyncHandler(controller.runnerHeartbeat));
  router.post('/generation/runner/requests/:id/claim', asyncHandler(controller.claimGenerationRequest));
  router.post('/generation/runner/requests/:id/claim-owned', asyncHandler(controller.claimOwnedGenerationRequest));
  router.post('/generation/runner/requests/:id/finish', asyncHandler(controller.finishGenerationRequest));
  router.post('/generation/runner/cycles', asyncHandler(controller.runnerCycle));
  router.post('/jobs', asyncHandler(controller.recordJob));
  // M14-B durable job ledger. Runner writes are lease-guarded inside the ledger; admin actions are audited.
  router.get('/ledger', asyncHandler(controller.ledgerList));
  router.post('/ledger/bulk', strictRateLimit, asyncHandler(controller.ledgerBulk));
  router.post('/ledger/recover-stale', strictRateLimit, asyncHandler(controller.ledgerRecoverStale));
  router.post('/ledger/register', asyncHandler(controller.ledgerRegister));
  router.post('/ledger/:jobId/claim', asyncHandler(controller.ledgerClaim));
  router.post('/ledger/:jobId/heartbeat', asyncHandler(controller.ledgerHeartbeat));
  router.post('/ledger/:jobId/stage/start', asyncHandler(controller.ledgerStageStart));
  router.post('/ledger/:jobId/stage/finish', asyncHandler(controller.ledgerStageFinish));
  router.post('/ledger/:jobId/checkpoint', asyncHandler(controller.ledgerCheckpoint));
  router.post('/ledger/:jobId/finish', asyncHandler(controller.ledgerFinish));
  router.post('/ledger/:jobId/publication', asyncHandler(controller.ledgerPublication));
  router.get('/ledger/:jobId', asyncHandler(controller.ledgerGet));
  router.post('/ledger/:jobId/:action', strictRateLimit, asyncHandler(controller.ledgerAction));
  router.post(
    '/media/auctorio/:sha256',
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '10mb' }),
    asyncHandler(controller.uploadAuctorioImage)
  );
  router.post(
    '/media/:sha256',
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '10mb' }),
    asyncHandler(controller.uploadCover)
  );
  return router;
};
