import path from 'node:path';
import pino, { type Logger } from 'pino';

export function createLogger(logsDir: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? 'info',
    transport: {
      targets: [
        { target: 'pino/file', options: { destination: 1 }, level: 'info' },
        {
          target: 'pino-roll',
          level: 'info',
          options: {
            file: path.join(logsDir, 'server'),
            extension: '.log',
            frequency: 'daily',
            dateFormat: 'yyyy-MM-dd',
            limit: { count: 14 },
            mkdir: true,
          },
        },
      ],
    },
  });
}

export const silentLogger = (): Logger => pino({ level: 'silent' });
