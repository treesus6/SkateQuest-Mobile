import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getDifficulty, TRICK_DATABASE } from '../lib/trickDatabase';
import type { UserTrick } from '../types';

type Tier = 1 | 2 | 3 | 4 | 5;
type Progress = Pick<UserTrick, 'trick_name' | 'status' | 'user_id'>;


const normalize = (name: string) => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '');
const catalog = Object.entries(TRICK_DATABASE);
const tiers = Array.from(new Set(catalog.map(([, trick]) => trick.difficulty))).sort((a, b) => a - b);
const ids = new Map(catalog.flatMap(([id, trick]) => (
  [[normalize(id), id], [normalize(trick.name), id]] as [string, string][]
)));
for (const [alias, id] of [
  ['360 flip', 'tre flip'],
  ['50-50 grind', '50-50'],
  ['varial kickflip', 'varial flip'],
  ['pop shuvit', 'pop shove-it'],
]) {
  ids.set(normalize(alias), id);
}
const key = (name: string) => ids.get(normalize(name)) ?? normalize(name);

const rank = { trying: 1, landed: 2, consistent: 3 } as const;

export default function TrickSkillTree({
  progress,
  userId,
  progressUnavailable,
  onTutorial,
}: {
  progress: Progress[];
  userId?: string;
  progressUnavailable: boolean;
  onTutorial: (name: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [tier, setTier] = useState<Tier>(tiers[0] ?? 1);
  const completed = useMemo(() => {
    const result = new Map<string, Progress['status']>();
    if (!userId) return result;
    for (const entry of progress) {
      if (entry.user_id !== userId || !entry.trick_name || !rank[entry.status]) continue;
      const id = key(entry.trick_name);
      const previous = result.get(id);
      if (!previous || rank[entry.status] > rank[previous]) result.set(id, entry.status);
    }
    return result;
  }, [progress, userId]);

  return (
    <View style={s.frame}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Trick Skill Tree"
        accessibilityState={{ expanded }}
        style={s.header}
        onPress={() => setExpanded(value => !value)}
      >
        <Text style={s.title}>Trick Skill Tree</Text>
        <Text style={s.muted}>{expanded ? 'Hide' : 'Explore'}</Text>
      </TouchableOpacity>
      {expanded && (
        <View>
          <Text style={s.muted}>Practice paths based on your tracker. No rewards for opening a tier.</Text>
          {!userId && <Text style={s.muted}>Sign in to see your saved progress.</Text>}
          {userId && progressUnavailable && <Text style={s.muted}>Saved progress is unavailable.</Text>}
          <View style={s.tierRow}>
            {tiers.map(item => (
              <TouchableOpacity
                key={item}
                accessibilityRole="button"
                accessibilityLabel={`Tier ${item}: ${getDifficulty(item)}`}
                accessibilityState={{ selected: item === tier }}
                style={[s.tier, item === tier && s.activeTier]}
                onPress={() => setTier(item)}
              >
                <Text style={[s.tierText, item === tier && s.activeText]}>{item}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={s.tierTitle}>{getDifficulty(tier)}</Text>
          {catalog.filter(([, trick]) => trick.difficulty === tier).map(([id, trick]) => {
            const status = completed.get(id);
            const remaining = trick.prerequisites.filter(name => {
              const prerequisite = completed.get(key(name));
              return prerequisite !== 'landed' && prerequisite !== 'consistent';
            });
            const names = remaining.map(name => TRICK_DATABASE[key(name)]?.name ?? name);
            const next = names.length ? `Practice first: ${names.join(', ')}` : 'Ready to practice';
            return (
              <View key={id} testID={`skill-node-${id}`} style={s.node}>
                <View style={s.nodeDetails}>
                  <Text style={s.nodeName}>{trick.name}</Text>
                  <Text style={s.muted}>
                    {status === 'consistent' ? 'Consistent' : status === 'landed' ? 'Landed' :
                      status === 'trying' ? 'Trying' : progressUnavailable ? 'Progress unknown' : next}
                  </Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`${trick.name} tutorial`}
                  style={s.tutorial}
                  onPress={() => onTutorial(id)}
                >
                  <Text style={s.tutorialText}>Tutorial</Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  frame: { backgroundColor: '#111620', borderColor: '#303847', borderWidth: 1, borderRadius: 16, padding: 13, marginBottom: 14 },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: '#F6F0E5', fontSize: 20, fontWeight: '900', flexShrink: 1 },
  muted: { color: '#C1C9D4', fontSize: 13 },
  tierRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12, marginBottom: 12 },
  tier: { minHeight: 44, minWidth: 44, borderRadius: 10, borderColor: '#536075', borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  activeTier: { backgroundColor: '#D9F34A', borderColor: '#D9F34A' },
  tierText: { fontSize: 16, fontWeight: '800', color: '#F6F0E5' },
  activeText: { color: '#07080B' },
  tierTitle: { color: '#F6F0E5', fontSize: 16, fontWeight: '800', marginBottom: 4 },
  node: { minHeight: 55, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#313C4E', paddingVertical: 7 },
  nodeDetails: { flex: 1 },
  nodeName: { color: '#F6F0E5', fontSize: 15, fontWeight: '800' },
  tutorial: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  tutorialText: { color: '#9ABFFF', fontWeight: '800' },
});
