// 가사 영상 디자인: 앨범아트, 가사 글자

import { useRef, useState } from 'react';
import { IMAGE_ACCEPT_ATTR, defaultAlbumArtLayer, defaultLyricsLayer, type ProjectSettings, type TextAlign } from '@outpaly/shared';
import { ApiRequestError } from '../../services/api.ts';
import { assetsApi, uploadImage } from '../../services/assets-api.ts';
import { useUploadConsent } from '../auth/UploadConsent.tsx';
import { ImageLibraryDialog } from './BackgroundSection.tsx';
import { ColorInput, FontSelect, Range, Section, Segmented, Toggle } from './controls.tsx';

type Update = (recipe: (s: ProjectSettings) => ProjectSettings) => void;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const px = (v: number) => `${Math.round(v)}px`;
const times = (v: number) => `${v.toFixed(2).replace(/\.?0+$/, '')}배`;

const ALIGN_OPTIONS: { value: TextAlign; label: string }[] = [
  { value: 'left', label: '왼쪽' },
  { value: 'center', label: '가운데' },
  { value: 'right', label: '오른쪽' }
];

export function AlbumArtSection({ settings: s, update }: { settings: ProjectSettings; update: Update }) {
  const art = s.albumArtLayer;
  const set = (patch: Partial<ProjectSettings['albumArtLayer']>) => update((x) => ({ ...x, albumArtLayer: { ...x.albumArtLayer, ...patch } }));
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const shownId = art.assetId ?? s.background.assetId;
  const { ensureUploadConsent } = useUploadConsent();

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!(await ensureUploadConsent())) return;
    setUploading(0);
    try {
      const asset = await uploadImage(file, setUploading);
      set({ assetId: asset.id });
    } catch (e) {
      setError(e instanceof ApiRequestError || e instanceof Error ? e.message : '이미지를 올리지 못했어요.');
    } finally {
      setUploading(null);
    }
  }

  return (
    <Section title="앨범아트">
      <Toggle label="화면에 앨범아트 표시" checked={art.visible} onChange={(visible) => set({ visible })} />
      {art.visible && (
        <>
          <div className="flex flex-col gap-2 text-sm">
            <span>이미지</span>
            <div className="flex items-center gap-3">
              {shownId ? (
                <img src={assetsApi.fileUrl(shownId)} alt="" className="size-14 shrink-0 rounded-md bg-panel-2 object-cover" />
              ) : (
                <span className="flex size-14 shrink-0 items-center justify-center rounded-md bg-panel-2 text-[11px] text-text-3">없음</span>
              )}
              <p className="text-xs text-text-2">
                {art.assetId
                  ? '앨범아트용으로 고른 이미지예요.'
                  : s.background.assetId
                    ? '배경과 같은 이미지를 써요.'
                    : '배경 이미지를 고르거나, 여기서 따로 올려 주세요.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={uploading !== null}
                onClick={() => inputRef.current?.click()}
                className="min-h-9 rounded-lg border border-line-strong px-2.5 text-[13px] hover:bg-panel-2 disabled:opacity-60"
              >
                {uploading !== null ? `올리는 중 ${Math.round(uploading * 100)}%` : '따로 올리기'}
              </button>
              <button
                type="button"
                onClick={() => setLibraryOpen(true)}
                className="min-h-9 rounded-lg px-2.5 text-[13px] text-accent hover:bg-panel-2"
              >
                내 이미지에서 고르기
              </button>
              {art.assetId && (
                <button
                  type="button"
                  onClick={() => set({ assetId: null })}
                  className="min-h-9 rounded-lg px-2.5 text-[13px] text-text-2 hover:bg-panel-2"
                >
                  배경과 같게
                </button>
              )}
            </div>
            <input
              ref={inputRef}
              type="file"
              accept={IMAGE_ACCEPT_ATTR}
              hidden
              onChange={(e) => (void onFile(e.target.files?.[0]), (e.target.value = ''))}
            />
            {error && (
              <p role="alert" className="text-xs text-warn">
                {error}
              </p>
            )}
          </div>
          <Segmented
            label="모양"
            value={art.shape}
            options={[
              { value: 'square', label: '사각' },
              { value: 'rounded', label: '둥근 사각' },
              { value: 'circle', label: '원' }
            ]}
            onChange={(shape) => set({ shape })}
          />
          <Range label="크기 (화면 높이 대비)" value={art.size} min={0.1} max={0.9} step={0.01} format={pct} onChange={(size) => set({ size })} />
          <Toggle label="그림자" checked={art.shadow} onChange={(shadow) => set({ shadow })} />
          <button
            type="button"
            onClick={() =>
              set({
                position: defaultAlbumArtLayer().position,
                size: defaultAlbumArtLayer().size
              })
            }
            className="min-h-9 self-start rounded-lg px-1 text-[13px] text-text-2 hover:text-text"
          >
            앨범아트 위치 처음으로
          </button>
        </>
      )}
      <ImageLibraryDialog
        open={libraryOpen}
        currentId={art.assetId}
        onClose={() => setLibraryOpen(false)}
        onPick={(a) => {
          set({ assetId: a.id });
          setLibraryOpen(false);
        }}
      />
    </Section>
  );
}

export function LyricsStyleSection({ settings: s, update }: { settings: ProjectSettings; update: Update }) {
  const ly = s.lyricsLayer;
  const set = (patch: Partial<ProjectSettings['lyricsLayer']>) => update((x) => ({ ...x, lyricsLayer: { ...x.lyricsLayer, ...patch } }));
  return (
    <Section title="가사 글자">
      <Toggle label="화면에 가사 표시" checked={ly.visible} onChange={(visible) => set({ visible })} />
      <Toggle label="번역 줄 보이기 (번역을 넣은 줄만)" checked={ly.showTranslation} onChange={(showTranslation) => set({ showTranslation })} />
      <Toggle
        label="발음 줄 보이기 (발음을 넣은 줄만)"
        checked={ly.showPronunciation}
        onChange={(showPronunciation) => set({ showPronunciation })}
      />
      {ly.showPronunciation && <ColorInput label="발음 색" value={ly.pronunciationColor} onChange={(pronunciationColor) => set({ pronunciationColor })} />}
      <Range
        label="발음·번역 크기 (원문 대비)"
        value={ly.subScale}
        min={0.4}
        max={1}
        step={0.05}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={(subScale) => set({ subScale })}
      />
      <Segmented
        label="가사 뒤 판"
        value={ly.panel}
        options={[
          { value: 'none', label: '없음' },
          { value: 'current', label: '지금 묶음' },
          { value: 'all', label: '묶음마다' }
        ]}
        onChange={(panel) => set({ panel })}
      />
      <FontSelect label="글꼴" value={ly.font} onChange={(font) => set({ font })} />
      <Range label="크기 (지금 줄)" value={ly.size} min={20} max={140} step={1} format={px} onChange={(size) => set({ size })} />
      <Segmented
        label="앞뒤 줄 보이기"
        value={String(ly.contextLines) as '0' | '1' | '2' | '3'}
        options={[
          { value: '0', label: '지금 줄만' },
          { value: '1', label: '1줄' },
          { value: '2', label: '2줄' },
          { value: '3', label: '3줄' }
        ]}
        onChange={(v) => set({ contextLines: Number(v) })}
      />
      <Range label="줄 간격" value={ly.lineSpacing} min={0.6} max={2.5} step={0.05} format={times} onChange={(lineSpacing) => set({ lineSpacing })} />
      <Segmented
        label="줄이 바뀔 때"
        value={ly.transition}
        options={[
          { value: 'none', label: '바로' },
          { value: 'fade', label: '페이드' },
          { value: 'slide', label: '위로 슬라이드' }
        ]}
        onChange={(transition) => set({ transition })}
      />
      {ly.transition !== 'none' && (
        <Range
          label="전환 시간"
          value={ly.transitionDuration}
          min={0.1}
          max={1.5}
          step={0.05}
          format={(v) => `${v.toFixed(2).replace(/0$/, '')}초`}
          onChange={(transitionDuration) => set({ transitionDuration })}
        />
      )}
      <Range
        label="가사 칸 너비"
        value={ly.box.width}
        min={0.1}
        max={Math.max(0.1, 1 - ly.box.x)}
        step={0.01}
        format={pct}
        onChange={(width) => set({ box: { ...ly.box, width } })}
      />
      <Segmented label="정렬" value={ly.align} options={ALIGN_OPTIONS} onChange={(align) => set({ align })} />
      <ColorInput label="지금 줄 색" value={ly.highlightColor} onChange={(highlightColor) => set({ highlightColor })} />
      <ColorInput label="앞뒤 줄 색" value={ly.color} onChange={(color) => set({ color })} />
      <Toggle label="글자 그림자" checked={ly.shadow} onChange={(shadow) => set({ shadow })} />
      <button
        type="button"
        onClick={() => set({ box: defaultLyricsLayer().box })}
        className="min-h-9 self-start rounded-lg px-1 text-[13px] text-text-2 hover:text-text"
      >
        가사 위치 처음으로
      </button>
    </Section>
  );
}
