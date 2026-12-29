import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditRow } from '../core/audit.ts';
import { toPayload, type NewOverride, type OverrideRow } from '../core/overrides.ts';
import type { MarkRow } from '../core/ledger.ts';
import type { Settings } from '../core/settings.ts';
import type {
  ClaimProblem,
  InvitationRow,
  LinkInfo,
  NewInvitation,
  PlayerRow,
  Profile,
  RackRow,
  ReportRow,
  TournamentRow,
} from '../core/types.ts';

/** Reads and the one write the shell has. Everything else arrives in later slices. */
export type Db = SupabaseClient;

/** The two entries of a match and where it belongs, as the engine named them. */
export interface MatchRef {
  tournament: string;
  key: string;
  entryA: string;
  entryB: string;
}

export class Api {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async getProfile(id: string): Promise<Profile | null> {
    const { data, error } = await this.db
      .from('profiles')
      .select('id,display_name,hide_phone,is_director_capable,is_owner')
      .eq('id', id)
      .limit(1);
    if (error) throw new Error('Could not load your profile.');
    return (data as unknown as Profile[])[0] ?? null;
  }

  async listTournaments(): Promise<TournamentRow[]> {
    const { data, error } = await this.db
      .from('tournaments')
      .select('id,name,format,status,settings,guests_allowed,buy_in_cents,created_at')
      .order('created_at', { ascending: false });
    if (error) throw new Error('Could not load tournaments.');
    return data;
  }

  async getTournament(id: string): Promise<TournamentRow | null> {
    const { data, error } = await this.db
      .from('tournaments')
      .select('id,name,format,status,settings,guests_allowed,buy_in_cents,created_at')
      .eq('id', id)
      .limit(1);
    if (error) throw new Error('Could not load the tournament.');
    return (data as TournamentRow[])[0] ?? null;
  }

  /** Names for everyone; numbers only where visible_phone allows (ADR 0004), so never for guests. */
  async listPlayers(tournamentId: string, signedIn: boolean): Promise<PlayerRow[]> {
    const { data, error } = await this.db
      .from('entries')
      .select('id,person_id,seed,withdrawn,profiles(display_name)')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load players.');
    const rows = data as unknown as {
      id: string;
      person_id: string;
      seed: number | null;
      withdrawn: boolean;
      profiles: { display_name: string } | null;
    }[];
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        personId: r.person_id,
        seed: r.seed,
        withdrawn: r.withdrawn,
        name: r.profiles?.display_name ?? 'Player',
        phone: signedIn ? await this.visiblePhone(r.person_id, tournamentId) : null,
      })),
    );
  }

  private async visiblePhone(person: string, tournament: string): Promise<string | null> {
    const res = await this.db.rpc('visible_phone', { p_person: person, p_tournament: tournament });
    const data: unknown = res.data;
    if (res.error) return null;
    return typeof data === 'string' ? data : null;
  }

  async setProfile(name: string, hidePhone: boolean): Promise<void> {
    const { error } = await this.db.rpc('set_profile', { p_name: name, p_hide_phone: hidePhone });
    if (error) throw new Error('Could not save your settings.');
  }

  async createTournament(
    name: string,
    settings: Settings,
    buyInCents: number | null = null,
  ): Promise<string> {
    const res = await this.db.rpc('create_tournament', {
      p_name: name,
      p_format: settings.config.format,
      p_settings: settings,
      p_buy_in_cents: buyInCents,
    });
    const id: unknown = res.data;
    if (res.error || typeof id !== 'string') throw new Error('Could not create the tournament.');
    return id;
  }

  /** A person joins themselves while the tournament is a draft; a director may add anyone. */
  async addEntry(tournamentId: string, personId: string, seed: number | null): Promise<void> {
    const { error } = await this.db.rpc('add_entry', {
      p_tournament: tournamentId,
      p_person: personId,
      p_seed: seed,
    });
    if (error) throw new Error('Could not add that player.');
  }

  async startTournament(tournamentId: string): Promise<void> {
    const { error } = await this.db.rpc('start_tournament', { p_tournament: tournamentId });
    if (error) throw new Error('Could not start the tournament.');
  }

  /** Names only, for the director's add-player list. */
  async listPeople(): Promise<{ id: string; name: string }[]> {
    const { data, error } = await this.db
      .from('profiles')
      .select('id,display_name')
      .order('display_name');
    if (error) throw new Error('Could not load people.');
    return (data as unknown as { id: string; display_name: string }[]).map((r) => ({
      id: r.id,
      name: r.display_name,
    }));
  }

  /** The ledger's marks (ADR 0016). The database returns nothing to anyone outside the tournament. */
  async listBuyIns(tournamentId: string): Promise<MarkRow[]> {
    const { data, error } = await this.db
      .from('buy_in_marks')
      .select('entry_id,paid,marked_by,marked_at')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load the buy-ins.');
    return (
      data as unknown as { entry_id: string; paid: boolean; marked_by: string; marked_at: string }[]
    ).map((r) => ({
      entryId: r.entry_id,
      paid: r.paid,
      markedBy: r.marked_by,
      markedAt: r.marked_at,
    }));
  }

  async markBuyIn(tournamentId: string, entryId: string, paid: boolean): Promise<void> {
    const { error } = await this.db.rpc('mark_buy_in', {
      p_tournament: tournamentId,
      p_entry: entryId,
      p_paid: paid,
    });
    if (error) throw new Error('Could not save that. Only a director can mark a buy-in.');
  }

  /** A director changes the amount while the tournament is a draft (ADR 0016). */
  async setBuyIn(tournamentId: string, cents: number): Promise<void> {
    const { error } = await this.db.rpc('set_buy_in', {
      p_tournament: tournamentId,
      p_cents: cents,
    });
    if (error) throw new Error('Could not change the buy-in. It can only change before the start.');
  }

  async listDirectorIds(tournamentId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('tournament_directors')
      .select('person_id')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load directors.');
    return (data as unknown as { person_id: string }[]).map((r) => r.person_id);
  }

  async addInvitations(tournamentId: string, names: string[]): Promise<NewInvitation[]> {
    const res = await this.db.rpc('add_invitations', {
      p_tournament: tournamentId,
      p_names: names,
    });
    const rows: unknown = res.data;
    if (res.error || !Array.isArray(rows)) throw new Error(linkMessage(res.error?.message));
    return rows as NewInvitation[];
  }

  async listInvitations(tournamentId: string): Promise<InvitationRow[]> {
    const res = await this.db.rpc('list_invitations', { p_tournament: tournamentId });
    const rows: unknown = res.data;
    if (res.error || !Array.isArray(rows)) throw new Error('Could not load the invitations.');
    return rows as InvitationRow[];
  }

  /** Returns the new token, shown once. */
  async reissueInvitation(id: string): Promise<string> {
    const res = await this.db.rpc('reissue_invitation', { p_id: id });
    const token: unknown = res.data;
    if (res.error || typeof token !== 'string') throw new Error(linkMessage(res.error?.message));
    return token;
  }

  async removeInvitation(id: string): Promise<void> {
    const { error } = await this.db.rpc('remove_invitation', { p_id: id });
    if (error) throw new Error('Could not remove that invitation.');
  }

  /** A link that signs a person in on a new phone. Returns the token, shown once. */
  async mintSignInLink(personId: string): Promise<string> {
    const res = await this.db.rpc('mint_sign_in_link', { p_person: personId });
    const token: unknown = res.data;
    if (res.error || typeof token !== 'string') throw new Error(linkMessage(res.error?.message));
    return token;
  }

  async linkSigninEnabled(): Promise<boolean> {
    const res = await this.db.rpc('link_signin_enabled');
    return res.data === true;
  }

  async guestSigninEnabled(): Promise<boolean> {
    const res = await this.db.rpc('guest_signin_enabled');
    return res.data === true;
  }

  /** Whether the sign-in page may show the name box: master switch on and a tournament takes guests. */
  async guestSigninOpen(): Promise<boolean> {
    const res = await this.db.rpc('guest_signin_open');
    return res.data === true;
  }

  async setGuestsAllowed(tournamentId: string, on: boolean): Promise<void> {
    const { error } = await this.db.rpc('set_guests_allowed', {
      p_tournament: tournamentId,
      p_on: on,
    });
    if (error) throw new Error('Could not change that.');
  }

  /** Owner only: how many abandoned guest accounts there are (ADR 0013). */
  async countAbandonedGuests(days: number): Promise<number> {
    const res = await this.db.rpc('list_abandoned_guests', { p_days: days });
    const rows: unknown = res.data;
    const first = (Array.isArray(rows) ? rows[0] : undefined) as { total?: unknown } | undefined;
    if (res.error || typeof first?.total !== 'number') {
      throw new Error('Could not count old guest accounts.');
    }
    return first.total;
  }

  /** Owner only: removes up to 100; returns how many went. */
  async removeAbandonedGuests(days: number): Promise<number> {
    const res = await this.db.rpc('remove_abandoned_guests', { p_days: days });
    const n: unknown = res.data;
    if (res.error || typeof n !== 'number') throw new Error('Could not remove old guest accounts.');
    return n;
  }

  async setGuestSignin(on: boolean): Promise<void> {
    const { error } = await this.db.rpc('set_guest_signin', { p_on: on });
    if (error) throw new Error('Could not change that.');
  }

  /** Gives a guest session its profile. Returns plain words if it failed, else null. */
  async claimGuest(name: string): Promise<string | null> {
    const { error } = await this.db.rpc('claim_guest', { p_name: name });
    if (!error) return null;
    if (error.message.includes('switched off')) return 'Guests are switched off right now.';
    if (error.message.includes('no tournament is taking guests'))
      return 'No tournament is taking guests right now. Ask your director.';
    if (error.message.includes('too many guests'))
      return 'There are too many guests already. Ask the owner.';
    if (error.message.includes('1 to 40')) return 'Type a name of 1 to 40 characters.';
    return 'Could not set you up. Please try again.';
  }

  async setLinkSignin(on: boolean): Promise<void> {
    const { error } = await this.db.rpc('set_link_signin', { p_on: on });
    if (error) throw new Error('Could not change that.');
  }

  /** What the link page shows before anyone signs in; null when the link is not real. */
  async peekLink(token: string): Promise<LinkInfo | null> {
    const res = await this.db.rpc('peek_link', { p_token: token });
    const rows: unknown = res.data;
    if (res.error) throw new Error('Could not check that link.');
    const row = (Array.isArray(rows) ? rows[0] : undefined) as
      | {
          kind: LinkInfo['kind'];
          tournament_id: string | null;
          tournament_name: string | null;
          name: string;
          used: boolean;
          started: boolean;
          expired: boolean;
          enabled: boolean;
        }
      | undefined;
    if (!row) return null;
    return {
      kind: row.kind,
      tournamentId: row.tournament_id,
      tournamentName: row.tournament_name,
      name: row.name,
      used: row.used,
      started: row.started,
      expired: row.expired,
      enabled: row.enabled,
    };
  }

  /** Uses a link. Failures come back as a key; the page turns it into plain words. */
  async claimLink(
    token: string,
  ): Promise<{ kind: LinkInfo['kind']; tournamentId: string | null } | { problem: ClaimProblem }> {
    const res = await this.db.rpc('claim_link', { p_token: token });
    const rows: unknown = res.data;
    const row = (Array.isArray(rows) ? rows[0] : undefined) as
      { kind: LinkInfo['kind']; tournament_id: string | null } | undefined;
    if (!res.error && row) return { kind: row.kind, tournamentId: row.tournament_id };
    const m = res.error?.message ?? '';
    if (m.includes('already used')) return { problem: 'used' };
    if (m.includes('not valid')) return { problem: 'invalid' };
    if (m.includes('expired')) return { problem: 'expired' };
    if (m.includes('switched off')) return { problem: 'off' };
    if (m.includes('already signed in')) return { problem: 'signedin' };
    return { problem: 'other' };
  }

  /** Every reported match and every stored rack in a tournament: small, so polling is cheap. */
  async listReports(tournamentId: string): Promise<ReportRow[]> {
    const { data, error } = await this.db
      .from('match_reports')
      .select('match_key,entry_a,entry_b,reporter,confirmed_at,disputed_at')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load the results.');
    const rows = data as unknown as {
      match_key: string;
      entry_a: string;
      entry_b: string;
      reporter: string;
      confirmed_at: string | null;
      disputed_at: string | null;
    }[];
    return rows.map((r) => ({
      matchKey: r.match_key,
      entryA: r.entry_a,
      entryB: r.entry_b,
      reporter: r.reporter,
      confirmed: r.confirmed_at !== null,
      disputed: r.disputed_at !== null,
    }));
  }

  async listRacks(tournamentId: string): Promise<RackRow[]> {
    const { data, error } = await this.db
      .from('rack_events')
      .select('id,match_key,rack_no,winner_entry,created_at,voided_at')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load the results.');
    const rows = data as unknown as {
      id: string;
      match_key: string;
      rack_no: number;
      winner_entry: string;
      created_at: string;
      voided_at: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      matchKey: r.match_key,
      rackNo: r.rack_no,
      winnerEntry: r.winner_entry,
      createdAt: r.created_at,
      voided: r.voided_at !== null,
    }));
  }

  async listOverrides(tournamentId: string): Promise<OverrideRow[]> {
    const { data, error } = await this.db
      .from('overrides')
      .select('id,kind,payload,created_by,created_at,reverted_at')
      .eq('tournament_id', tournamentId)
      .order('created_at');
    if (error) throw new Error('Could not load the changes.');
    const rows = data as unknown as {
      id: string;
      kind: string;
      payload: Record<string, unknown>;
      created_by: string;
      created_at: string;
      reverted_at: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      payload: r.payload,
      createdBy: r.created_by,
      createdAt: r.created_at,
      revertedAt: r.reverted_at,
    }));
  }

  async listAudit(tournamentId: string): Promise<AuditRow[]> {
    const { data, error } = await this.db
      .from('audit_log')
      .select('id,at,actor,action,old,new')
      .eq('tournament_id', tournamentId)
      .order('id', { ascending: false })
      .limit(300);
    if (error) throw new Error('Could not load the log.');
    return data;
  }

  addOverride(tournament: string, change: NewOverride): Promise<void> {
    return this.play('director_override', {
      p_tournament: tournament,
      p_kind: change.kind,
      p_payload: toPayload(change),
    });
  }

  revertOverride(id: string): Promise<void> {
    return this.play('revert_override', { p_override: id });
  }

  replacePlayer(tournament: string, entry: string, person: string): Promise<void> {
    return this.play('replace_player', {
      p_tournament: tournament,
      p_entry: entry,
      p_person: person,
    });
  }

  addCoDirector(tournament: string, person: string): Promise<void> {
    return this.play('add_co_director', { p_tournament: tournament, p_person: person });
  }

  private async play(name: string, args: Record<string, unknown>): Promise<void> {
    const { error } = await this.db.rpc(name, args);
    if (error) throw new Error(playMessage(error.message));
  }

  reportRack(m: MatchRef, rackId: string, rackNo: number, winner: string): Promise<void> {
    return this.play('report_rack', {
      p_rack: rackId,
      p_tournament: m.tournament,
      p_match_key: m.key,
      p_entry_a: m.entryA,
      p_entry_b: m.entryB,
      p_rack_no: rackNo,
      p_winner: winner,
    });
  }

  /** A series from the clock in one call: all or nothing, and sending it again changes nothing (ADR 0019). */
  reportSeries(
    m: MatchRef,
    racks: readonly { id: string; rack: number; winner: string }[],
  ): Promise<void> {
    return this.play('report_series', {
      p_tournament: m.tournament,
      p_match_key: m.key,
      p_entry_a: m.entryA,
      p_entry_b: m.entryB,
      p_racks: racks,
    });
  }

  voidRack(rackId: string): Promise<void> {
    return this.play('void_rack', { p_rack: rackId });
  }

  confirmMatch(tournament: string, key: string): Promise<void> {
    return this.play('confirm_match', { p_tournament: tournament, p_match_key: key });
  }

  disputeMatch(tournament: string, key: string): Promise<void> {
    return this.play('dispute_match', { p_tournament: tournament, p_match_key: key });
  }

  directorSetRack(m: MatchRef, rackId: string, rackNo: number, winner: string): Promise<void> {
    return this.play('director_set_rack', {
      p_tournament: m.tournament,
      p_match_key: m.key,
      p_entry_a: m.entryA,
      p_entry_b: m.entryB,
      p_rack: rackId,
      p_rack_no: rackNo,
      p_winner: winner,
    });
  }

  directorVoidRack(rackId: string): Promise<void> {
    return this.play('director_void_rack', { p_rack: rackId });
  }

  /** Removes a stored result that was entered for the wrong players (a director's tool). */
  clearReport(tournament: string, key: string): Promise<void> {
    return this.play('clear_match_report', { p_tournament: tournament, p_match_key: key });
  }

  reopenMatch(tournament: string, key: string): Promise<void> {
    return this.play('reopen_match', { p_tournament: tournament, p_match_key: key });
  }

  finishTournament(tournament: string): Promise<void> {
    return this.play('finish_tournament', { p_tournament: tournament });
  }
}

/** Plain words for a failed link action; never the server's own text. */
function linkMessage(server: string | undefined): string {
  if ((server ?? '').includes('switched off')) return 'Links are switched off right now.';
  if ((server ?? '').includes('not allowed')) return 'You cannot make a link for that person.';
  return 'Could not make the link.';
}

/** Plain words for a failed match action; never the server's own text. */
function playMessage(server: string): string {
  if (server.includes('already has different racks'))
    return 'This match already has different racks. A director can sort it out.';
  if (server.includes('racks go in order'))
    return 'The score just changed. It has been refreshed; try again.';
  if (server.includes('another player is reporting'))
    return 'The other player is keeping score for this match.';
  if (server.includes('closed') || server.includes('already confirmed'))
    return 'This match is already confirmed. A director can reopen it.';
  if (server.includes('reopen the match first')) return 'Reopen the match first.';
  if (server.includes('not a player')) return 'You are not a player in this match.';
  if (server.includes('other player confirms')) return 'The other player confirms the result.';
  if (server.includes('directors only')) return 'Only a director can do that.';
  if (server.includes('only the reporter')) return 'Only the player keeping score can undo a rack.';
  if (server.includes('already in this tournament'))
    return 'That person is already in this tournament.';
  if (server.includes('director-capable')) return 'That person has not been made a director yet.';
  if (server.includes('not in the right shape') || server.includes('unknown kind'))
    return 'That change was not understood. Please try again.';
  if (server.includes('not running')) return 'This tournament is not running.';
  if (server.includes('nothing has been scored'))
    return 'Nothing has been scored in this match yet.';
  if (server.includes('only a running')) return 'Only a running tournament can be finished.';
  return 'That did not work. Please try again.';
}
