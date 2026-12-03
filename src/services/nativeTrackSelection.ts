import type { AudioTrack, SubtitleTrack, VideoPlayer } from 'expo-video';

// expo-video exposes a mutable native controller, not immutable React state.
export function setNativeAudio(player: VideoPlayer, track: AudioTrack) { player.audioTrack = track; }
export function setNativeSubtitle(player: VideoPlayer, track: SubtitleTrack | null) { player.subtitleTrack = track; }
