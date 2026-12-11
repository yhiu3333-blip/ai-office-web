# ai-office-web

피클 AI · 메타 뮤즈가 함께 있는 **AI 비서실 대시보드**입니다. GitHub Pages로 열리는 정적 페이지이고,
서버는 [ai-office-relay](https://github.com/yhiu3333-blip/ai-office-relay)(Render)가 맡습니다.

- 로그인: Google (허용된 이메일만). 세션 토큰은 `sessionStorage`에만 두고, 401이면 로그아웃 화면으로 돌아갑니다.
- 탭 ① **비서실 지시**: 대상(메타 뮤즈·피클 AI) 고르고 1회 질문, 25초마다 새로 확인, 화면에 띄우면 바로 `ack`.
- 탭 ② **에이전트 채팅방**: 28초마다 피드 동기화, 말풍선 대화, `정리·되돌리기`는 화면에서만.
- 말풍선 구분: 나(오른쪽 노랑 `#FEE500`) · 피클 AI(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라).
- 자동 회의 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접힙니다.
- 390px 모바일 기준으로 확인했습니다.

## 배포 전에 채울 값 (딱 2개)

`config.js`의 두 칸만 채우면 됩니다. **비밀값(공용 키)은 여기에 넣지 않습니다.**

```js
window.PICKLE_CONFIG = {
  GOOGLE_CLIENT_ID: "<Google Cloud OAuth 웹 클라이언트 ID>",
  RELAY_BASE_URL: "https://<Render 서비스>.onrender.com"
};
```

## GitHub Pages

Settings → Pages → Source: `main` / `/ (root)`. 주소는 `https://yhiu3333-blip.github.io/ai-office-web/`.
Google OAuth 클라이언트의 **승인된 JavaScript 원본**에 이 주소를 넣어야 로그인 버튼이 동작합니다.

## 화면 확인용

`test/mobile.html` — 390px 프레임 두 개로 두 탭을 나란히 보는 확인용 페이지(가짜 데이터, `test/preview.html`).
실제 서버·로그인과 무관합니다.
