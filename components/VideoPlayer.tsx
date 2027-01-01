import React, { useEffect, useState } from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { VideoSource, VideoView, useVideoPlayer } from 'expo-video';

export const ResizeMode = {
  CONTAIN: 'contain',
  COVER: 'cover',
  STRETCH: 'fill',
} as const;

type ResizeModeValue = (typeof ResizeMode)[keyof typeof ResizeMode];

interface VideoProps {
  source: VideoSource;
  style?: StyleProp<ViewStyle>;
  resizeMode?: ResizeModeValue;
  shouldPlay?: boolean;
  isLooping?: boolean;
  isMuted?: boolean;
  useNativeControls?: boolean;
  errorMessage?: string;
}

/** SDK 57 video adapter backed by expo-video (expo-av was removed in SDK 55). */
export function Video({
  source,
  style,
  resizeMode = ResizeMode.CONTAIN,
  shouldPlay = false,
  isLooping = false,
  isMuted = false,
  useNativeControls = false,
  errorMessage,
}: VideoProps) {
  const player = useVideoPlayer(source, instance => {
    instance.loop = isLooping;
    instance.muted = isMuted;
    if (shouldPlay) instance.play();
  });

  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!errorMessage) return;
    const subscription = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') setFailed(true);
    });
    // Catch errors that occurred before the subscription was installed.
    setFailed(player.status === 'error');
    return () => subscription.remove();
  }, [player, errorMessage]);

  useEffect(() => {
    player.loop = isLooping;
    player.muted = isMuted;
    if (shouldPlay) player.play();
    else player.pause();
  }, [isLooping, isMuted, player, shouldPlay]);

  if (errorMessage && failed) {
    return (
      <View style={[style, styles.error]} accessibilityRole="alert">
        <Text style={styles.errorText}>{errorMessage}</Text>
      </View>
    );
  }

  return (
    <VideoView
      player={player}
      style={style}
      contentFit={resizeMode}
      nativeControls={useNativeControls}
    />
  );
}

const styles = StyleSheet.create({
  error: { alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: '#101116' },
  errorText: { color: '#F6F0E5', fontSize: 14, textAlign: 'center', lineHeight: 20 },
});
