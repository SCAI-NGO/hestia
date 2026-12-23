// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { answerHeaders, requestHeaders, resolveIn, serviceAddress } from './services.ts';

const service = { id: '1', name: 'Synthetic', address: 'http://h:1', classes: [] };

test.each([
  ['http://h:1/v1', '/chat', 'http://h:1/v1/chat'],
  ['http://h:1/v1', '/v1x', 'http://h:1/v1/v1x'],
  ['http://h:1', '/v1/chat?q=1&r=%2F', 'http://h:1/v1/chat?q=1&r=%2F'],
  // The address itself, slash or no slash: MCP servers know only the one they are given.
  ['http://h:1/mcp', '/', 'http://h:1/mcp'],
  ['http://h:1/mcp/', '/', 'http://h:1/mcp/'],
  ['http://h:1/mcp', '/?a=1', 'http://h:1/mcp?a=1'],
  ['http://h:1/v1/', '/chat', 'http://h:1/v1/chat'],
  ['http://h:1', '//evil', 'http://h:1//evil'],
  ['http://h:1/v1', '/a/../b', 'http://h:1/v1/b'],
  ['http://h:1', '/a#b', 'http://h:1/a'],
  ['http://h:1', '/x..y/..z', 'http://h:1/x..y/..z'],
])('%s and %s are %s', (address, path, whole) => {
  expect(resolveIn(address, path)?.href).toBe(whole);
});

test.each([
  '/../x',
  '/%2e%2e/x',
  '/%2E./x',
  '/..%2fx',
  '/a/..%2F..%2fx',
  '/..%5cx',
  '/%2e%2e%2fx',
  '/.%2e%2fx',
  '/%252e%252e%252fx',
  '/..;/x',
  '/..;a=1/x',
  '\\..\\x',
  '/\\..\\..\\x',
  '.evil/',
  '@evil/',
  ':99/',
  '',
])('%s does not leave the address', (path) => {
  expect(resolveIn('http://h:1/v1', path)).toBeNull();
});

test('a name with a percent sign stays as it is', () => {
  expect(resolveIn('http://h:1/v1', '/100%/a%20b%zz')?.href).toBe('http://h:1/v1/100%/a%20b%zz');
});

test.each([
  ['http://192.168.1.5:11434/', 'http://192.168.1.5:11434'],
  [' https://nas.local/ollama/ ', 'https://nas.local/ollama/'],
  ['http://nas.local/ollama', 'http://nas.local/ollama'],
  ['http://169.254.1.2:11434', 'http://169.254.1.2:11434'],
  ['http://localhost:1/v1', 'http://localhost:1/v1'],
])('takes %s', (text, kept) => {
  expect(serviceAddress(text)).toBe(kept);
});

test.each([
  'http://169.254.169.254',
  'http://169.254.169.254/latest',
  'http://2852039166',
  'http://0xa9fea9fe/',
  'http://169.254.170.2',
  'http://169.254.170.23',
  'http://100.100.100.200',
  'http://[fd00:ec2::254]',
  'http://[fd00:0ec2:0:0:0:0:0:254]',
  'http://[::ffff:169.254.169.254]',
  'http://metadata.google.internal.',
  'ftp://h',
  'file:///etc/passwd',
  'h:11434',
  'http://user:synthetic@h',
  'http://h/?a=1',
  'nonsense',
])('refuses %s', (text) => {
  expect(serviceAddress(text)).toBeNull();
});

test('a service hears nothing of the browser, and gets its own key', () => {
  const headers = requestHeaders({ ...service, header: { name: 'X-Key', value: 'its own' } }, [
    ['Origin', 'https://app.example'],
    ['Referer', 'https://app.example/'],
    ['Cookie', 'a=b'],
    ['Host', 'evil'],
    ['Connection', 'close'],
    ['Content-Length', '9999'],
    ['Transfer-Encoding', 'chunked'],
    ['Sec-Fetch-Site', 'cross-site'],
    ['X-Forwarded-For', '127.0.0.1'],
    ['Proxy-Authorization', 'x'],
    ['x-key', 'made up'],
    ['Authorization', 'Bearer synthetic'],
    ['Content-Type', 'application/json'],
  ]);
  expect(Object.fromEntries(headers)).toEqual({
    'accept-encoding': 'identity',
    authorization: 'Bearer synthetic',
    'content-type': 'application/json',
    'x-key': 'its own',
  });
});

const asked = new URL('http://h:1/v1/mcp');

test.each([
  ['http://h:1/v1/mcp/?a=1', '/mcp/?a=1'],
  ['/v1/mcp/', '/mcp/'],
  ['mcp/', '/mcp/'],
  ['//evil/v1/x', 'http://evil/v1/x'],
])('a redirect to %s is one to %s for the app', (location, place) => {
  const headers = new Headers({ Location: location });
  expect(answerHeaders(headers, asked, 'http://h:1/v1')).toEqual([['location', place]]);
});

test.each(['/other', 'http://h:1/', 'https://h:1/v1/x', 'http://h:2/v1/x'])(
  'a redirect to %s, which the app cannot follow, does not tell it the address',
  (location) => {
    const headers = new Headers({ Location: location, 'X-A': 'b' });
    expect(answerHeaders(headers, asked, 'http://h:1/v1')).toEqual([['x-a', 'b']]);
  },
);

test('an app gets the answer without cookies and what is between neighbours', () => {
  const plain = new Headers({ 'Content-Length': '5', 'X-A': 'b', 'Set-Cookie': 'a=b' });
  plain.set('Keep-Alive', '5');
  expect(answerHeaders(plain, asked, 'http://h:1/v1')).toEqual([
    ['content-length', '5'],
    ['x-a', 'b'],
  ]);
  const packed = new Headers({ 'Content-Encoding': 'gzip', 'Content-Length': '25', 'X-A': 'b' });
  expect(answerHeaders(packed, asked, 'http://h:1/v1')).toEqual([['x-a', 'b']]);
});
