import { create } from 'zustand';

export interface VoiceUser {
  socketId: string;
  userId: string;
  muted: boolean;
  deafened: boolean;
  camera?: boolean;
  screenShare?: boolean;
}

interface VoiceState {
  connected: boolean;
  channelId: string | null;
  channelName: string | null;
  serverId: string | null;
  muted: boolean;
  deafened: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  voiceStates: Record<string, VoiceUser[]>;
  speakingUsers: Set<string>;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  /** Screen share stream from local user (host sees their own screen) */
  localScreenStream: MediaStream | null;
  /** Screen share streams from remote peers (keyed by socketId) */
  remoteScreenStreams: Record<string, MediaStream>;

  setConnected: (channelId: string, channelName: string, serverId: string) => void;
  setDisconnected: () => void;
  setMuted: (muted: boolean) => void;
  setDeafened: (deafened: boolean) => void;
  setCameraEnabled: (enabled: boolean) => void;
  setScreenShareEnabled: (enabled: boolean) => void;
  updateVoiceState: (channelId: string, users: VoiceUser[]) => void;
  setAllVoiceStates: (states: Record<string, VoiceUser[]>) => void;
  setSpeaking: (userId: string, speaking: boolean) => void;
  setLocalStream: (stream: MediaStream | null) => void;
  setRemoteStream: (peerId: string, stream: MediaStream | null) => void;
  setLocalScreenStream: (stream: MediaStream | null) => void;
  setRemoteScreenStream: (peerId: string, stream: MediaStream | null) => void;
}

export const useVoiceStore = create<VoiceState>((set) => ({
  connected: false,
  channelId: null,
  channelName: null,
  serverId: null,
  muted: false,
  deafened: false,
  cameraEnabled: false,
  screenShareEnabled: false,
  voiceStates: {},
  speakingUsers: new Set(),
  localStream: null,
  remoteStreams: {},
  localScreenStream: null,
  remoteScreenStreams: {},

  setConnected: (channelId, channelName, serverId) => set({
    connected: true, channelId, channelName, serverId, muted: false, deafened: false, cameraEnabled: false, screenShareEnabled: false,
    localScreenStream: null, remoteScreenStreams: {},
  }),
  setDisconnected: () => set({
    connected: false, channelId: null, channelName: null, serverId: null,
    muted: false, deafened: false, cameraEnabled: false, screenShareEnabled: false, localStream: null, remoteStreams: {},
    localScreenStream: null, remoteScreenStreams: {},
  }),
  setMuted: (muted) => set({ muted }),
  setDeafened: (deafened) => set({ deafened }),
  setCameraEnabled: (cameraEnabled) => set({ cameraEnabled }),
  setScreenShareEnabled: (screenShareEnabled) => set({ screenShareEnabled }),
  updateVoiceState: (channelId, users) => set((s) => ({
    voiceStates: { ...s.voiceStates, [channelId]: users },
  })),
  setAllVoiceStates: (states) => set({ voiceStates: states }),
  setSpeaking: (userId, speaking) => set((s) => {
    const next = new Set(s.speakingUsers);
    if (speaking) next.add(userId);
    else next.delete(userId);
    return { speakingUsers: next };
  }),
  setLocalStream: (localStream) => set({ localStream }),
  setRemoteStream: (peerId, stream) => set((s) => {
    const next = { ...s.remoteStreams };
    if (stream) next[peerId] = stream;
    else delete next[peerId];
    return { remoteStreams: next };
  }),
  setLocalScreenStream: (stream) => set({ localScreenStream: stream }),
  setRemoteScreenStream: (peerId, stream) => set((s) => {
    const next = { ...s.remoteScreenStreams };
    if (stream) next[peerId] = stream;
    else delete next[peerId];
    return { remoteScreenStreams: next };
  }),
}));
