import type { Profile } from './types.ts';

export type Mode = 'player' | 'director';

/**
 * Who sees the Player | Director switch (ADR 0003). The switch is a view mode only: the database
 * decides what a person may do.
 */
export function availableModes(
  profile: Pick<Profile, 'is_director_capable' | 'is_owner'> | null,
): Mode[] {
  return profile && (profile.is_director_capable || profile.is_owner)
    ? ['player', 'director']
    : ['player'];
}

/** Everyone lands as a Player; a remembered Director choice counts only while it is still offered. */
export function resolveMode(stored: string | null, available: Mode[]): Mode {
  return stored === 'director' && available.includes('director') ? 'director' : 'player';
}
