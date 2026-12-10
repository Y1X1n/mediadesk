import { logger } from './infra/logger.js';
import { MediaDeskServer } from './server.js';

async function bootstrap(): Promise<void> {
  const server = await MediaDeskServer.create();
  const address = await server.start();
  logger.info('MediaDesk 服务已启动', { url: address.url, port: address.port });
  process.stdout.write(`MEDIADESK_READY http://127.0.0.1:${address.port}\n`);

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    logger.info('正在停止 MediaDesk 服务', { signal });
    await server.stop().catch((error: unknown) => {
      logger.error('停止服务失败', error);
    });
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('uncaughtException', (error) => {
    logger.error('未捕获异常', error);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('未处理 Promise 拒绝', reason);
  });
}

bootstrap().catch((error: unknown) => {
  logger.error('MediaDesk 启动失败', error);
  process.stderr.write(
    `MediaDesk 启动失败：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
