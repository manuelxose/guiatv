// src/v2/presentation/routes/app.ts

import express, { Application } from 'express';
import { editorialMediaGate, storageRoot } from '../middlewares/editorialMediaGate';
import { createV2Routes, RoutesDependencies } from './index';
import { createBlogRoutes } from './blog.routes';
import { createSitemapRoutes } from './sitemap.routes';
import { createAdminEditorialFlowRoutes } from './admin-editorial-flow.routes';
import { buildEditorialFlowController } from './editorial-flow-wiring';
import { corsMiddleware } from '../middlewares/cors';
import { compressionMiddleware } from '../middlewares/compression';
import { requestLogger } from '../middlewares/requestLogger';
import { inflightRequestTracker } from '../middlewares/inflightRequestTracker';
import { publicCachePolicy } from '../middlewares/publicCachePolicy';
import { errorHandler } from '../middlewares/errorHandler';
import { trustProxy } from '../middlewares/trustProxy';
import { notFoundHandler } from '../middlewares/notFoundHandler';

/**
 * Builds and configures the Express application with middlewares and v2 routes.
 *
 * @param dependencies - Controllers and shared dependencies injected from the container.
 */
export const createApp = (dependencies: RoutesDependencies): Application => {
  const app = express();

  // Weak ETags let browsers/edges revalidate bounded public representations.
  app.set('etag', 'weak');
  // req.ip = the visitor behind Cloudflare → loopback nginx; a forged X-Forwarded-For never picks it (trustProxy.ts).
  app.set('trust proxy', trustProxy);

  // M13-B3a: first, so every request (sitemap included) is visible to the stall detector from its first byte.
  app.use(inflightRequestTracker);

  // Sitemap — mounted before the no-store middleware so it can send its own Cache-Control headers
  app.use('/', createSitemapRoutes(dependencies.sitemapController));

  app.use(publicCachePolicy);

  // Serve storage from the same path LocalStorageRepository writes to:
  // STORAGE_LOCAL_PATH when configured, otherwise <cwd>/tmp-storage.
  // Generated editorial covers pass the publication gate first (it sees every /storage path, however spelled).
  app.use('/storage', editorialMediaGate);
  app.use('/storage', express.static(storageRoot()));

  // Middlewares globales
  // The embeddable widget API answers every origin with its own CORS (widget.routes.ts).
  app.use((req, res, next) => (req.path.startsWith('/v2/widget/') ? next() : corsMiddleware(req, res, next)));
  app.use(compressionMiddleware);
  // Analytics batches are parsed by their route with a 64 kB limit (a public endpoint must not accept 1 MB bodies).
  const jsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => (/^\/v2\/(?:telemetry|analytics)\/collect$/.test(req.path) ? next() : jsonParser(req, res, next)));
  app.use(express.urlencoded({ extended: true }));
  app.use(requestLogger);

  // Rutas Blog (Legacy / separate from V2)
  app.use('/blog', createBlogRoutes(dependencies.blogController, dependencies.authService));

  // M14-R7 - Observatorio editorial (Administracion -> Editorial -> Guia de flujos).
  // Se monta antes del router v2 y comparte el guard de admin del panel; la publicacion
  // manual reutiliza el BlogController real (gates, limite diario e invalidacion de cache).
  app.use(
    '/v2/admin/editorial/flow',
    createAdminEditorialFlowRoutes(buildEditorialFlowController(dependencies.blogController), dependencies.authService)
  );

  // Rutas v2
  const v2Router = createV2Routes(dependencies);
  app.use('/v2', v2Router);

  // Root route for compatibility and health check
  /**
   * @openapi
   * /:
   *   get:
   *     summary: API Health Check and Welcome Message
   *     description: Returns a welcome message and API version information
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: Successful response
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 success:
   *                   type: boolean
   *                   example: true
   *                 data:
   *                   type: object
   *                   properties:
   *                     message:
   *                       type: string
   *                       example: Welcome to Guía TV API
   *                     version:
   *                       type: string
   *                       example: 2.0.0
   *                     docs:
   *                       type: string
   *                       example: /v2/docs
   *       500:
   *         $ref: '#/components/responses/InternalServerError'
   */
  app.get('/', (req, res) => {
    void req;
    res.json({
      success: true,
      data: {
        message: 'Welcome to Guía TV API',
        version: process.env.API_VERSION || '2.0.0',
        docs: '/v2/docs',
      },
    });
  });

  // Alias v2 routes at root for backward compatibility (e.g. /health)
  app.use('/', v2Router);

  // 404 handler
  app.use(notFoundHandler);

  // Error handler (debe ser el último)
  app.use(errorHandler);

  return app;
};

export { RoutesDependencies };
