import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/Logo.tsx';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { SiteFooter } from '../../components/SiteFooter.tsx';
import { ProjectCanvas } from '../render/ProjectCanvas.tsx';
import { LYRICS_SAMPLE, LYRICS_SAMPLE_DURATION, PLAYLIST_SAMPLE } from './samples.ts';

const STEPS: { title: string; body: string }[] = [
  { title: '노래 올리기', body: 'MP3·WAV 파일을 올려요. 핸드폰에 있는 노래도 바로 올릴 수 있어요.' },
  { title: '꾸미기', body: '가사 싱크·발음·번역을 넣고, 배경 이미지나 영상, 글꼴과 배치를 골라요. 타임라인에서 구간마다 배경도 바꿔요.' },
  { title: 'MP4 만들기', body: '버튼 한 번이면 서버가 영상을 만들어요. 유튜브 설명란에 넣을 타임스탬프·출처 문구도 함께 복사해요.' }
];

const FEATURES: { title: string; body: string }[] = [
  { title: '가사 싱크 · 발음 · 번역', body: '원문, 발음, 번역을 한 줄씩 나란히 넣고 노래에 맞춰 싱크를 맞춰요.' },
  { title: '일본어 발음 자동 채우기', body: '일본어 가사를 넣으면 한글 발음(예: 마지메니 미츠메타)을 자동으로 채워 줘요.' },
  { title: '타임라인 편집', body: '파형을 보면서 가사 블록을 끌어 싱크를 고치고, 구간마다 배경을 바꿔요.' },
  { title: '뮤직비디오처럼 배경 영상', body: '이미지 대신 영상을 배경으로. 곡마다, 가사 구간마다 다른 영상도 쓸 수 있어요.' },
  { title: '세로 9:16', body: '쇼츠·릴스용 세로 영상도 가로 영상과 똑같이 만들어요.' },
  { title: '곡 사이 페이드', body: '곡이 바뀔 때 화면과 소리가 부드럽게 이어져요.' },
  { title: '진행 막대 · 비주얼라이저', body: '재생 위치 막대와 음악에 맞춰 움직이는 비주얼라이저를 넣을 수 있어요.' },
  { title: '내 디자인 템플릿', body: '마음에 드는 디자인은 템플릿으로 저장해서 다음 영상에 바로 써요.' },
  { title: '유튜브 설명란까지', body: '곡 시작 시각(타임스탬프)과 출처 표시 문구를 만들어 바로 복사해요.' },
  { title: '핸드폰에서도', body: '핸드폰으로 노래를 올리고 가사 싱크부터 영상 만들기까지 할 수 있어요.' }
];

/** 가사 샘플은 시계를 돌려 실제 영상처럼 줄이 넘어가게 한다. 움직임을 줄인 설정이면 한 장면에 멈춘다 */
function LiveLyricsSample() {
  const [still] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const clock = useMemo(() => {
    const start = performance.now();
    // still 이면 줄이 모두 보이는 6초 장면에 멈춘다
    return { playing: !still, time: 6, now: () => ((performance.now() - start) / 1000) % LYRICS_SAMPLE_DURATION };
  }, [still]);
  return (
    <ProjectCanvas doc={LYRICS_SAMPLE} pixelWidth={640} clock={clock} className="w-full rounded-xl" label="가사 영상 샘플: 원문, 발음, 번역이 노래에 맞춰 넘어가요" />
  );
}

function KindCard({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-panel p-4 sm:p-5">
      <div className="overflow-hidden rounded-xl bg-panel-2">{children}</div>
      <h3 className="font-display text-xl font-bold">{title}</h3>
      <p className="text-sm leading-relaxed text-text-2">{desc}</p>
    </article>
  );
}

export function LandingPage() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
        <Link to="/" className="flex min-h-11 items-center" aria-label="OutPaly 홈">
          <Logo />
        </Link>
        <div className="flex-1" />
        <ThemeToggle />
        <Link to="/login" className="flex min-h-11 items-center rounded-lg px-3 text-sm text-text-2 hover:bg-panel-2 hover:text-text">
          로그인
        </Link>
        <Link to="/signup" className="flex min-h-11 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110">
          시작하기
        </Link>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-14 px-4 pt-8 pb-16 sm:px-6 sm:pt-14">
        <section className="flex flex-col items-start gap-5 sm:items-center sm:text-center">
          <h1 className="font-display text-[clamp(2rem,7vw,3.5rem)] leading-tight font-bold tracking-tight">
            음악을 올리면,
            <br />
            <span className="text-accent">유튜브에 올릴 MP4</span>가 나와요
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-text-2 sm:text-lg">
            노래 여러 곡을 묶은 플레이리스트 영상도, 가사가 박자에 맞춰 흐르는 가사 영상도 브라우저에서 바로 만들어요. 설치할 것도, 영상 편집 경험도 필요 없어요.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/signup" className="inline-flex min-h-12 items-center rounded-xl bg-accent px-7 font-semibold text-accent-ink hover:brightness-110">
              시작하기
            </Link>
            <Link to="/login" className="inline-flex min-h-12 items-center rounded-xl border border-line-strong px-7 font-semibold hover:bg-panel-2">
              로그인
            </Link>
          </div>
        </section>

        <section aria-labelledby="steps-title" className="flex flex-col gap-5">
          <h2 id="steps-title" className="font-display text-2xl font-bold">
            3단계로 끝나요
          </h2>
          <ol className="grid gap-3 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4 rounded-2xl border border-line bg-panel p-5">
                <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent font-display text-lg font-bold text-accent-ink">
                  {i + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <h3 className="text-lg font-semibold">
                    <span className="sr-only">{i + 1}단계: </span>
                    {s.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-text-2">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="kinds-title" className="flex flex-col gap-5">
          <h2 id="kinds-title" className="font-display text-2xl font-bold">
            두 가지 영상을 만들 수 있어요
          </h2>
          <div className="grid gap-5 md:grid-cols-2">
            <KindCard title="플레이리스트 영상" desc="여러 곡을 이어 붙이고, 지금 나오는 곡이 강조되는 트랙리스트를 화면에 보여줘요. 설명란에 붙일 타임스탬프도 같이 나와요.">
              <ProjectCanvas doc={PLAYLIST_SAMPLE} current={2} pixelWidth={640} className="block w-full" label="플레이리스트 영상 샘플: 3번째 곡이 강조된 트랙리스트" />
            </KindCard>
            <KindCard title="가사 영상" desc="한 곡에 가사를 싱크해서, 원문 아래에 발음과 번역을 함께 띄워요. 앨범아트와 흐린 배경도 넣을 수 있어요.">
              <LiveLyricsSample />
            </KindCard>
          </div>
        </section>

        <section aria-labelledby="features-title" className="flex flex-col gap-5">
          <h2 id="features-title" className="font-display text-2xl font-bold">
            이런 걸 할 수 있어요
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <li key={f.title} className="rounded-xl border border-line bg-panel p-4">
                <h3 className="font-semibold">{f.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-text-2">{f.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col items-start gap-4 rounded-2xl border border-line bg-panel px-5 py-8 sm:items-center sm:text-center">
          <h2 className="font-display text-2xl font-bold">첫 영상, 지금 만들어 볼까요?</h2>
          <p className="text-text-2">가입은 이메일만 있으면 돼요.</p>
          <div className="flex flex-wrap gap-3">
            <Link to="/signup" className="inline-flex min-h-12 items-center rounded-xl bg-accent px-7 font-semibold text-accent-ink hover:brightness-110">
              시작하기
            </Link>
            <Link to="/login" className="inline-flex min-h-12 items-center rounded-xl border border-line-strong px-7 font-semibold hover:bg-panel-2">
              로그인
            </Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
