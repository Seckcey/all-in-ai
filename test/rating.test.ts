import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROBOTS, STEPS } from '../shared/ladder.ts';
import { isRobot, mean, SURE, TYPICAL_DEAL, varianceAlone, varianceApart } from '../shared/rating.ts';

/** So many deals that average out at `net` big blinds per hand, each of them `off` above or below it. */
const deals = (net: number, n: number, off: number): number[] => Array.from({ length: n }, (_, i) => net + (i % 2 ? off : -off));
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** Give or take this much, in big blinds per 100 hands. */
const margin = (all: number[], variance = varianceAlone) => SURE * Math.sqrt(variance(all) / all.length);

describe('how much the results of the first Ladder can be trusted', () => {
  it('starts from what practice games say about luck, and listens more to the deals the more there are of them', () => {
    // One deal says nothing about how much deals differ, so all there is to go by is the practice.
    near(varianceAlone([3]), TYPICAL_DEAL ** 2);
    near(varianceApart([3]), TYPICAL_DEAL ** 2);
    // Ten thousand deals that differ by 8 big blinds have said it all: 800 per 100 hands.
    near(Math.sqrt(varianceAlone(deals(1, 10_000, 8))), 800, 1);
    // In between it is a bit of both, and what somebody won on average has nothing to do with it.
    const some = Math.sqrt(varianceAlone(deals(0, 26, 8)));
    assert.ok(some > 800 && some < TYPICAL_DEAL, String(some));
    near(varianceAlone(deals(5, 26, 8)), varianceAlone(deals(0, 26, 8)), 1e-3);
  });

  it('gets surer with more deals, and less sure when they differ more', () => {
    assert.ok(margin(deals(0, 50, 8)) < margin(deals(0, 25, 8)) * 0.8 && margin(deals(0, 25, 8)) < margin(deals(0, 10, 8)) * 0.8);
    assert.ok(margin(deals(0, 25, 20)) > margin(deals(0, 25, 8)) * 1.4);
  });

  it('takes the word of two who had the same cards sooner, but never that they are exactly alike', () => {
    const alike = deals(0, 25, 1);
    assert.ok(varianceApart(alike) < varianceAlone(alike) / 2);
    assert.ok(varianceApart(Array(25).fill(0)) > 0);
  });

  it('knows its robots from everybody else', () => {
    assert.ok(ROBOTS.every((r) => isRobot(r.id)));
    assert.ok([...STEPS.map((s) => s.id), 'qwen2.5:1.5b', 'cardsharp', 'openai/gpt-5'].every((id) => !isRobot(id)));
    near(mean([1, 2, 6]), 3);
  });
});
