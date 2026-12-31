import { supabase } from './supabase';
import { Logger } from './logger';
import { ServiceError } from './serviceError';

export interface Changelog {
  id: string;
  version: string;
  title: string | null;
  body: string | null;
  published_at: string | null;
  description?: string | null;
  release_notes?: string | null;
  features?: string[];
  bug_fixes?: string[];
  known_issues?: string[];
  release_date?: string | null;
  is_critical?: boolean;
  released_by?: string | null;
  platform?: string[];
  created_at?: string;
}

const canonicalFields = 'id,version,title,body,published_at';
const structuredFields = `${canonicalFields},description,release_notes,features,bug_fixes,known_issues,release_date,is_critical,platform,created_at` as const;

// The Dec 30 additive migration restores structured notes. Older environments
// may still have only the canonical columns. Retry only an undefined column;
// do not disguise permission, transport or missing-table failures as empty data.
async function readCompatible<T>(run: (fields: typeof canonicalFields | typeof structuredFields) => PromiseLike<{ data: T | null; error: { code?: string } | null }>) {
  const result = await run(structuredFields);
  return result.error?.code === '42703' ? await run(canonicalFields) : result;
}

export const changelogService = {
  // =========================================================================
  // CHANGELOGS
  // =========================================================================

  async getLatestChangelog(): Promise<Changelog | null> {
    try {
      const { data, error } = await readCompatible<Changelog>(fields => supabase
        .from('changelogs')
        .select(fields)
        .order('published_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .single()
        .overrideTypes<Changelog, { merge: false }>());

      if (error && error.code !== 'PGRST116') throw error;  // 116 = no rows
      return data || null;
    } catch (error) {
      Logger.error('changelogService.getLatestChangelog failed', error);
      throw new ServiceError('Failed to get latest changelog', 'GET_LATEST_FAILED', error);
    }
  },

  async getMostRecentChangelogs(limit: number = 10): Promise<Changelog[]> {
    try {
      const { data, error } = await readCompatible<Changelog[]>(fields => supabase
        .from('changelogs')
        .select(fields)
        .order('published_at', { ascending: false, nullsFirst: false })
        .limit(limit)
        .overrideTypes<Changelog[], { merge: false }>());

      if (error) throw error;
      return data || [];
    } catch (error) {
      Logger.error('changelogService.getMostRecentChangelogs failed', error);
      throw new ServiceError('Failed to get changelogs', 'GET_CHANGELOGS_FAILED', error);
    }
  },

  async getChangelogByVersion(version: string): Promise<Changelog | null> {
    try {
      const { data, error } = await readCompatible<Changelog>(fields => supabase
        .from('changelogs')
        .select(fields)
        .eq('version', version)
        .single()
        .overrideTypes<Changelog, { merge: false }>());

      if (error && error.code !== 'PGRST116') throw error;  // 116 = no rows
      return data || null;
    } catch (error) {
      Logger.error('changelogService.getChangelogByVersion failed', error);
      throw new ServiceError('Failed to get changelog by version', 'GET_VERSION_FAILED', error);
    }
  },

  async getChangelogsSinceVersion(version: string): Promise<Changelog[]> {
    try {
      // Get the release date of the specified version
      const { data: versionData, error: versionError } = await supabase
        .from('changelogs')
        .select('published_at')
        .eq('version', version)
        .single();

      if (versionError) throw versionError;
      if (!versionData?.published_at) throw new Error('Version publication date not available');

      // Get all changelogs after that date
      const { data, error } = await readCompatible<Changelog[]>(fields => supabase
        .from('changelogs')
        .select(fields)
        .gt('published_at', versionData.published_at)
        .order('published_at', { ascending: false, nullsFirst: false })
        .overrideTypes<Changelog[], { merge: false }>());

      if (error) throw error;
      return data || [];
    } catch (error) {
      Logger.error('changelogService.getChangelogsSinceVersion failed', error);
      throw new ServiceError('Failed to get changelogs since version', 'GET_SINCE_VERSION_FAILED', error);
    }
  },

  async getCriticalUpdates(): Promise<Changelog[]> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .select('*')
        .eq('is_critical', true)
        .order('release_date', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      Logger.error('changelogService.getCriticalUpdates failed', error);
      throw new ServiceError('Failed to get critical updates', 'GET_CRITICAL_FAILED', error);
    }
  },

  // =========================================================================
  // ADMIN: CREATE/UPDATE CHANGELOGS
  // =========================================================================

  async createChangelog(
    version: string,
    title: string,
    releaseDate: string,
    description?: string,
    releaseNotes?: string,
    features?: string[],
    bugFixes?: string[],
    knownIssues?: string[],
    isCritical: boolean = false,
    platforms: string[] = ['ios', 'android']
  ): Promise<Changelog> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .insert({
          version,
          title,
          release_date: releaseDate,
          description,
          release_notes: releaseNotes,
          features,
          bug_fixes: bugFixes,
          known_issues: knownIssues,
          is_critical: isCritical,
          platform: platforms,
        })
        .select('*')
        .single();

      if (error) throw error;
      if (!data) throw new Error('Failed to create changelog');
      return data;
    } catch (error) {
      Logger.error('changelogService.createChangelog failed', error);
      throw new ServiceError('Failed to create changelog', 'CREATE_CHANGELOG_FAILED', error);
    }
  },

  async updateChangelog(
    version: string,
    updates: { title?: string; description?: string; release_notes?: string; is_critical?: boolean }
  ): Promise<Changelog> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .update(updates)
        .eq('version', version)
        .select('*')
        .single();

      if (error) throw error;
      if (!data) throw new Error('Failed to update changelog');
      return data;
    } catch (error) {
      Logger.error('changelogService.updateChangelog failed', error);
      throw new ServiceError('Failed to update changelog', 'UPDATE_CHANGELOG_FAILED', error);
    }
  },

  // =========================================================================
  // REAL-TIME SUBSCRIPTIONS
  // =========================================================================

  subscribeToChangelogs(
    onUpdate: (payload: any) => void
  ): { unsubscribe: () => void } {
    const subscription = supabase
      .channel('changelogs_all')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'changelogs',
        },
        onUpdate
      )
      .subscribe();

    return {
      unsubscribe: () => {
        subscription.unsubscribe();
      },
    };
  },
};
