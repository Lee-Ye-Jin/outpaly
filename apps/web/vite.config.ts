import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // 같은 Wi-Fi 의 핸드폰에서 http://<PC IP>:5173 으로 열 수 있게 모든 인터페이스에서 듣는다
    host: true,
    // 개발 중에는 /api 를 Express 로 넘겨 같은 출처로 쓴다 (쿠키 인증을 단순하게)
    proxy: {
      '/api': 'http://localhost:4000'
    }
  },
  // npm run serve:public (운영 모드로 이 PC 를 잠깐 공개): Cloudflare 임시 주소로 들어오는 요청을 허용한다
  preview: {
    host: true,
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': 'http://localhost:4000'
    }
  }
});
