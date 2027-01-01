import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, SafeAreaView, FlatList, ActivityIndicator, RefreshControl, Pressable, Alert, TextInput } from 'react-native';
import { useAuthStore } from '../stores/useAuthStore';
import { moderationService, type UserReport } from '../lib/moderationService';
import Card from '../components/ui/Card';
import { Logger } from '../lib/logger';
import { useNavigation } from '../lib/useNavigation';

export default function ModerationQueueScreen() {
  const { user, loading } = useAuthStore();
  const navigation = useNavigation();
  const leave = () => navigation.canGoBack() ? navigation.goBack() : navigation.replace('Home');

  if (loading) return <ActivityIndicator accessibilityLabel="Checking moderator access" size="large" />;
  if (!user || user.app_metadata?.role !== 'admin') {
    return (
      <SafeAreaView style={{ backgroundColor: '#07090D' }} className="flex-1 bg-[#07090D] p-5 justify-center">
        <Card>
          <Text className="text-white text-lg font-bold">Access Denied</Text>
          <Text className="text-gray-400 mt-2">This screen is for moderators only.</Text>
          <Pressable accessibilityRole="button" onPress={leave}><Text className="text-brand-terracotta py-3">Back</Text></Pressable>
        </Card>
      </SafeAreaView>
    );
  }
  return <AdminReportQueue key={user.id} adminId={user.id} onBack={leave} />;
}

function AdminReportQueue({ adminId, onBack }: { adminId: string; onBack: () => void }) {
  const [queue, setQueue] = useState<UserReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [clipOnly, setClipOnly] = useState(false);
  const [reportSearch, setReportSearch] = useState('');
  const [exactReportId, setExactReportId] = useState('');
  const [activeClip, setActiveClip] = useState<string | null>(null);
  const [clipHidden, setClipHidden] = useState<boolean | null>(null);
  const [clipError, setClipError] = useState(false);
  const [confirmHide, setConfirmHide] = useState<boolean | null>(null);
  const loadQueue = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    setActiveClip(null);
    setClipHidden(null);
    setConfirmHide(null);
    setClipError(false);
    try {
      setQueue(clipOnly
        ? await moderationService.getClipReports(adminId, exactReportId || undefined)
        : await moderationService.getPendingReports(adminId, 50));
    } catch (error) {
      setQueue([]);
      setFailed(true);
      Logger.error('Failed to load user reports', error);
    } finally {
      setLoading(false);
    }
  }, [adminId, clipOnly, exactReportId]);
  useEffect(() => { void loadQueue(); }, [loadQueue]);

  const review = async (item: UserReport, status: 'reviewed' | 'dismissed') => {
    setSaving(item.id);
    try {
      await moderationService.reviewReport(item.id, adminId, status);
      await loadQueue();
      Alert.alert('Report updated', status === 'reviewed' ? 'Marked reviewed. No content was changed.' : 'Report dismissed. No content was changed.');
    } catch (error) {
      Logger.error('Failed to review user report', error);
      Alert.alert('Review not confirmed', 'Refresh the list and try again.');
    } finally {
      setSaving(null);
    }
  };
  const confirmReview = (item: UserReport, status: 'reviewed' | 'dismissed') => {
    Alert.alert(status === 'reviewed' ? 'Mark report reviewed?' : 'Dismiss this report?', 'This changes only the report status, not any content or account.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', onPress: () => { void review(item, status); } },
    ]);
  };

  const checkClip = async (item: UserReport) => {
    setActiveClip(item.id);
    setClipHidden(null);
    setConfirmHide(null);
    setClipError(false);
    setSaving(item.id);
    try {
      const state = await moderationService.getClipModeration(adminId, item);
      setClipHidden(state.hidden);
    } catch (error) {
      Logger.error('Failed to check reported clip visibility', error);
      setClipError(true);
    } finally {
      setSaving(null);
    }
  };
  const changeClip = async (item: UserReport, hidden: boolean) => {
    setSaving(item.id);
    setConfirmHide(null);
    setClipHidden(null);
    setClipError(false);
    try {
      const state = await moderationService.setClipHidden(adminId, item, hidden);
      setClipHidden(state.hidden);
    } catch (error) {
      Logger.error('Clip visibility change not confirmed', error);
      setClipError(true);
    } finally {
      setSaving(null);
    }
  };

  return (
    <SafeAreaView style={{ backgroundColor: '#07090D' }} className="flex-1 bg-[#07090D]">
      <View className="px-5 py-4">
        <Pressable accessibilityRole="button" onPress={onBack}><Text className="text-brand-terracotta py-2">Back</Text></Pressable>
        <Text className="text-white text-2xl font-bold">User Reports</Text>
        <Text className="text-gray-400">Review submitted user reports. Status changes do not remove content or suspend users.</Text>
        <View className="flex-row gap-4">
          <Pressable accessibilityRole="button" accessibilityState={{ selected: !clipOnly }} disabled={loading || !!saving} onPress={() => setClipOnly(false)}><Text className="text-brand-terracotta py-3">Pending reports</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: clipOnly }} disabled={loading || !!saving} onPress={() => setClipOnly(true)}><Text className="text-brand-terracotta py-3">SkateTV reports</Text></Pressable>
        </View>
        {clipOnly && <View>
          <Text className="text-gray-400">Recent clip reports include reviewed reports. Find an older report by its ID.</Text>
          <TextInput accessibilityLabel="Find clip report by ID" value={reportSearch} onChangeText={setReportSearch} autoCapitalize="none" autoCorrect={false} editable={!loading && !saving} className="text-white border border-gray-600 rounded p-2" placeholder="Report ID" placeholderTextColor="#9ca3af" />
          <View className="flex-row gap-4">
            <Pressable accessibilityRole="button" disabled={loading || !!saving || !reportSearch.trim()} onPress={() => setExactReportId(reportSearch.trim())}><Text className="text-brand-terracotta py-2">Find report</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={loading || !!saving} onPress={() => { setReportSearch(''); setExactReportId(''); }}><Text className="text-brand-terracotta py-2">Clear search</Text></Pressable>
          </View>
        </View>}
        <Pressable accessibilityRole="button" disabled={loading || !!saving} onPress={loadQueue}><Text className="text-brand-terracotta py-3">{loading ? 'Loading…' : failed ? 'Retry' : 'Refresh'}</Text></Pressable>
        {failed && <Text accessibilityRole="alert" className="text-white">Could not load reports. Check your connection or moderator access.</Text>}
      </View>
      {loading ? <ActivityIndicator size="large" /> : !failed && (
        <FlatList
          data={queue}
          keyExtractor={item => item.id}
          ListEmptyComponent={<Text className="text-gray-400 px-5 py-4">{clipOnly ? 'No matching SkateTV reports.' : 'No pending user reports.'}</Text>}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { if (!saving) void loadQueue(); }} />}
          renderItem={({ item }) => (
            <View className="px-4 mb-3">
              <Card>
                <Text className="text-white font-bold">{item.report_type.replace(/_/g, ' ')}</Text>
                <Text className="text-gray-400">Report ID: {item.id}</Text>
                <Text className="text-gray-400">Reported user ID: {item.reported_user_id}</Text>
                {item.created_at && <Text className="text-gray-400">{new Date(item.created_at).toLocaleString()}</Text>}
                {item.context && <Text className="text-gray-400">Context: {item.context}</Text>}
                {item.context_id && <Text className="text-gray-400">Context ID: {item.context_id}</Text>}
                <Text className="text-white py-3">{item.reason}</Text>
                {item.status === 'pending' ? <>
                  <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => confirmReview(item, 'reviewed')}><Text className="text-brand-terracotta py-3">Mark reviewed</Text></Pressable>
                  <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => confirmReview(item, 'dismissed')}><Text className="text-brand-terracotta py-3">Dismiss report</Text></Pressable>
                </> : <Text className="text-gray-400">Report status: {item.status}</Text>}
                {item.context === 'skatetv_clip' && item.context_id ? <View>
                  <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => { void checkClip(item); }}><Text className="text-brand-terracotta py-3">Check clip visibility</Text></Pressable>
                  {activeClip === item.id && <>
                    {saving === item.id && <ActivityIndicator accessibilityLabel="Checking clip action" />}
                    {clipError && <Text accessibilityRole="alert" className="text-white">Clip visibility not confirmed. The service may be unavailable or the clip removed. Check visibility again before acting.</Text>}
                    {clipHidden !== null && <Text className="text-white">{clipHidden ? 'Hidden from other skaters' : 'Not hidden by moderation'}</Text>}
                    {clipHidden !== null && confirmHide === null && (
                      <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => setConfirmHide(!clipHidden)}><Text className="text-brand-terracotta py-3">{clipHidden ? 'Restore clip' : 'Hide clip'}</Text></Pressable>
                    )}
                    {confirmHide !== null && <View>
                      <Text className="text-white">{confirmHide ? 'Hide this clip from other skaters? This does not delete the upload or revoke existing public video links.' : 'Restore this clip to eligible skaters? Existing block rules still apply.'}</Text>
                      <View className="flex-row gap-4">
                        <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => setConfirmHide(null)}><Text className="text-gray-400 py-3">Cancel clip action</Text></Pressable>
                        <Pressable accessibilityRole="button" disabled={!!saving} onPress={() => { void changeClip(item, confirmHide); }}><Text className="text-brand-terracotta py-3">{confirmHide ? 'Confirm hide' : 'Confirm restore'}</Text></Pressable>
                      </View>
                    </View>}
                  </>}
                </View> : null}
              </Card>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}
