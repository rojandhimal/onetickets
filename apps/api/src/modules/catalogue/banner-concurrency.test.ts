import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Stage = 'metadata' | 'webp' | 'jpeg';

const control = vi.hoisted(() => ({
  started: [] as number[],
  gate: undefined as undefined | ((id: number, stage: Stage) => Promise<void> | void),
}));

vi.mock('sharp', () => {
  const fake = (input: Buffer) => {
    const id = input[3]!;
    let stage: Stage = 'metadata';
    const pipeline = {
      metadata: async () => {
        control.started.push(id);
        await control.gate?.(id, 'metadata');
        return { format: id === 99 ? 'gif' : 'jpeg', width: 100, height: 50 };
      },
      rotate: () => pipeline,
      resize: () => pipeline,
      flatten: () => pipeline,
      webp: () => {
        stage = 'webp';
        return pipeline;
      },
      jpeg: () => {
        stage = 'jpeg';
        return pipeline;
      },
      toBuffer: async () => {
        await control.gate?.(id, stage);
        const data = Buffer.from([0, 0, 0, id]);
        return stage === 'webp' ? { data, info: { width: 100, height: 50 } } : data;
      },
    };
    return pipeline;
  };
  return { default: fake };
});

import {
  BANNER_MAX_WAITING,
  BannerBusyError,
  processBanner,
  UnsupportedImageError,
} from './banner-image.js';

function image(id: number): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, id]);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('banner processing concurrency', () => {
  beforeEach(() => {
    control.started = [];
    control.gate = undefined;
  });

  afterEach(() => {
    control.gate = undefined;
  });

  it('processes one image at a time, through the preview, in arrival order', async () => {
    const gates = new Map<number, ReturnType<typeof deferred>>();
    for (const id of [1, 2, 3]) gates.set(id, deferred());
    control.gate = async (id, stage) => {
      if (stage === 'jpeg') await gates.get(id)?.promise;
    };

    const first = processBanner(image(1));
    const second = processBanner(image(2));
    const third = processBanner(image(3));
    await flush();
    expect(control.started).toEqual([1]);

    gates.get(1)!.resolve();
    await first;
    // A new arrival must not overtake the jobs already waiting.
    const fourth = processBanner(image(4));
    await flush();
    expect(control.started).toEqual([1, 2]);

    gates.get(2)!.resolve();
    await second;
    await flush();
    expect(control.started).toEqual([1, 2, 3]);

    gates.get(3)!.resolve();
    await Promise.all([third, fourth]);
    expect(control.started).toEqual([1, 2, 3, 4]);
  });

  it.each(['metadata', 'webp', 'jpeg'] as const)(
    'releases the slot when %s fails',
    async (failing) => {
      const hold = deferred();
      control.gate = async (id, stage) => {
        if (id === 1 && stage === failing) {
          await hold.promise;
          throw new Error('decoder failed');
        }
      };
      const first = processBanner(image(1));
      const firstResult = expect(first).rejects.toBeInstanceOf(UnsupportedImageError);
      const second = processBanner(image(2));
      await flush();
      expect(control.started).toEqual([1]);

      hold.resolve();
      await firstResult;
      await expect(second).resolves.toMatchObject({ width: 100, height: 50 });
      await expect(processBanner(image(3))).resolves.toMatchObject({ width: 100, height: 50 });
      expect(control.started).toEqual([1, 2, 3]);
    },
  );

  it('releases the slot after a synchronous decoder error or an unsupported format', async () => {
    control.gate = (id) => {
      if (id === 1) throw new Error('synchronous failure');
    };
    await expect(processBanner(image(1))).rejects.toBeInstanceOf(UnsupportedImageError);
    await expect(processBanner(image(99))).rejects.toBeInstanceOf(UnsupportedImageError);
    await expect(processBanner(Buffer.from('not an image'))).rejects.toBeInstanceOf(
      UnsupportedImageError,
    );
    await expect(processBanner(image(2))).resolves.toMatchObject({ width: 100, height: 50 });
  });

  it('refuses images when the waiting queue is full and accepts them again afterwards', async () => {
    const hold = deferred();
    control.gate = async (id, stage) => {
      if (id === 1 && stage === 'metadata') await hold.promise;
    };
    const jobs = [processBanner(image(1))];
    for (let i = 0; i < BANNER_MAX_WAITING; i++) jobs.push(processBanner(image(i + 2)));

    await expect(processBanner(image(50))).rejects.toBeInstanceOf(BannerBusyError);
    hold.resolve();
    await Promise.all(jobs);
    expect(control.started).not.toContain(50);
    await expect(processBanner(image(50))).resolves.toMatchObject({ width: 100, height: 50 });
  });
});
