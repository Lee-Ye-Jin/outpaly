import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { AuthProvider } from './features/auth/AuthContext.tsx';
import { UploadConsentProvider } from './features/auth/UploadConsent.tsx';
import { GuestOnly, RequireAuth } from './features/auth/RouteGuards.tsx';
import { LoginPage } from './features/auth/LoginPage.tsx';
import { HomeRoute } from './features/home/HomeRoute.tsx';
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './features/auth/EmailLinkPages.tsx';
import { SocialSignupPage } from './features/auth/SocialLogin.tsx';
import { LegalPage } from './features/legal/LegalPage.tsx';
import { SettingsPage } from './features/settings/SettingsPage.tsx';
import { SignupPage } from './features/auth/SignupPage.tsx';
import { DashboardPage } from './features/projects/DashboardPage.tsx';
import { DevPage } from './features/status/DevPage.tsx';
import { EditorPage } from './features/editor/EditorPage.tsx';
import { ExportPage } from './features/export/ExportPage.tsx';
import { MusicPage } from './features/music/MusicPage.tsx';
import { TrashPage } from './features/trash/TrashPage.tsx';

function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="font-display text-2xl font-bold">페이지를 찾을 수 없어요</h1>
      <Link to="/projects" className="text-accent hover:underline">
        내 프로젝트로 가기
      </Link>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <UploadConsentProvider>
        <Routes>
          <Route element={<GuestOnly />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Route>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/signup/social" element={<SocialSignupPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/terms" element={<LegalPage doc="terms" />} />
          <Route path="/privacy" element={<LegalPage doc="privacy" />} />
          <Route element={<RequireAuth />}>
            <Route path="/projects" element={<DashboardPage />} />
            <Route path="/projects/:id" element={<EditorPage />} />
            <Route path="/projects/:id/export" element={<ExportPage />} />
            <Route path="/music" element={<MusicPage />} />
            <Route path="/trash" element={<TrashPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
          <Route path="/dev" element={<DevPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </UploadConsentProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
