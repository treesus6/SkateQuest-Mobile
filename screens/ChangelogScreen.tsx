import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  SafeAreaView,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Pressable,
} from 'react-native';
import { BookOpen } from 'lucide-react-native';
import { changelogService, type Changelog } from '../lib/changelogService';
import ChangelogItem from '../components/ChangelogItem';
import { Logger } from '../lib/logger';

export default function ChangelogScreen() {
  const [changelogs, setChangelogs] = useState<Changelog[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadChangelogs = useCallback(async () => {
    try {
      const data = await changelogService.getMostRecentChangelogs(20);
      setChangelogs(data);
      setLoadError(false);
    } catch (error) {
      setLoadError(true);
      Logger.error('Failed to load changelogs', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadChangelogs();
    const subscription = changelogService.subscribeToChangelogs(() => loadChangelogs());
    return () => subscription.unsubscribe();
  }, [loadChangelogs]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await loadChangelogs(); }
    catch (error) { Logger.error('Failed to refresh changelogs', error); }
    finally { setRefreshing(false); }
  }, [loadChangelogs]);

  if (loading && changelogs.length === 0) {
    return (
      <SafeAreaView className="flex-1 bg-[#07090D] items-center justify-center">
        <ActivityIndicator size="large" color="#D2673D" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-[#07090D]">
      <StatusBar barStyle="light-content" />
      <View className="px-5 pt-4 pb-5">
        <Text className="text-[#D2673D] text-[11px] font-black tracking-[2px]">WHAT CHANGED</Text>
        <View className="flex-row items-center gap-2 mt-1">
          <BookOpen size={22} color="#D2673D" />
          <Text className="text-white text-[30px] font-black">Changelog</Text>
        </View>
        <Text className="text-[#AAB6C8] text-sm mt-1">New features, fixes and known issues across SkateQuest releases.</Text>

      </View>

      {loadError && (
        <View className="px-5 pb-4">
          <Text accessibilityRole="alert" className="text-white">Couldn’t load release notes.</Text>
          <Pressable accessibilityRole="button" onPress={handleRefresh} disabled={refreshing}>
            <Text className="text-[#D2673D] py-2">{refreshing ? 'Retrying…' : 'Retry'}</Text>
          </Pressable>
        </View>
      )}

      {changelogs.length === 0 ? !loadError && (
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-16 h-16 rounded-2xl bg-[#10151D] border border-[#252D39] items-center justify-center">
            <BookOpen size={28} color="#596271" />
          </View>
          <Text className="text-white text-lg font-black mt-4">No release notes yet</Text>
          <Text className="text-[#AAB6C8] text-sm text-center mt-2">New SkateQuest releases will show here when they’re published.</Text>
        </View>
      ) : (
        <FlatList
          data={changelogs}
          keyExtractor={item => item.id}
          renderItem={({ item }) => (
            <View className="px-4 mb-3">
              <ChangelogItem
                version={item.version}
                title={item.title ?? 'Release notes'}
                releaseDate={item.release_date ?? item.published_at}
                description={[...new Set([item.body, item.description, item.release_notes].filter((note): note is string => Boolean(note)))].join('\n\n') || undefined}
                features={item.features}
                bugFixes={item.bug_fixes}
                knownIssues={item.known_issues}
                isCritical={item.is_critical ?? false}
                expanded={expandedId === item.id}
                onToggle={() => setExpandedId(expandedId === item.id ? null : item.id)}
              />
            </View>
          )}
          refreshControl={<RefreshControl tintColor="#D2673D" refreshing={refreshing} onRefresh={handleRefresh} />}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 28 }}
        />
      )}
    </SafeAreaView>
  );
}
