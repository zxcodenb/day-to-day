import test from 'node:test';
import assert from 'node:assert/strict';
import { FEELINGS, meshColors, palette, swatch } from '../frontend/assets/color.js';

test('a themed sky retains the morning and evening of the recorded day', () => {
  for (const style of ['lagoon', 'dusk']) {
    for (const mood of FEELINGS) {
      const evening = mood === 'rainy' ? 'sunny' : 'rainy';
      const sky = meshColors(mood, evening, style);
      for (const [corner, expected] of [[sky[8], palette(mood, style).leftDeep], [sky[11], palette(evening, style).rightDeep]]) {
        assert.ok(corner.every((channel, i) => Math.abs(channel - expected[i]) < 1e-5));
      }
      assert.notDeepEqual(sky, meshColors(mood, evening));
      assert.notEqual(swatch(mood, evening, style), swatch(mood, undefined, style));
      assert.equal(swatch(mood, evening, ''), swatch(mood, evening));
    }
  }
});
