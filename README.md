# vinext-starter

[vinext](https://github.com/cloudflare/vinext)에서 실행되며 Cloudflare D1과 Drizzle을 선택적으로 지원하는 깔끔한 풀스택 스타터입니다.

## 요구 사항

- Node.js `>=22.13.0`

## 빠른 시작

```bash
npm install
npm run dev
npm run build
```

이 스타터는 `wrangler.jsonc`를 사용하지 않습니다.

## 포함된 구성

- 사이트 코드는 `app/`에서 수정합니다.
- `.openai/hosting.json`은 선택적으로 사용할 Sites D1 및 R2 바인딩을 선언합니다.
- `vite.config.ts`는 로컬 개발 환경에서 선언된 바인딩을 모의 구현합니다.
- `db/schema.ts`는 의도적으로 비어 있는 상태에서 시작합니다.
- `examples/d1/`에는 선택적으로 참고할 수 있는 D1 예제가 있습니다.
- `drizzle.config.ts`는 필요할 때 로컬 마이그레이션 생성을 지원합니다.

## 워크스페이스 인증 헤더

로그인한 방문자에게는 `oai-authenticated-user-id`와 `oai-authenticated-user-email` 헤더가 모두 전달됩니다. 비공개 Sites에서는 모든 방문자가 로그인해야 합니다. 공개 Sites에는 익명 방문자도 있을 수 있으며, 이 경우 두 헤더 모두 존재하지 않습니다.

사용자 ID는 같은 사용자가 같은 Site에 접속할 때 일정하게 유지되지만 Site가 다르면 달라집니다. 이메일과 이름은 화면 표시 또는 연락 용도로 사용하기 위한 값입니다.

SIWC로 인증된 워크스페이스 사이트에서는 사용자의 SIWC 프로필에 비어 있지 않은 `name` 클레임이 있을 경우 `oai-authenticated-user-full-name`도 전달될 수 있습니다. 전체 이름은 퍼센트 인코딩된 UTF-8 값이며 `oai-authenticated-user-full-name-encoding: percent-encoded-utf-8` 헤더와 함께 제공됩니다.

전체 이름은 선택 값으로 취급하고, 없을 때는 이메일을 사용하세요.

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const userId = requestHeaders.get("oai-authenticated-user-id");
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## 선택적 Dispatch 관리형 ChatGPT 로그인

사이트에 선택 또는 필수 ChatGPT 로그인이 필요하면 `app/chatgpt-auth.ts`에서 바로 사용할 수 있는 헬퍼를 가져오세요.

- 로그인 여부에 따른 선택적 UI에는 `getChatGPTUser()`를 사용합니다.
- 익명 방문자를 ChatGPT 로그인으로 보내야 하는 서버 렌더링 페이지에는 `requireChatGPTUser(returnTo)`를 사용합니다.
- 브라우저 링크나 액션에는 `chatGPTSignInPath(returnTo)`와 `chatGPTSignOutPath(returnTo)`를 사용합니다.
- 로그인 또는 로그아웃 후 이동할 위치는 동일 출처의 상대 `returnTo` 경로로 전달합니다. 헬퍼가 값을 검증하고 안전하게 인코딩합니다.
- 보호된 페이지는 요청별 사용자 식별 헤더에 의존하므로 `export const dynamic = "force-dynamic"`을 지정합니다.

Dispatch는 `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, OAuth 쿠키, 사용자 식별 헤더 삽입을 관리합니다. 이러한 예약 경로를 처리하는 앱 라우트를 직접 구현하지 마세요. 헬퍼를 가져와 호출하지 않는 라우트는 익명 사용자와 계속 호환됩니다.

SIWC는 사용자의 신원만 확인하며 워크스페이스 구성원임을 증명하지는 않습니다. 워크스페이스 전체 접근 제한에는 Sites 호스팅 플랫폼의 접근 정책을 사용하거나, 서버에서 명시적인 구성원 확인 또는 허용 목록 검사를 수행하세요.

계정 페이지, 사용자별 대시보드, 저장된 기록, 현재 ChatGPT 사용자와 연결되는 쓰기 작업에는 SIWC를 사용하세요. 공개 콘텐츠는 익명으로 유지하는 것이 좋습니다.

## 유용한 명령어

- `npm run dev`: 로컬 개발 서버 시작
- `npm run build`: vinext 빌드 결과 검증
- `npm test`: 스타터를 빌드하고 렌더링된 로딩 스켈레톤 검증
- `npm run db:generate`: 스키마 변경 후 Drizzle 마이그레이션 생성

## 더 알아보기

- [vinext 문서](https://github.com/cloudflare/vinext)
- [Drizzle D1 가이드](https://orm.drizzle.team/docs/get-started/d1-new)
