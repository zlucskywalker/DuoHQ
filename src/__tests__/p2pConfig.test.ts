import { describe, expect, it } from 'vitest';
import { DEFAULT_ICE_SERVERS } from '@/services/p2p';

describe('p2p ICE configuration', () => {
  it('includes Google STUN servers for cross-network 4G/Wi-Fi connectivity', () => {
    const urls = DEFAULT_ICE_SERVERS.flatMap((entry) =>
      Array.isArray(entry.urls) ? entry.urls : [entry.urls],
    );
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('stun:stun1.l.google.com:19302');
  });
});
