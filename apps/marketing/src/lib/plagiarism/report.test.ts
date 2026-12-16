import assert from 'node:assert/strict';
import { handleFetchError } from '../../../../../packages/core/src/utils/api-error-handler';
import { parseReport, webSearchMissing } from './report';

assert.deepEqual(parseReport('Here it is:\n{"overallScore": 72}', 'end_turn'), { overallScore: 72 });
assert.throws(() => parseReport('{"annotations": [{"a": 1}', 'max_tokens'), /cut off/);
assert.throws(() => parseReport('no json here', 'end_turn'), /could not be parsed/);

assert.equal(webSearchMissing({ plagiarism: { webSearchRan: false } }), true);
assert.equal(webSearchMissing({ plagiarism: { webSearchRan: true } }), false);
assert.equal(webSearchMissing({ plagiarism: {} }), false, 'older saved results show no notice');

// An HTML error page from the proxy must not surface as a JSON parser message.
let parserError: unknown;
try { JSON.parse('<html>'); } catch (e) { parserError = e; }
assert.equal(handleFetchError(parserError).message, 'Something went wrong. Please try again.');

console.log('plagiarism report: all pass');
