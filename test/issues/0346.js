'use strict';

var assert = require('assert');
var yaml = require('../../');


test('should not emit spaces in arrays in flow mode between entries using condenseFlow: true', function () {
  var array = [ 'a', 'b' ];
  var dumpedArray = yaml.dump(array, { flowLevel: 0, indent: 0, condenseFlow: true });
  assert.equal(
    dumpedArray,
    '[a,b]\n'
  );
  assert.deepEqual(yaml.load(dumpedArray), array);
});

test('should not emit spaces between key: value and quote keys using condenseFlow: true', function () {
  var object = { a: { b: 'c', d: 'e' } };
  var objectDump = yaml.dump(object, { flowLevel: 0, indent: 0, condenseFlow: true });
  assert.equal(
    objectDump,
    '{"a":{"b":c, "d":e}}\n'
  );
  assert.deepEqual(yaml.load(objectDump), object);
});

test('should escape keys exactly once with condenseFlow (#786)', function () {
  var object = { 'a"b': 1, 'a\\b': 2, '*x': 3 };
  var output = yaml.dump(object, { flowLevel: 0, condenseFlow: true });
  assert.deepStrictEqual(yaml.load(output), object);
});
