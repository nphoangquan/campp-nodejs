import { create } from 'zustand';

export interface VoiceUser {
  socketId: string;
  userId: string;
  muted: boolean;
  deafened: boolean;
}

interface VoiceState {
  connected: boolean;
  channelId: string | null;
  channelName: string | null;
  serverId: string | null;
  muted: boolean;
  deafened: boolean;
  voiceStates: Record<string, VoiceUser[]>;
  speakingUsers: Set<string>;

  setConnected: (channelId: string, channelName: string, serverId: string) => void;
  setDisconnected: () => void;
  setMuted: (muted: boolean) => void;
  setDeafened: (deafened: boolean) => void;
  updateVoiceState: (channelId: string, users: VoiceUser[]) => void;
  setAllVoiceStates: (states: Record<string, VoiceUser[]>) => void;
  setSpeaking: (userId: string, speaking: boolean) => void;
}

export const useVoiceStore = create<VoiceState>((set) => ({
  connected: false,
  channelId: null,
  channelName: null,
  serverId: null,
  muted: false,
  deafened: false,
  voiceStates: {},
  speakingUsers: new Set(),

  setConnected: (channelId, channelName, serverId) => set({
    connected: true, channelId, channelName, serverId, muted: false, deafened: false,
  }),
  setDisconnected: () => set({
    connected: false, channelId: null, channelName: null, serverId: null, muted: false, deafened: false,
  }),
  setMuted: (muted) => set({ muted }),
  setDeafened: (deafened) => set((s) => ({ deafened, muted: deafened ? true : s.muted })),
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
}));
