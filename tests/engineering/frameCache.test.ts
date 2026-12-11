import { describe, expect, it } from 'vitest';
import { LruCache } from '../../apps/studio/src/core/engineering/frameCache';

describe('engineering frame cache', () => {
  it('evicts the least recently used entry', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // 'b' is now oldest
    cache.set('c', 3);
    expect(cache.has('b')).toBe(false);
    expect(cache.keys()).toEqual(['a', 'c']);
    expect(cache.size).toBe(2);
  });

  it('updates existing values without growing the cache', () => {
    const cache = new LruCache<number, string>(2);
    cache.set(1, 'first');
    cache.set(2, 'second');
    cache.set(1, 'updated');
    cache.set(3, 'third');
    expect(cache.keys()).toEqual([1, 3]);
    expect(cache.get(1)).toBe('updated');
    expect(cache.get(2)).toBeUndefined();
  });

  it('supports deletion, clearing and invalid capacities', () => {
    const cache = new LruCache<string, string>(0);
    cache.set('only', 'value');
    expect(cache.size).toBe(1);
    expect(cache.delete('only')).toBe(true);
    expect(cache.delete('only')).toBe(false);
    cache.set('a', 'a');
    cache.set('b', 'b');
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.keys()).toEqual([]);
  });
});
