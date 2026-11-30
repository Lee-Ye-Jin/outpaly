// 디자인 탭 "내 템플릿": 지금 디자인을 이름 붙여 저장하고, 저장한 디자인을 다른 프로젝트에 적용한다.
// 적용해도 이 프로젝트의 가사·제목·부제는 그대로 (shared applyTemplate).

import { useEffect, useMemo, useState } from 'react';
import { applyTemplate, type ProjectDoc, type ProjectSettings, type TemplateDto } from '@outpaly/shared';
import { ConfirmDialog, PromptDialog } from '../../components/Dialog.tsx';
import { ApiRequestError } from '../../services/api.ts';
import { templatesApi } from '../../services/templates-api.ts';
import { ProjectCanvas } from '../render/ProjectCanvas.tsx';
import { Section } from './controls.tsx';

type Update = (recipe: (s: ProjectSettings) => ProjectSettings) => void;
const messageOf = (e: unknown, fallback: string) => (e instanceof ApiRequestError ? e.message : fallback);

export function MyTemplatesSection({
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
  const [templates, setTemplates] = useState<TemplateDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TemplateDto | null>(null);
  // 방금 적용하기 전의 디자인 (되돌리기용)
  const [before, setBefore] = useState<{ settings: ProjectSettings; name: string } | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    templatesApi
      .list(ctrl.signal)
      .then((r) => setTemplates(r.templates))
      .catch((e: unknown) => !ctrl.signal.aborted && setError(messageOf(e, '템플릿을 불러오지 못했어요.')));
    return () => ctrl.abort();
  }, []);

  const mine = templates?.filter((t) => t.kind === settings.kind) ?? [];

  async function save(name: string) {
    setSaving(true);
    setSaveError(null);
    try {
      const { template } = await templatesApi.create({ name, settings });
      setTemplates((prev) => [template, ...(prev ?? [])]);
      setSaveOpen(false);
    } catch (e) {
      setSaveError(messageOf(e, '저장하지 못했어요.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove(t: TemplateDto) {
    try {
      await templatesApi.remove(t.id);
      setTemplates((prev) => prev?.filter((x) => x.id !== t.id) ?? null);
    } catch (e) {
      setError(messageOf(e, '지우지 못했어요.'));
    }
    setRemoving(null);
  }

  return (
    <Section title="내 템플릿" defaultOpen={mine.length > 0}>
      <button type="button" onClick={() => setSaveOpen(true)} className="min-h-10 rounded-lg border border-line-strong text-sm hover:bg-panel-2">
        지금 디자인을 템플릿으로 저장
      </button>
      {error && (
        <p role="alert" className="text-xs text-warn">
          {error}
        </p>
      )}
      {templates !== null && mine.length === 0 && (
        <p className="text-xs text-text-3">
          저장한 템플릿이 없어요. 배경·글꼴·배치·전환 같은 디자인을 저장해 두고 다른 프로젝트에 한 번에 적용할 수 있어요.
        </p>
      )}
      {mine.length > 0 && (
        <ul className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-2">
          {mine.map((t) => (
            <TemplateCard
              key={t.id}
              template={t}
              doc={previewDoc}
              current={current}
              onApply={() => {
                setBefore({ settings, name: t.name });
                update((s) => applyTemplate(s, t.settings));
              }}
              onRemove={() => setRemoving(t)}
            />
          ))}
        </ul>
      )}
      {before && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-panel-2 px-3 py-2 text-xs text-text-2">
          <span>'{before.name}' 템플릿을 적용했어요.</span>
          <button
            type="button"
            onClick={() => {
              const prev = before.settings;
              update((s) => applyTemplate(s, prev));
              setBefore(null);
            }}
            className="min-h-8 shrink-0 rounded-md border border-line-strong px-2 whitespace-nowrap text-text hover:bg-panel"
          >
            되돌리기
          </button>
        </div>
      )}
      <p className="text-xs text-text-3">템플릿에는 디자인만 저장돼요. 적용해도 이 프로젝트의 가사·제목·부제는 그대로예요.</p>

      <PromptDialog
        open={saveOpen}
        title="템플릿으로 저장"
        label="템플릿 이름"
        initialValue=""
        confirmLabel="저장"
        maxLength={60}
        pending={saving}
        error={saveError}
        onSubmit={(v) => void save(v)}
        onClose={() => {
          setSaveOpen(false);
          setSaveError(null);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        title="템플릿을 지울까요?"
        message={removing ? `'${removing.name}' 템플릿을 지워요. 이 템플릿을 적용한 프로젝트는 그대로예요.` : null}
        confirmLabel="지우기"
        danger
        onConfirm={() => removing && void remove(removing)}
        onClose={() => setRemoving(null)}
      />
    </Section>
  );
}

function TemplateCard(props: { template: TemplateDto; doc: ProjectDoc; current: number; onApply: () => void; onRemove: () => void }) {
  const t = props.template;
  const doc = useMemo<ProjectDoc>(() => ({ ...props.doc, ...applyTemplate(props.doc, t.settings) }), [props.doc, t.settings]);
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-line-strong p-1">
      <button type="button" onClick={props.onApply} title={`'${t.name}' 적용`} className="block">
        <ProjectCanvas
          doc={doc}
          current={props.current}
          pixelWidth={320}
          className="block w-full rounded bg-panel-2"
          label={`${t.name} 템플릿 미리보기`}
        />
      </button>
      <div className="flex items-center gap-1 px-0.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{t.name}</span>
        <button
          type="button"
          onClick={props.onRemove}
          aria-label={`${t.name} 템플릿 지우기`}
          title="지우기"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-text-3 hover:bg-panel-2 hover:text-text"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
          </svg>
        </button>
      </div>
    </li>
  );
}
