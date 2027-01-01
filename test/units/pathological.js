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

test('loads sparse numeric anchors without quadratic storage conversions', function () {
  var lines = [], group, i;

  this.timeout(5000);

  for (group = 1; group <= 300; group++) {
    for (i = 0; i < 128; i++) lines.push('- &' + (group * 1100 - i) + ' a');
  }

  assert.strictEqual(yaml.load(lines.join('\n')).length, lines.length);
});

test('merges sparse numeric keys without quadratic storage conversions', function () {
  var lines = [], group, i, result;

  this.timeout(5000);

  for (group = 1; group <= 300; group++) {
    for (i = 0; i < 128; i++) lines.push('<<: {' + (group * 1100 - i) + ': a}');
  }

  result = yaml.load(lines.join('\n'), { maxTotalMergeKeys: -1 });
  assert.strictEqual(Object.keys(result).length, lines.length);
});


suite('Dump limits', function () {
  test('limits depth while looking for duplicate references before dumping', function () {
    var data = [], i;
    for (i = 0; i < 10000; i++) data = [ data ];

    assert.throws(function () {
      yaml.dump(data);
    }, { name: 'YAMLException', message: 'nesting exceeded maxDepth (100)' });
  });

  test('counts collections even without indentation or reference tracking', function () {
    var data = [ { a: [] } ];
    var options = { flowLevel: 0, noRefs: true, maxDepth: 3 };

    assert.strictEqual(yaml.safeDump(data, options), '[{a: []}]\n');
    options.maxDepth = 2;
    assert.throws(function () {
      yaml.safeDump(data, options);
    }, /nesting exceeded maxDepth \(2\)/);
  });

  test('checks depth when sorting moves an anchor deeper', function () {
    var shared = [ 'x' ];
    var data = { b: shared, a: [ shared ] };

    assert.strictEqual(yaml.dump(data, { maxDepth: 2 }), 'b: &ref_0\n  - x\na:\n  - *ref_0\n');
    assert.throws(function () {
      yaml.dump(data, { maxDepth: 2, sortKeys: true });
    }, /maxDepth/);
  });

  test('counts the final newline and excludes skipped pairs', function () {
    var data = { a: { ignored: undefined } };
    var options = { skipInvalid: true, indent: 8, maxOutputLength: 6 };

    assert.strictEqual(yaml.safeDump(data, options), 'a: {}\n');
    options.maxOutputLength = 5;
    assert.throws(function () {
      yaml.safeDump(data, options);
    }, { name: 'YAMLException', message: 'output exceeded maxOutputLength (5)' });
  });

  test('stops expanding aliased multiline strings as soon as the output exceeds the limit', function () {
    var data = yaml.safeLoad('[&s "a\\nb", *s, *s]');

    assert.strictEqual(yaml.dump(data, { maxOutputLength: 39 }).length, 39);
    // Reaching the third item would cause an invalid type error in safeDump.
    data[2] = undefined;
    assert.throws(function () {
      yaml.safeDump(data, { maxOutputLength: 20 });
    }, /maxOutputLength/);
  });
});
