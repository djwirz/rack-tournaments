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
  /** The director's switch for guests joining this tournament (ADR 0013). */
  guests_allowed: boolean;
  /** The optional buy-in in cents (ADR 0016); null means none, and then no money shows anywhere. */
  buy_in_cents: number | null;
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
  status: 'invited' | 'expired' | 'joined' | 'in_tournament';
}

/** A link as the link page sees it before anyone signs in. */
export interface LinkInfo {
  kind: 'invite' | 'signin' | 'owner';
  tournamentId: string | null;
  tournamentName: string | null;
  name: string;
  used: boolean;
  started: boolean;
  expired: boolean;
  enabled: boolean;
}

export interface NewInvitation {
  id: string;
  name: string;
  /** Shown once, when made (ADR 0008). Never stored by the app. */
  token: string;
}

export type ClaimProblem = 'used' | 'invalid' | 'expired' | 'off' | 'signedin' | 'other';

/** A match's report as stored (ADR 0006): who reports it and where it stands. */
export interface ReportRow {
  matchKey: string;
  entryA: string;
  entryB: string;
  /** The profile id of the reporter (a player, or a director who entered the racks). */
  reporter: string;
  confirmed: boolean;
  disputed: boolean;
}

/** One rack as stored. */
export interface RackRow {
  id: string;
  matchKey: string;
  rackNo: number;
  winnerEntry: string;
  createdAt: string;
  voided: boolean;
}

export type { OverrideRow } from './overrides.ts';
export type { AuditRow } from './audit.ts';
