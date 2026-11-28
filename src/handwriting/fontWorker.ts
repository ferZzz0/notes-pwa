import { buildPersonalFont } from './buildFont';
import { CORE_STEPS, PROMPTS, type Sample } from './practice';

self.onmessage = ({ data }: MessageEvent<{ samples: Record<string, Sample>; existing: boolean; familyName: string }>) => {
  try {
    const buffer = buildPersonalFont(data.samples, data.existing ? CORE_STEPS : PROMPTS.length, data.familyName);
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (error) {
    self.postMessage(error instanceof Error ? error.message : 'Не получилось собрать шрифт.');
  }
};
