/**
 * Web Worker wrapper for non-blocking Go AI calculation
 */

import { chooseMove, estimatePosition, getHint } from './go-ai.js';

self.onmessage = function (event) {
  const { id, type, payload } = event.data || {};
  try {
    let result;
    if (type === 'chooseMove') {
      result = chooseMove(payload);
    } else if (type === 'estimate') {
      result = estimatePosition(payload);
    } else if (type === 'hint') {
      result = getHint(payload);
    } else {
      throw new Error(`Unknown worker message type: ${type}`);
    }

    // Convert Float32Array ownership to plain Array for clean structured cloning
    if (result && result.ownership instanceof Float32Array) {
      result = { ...result, ownership: Array.from(result.ownership) };
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
