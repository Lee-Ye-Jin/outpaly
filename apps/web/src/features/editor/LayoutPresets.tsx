// 디자인 탭 맨 위 "배치" 카드: 지금 프로젝트 내용으로 각 프리셋을 그려 보여 주고, 누르면 적용한다.

import { useMemo, useState } from 'react';
import { layoutPresetsFor, orientationOf, type LayoutPreset, type ProjectDoc, type ProjectSettings } from '@outpaly/shared';
import { ProjectCanvas } from '../render/ProjectCanvas.tsx';
import { Section } from './controls.tsx';

type Update = (recipe: (s: ProjectSettings) => ProjectSettings) => void;

/** 프리셋이 바꾸는 값만 (되돌리기·지금 프리셋 판별에 쓴다) */
function layoutOf(s: ProjectSettings) {
  const t = s.titleLayer;
  const l = s.tracklistLayer;
  const a = s.albumArtLayer;
  const y = s.lyricsLayer;
  return {
    title: { visible: t.visible, position: t.position, align: t.align },
    tracklist: { visible: l.visible, position: l.position, box: l.box, columns: l.columns, align: l.align },
    albumArt: { visible: a.visible, size: a.size, position: a.position },
    lyrics: { visible: y.visible, box: y.box, align: y.align, contextLines: y.contextLines }
  };
}
type Layout = ReturnType<typeof layoutOf>;

function withLayout(s: ProjectSettings, l: Layout): ProjectSettings {
  return {
    ...s,
    titleLayer: { ...s.titleLayer, ...l.title },
    tracklistLayer: { ...s.tracklistLayer, ...l.tracklist },
    albumArtLayer: { ...s.albumArtLayer, ...l.albumArt },
    lyricsLayer: { ...s.lyricsLayer, ...l.lyrics }
  };
}

const sameLayout = (a: ProjectSettings, b: ProjectSettings) => JSON.stringify(layoutOf(a)) === JSON.stringify(layoutOf(b));

export function LayoutPresetSection({
  settings,
  update,
  previewDoc,
  current
}: {
  settings: ProjectSettings;
  update: Update;
  previewDoc: ProjectDoc;
  current: number;
}) {
  const presets = layoutPresetsFor(settings.kind, orientationOf(settings.output));
  // 방금 적용하기 전의 배치 (되돌리기용). 배치만 되돌리므로 그 사이 바꾼 색·글꼴은 그대로 남는다
  const [before, setBefore] = useState<{ layout: Layout; name: string } | null>(null);

  function apply(p: LayoutPreset) {
    setBefore({ layout: layoutOf(settings), name: p.name });
    update((s) => p.apply(s));
  }

  return (
    <Section title="배치">
      <div className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
        {presets.map((p) => (
          <PresetCard
            key={p.id}
            preset={p}
            doc={previewDoc}
            current={current}
            active={sameLayout(p.apply(settings), settings)}
            onApply={() => apply(p)}
          />
        ))}
      </div>
      {before && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-panel-2 px-3 py-2 text-xs text-text-2">
          <span>'{before.name}' 배치를 적용했어요.</span>
          <button
            type="button"
            onClick={() => {
              const layout = before.layout;
              update((s) => withLayout(s, layout));
              setBefore(null);
            }}
            className="min-h-8 shrink-0 rounded-md border border-line-strong px-2 whitespace-nowrap text-text hover:bg-panel"
          >
            되돌리기
          </button>
        </div>
      )}
      <p className="text-xs text-text-3">위치·크기·정렬만 바뀌고 색·글꼴·배경은 그대로예요. 적용한 뒤 미리보기에서 끌어서 다듬을 수 있어요.</p>
    </Section>
  );
}

function PresetCard({
  preset,
  doc,
  current,
  active,
  onApply
}: {
  preset: LayoutPreset;
  doc: ProjectDoc;
  current: number;
  active: boolean;
  onApply: () => void;
}) {
  const cardDoc = useMemo<ProjectDoc>(() => ({ ...doc, ...preset.apply(doc) }), [doc, preset]);
  return (
    <button
      type="button"
      aria-pressed={active}
      title={preset.description}
      onClick={onApply}
      className={`flex flex-col gap-1 rounded-lg border p-1 text-left ${active ? 'border-accent' : 'border-line-strong hover:border-text-3'}`}
    >
      <ProjectCanvas
        doc={cardDoc}
        current={current}
        pixelWidth={320}
        className="block w-full rounded bg-panel-2"
        label={`${preset.name} 배치 미리보기`}
      />
      <span className="px-0.5 pb-0.5 text-xs font-medium">{preset.name}</span>
    </button>
  );
}
