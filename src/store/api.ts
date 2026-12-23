import type { SupabaseClient } from '@supabase/supabase-js';
import type { Settings } from '../core/settings.ts';
import type { PlayerRow, Profile, TournamentRow } from '../core/types.ts';

/** Reads and the one write the shell has. Everything else arrives in later slices. */
export type Db = SupabaseClient;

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
      .select('id,name,format,status,settings,created_at')
      .order('created_at', { ascending: false });
    if (error) throw new Error('Could not load tournaments.');
    return data;
  }

  async getTournament(id: string): Promise<TournamentRow | null> {
    const { data, error } = await this.db
      .from('tournaments')
      .select('id,name,format,status,settings,created_at')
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

  async createTournament(name: string, settings: Settings): Promise<string> {
    const res = await this.db.rpc('create_tournament', {
      p_name: name,
      p_format: settings.config.format,
      p_settings: settings,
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

  async listDirectorIds(tournamentId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('tournament_directors')
      .select('person_id')
      .eq('tournament_id', tournamentId);
    if (error) throw new Error('Could not load directors.');
    return (data as unknown as { person_id: string }[]).map((r) => r.person_id);
  }
}
