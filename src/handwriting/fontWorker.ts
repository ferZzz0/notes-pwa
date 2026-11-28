import { buildPersonalFont } from './buildFont';
import type { Sample } from './practice';

self.onmessage = (event: MessageEvent<Record<string, Sample>>) => {
  try {
    const buffer = buildPersonalFont(event.data);
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (error) {
    self.postMessage(error instanceof Error ? error.message : 'Не получилось собрать шрифт.');
  }
};
