'use strict';

var assert = require('assert');
var yaml = require('../..');


test('loads sparse numeric mapping keys without quadratic storage conversions', function () {
  var lines = [], group, i;

  this.timeout(5000);

  // Jump ahead, then fill backwards. On V8 each group used to switch
  // the entire mapping to dictionary storage and back to an array.
  for (group = 1; group <= 800; group++) {
    for (i = 0; i < 128; i++) lines.push((group * 1100 - i) + ': a');
  }

  assert.strictEqual(Object.keys(yaml.load(lines.join('\n'))).length, lines.length);
});
