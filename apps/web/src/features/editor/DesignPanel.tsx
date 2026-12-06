import { baseFrame, createDefaultSettings, orientationOf, withOutput, type ProjectDoc, type ProjectSettings, type TextAlign } from '@outpaly/shared';
import type { FrameLayout } from '@outpaly/render-core';
import { ColorInput, FontSelect, Range, Section, Segmented, TextInput, Toggle } from './controls.tsx';
import { BackgroundSection } from './BackgroundSection.tsx';
import { AlbumArtSection, LyricsStyleSection } from './LyricsDesign.tsx';
import { LayoutPresetSection } from './LayoutPresets.tsx';
import { MyTemplatesSection } from './MyTemplates.tsx';

type Update = (recipe: (s: ProjectSettings) => ProjectSettings) => void;

const ALIGN_OPTIONS: { value: TextAlign; label: string }[] = [
  { value: 'left', label: '왼쪽' },
  { value: 'center', label: '가운데' },
  { value: 'right', label: '오른쪽' }
];
/** 방향·해상도 → 출력 크기 */
const outputFor = (portrait: boolean, hd: boolean): ProjectSettings['output'] =>
  portrait
    ? hd
      ? { width: 1080, height: 1920, fps: 30 }
      : { width: 720, height: 1280, fps: 30 }
    : hd
      ? { width: 1920, height: 1080, fps: 30 }
      : { width: 1280, height: 720, fps: 30 };
const px = (v: number) => `${Math.round(v)}px`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const times = (v: number) => `${v.toFixed(2).replace(/\.?0+$/, '')}배`;

export function DesignPanel({
  settings: s,
  update,
  layout,
  previewDoc,
  current
}: {
  settings: ProjectSettings;
  update: Update;
  layout: FrameLayout | null;
  /** 배치 카드 미리보기에 쓰는 지금 문서 (예시 곡·가사 포함) */
  previewDoc: ProjectDoc;
  current: number;
}) {
  const bg = (patch: Partial<ProjectSettings['background']>) => update((x) => ({ ...x, background: { ...x.background, ...patch } }));
  const title = (patch: Partial<ProjectSettings['titleLayer']>) => update((x) => ({ ...x, titleLayer: { ...x.titleLayer, ...patch } }));
  const list = (patch: Partial<ProjectSettings['tracklistLayer']>) =>
    update((x) => ({ ...x, tracklistLayer: { ...x.tracklistLayer, ...patch } }));

  /** 정렬을 바꿔도 제목이 화면에서 튀지 않게, 지금 그려진 덩어리를 기준으로 기준점을 다시 잡는다 */
  function setTitleAlign(align: TextAlign) {
    const r = layout?.title;
    if (!r) return title({ align });
    const anchor = r.x + (align === 'center' ? r.w / 2 : align === 'right' ? r.w : 0);
    title({ align, position: { x: Math.min(1, Math.max(0, anchor / baseFrame(s.output).width)), y: s.titleLayer.position.y } });
  }

  const ll = s.tracklistLayer;
  const custom = ll.box !== null;
  const lyrics = s.kind === 'lyrics';
  const portrait = orientationOf(s.output) === 'portrait';
  const hd = Math.max(s.output.width, s.output.height) === 1920;
  const titleHome = createDefaultSettings('', s.kind).titleLayer;

  return (
    <div className="flex flex-col gap-5 p-5">
      <LayoutPresetSection settings={s} update={update} previewDoc={previewDoc} current={current} />
      <MyTemplatesSection settings={s} update={update} previewDoc={previewDoc} current={current} />

      <Section title="출력">
        <Segmented
          label="화면 방향"
          value={portrait ? 'portrait' : 'landscape'}
          options={[
            { value: 'landscape', label: '가로 16:9' },
            { value: 'portrait', label: '세로 9:16' }
          ]}
          onChange={(v) => update((x) => withOutput(x, outputFor(v === 'portrait', hd)))}
        />
        <Segmented
          label="해상도"
          value={hd ? '1080' : '720'}
          options={[
            { value: '1080', label: '1080p' },
            { value: '720', label: '720p' }
          ]}
          onChange={(v) => update((x) => withOutput(x, outputFor(portrait, v === '1080')))}
        />
        <p className="text-xs leading-relaxed text-text-3">
          {s.output.width}×{s.output.height} · {portrait ? '쇼츠·릴스용 세로 영상.' : hd ? '유튜브 권장.' : '렌더가 조금 빨라요.'} 1080p·720p 는 구도가 같고
          선명도만 달라요. 방향을 바꾸면 그 방향에 맞는 배치로 바뀌어요 (배치 카드의 되돌리기는 배치만 되돌려요).
        </p>
      </Section>

      <BackgroundSection bg={s.background} onChange={bg} />
      {lyrics && (
        <p className="-mt-3 text-xs leading-relaxed text-text-3">
          가사 줄의 … 메뉴에서 ‘이 줄부터 배경 바꾸기’를 누르면 구간마다 다른 배경(이미지·영상)을 쓸 수 있어요.
        </p>
      )}

      {lyrics && <AlbumArtSection settings={s} update={update} />}
      {lyrics && <LyricsStyleSection settings={s} update={update} />}

      <ProgressSection settings={s} update={update} />
      <VisualizerSection settings={s} update={update} />

      <Section title={lyrics ? '곡 정보' : '제목'}>
        <Toggle label={lyrics ? '화면에 곡 제목·아티스트 표시' : '화면에 제목 표시'} checked={s.titleLayer.visible} onChange={(visible) => title({ visible })} />
        <TextInput label={lyrics ? '곡 제목' : '영상 제목'} value={s.titleLayer.text} maxLength={120} onChange={(text) => title({ text })} />
        <TextInput
          label={lyrics ? '아티스트' : '부제'}
          value={s.titleLayer.subtitle}
          maxLength={200}
          placeholder={lyrics ? '예: 가수 이름' : '예: 공부할 때 틀어두는 플레이리스트'}
          onChange={(subtitle) => title({ subtitle })}
        />
        <FontSelect label="글꼴" value={s.titleLayer.font} onChange={(font) => title({ font })} />
        <Range label="크기" value={s.titleLayer.size} min={24} max={200} step={2} format={px} onChange={(size) => title({ size })} />
        <Range
          label={lyrics ? '아티스트 크기' : '부제 크기'}
          value={s.titleLayer.subtitleSize}
          min={12}
          max={100}
          step={1}
          format={px}
          onChange={(subtitleSize) => title({ subtitleSize })}
        />
        <Segmented label="정렬" value={s.titleLayer.align} options={ALIGN_OPTIONS} onChange={setTitleAlign} />
        <ColorInput label="색" value={s.titleLayer.color} onChange={(color) => title({ color })} />
        <Toggle label="글자 그림자 (밝은 배경에서 잘 보이게)" checked={s.titleLayer.shadow} onChange={(shadow) => title({ shadow })} />
        <button
          type="button"
          onClick={() => title({ position: titleHome.position, align: titleHome.align })}
          className="min-h-9 self-start rounded-lg px-1 text-[13px] text-text-2 hover:text-text"
        >
          {lyrics ? '곡 정보 위치 처음으로' : '제목 위치 처음으로'}
        </button>
      </Section>

      {!lyrics && (
        <Section title="곡 사이">
          <Range
            label="화면 페이드"
            value={s.songTransition.video}
            min={0}
            max={2}
            step={0.1}
            format={(v) => (v === 0 ? '끔' : `${v.toFixed(1)}초`)}
            onChange={(video) => update((x) => ({ ...x, songTransition: { ...x.songTransition, video } }))}
          />
          <Range
            label="소리 페이드 (곡 끝·시작)"
            value={s.songTransition.audio}
            min={0}
            max={5}
            step={0.5}
            format={(v) => (v === 0 ? '끔' : `${v.toFixed(1)}초`)}
            onChange={(audio) => update((x) => ({ ...x, songTransition: { ...x.songTransition, audio } }))}
          />
          <p className="text-xs leading-relaxed text-text-3">
            화면은 다음 곡 화면으로 서서히 넘어가요. 소리는 곡 끝에서 줄이고 다음 곡 시작에서 키워요 (곡이 겹치지 않아 타임스탬프는 그대로예요).
          </p>
        </Section>
      )}

      {!lyrics && (
      <Section title="트랙리스트">
        <Toggle label="화면에 트랙리스트 표시" checked={ll.visible} onChange={(visible) => list({ visible })} />
        <Segmented
          label={custom ? '기본 배치 (지금은 직접 배치 중)' : '기본 배치'}
          value={custom ? null : ll.position}
          options={[
            { value: 'left', label: '왼쪽' },
            { value: 'right', label: '오른쪽' },
            { value: 'bottom', label: '아래' }
          ]}
          // 기본 배치를 고르면 직접 배치·열 개수를 지우고 그 배치의 기본값으로
          onChange={(position) => list({ position, box: null, columns: null })}
        />
        {custom && (
          <Range
            label="너비"
            value={ll.box!.width}
            min={0.1}
            max={Math.max(0.1, 1 - ll.box!.x)}
            step={0.01}
            format={pct}
            onChange={(width) => list({ box: { ...ll.box!, width } })}
          />
        )}
        <Segmented
          label="열 개수"
          value={ll.columns === null ? 'auto' : String(ll.columns)}
          options={[
            { value: 'auto', label: '자동' },
            { value: '1', label: '1' },
            { value: '2', label: '2' },
            { value: '3', label: '3' }
          ]}
          onChange={(v) => list({ columns: v === 'auto' ? null : Number(v) })}
        />
        <Range label="줄 간격" value={ll.lineSpacing} min={0.6} max={2.5} step={0.05} format={times} onChange={(lineSpacing) => list({ lineSpacing })} />
        <Segmented label="정렬" value={ll.align} options={ALIGN_OPTIONS} onChange={(align) => list({ align })} />
        <Toggle label="지금 나오는 곡 강조" checked={ll.highlightCurrent} onChange={(highlightCurrent) => list({ highlightCurrent })} />
        <Toggle label="곡 시작 시각 표시" checked={ll.showTimestamps} onChange={(showTimestamps) => list({ showTimestamps })} />
        <FontSelect label="글꼴" value={ll.font} onChange={(font) => list({ font })} />
        <Range label="크기" value={ll.size} min={14} max={64} step={1} format={px} onChange={(size) => list({ size })} />
        <ColorInput label="색" value={ll.color} onChange={(color) => list({ color })} />
        <Toggle label="글자 그림자" checked={ll.shadow} onChange={(shadow) => list({ shadow })} />
      </Section>
      )}
    </div>
  );
}

function ProgressSection({ settings: s, update }: { settings: ProjectSettings; update: Update }) {
  const pl = s.progressLayer;
  const set = (patch: Partial<ProjectSettings['progressLayer']>) => update((x) => ({ ...x, progressLayer: { ...x.progressLayer, ...patch } }));
  return (
    <Section title="진행 막대" defaultOpen={pl.visible}>
      <Toggle label="화면에 진행 막대 표시" checked={pl.visible} onChange={(visible) => set({ visible })} />
      {pl.visible && (
        <>
          <Toggle label="지난 시간 · 전체 시간 표시" checked={pl.showTime} onChange={(showTime) => set({ showTime })} />
          <Range label="두께" value={pl.thickness} min={2} max={30} step={1} format={px} onChange={(thickness) => set({ thickness })} />
          <Range
            label="너비"
            value={pl.box.width}
            min={0.1}
            max={Math.max(0.1, 1 - pl.box.x)}
            step={0.01}
            format={pct}
            onChange={(width) => set({ box: { ...pl.box, width } })}
          />
          <ColorInput label="막대 색" value={pl.color} onChange={(color) => set({ color })} />
          {pl.showTime && (
            <>
              <FontSelect label="시간 글꼴" value={pl.font} onChange={(font) => set({ font })} />
              <Range label="시간 글자 크기" value={pl.timeSize} min={14} max={64} step={1} format={px} onChange={(timeSize) => set({ timeSize })} />
              <ColorInput label="시간 글자 색" value={pl.timeColor} onChange={(timeColor) => set({ timeColor })} />
              <Toggle label="글자 그림자" checked={pl.shadow} onChange={(shadow) => set({ shadow })} />
            </>
          )}
          <button
            type="button"
            onClick={() => set({ box: { x: 0.05, y: orientationOf(s.output) === 'portrait' ? 0.96 : 0.94, width: 0.9 } })}
            className="min-h-9 self-start rounded-lg px-1 text-[13px] text-text-2 hover:text-text"
          >
            진행 막대 위치 처음으로
          </button>
          <p className="text-xs text-text-3">미리보기에서 끌어서 옮길 수 있어요. 재생하면 막대가 차오르는 모습을 볼 수 있어요.</p>
        </>
      )}
    </Section>
  );
}

function VisualizerSection({ settings: s, update }: { settings: ProjectSettings; update: Update }) {
  const v = s.visualizerLayer;
  const set = (patch: Partial<ProjectSettings['visualizerLayer']>) => update((x) => ({ ...x, visualizerLayer: { ...x.visualizerLayer, ...patch } }));
  return (
    <Section title="오디오 비주얼라이저" defaultOpen={v.visible}>
      <Toggle label="화면에 비주얼라이저 표시" checked={v.visible} onChange={(visible) => set({ visible })} />
      {v.visible && (
        <>
          <Segmented
            label="모양"
            value={v.style}
            options={[
              { value: 'bars', label: '주파수 막대' },
              { value: 'wave', label: '파형' }
            ]}
            onChange={(style) => set({ style })}
          />
          <Range
            label="너비"
            value={v.box.width}
            min={0.05}
            max={Math.max(0.05, 1 - v.box.x)}
            step={0.01}
            format={pct}
            onChange={(width) => set({ box: { ...v.box, width } })}
          />
          <Range
            label="높이"
            value={v.box.height}
            min={0.03}
            max={Math.max(0.03, 1 - v.box.y)}
            step={0.01}
            format={pct}
            onChange={(height) => set({ box: { ...v.box, height } })}
          />
          <ColorInput label="색" value={v.color} onChange={(color) => set({ color })} />
          <Range label="불투명도" value={v.opacity} min={0.1} max={1} step={0.05} format={pct} onChange={(opacity) => set({ opacity })} />
          <p className="text-xs leading-relaxed text-text-3">
            미리보기는 재생하면 움직여요 (멈췄을 때는 위치만 보이게 흐린 예시). MP4 에서는 렌더러가 소리에서 직접 그려서 모양이 조금 다를 수 있어요.
          </p>
        </>
      )}
    </Section>
  );
}
