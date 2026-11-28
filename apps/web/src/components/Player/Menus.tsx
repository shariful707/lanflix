import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import type { MovieDetail } from '@lanflix/shared';
import { CheckIcon } from '../Icons';
import { cx } from '../../lib/format';
import type { SubSize } from '../../store';

function Item({ active, onClick, children }: { active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className={cx('flex w-full items-center gap-3 rounded px-3 py-2 text-left text-sm transition hover:bg-white/10', active ? 'text-ink' : 'text-ink/70')}>
      <span className="w-4">{active && <CheckIcon size={16} />}</span>
      <span className="truncate">{children}</span>
    </button>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-[180px]">
      <h4 className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider text-muted">{title}</h4>
      <div className="thin-scroll max-h-[46vh] overflow-y-auto">{children}</div>
    </div>
  );
}

export function MenuShell({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <>
      <div className="fixed inset-0 z-10" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.16 }}
        className="absolute bottom-full right-0 z-20 mb-3 flex max-w-[92vw] gap-4 overflow-x-auto rounded-lg border border-white/10 bg-black/90 p-3 shadow-2xl backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </motion.div>
    </>
  );
}

export function AudioSubsMenu(props: {
  movie: MovieDetail;
  audio: number | null;
  subtitle: number | null;
  subSize: SubSize;
  subBg: boolean;
  onAudio: (i: number) => void;
  onSubtitle: (id: number | null) => void;
  onSubSize: (s: SubSize) => void;
  onSubBg: (b: boolean) => void;
}) {
  const { movie } = props;
  const currentAudio = props.audio ?? movie.audioTracks[0]?.index ?? null;
  return (
    <>
      {movie.audioTracks.length > 0 && (
        <Panel title="Audio">
          {movie.audioTracks.map((a) => (
            <Item key={a.index} active={a.index === currentAudio} onClick={() => props.onAudio(a.index)}>
              {a.language ?? 'Original'} {a.title ? `– ${a.title}` : ''}{' '}
              <span className="text-xs text-muted">
                {a.codec.toUpperCase()} {a.channels > 2 ? `${a.channels === 6 ? '5.1' : a.channels === 8 ? '7.1' : a.channels + 'ch'}` : 'Stereo'}
              </span>
            </Item>
          ))}
        </Panel>
      )}
      <Panel title="Subtitles">
        <Item active={props.subtitle == null} onClick={() => props.onSubtitle(null)}>
          Off
        </Item>
        {movie.subtitles.map((s) => (
          <Item key={s.id} active={props.subtitle === s.id} onClick={() => props.onSubtitle(s.id)}>
            {s.label}
          </Item>
        ))}
      </Panel>
      <Panel title="Subtitle style">
        {(['small', 'medium', 'large'] as const).map((s) => (
          <Item key={s} active={props.subSize === s} onClick={() => props.onSubSize(s)}>
            {s[0].toUpperCase() + s.slice(1)}
          </Item>
        ))}
        <Item active={props.subBg} onClick={() => props.onSubBg(!props.subBg)}>
          Background box
        </Item>
      </Panel>
    </>
  );
}

const QUALITY_LABELS = [
  ['auto', 'Auto'],
  ['original', 'Original'],
  ['1080p', '1080p'],
  ['720p', '720p'],
  ['480p', '480p'],
] as const;

export function QualityMenu({ value, onChange, mode }: { value: string; onChange: (q: (typeof QUALITY_LABELS)[number][0]) => void; mode?: string }) {
  return (
    <Panel title="Quality">
      {QUALITY_LABELS.map(([v, l]) => (
        <Item key={v} active={value === v} onClick={() => onChange(v)}>
          {l}
        </Item>
      ))}
      {mode && (
        <p className="mt-2 border-t border-white/10 px-3 pt-2 text-[11px] text-muted">
          {mode === 'direct' ? 'Direct play – original file' : mode === 'remux' ? 'Direct stream – no re-encode' : 'Transcoding on the host GPU'}
        </p>
      )}
    </Panel>
  );
}
