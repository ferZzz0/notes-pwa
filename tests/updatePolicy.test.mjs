import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseRelease } from '../pwa/releaseChoice.js';

const release = (day, generation) => ({ built: `2026-11-${day}T12:00:00.000Z`, generation });
const first = release(20, 0), optional = release(21, 0), required = release(22, 1), latest = release(23, 1);

test('downloads, worker activation and subsequent launches retain an optional update until selected', () => {
  const installed = chooseRelease(null, first, 'status');
  assert.deepEqual(installed, { current: first });
  assert.equal(chooseRelease(installed, optional, 'status'), installed);
  assert.equal(chooseRelease(installed, optional, 'entry'), installed);
  const updated = chooseRelease(installed, optional, 'manual');
  assert.deepEqual(updated, { current: optional, previous: first });
  assert.equal(chooseRelease(updated, optional, 'manual'), updated);
});

test('a missed mandatory release applies on entry even if followed by an optional release', () => {
  const installed = { current: optional };
  assert.equal(chooseRelease(installed, required, 'status'), installed);
  assert.deepEqual(chooseRelease(installed, latest, 'entry').current, latest);
  const updated = chooseRelease(installed, required, 'entry');
  assert.deepEqual(updated, { current: required, previous: optional });
  assert.equal(chooseRelease(updated, latest, 'entry'), updated);
  assert.equal(chooseRelease(updated, first, 'manual'), updated);
});
