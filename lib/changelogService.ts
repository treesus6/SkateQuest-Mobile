import { supabase } from './supabase';
import { Logger } from './logger';
import { ServiceError } from './serviceError';

export interface Changelog {
  id: string;
  version: string;
  title: string | null;
  body: string | null;
  published_at: string | null;
}

export const changelogService = {
  // =========================================================================
  // CHANGELOGS
  // =========================================================================

  async getLatestChangelog(): Promise<Changelog | null> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .select('id,version,title,body,published_at')
        .order('published_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .single();

      if (error && error.code !== 'PGRST116') throw error;  // 116 = no rows
      return data || null;
    } catch (error) {
      Logger.error('changelogService.getLatestChangelog failed', error);
      throw new ServiceError('Failed to get latest changelog', 'GET_LATEST_FAILED', error);
    }
  },

  async getMostRecentChangelogs(limit: number = 10): Promise<Changelog[]> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .select('id,version,title,body,published_at')
        .order('published_at', { ascending: false, nullsFirst: false })
        .limit(limit);

      if (error) throw error;
      return data || [];
    } catch (error) {
      Logger.error('changelogService.getMostRecentChangelogs failed', error);
      throw new ServiceError('Failed to get changelogs', 'GET_CHANGELOGS_FAILED', error);
    }
  },

  async getChangelogByVersion(version: string): Promise<Changelog | null> {
    try {
      const { data, error } = await supabase
        .from('changelogs')
        .select('id,version,title,body,published_at')
        .eq('version', version)
        .single();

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
      const { data, error } = await supabase
        .from('changelogs')
        .select('id,version,title,body,published_at')
        .gt('published_at', versionData.published_at)
        .order('published_at', { ascending: false, nullsFirst: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      Logger.error('changelogService.getChangelogsSinceVersion failed', error);
      throw new ServiceError('Failed to get changelogs since version', 'GET_SINCE_VERSION_FAILED', error);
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
