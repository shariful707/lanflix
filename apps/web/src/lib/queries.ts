import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HomeResponse, MovieCard, MovieDetail, Profile, ServerInfo } from '@lanflix/shared';
import { del, get, post } from './api';
import { useProfile } from '../store';

export const useServerInfo = () =>
  useQuery({ queryKey: ['server-info'], queryFn: () => get<ServerInfo>('/server-info'), refetchInterval: 30_000 });

export const useProfiles = () => useQuery({ queryKey: ['profiles'], queryFn: () => get<Profile[]>('/profiles') });

export function useHome() {
  const pid = useProfile((s) => s.profileId);
  return useQuery({ queryKey: ['home', pid], queryFn: () => get<HomeResponse>(`/home${pid ? `?profileId=${pid}` : ''}`) });
}

export function useMovie(id: number | null) {
  const pid = useProfile((s) => s.profileId);
  return useQuery({
    queryKey: ['movie', id, pid],
    queryFn: () => get<MovieDetail>(`/movies/${id}${pid ? `?profileId=${pid}` : ''}`),
    enabled: !!id,
  });
}

export const useSimilar = (id: number | null) =>
  useQuery({ queryKey: ['similar', id], queryFn: () => get<MovieCard[]>(`/movies/${id}/similar`), enabled: !!id });

export function useMyList() {
  const pid = useProfile((s) => s.profileId);
  return useQuery({ queryKey: ['mylist', pid], queryFn: () => get<MovieCard[]>(`/profiles/${pid}/list`), enabled: !!pid });
}

export function useToggleList() {
  const qc = useQueryClient();
  const pid = useProfile((s) => s.profileId);
  return useMutation({
    mutationFn: async ({ movieId, add }: { movieId: number; add: boolean }) => {
      if (!pid) return;
      if (add) await post(`/profiles/${pid}/list`, { movieId });
      else await del(`/profiles/${pid}/list/${movieId}`);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mylist'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      void qc.invalidateQueries({ queryKey: ['movie'] });
    },
  });
}
