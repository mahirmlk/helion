import { describe, expect, it } from 'vitest';
import { HERMES_COLUMNS, HermesBoard, renderBoard } from '../src/index.js';

describe('HermesBoard', () => {
  it('adds and lists tasks', () => {
    const b = new HermesBoard('sess1');
    b.add({ title: 'first', owner: 'user' });
    b.add({ title: 'second' });
    expect(b.list()).toHaveLength(2);
  });

  it('moves a task across statuses', () => {
    const b = new HermesBoard('sess1');
    const t = b.add({ title: 'do' });
    b.move(t.id, 'doing');
    expect(b.get(t.id)?.status).toBe('doing');
  });

  it('records closedAt on done/dropped', () => {
    const b = new HermesBoard('sess1');
    const t = b.add({ title: 'x' });
    b.close(t.id, 'done');
    expect(b.get(t.id)?.closedAt).toBeDefined();
  });

  it('nextReady respects dependsOn', () => {
    const b = new HermesBoard('sess1');
    const a = b.add({ title: 'a' });
    const c = b.add({ title: 'c', dependsOn: [a.id] });
    expect(b.nextReady()?.id).toBe(a.id);
    b.move(a.id, 'done');
    expect(b.nextReady()?.id).toBe(c.id);
  });

  it('list can be filtered by status', () => {
    const b = new HermesBoard('sess1');
    const a = b.add({ title: 'a' });
    b.add({ title: 'b' });
    b.move(a.id, 'doing');
    const doing = b.list({ status: 'doing' });
    expect(doing).toHaveLength(1);
    expect(doing[0]?.id).toBe(a.id);
  });

  it('snapshot round-trips', () => {
    const b1 = new HermesBoard('sess1');
    b1.add({ title: 'a' });
    b1.add({ title: 'b' });
    const snap = b1.snapshot();
    const b2 = HermesBoard.fromSnapshot(snap);
    expect(b2.list()).toHaveLength(2);
  });
});

describe('renderBoard', () => {
  it('produces a markdown block with all 5 columns', () => {
    const b = new HermesBoard('sess1');
    const out = renderBoard(b);
    for (const col of HERMES_COLUMNS) {
      expect(out).toContain(`## ${col}`);
    }
  });
});
