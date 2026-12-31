/** Page drawings take turns, so a long scan does not decode every page at once. */

import { describe, it, expect } from 'vitest';
import { limiter, Viewer } from '../src/js/viewer.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the drawing limiter', () => {
  it('runs no more than its count at once, and every job in the end', async () => {
    const turn = limiter(2);
    let running = 0;
    let most = 0;
    const job = async () => { running += 1; most = Math.max(most, running); await tick(); await tick(); running -= 1; return 1; };
    const results = await Promise.all(Array.from({ length: 20 }, () => turn(job)));
    expect(most).toBe(2);
    expect(results).toHaveLength(20);
  });

  it('lets an urgent job go before the ones already waiting', async () => {
    const turn = limiter(1);
    const order = [];
    let release;
    const first = turn(() => new Promise((resolve) => { release = resolve; }));
    const later = [turn(async () => order.push('thumb 1')), turn(async () => order.push('thumb 2'))];
    const page = turn(async () => order.push('page'), true);
    await tick();
    release();
    await Promise.all([first, ...later, page]);
    expect(order).toEqual(['page', 'thumb 1', 'thumb 2']);
  });

  it('goes on after a job that fails', async () => {
    const turn = limiter(1);
    await expect(turn(async () => { throw new Error('bad page'); })).rejects.toThrow('bad page');
    expect(await turn(async () => 'next')).toBe('next');
  });
});

describe('a page laid out again while it is drawn', () => {
  it('is drawn once more for the new layout, not left blank', async () => {
    const drawn = [];
    const viewer = Object.assign(Object.create(Viewer.prototype), {
      rendered: new Map(), renderTasks: new Map(), queued: new Set(), pageElements: ['old'], drawing: limiter(1),
    });
    viewer.drawPage = async (index) => {
      const element = viewer.pageElements[index];
      drawn.push(element);
      if (element === 'old') {
        viewer.pageElements = ['new'];
        // The observer asks at once for the new page, and finds it queued.
        await viewer.renderPage(index);
        return;
      }
      viewer.rendered.set(index, {});
    };
    await viewer.renderPage(0);
    expect(drawn).toEqual(['old', 'new']);
  });
});
