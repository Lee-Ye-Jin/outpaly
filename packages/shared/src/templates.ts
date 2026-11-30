// 내 디자인 템플릿: 프로젝트의 디자인(ProjectSettings)을 이름 붙여 저장하고 다른 프로젝트에 적용한다.
// 내용(가사 줄, 화면 제목·부제 글자)은 템플릿에 넣지 않고, 적용할 때도 받는 프로젝트의 것을 그대로 둔다.

import { z } from 'zod';
import { ProjectKind, ProjectSettings } from './project-doc.ts';

export const MAX_TEMPLATES_PER_USER = 50;

const TemplateName = z
  .string({ error: '템플릿 이름을 입력해 주세요.' })
  .trim()
  .min(1, { error: '템플릿 이름을 입력해 주세요.' })
  .max(60, { error: '템플릿 이름은 60자 이하여야 해요.' });

export const CreateTemplateInput = z.object({ name: TemplateName, settings: ProjectSettings });
export type CreateTemplateInput = z.input<typeof CreateTemplateInput>;

export interface TemplateDto {
  id: string;
  name: string;
  kind: ProjectKind;
  settings: ProjectSettings;
  createdAt: string;
}
export interface TemplateListResponse {
  templates: TemplateDto[];
}
export interface TemplateResponse {
  template: TemplateDto;
}

/** 템플릿으로 저장할 디자인: 가사 줄과 제목·부제 글자를 뺀다 */
export function templateSettingsOf(s: ProjectSettings): ProjectSettings {
  return {
    ...s,
    titleLayer: { ...s.titleLayer, text: '', subtitle: '' },
    lyricsLayer: { ...s.lyricsLayer, lines: [] }
  };
}

/** 템플릿을 적용한 설정: 디자인은 템플릿 것, 내용(종류·가사 줄·제목·부제)은 지금 프로젝트 것 */
export function applyTemplate(target: ProjectSettings, template: ProjectSettings): ProjectSettings {
  return {
    ...template,
    kind: target.kind,
    titleLayer: { ...template.titleLayer, text: target.titleLayer.text, subtitle: target.titleLayer.subtitle },
    lyricsLayer: { ...template.lyricsLayer, lines: target.lyricsLayer.lines }
  };
}
