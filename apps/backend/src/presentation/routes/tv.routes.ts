import { Router } from 'express';
import { TvController } from '../controllers/TvController';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import type { TvLiveController } from '../controllers/TvLiveController';

export const createTvRoutes = (controller: TvController, live?: TvLiveController): Router => {
  const router = Router();

  if (live) {
    // Online streaming (D-027): served by the streaming platform on this host.
    router.get('/live/channels', asyncHandler(live.channels.bind(live)));
    router.get('/channels/:id/live', asyncHandler(live.channel.bind(live)));
  }

  router.get('/read', asyncHandler(controller.read.bind(controller)));
  router.get('/read/channels', asyncHandler(controller.readChannels.bind(controller)));
  router.get('/read/schedule', asyncHandler(controller.readSchedule.bind(controller)));
  router.get('/tonight', asyncHandler(controller.tonight.bind(controller)));
  router.get('/tonight/:slug', asyncHandler(controller.tonightChannel.bind(controller)));
  router.get('/free-football', asyncHandler(controller.freeFootball.bind(controller)));
  router.get('/films', asyncHandler(controller.films.bind(controller)));
  router.get('/surface/guide', asyncHandler(controller.guideSurface.bind(controller)));
  router.get(
    '/surface/channels/:channelId',
    asyncHandler(controller.channelSurface.bind(controller))
  );
  router.get(
    '/read/channels/:channelId',
    asyncHandler(controller.readChannelDetail.bind(controller))
  );
  router.get('/read/items/:airingId', asyncHandler(controller.readItem.bind(controller)));

  return router;
};
