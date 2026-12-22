// SPDX-License-Identifier: Apache-2.0
import { describe, expect, test } from 'bun:test';
import { isServiceClass, serviceClasses } from './service-class.ts';

describe('service classes', () => {
  test('lists the classes of the v1 design, each once', () => {
    expect(serviceClasses.map((c) => c.id).sort()).toEqual([
      'hestia::proxy',
      'hestia::storage',
      'llm::ollama',
      'llm::openai',
      'mcp::http',
    ]);
  });

  test('accepts listed classes and named custom ones', () => {
    expect(isServiceClass('llm::ollama')).toBe(true);
    expect(isServiceClass('x::weather-station')).toBe(true);
  });

  test.each(['llm::unknown', 'x::', 'x::Has Space', 'llm:ollama', ''])('refuses %p', (id) => {
    expect(isServiceClass(id)).toBe(false);
  });
});
