import { getSocket } from '../socket/socketService';
import { useVoiceStore, type VoiceUser } from '../../stores/useVoiceStore';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const SPEAKING_THRESHOLD = 15;
const SPEAKING_CHECK_INTERVAL = 100;

let localStream: MediaStream | null = null;
const peerConnections = new Map<string, RTCPeerConnection>();
const remoteAudios = new Map<string, HTMLAudioElement>();
let speakingInterval: ReturnType<typeof setInterval> | null = null;
let audioContext: AudioContext | null = null;
let analyser: AnalyserNode | null = null;

export async function joinVoiceChannel(channelId: string, channelName: string, serverId: string): Promise<void> {
  const socket = getSocket();
  if (!socket) throw new Error('Socket not connected');

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch {
    throw new Error('Microphone access denied');
  }

  startSpeakingDetection();

  socket.emit('joinVoice', channelId, (res: { success: boolean; users?: VoiceUser[]; error?: string }) => {
    if (!res.success) {
      cleanupLocal();
      return;
    }

    useVoiceStore.getState().setConnected(channelId, channelName, serverId);

    if (res.users) {
      const mySocketId = socket.id;
      for (const user of res.users) {
        if (user.socketId !== mySocketId) {
          createPeerConnection(user.socketId, true);
        }
      }
    }
  });

  socket.on('voiceOffer', handleVoiceOffer);
  socket.on('voiceAnswer', handleVoiceAnswer);
  socket.on('voiceIceCandidate', handleIceCandidate);
  socket.on('voiceStateUpdate', handleVoiceStateUpdate);
}

export function leaveVoiceChannel(): void {
  const socket = getSocket();
  if (socket) {
    socket.emit('leaveVoice');
    socket.off('voiceOffer', handleVoiceOffer);
    socket.off('voiceAnswer', handleVoiceAnswer);
    socket.off('voiceIceCandidate', handleIceCandidate);
    socket.off('voiceStateUpdate', handleVoiceStateUpdate);
  }

  cleanupAll();
  useVoiceStore.getState().setDisconnected();
}

export function toggleMute(): void {
  const store = useVoiceStore.getState();
  const newMuted = !store.muted;
  store.setMuted(newMuted);

  if (localStream) {
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = !newMuted;
    });
  }

  getSocket()?.emit('voiceToggleMute', newMuted);
}

export function toggleDeafen(): void {
  const store = useVoiceStore.getState();
  const newDeafened = !store.deafened;
  store.setDeafened(newDeafened);

  if (localStream) {
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = !(newDeafened || store.muted);
    });
  }

  for (const audio of remoteAudios.values()) {
    audio.muted = newDeafened;
  }

  getSocket()?.emit('voiceToggleDeafen', newDeafened);
}

function createPeerConnection(targetSocketId: string, isInitiator: boolean): RTCPeerConnection {
  if (peerConnections.has(targetSocketId)) {
    peerConnections.get(targetSocketId)!.close();
  }

  const pc = new RTCPeerConnection(ICE_SERVERS);
  peerConnections.set(targetSocketId, pc);

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream!);
    });
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      getSocket()?.emit('voiceIceCandidate', {
        targetSocketId,
        candidate: event.candidate.toJSON(),
      });
    }
  };

  pc.ontrack = (event) => {
    const audio = new Audio();
    audio.srcObject = event.streams[0];
    audio.autoplay = true;
    audio.muted = useVoiceStore.getState().deafened;
    remoteAudios.set(targetSocketId, audio);
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      pc.close();
      peerConnections.delete(targetSocketId);
      remoteAudios.get(targetSocketId)?.pause();
      remoteAudios.delete(targetSocketId);
    }
  };

  if (isInitiator) {
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .then(() => {
        getSocket()?.emit('voiceOffer', {
          targetSocketId,
          offer: pc.localDescription,
        });
      })
      .catch(console.error);
  }

  return pc;
}

async function handleVoiceOffer(data: { fromSocketId: string; fromUserId: string; offer: RTCSessionDescriptionInit }): Promise<void> {
  const pc = createPeerConnection(data.fromSocketId, false);
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    getSocket()?.emit('voiceAnswer', {
      targetSocketId: data.fromSocketId,
      answer: pc.localDescription,
    });
  } catch (error) {
    console.error('handleVoiceOffer error:', error);
  }
}

async function handleVoiceAnswer(data: { fromSocketId: string; answer: RTCSessionDescriptionInit }): Promise<void> {
  const pc = peerConnections.get(data.fromSocketId);
  if (pc) {
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
    } catch (error) {
      console.error('handleVoiceAnswer error:', error);
    }
  }
}

async function handleIceCandidate(data: { fromSocketId: string; candidate: RTCIceCandidateInit }): Promise<void> {
  const pc = peerConnections.get(data.fromSocketId);
  if (pc) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (error) {
      console.error('handleIceCandidate error:', error);
    }
  }
}

function handleVoiceStateUpdate(data: { channelId: string; users: VoiceUser[] }): void {
  useVoiceStore.getState().updateVoiceState(data.channelId, data.users);

  const store = useVoiceStore.getState();
  const socket = getSocket();
  if (!socket || !store.connected || store.channelId !== data.channelId) return;

  const currentPeerIds = new Set(peerConnections.keys());
  const activeUsers = data.users.filter((u) => u.socketId !== socket.id);

  for (const user of activeUsers) {
    if (!currentPeerIds.has(user.socketId)) {
      createPeerConnection(user.socketId, true);
    }
  }

  const activeSocketIds = new Set(activeUsers.map((u) => u.socketId));
  for (const socketId of currentPeerIds) {
    if (!activeSocketIds.has(socketId)) {
      peerConnections.get(socketId)?.close();
      peerConnections.delete(socketId);
      remoteAudios.get(socketId)?.pause();
      remoteAudios.delete(socketId);
    }
  }
}

function startSpeakingDetection(): void {
  if (!localStream) return;

  audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(localStream);
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);

  const dataArray = new Uint8Array(analyser.frequencyBinCount);
  const { setSpeaking } = useVoiceStore.getState();
  const socket = getSocket();
  const userId = socket?.id;

  let wasSpeaking = false;

  speakingInterval = setInterval(() => {
    if (!analyser) return;
    analyser.getByteFrequencyData(dataArray);
    const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
    const isSpeaking = avg > SPEAKING_THRESHOLD;

    if (isSpeaking !== wasSpeaking) {
      wasSpeaking = isSpeaking;
      if (userId) setSpeaking(userId, isSpeaking);
    }
  }, SPEAKING_CHECK_INTERVAL);
}

function cleanupLocal(): void {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }

  if (speakingInterval) {
    clearInterval(speakingInterval);
    speakingInterval = null;
  }

  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
    analyser = null;
  }
}

function cleanupAll(): void {
  cleanupLocal();

  for (const pc of peerConnections.values()) {
    pc.close();
  }
  peerConnections.clear();

  for (const audio of remoteAudios.values()) {
    audio.pause();
    audio.srcObject = null;
  }
  remoteAudios.clear();
}
