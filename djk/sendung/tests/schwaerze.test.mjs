import test from 'node:test';
import assert from 'node:assert/strict';
import { schwaerze } from '../schwaerze.ts';

const PW = 'Sekret Pw&4711/ä';
const PW_ENC = encodeURIComponent(PW);
const basic = (u, p) => Buffer.from(`${u}:${p}`, 'utf8').toString('base64');

test('a plain secret is masked wherever it stands', () => {
  assert.equal(schwaerze(`login failed for ${PW} at host`, [PW]), 'login failed for *** at host');
  assert.equal(schwaerze(`${PW}${PW}`, [PW]), '******');
});

test('the percent-encoded form (upper and lower case hex, plus for a space) is masked', () => {
  assert.ok(PW_ENC.includes('%C3%A4'));
  assert.ok(!schwaerze(`GET /x?song=${PW_ENC}`, [PW]).includes(PW_ENC));
  const klein = PW_ENC.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
  assert.ok(!schwaerze(`GET /x?song=${klein}`, [PW]).includes(klein));
  const plus = new URLSearchParams({ a: PW }).toString().slice(2);
  assert.ok(plus.includes('+'));
  assert.ok(!schwaerze(`q=${plus}`, [PW]).includes(plus));
});

test('the Basic form of user:secret is masked for every user the caller knows, and for the default users', () => {
  const text = `Authorization: Basic ${basic('source', PW)} and ${basic('dj', PW)} and ${basic('admin', PW)}`;
  const aus = schwaerze(text, [PW], ['dj']);
  for (const u of ['source', 'dj', 'admin']) assert.ok(!aus.includes(basic(u, PW)), `Basic form of ${u} left`);
  assert.ok(schwaerze(`x ${basic('other', PW)}`, [PW], ['other']).includes('x ***'), 'a user name given by the caller is covered');
});

test('pass=, password=, passwort= and pwd= values in a URL become ***, whatever the value', () => {
  for (const k of ['pass', 'password', 'passwort', 'pwd', 'PASS']) {
    const aus = schwaerze(`GET /admin.cgi?sid=1&mode=updinfo&${k}=unknown-value-1&song=x HTTP/1.1`, []);
    assert.equal(aus, `GET /admin.cgi?sid=1&mode=updinfo&${k}=***&song=x HTTP/1.1`);
  }
  assert.equal(schwaerze('http://h/a?pass=abc', []), 'http://h/a?pass=***');
  assert.equal(schwaerze('http://h/a?x=1&pass=abc#frag', []), 'http://h/a?x=1&pass=***#frag');
  assert.equal(schwaerze('compass=north', []), 'compass=north', 'a longer word that ends in pass is not a parameter');
});

test('userinfo user:value@ in a URL is masked, the user name stays', () => {
  assert.equal(schwaerze('failed http://admin:geheim123@host:8000/x', []), 'failed http://admin:***@host:8000/x');
  assert.equal(schwaerze('failed https://u:p%40ss@h/', []), 'failed https://u:***@h/');
  assert.equal(schwaerze('no userinfo http://host:8000/x', []), 'no userinfo http://host:8000/x');
});

test('several secrets, the longer first, and empty or missing ones are ignored', () => {
  const aus = schwaerze('a=abcdef b=abc', ['abc', 'abcdef', '', undefined]);
  assert.equal(aus, 'a=*** b=***');
  assert.equal(schwaerze('nothing here', []), 'nothing here');
  assert.equal(schwaerze('', ['x']), '');
});

test('a text that is not text does not throw', () => {
  assert.equal(schwaerze(undefined, ['x']), '');
  assert.equal(schwaerze(42, ['x']), '42');
});
