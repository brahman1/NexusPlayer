import { isCompleteProviderLink, readProviderLink } from '../services/providerLink';

const xtream = (serverUrl: string, username: string, password: string) => ({ kind: 'xtream', serverUrl, username, password });

describe('reading what the reseller sent', () => {
  it('reads an M3U download link as a subscription', () => {
    expect(readProviderLink('http://tv.example.net:8080/get.php?username=abc123&password=xyz789&type=m3u_plus&output=ts'))
      .toEqual(xtream('http://tv.example.net:8080', 'abc123', 'xyz789'));
  });

  it('reads the player API address and keeps a folder before the page', () => {
    expect(readProviderLink('https://panel.example.org/iptv/player_api.php?username=a&password=b'))
      .toEqual(xtream('https://panel.example.org/iptv', 'a', 'b'));
  });

  it('reads a channel address', () => {
    expect(readProviderLink('http://tv.example.net:8080/live/abc123/xyz789/1234.ts'))
      .toEqual(xtream('http://tv.example.net:8080', 'abc123', 'xyz789'));
  });

  it('reads a message with labelled lines', () => {
    const message = '🔥 Votre abonnement 12 mois\nURL : http://tv.example.net:8080\nUsername: abc123\nPassword: xyz789\nExpire : 12/03/2027';
    expect(readProviderLink(message)).toEqual(xtream('http://tv.example.net:8080', 'abc123', 'xyz789'));
  });

  it('reads the same message pasted on one line, in French, without a scheme', () => {
    expect(readProviderLink('Serveur: tv.example.net:8080 Identifiant: abc123 Mot de passe: xyz789'))
      .toEqual(xtream('http://tv.example.net:8080', 'abc123', 'xyz789'));
  });

  it('prefers the credentials of a full link inside a message', () => {
    expect(readProviderLink('Lien M3U : http://tv.example.net:8080/get.php?username=u1&password=p1&type=m3u_plus.'))
      .toEqual(xtream('http://tv.example.net:8080', 'u1', 'p1'));
  });

  it('reads a playlist address without credentials as an M3U link', () => {
    expect(readProviderLink('https://example.com/list/playlist.m3u')).toEqual({ kind: 'm3u', url: 'https://example.com/list/playlist.m3u' });
  });

  it('reads a bare server as a subscription still missing its username and password', () => {
    const link = readProviderLink('tv.example.net:8080');
    expect(link).toEqual(xtream('http://tv.example.net:8080', '', ''));
    expect(isCompleteProviderLink(link)).toBe(false);
  });

  it('finds nothing in text without an address', () => {
    expect(readProviderLink('bonjour')).toBeNull();
    expect(readProviderLink('   ')).toBeNull();
  });

  it('says when nothing more is needed', () => {
    expect(isCompleteProviderLink(readProviderLink('http://h.example:80/get.php?username=a&password=b'))).toBe(true);
    expect(isCompleteProviderLink(readProviderLink('https://example.com/p.m3u'))).toBe(true);
  });
});
