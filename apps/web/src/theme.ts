// 화면 테마: 라이트(기본) · 다크 · 시스템(기기 설정 따라감). 고른 값은 이 브라우저에 저장한다.
// 첫 화면이 번쩍이지 않게 index.html 의 짧은 스크립트가 React 보다 먼저 같은 규칙으로 data-theme 을 붙인다.

import { useEffect, useState } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
export const THEME_KEY = 'outpaly.theme';
export const THEME_LABEL: Record<ThemePref, string> = { light: '라이트', dark: '다크', system: '기기 설정' };

const listeners = new Set<(p: ThemePref) => void>();

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'dark' || v === 'system' ? v : 'light';
  } catch {
    return 'light';
  }
}

const systemDark = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export function applyTheme(pref: ThemePref = getThemePref()) {
  const dark = pref === 'dark' || (pref === 'system' && systemDark());
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function setThemePref(pref: ThemePref) {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    // 저장하지 못해도 이번 화면에는 적용한다
  }
  applyTheme(pref);
  listeners.forEach((l) => l(pref));
}

/** 지금 테마 설정과 바꾸는 함수. "기기 설정"이면 기기의 다크 모드가 바뀔 때 따라 바뀐다 */
export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState(getThemePref);
  useEffect(() => {
    listeners.add(setPref);
    return () => void listeners.delete(setPref);
  }, []);
  useEffect(() => {
    if (pref !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyTheme('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [pref]);
  return [pref, setThemePref];
}
