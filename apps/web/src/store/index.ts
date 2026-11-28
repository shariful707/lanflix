import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface ProfileState {
  profileId: number | null;
  setProfile: (id: number | null) => void;
}
export const useProfile = create<ProfileState>()(
  persist(
    (set) => ({
      profileId: null,
      setProfile: (profileId) => set({ profileId }),
    }),
    { name: 'lanflix-profile' },
  ),
);

export type SubSize = 'small' | 'medium' | 'large';
interface PlayerPrefs {
  volume: number;
  muted: boolean;
  subSize: SubSize;
  subBackground: boolean;
  subLang: string | null;
  quality: 'auto' | 'original' | '1080p' | '720p' | '480p';
  set: (p: Partial<Omit<PlayerPrefs, 'set'>>) => void;
}
export const usePlayerPrefs = create<PlayerPrefs>()(
  persist(
    (set) => ({
      volume: 1,
      muted: false,
      subSize: 'medium',
      subBackground: true,
      subLang: null,
      quality: 'auto',
      set: (p) => set(p),
    }),
    { name: 'lanflix-player' },
  ),
);

/** Details modal: which movie, and which element it morphs from. */
interface ModalState {
  movieId: number | null;
  layoutId: string | null;
  open: (movieId: number, layoutId?: string) => void;
  close: () => void;
}
export const useModal = create<ModalState>()((set) => ({
  movieId: null,
  layoutId: null,
  open: (movieId, layoutId) => set({ movieId, layoutId: layoutId ?? null }),
  close: () => set({ movieId: null }),
}));
