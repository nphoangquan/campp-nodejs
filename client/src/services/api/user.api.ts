import apiClient from './client';
import type { User } from '../../types';

export const userApi = {
  updateProfile: async (data: {
    username?: string;
    displayName?: string;
    avatar?: string;
    banner?: string;
    activityStatus?: string;
  }): Promise<{ user: User }> => {
    const res = await apiClient.put<{ user: User }>('/users/me', data);
    return res.data;
  },

  updatePassword: async (data: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ message: string }> => {
    const res = await apiClient.put<{ message: string }>('/users/me/password', data);
    return res.data;
  },

  getMutedServers: async (): Promise<{ mutedServers: string[] }> => {
    const res = await apiClient.get<{ mutedServers: string[] }>('/users/me/muted-servers');
    return res.data;
  },

  toggleMuteServer: async (serverId: string): Promise<{ muted: boolean; mutedServers: string[] }> => {
    const res = await apiClient.patch<{ muted: boolean; mutedServers: string[] }>(
      `/users/me/muted-servers/${serverId}`
    );
    return res.data;
  },
};
