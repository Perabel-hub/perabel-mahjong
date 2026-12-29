import { runWorker, type TableRoom } from '@perabel-hub/game-core';
import { execute } from './mahjong/mahjong.js';

await runWorker<TableRoom>('mahjong', execute);
