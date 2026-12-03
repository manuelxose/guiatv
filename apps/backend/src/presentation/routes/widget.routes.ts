import cors from 'cors';
import { Router } from 'express';
import { TvController } from '../controllers/TvController';
import { asyncHandler } from '../../shared/utils/asyncHandler';

/**
 * Public API of the embeddable <epg-grid> widget (Widget Grid contract v1).
 * Third-party sites call it from the browser, so it answers every origin: GET only,
 * no credentials, so an open origin leaks nothing. The global CORS skips this path.
 */
export const createWidgetRoutes = (controller: TvController): Router => {
  const router = Router();
  router.use(cors({ origin: '*', methods: ['GET', 'OPTIONS'], maxAge: 86400 }));
  router.get('/grid', asyncHandler(controller.widgetGrid.bind(controller)));
  return router;
};
