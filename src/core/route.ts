export const TABS = [
  'bracket',
  'table',
  'matches',
  'players',
  'rules',
  'audit',
  'director',
  'invite',
] as const;
export type Tab = (typeof TABS)[number];

export type Route =
  | { name: 'home' }
  | { name: 'signin' }
  | { name: 'settings' }
  | { name: 'new' }
  | { name: 'claim'; token: string }
  | { name: 'tournament'; id: string; tab: Tab }
  | { name: 'match'; id: string; key: string };

const TOKEN = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Hash routes work on a static host with no server rewrites. Anything unknown goes home. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'signin') return { name: 'signin' };
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 'new') return { name: 'new' };
  if (parts[0] === 'i' && parts[1] !== undefined && TOKEN.test(parts[1]))
    return { name: 'claim', token: parts[1] };
  if (parts[0] === 't' && parts[1] !== undefined && ID.test(parts[1])) {
    if (parts[2] === 'match' && parts[3] !== undefined) {
      return { name: 'match', id: parts[1], key: decodeURIComponent(parts[3]) };
    }
    const tab = TABS.find((t) => t === parts[2]) ?? 'bracket';
    return { name: 'tournament', id: parts[1], tab };
  }
  return { name: 'home' };
}

export function formatRoute(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'signin':
      return '#/signin';
    case 'settings':
      return '#/settings';
    case 'new':
      return '#/new';
    case 'claim':
      return `#/i/${route.token}`;
    case 'tournament':
      return `#/t/${route.id}/${route.tab}`;
    case 'match':
      return `#/t/${route.id}/match/${encodeURIComponent(route.key)}`;
  }
}
