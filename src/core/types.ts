export interface Profile {
  id: string;
  display_name: string;
  hide_phone: boolean;
  is_director_capable: boolean;
  is_owner: boolean;
}

export interface TournamentRow {
  id: string;
  name: string;
  format: string;
  status: string;
  settings: Record<string, unknown>;
  created_at: string;
}

export interface PlayerRow {
  id: string;
  personId: string;
  seed: number | null;
  withdrawn: boolean;
  name: string;
  /** Digits as the database returns them; null when the viewer may not see it (ADR 0004). */
  phone: string | null;
}

export interface InvitationRow {
  id: string;
  name: string;
  /** A bearer secret: director-only (ADR 0007). */
  token: string;
  status: 'invited' | 'joined' | 'in_tournament';
}

export interface InviteInfo {
  tournamentId: string;
  tournamentName: string;
  invitee: string;
  claimed: boolean;
  started: boolean;
}
