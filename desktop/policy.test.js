const {test} = require('node:test');
const assert = require('node:assert');
const {decide, isLocal} = require('./policy');

const app = 'http://127.0.0.1:8000';

test('pages of the app stay in the window', () => {
  assert.equal(decide(app + '/ui/#/mine', app), 'allow');
  assert.equal(decide(app + '/fake-pay/fake_1', app), 'allow');
});

test('other https pages open in the browser', () => {
  assert.equal(decide('https://pay.example.com/invoice', app), 'external');
});

test('everything else is blocked', () => {
  for (const url of ['http://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'nonsense',
    'http://127.0.0.1:9999/']) {
    assert.equal(decide(url, app), 'block', url);
  }
});

test('only a local address gets a backend started for it', () => {
  assert.equal(isLocal(app), true);
  assert.equal(isLocal('https://booking.example.com'), false);
});
