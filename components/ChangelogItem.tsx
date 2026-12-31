import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { ChevronDown, ChevronUp, AlertTriangle, CheckCircle, Bug } from 'lucide-react-native';
import Card from './ui/Card';

interface Props {
  version: string; title: string; releaseDate: string | null;
  description?: string; features?: string[]; bugFixes?: string[];
  knownIssues?: string[]; isCritical: boolean;
  expanded: boolean; onToggle: () => void;
}

function formatDate(dateStr: string | null) {
  if (!dateStr) return 'Date unavailable';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

export default function ChangelogItem({ version, title, releaseDate, description, features, bugFixes, knownIssues, isCritical, expanded, onToggle }: Props) {
  return (
    <Card testID={`changelog-card-${version}`} style={isCritical ? { ...styles.card, ...styles.criticalCard } : styles.card}>
      <TouchableOpacity onPress={onToggle} activeOpacity={0.7} accessibilityRole="button" accessibilityState={{ expanded }}>
        <View className="flex-row items-start justify-between">
          <View className="flex-1 mr-3">
            <View className="flex-row items-center gap-2 flex-wrap">
              <View testID={`changelog-version-${version}`} style={styles.versionBadge} className="px-2 py-0.5 rounded-full">
                <Text style={styles.versionText} className="text-xs font-bold">v{version}</Text>
              </View>
              {isCritical && (
                <View testID={`changelog-critical-${version}`} style={styles.criticalBadge} className="px-2 py-0.5 rounded-full flex-row items-center gap-1">
                  <AlertTriangle size={10} color="#FCA5A5" />
                  <Text style={styles.criticalText} className="text-xs font-bold">Critical</Text>
                </View>
              )}
            </View>
            <Text style={styles.title} className="text-base font-bold mt-1">{title}</Text>
            <Text style={styles.date} className="text-xs mt-0.5">{formatDate(releaseDate)}</Text>
          </View>
          {expanded ? <ChevronUp color="#AAB6C8" size={20} /> : <ChevronDown color="#AAB6C8" size={20} />}
        </View>
      </TouchableOpacity>

      {expanded && (
        <View style={styles.divider} className="mt-4 pt-4 border-t">
          {description ? <Text style={styles.body} className="text-sm mb-3">{description}</Text> : null}

          {features && features.length > 0 && (
            <View className="mb-3">
              <View className="flex-row items-center gap-1.5 mb-1.5">
                <CheckCircle size={14} color="#4CAF50" />
                <Text style={styles.heading} className="text-sm font-bold">New Features</Text>
              </View>
              {features.map((f, i) => (
                <Text key={i} style={styles.body} className="text-sm ml-5 mb-1">• {f}</Text>
              ))}
            </View>
          )}

          {bugFixes && bugFixes.length > 0 && (
            <View className="mb-3">
              <View className="flex-row items-center gap-1.5 mb-1.5">
                <Bug size={14} color="#2196F3" />
                <Text style={styles.heading} className="text-sm font-bold">Bug Fixes</Text>
              </View>
              {bugFixes.map((f, i) => (
                <Text key={i} style={styles.body} className="text-sm ml-5 mb-1">• {f}</Text>
              ))}
            </View>
          )}

          {knownIssues && knownIssues.length > 0 && (
            <View>
              <View className="flex-row items-center gap-1.5 mb-1.5">
                <AlertTriangle size={14} color="#FF9800" />
                <Text style={styles.heading} className="text-sm font-bold">Known Issues</Text>
              </View>
              {knownIssues.map((f, i) => (
                <Text key={i} style={styles.body} className="text-sm ml-5 mb-1">• {f}</Text>
              ))}
            </View>
          )}
        </View>
      )}
    </Card>
  );
}

// The shared Card always has a dark background, independent of OS color scheme.
// Explicit local styles keep native and web contrast consistent and avoid relying
// on Card.className (which the shared component does not apply).
const styles = StyleSheet.create({
  card: { backgroundColor: '#0F1623', padding: 16 },
  criticalCard: { borderLeftWidth: 4, borderLeftColor: '#FCA5A5' },
  title: { color: '#F3F4F6' },
  date: { color: '#AAB6C8' },
  body: { color: '#CBD5E1' },
  heading: { color: '#E2E8F0' },
  divider: { borderColor: '#344155' },
  versionBadge: { backgroundColor: '#D2673D' },
  versionText: { color: '#07090D' },
  criticalBadge: { backgroundColor: '#3B1821' },
  criticalText: { color: '#FCA5A5' },
});
