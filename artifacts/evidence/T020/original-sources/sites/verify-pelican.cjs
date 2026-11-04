const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(__dirname + '/pelican-v8/dist/index.html', 'utf8');
const elements = new Map();
for (const match of html.matchAll(/id="([^"]+)"/g)) {
  assert(!elements.has(match[1]), 'duplicate id');
  const classes = new Set();
  elements.set(match[1], { textContent: '', innerHTML: '', disabled: false, style: {},
    classList: { add: (...names) => names.forEach(n => classes.add(n)), remove: (...names) => names.forEach(n => classes.delete(n)), contains: n => classes.has(n) },
    attributes: {}, events: {}, parentElement: { classList: { add() {}, remove() {} } },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.events[name] = fn; }
  });
}
const timers = new Map();
let serial = 0;
const events = {};
vm.runInNewContext(fs.readFileSync(__dirname + '/pelican-v8/dist/app.js', 'utf8'), {
  document: { getElementById: id => { assert(elements.has(id), 'missing element: ' + id); return elements.get(id); }, addEventListener: (name, fn) => { events[name] = fn; } },
  window: {}, HTMLElement: class {}, performance: { now: () => 0 },
  setTimeout: fn => { timers.set(++serial, fn); return serial; },
  clearTimeout: id => timers.delete(id), requestAnimationFrame: () => ++serial, cancelAnimationFrame() {}
});
const get = id => elements.get(id);
const click = id => get(id).events.click();
click('stompBtn');
assert(get('scene').classList.contains('stomping'));
assert.equal(get('stompBtn').disabled, true);
assert.equal(timers.size, 1);
click('stompBtn');
assert.equal(timers.size, 1, 'double activation should be ignored');
const [timerId, finish] = timers.entries().next().value;
timers.delete(timerId); finish();
assert(get('scene').classList.contains('broken'));
assert.equal(get('health').textContent, '0');
assert(get('pedalLabel').innerHTML.includes('已踩断'));
click('resetBtn');
assert(!get('scene').classList.contains('broken'));
assert.equal(get('health').textContent, '100');
assert.equal(get('stompBtn').disabled, false);
assert.equal(timers.size, 0);
click('stompBtn'); click('resetBtn');
assert.equal(timers.size, 0, 'reset while charging must cancel break');
assert(!get('scene').classList.contains('stomping'));
let prevented = false;
events.keydown({ code: 'Space', target: {}, preventDefault() { prevented = true; } });
assert(prevented);
assert(get('scene').classList.contains('stomping'));
click('resetBtn');
click('soundBtn');
assert.equal(get('soundBtn').attributes['aria-pressed'], 'false', 'unavailable audio must fail gracefully');
console.log('PASS: required element IDs, stomp, duplicate click, broken state, reset, mid-animation reset, keyboard shortcut, audio fallback.');
