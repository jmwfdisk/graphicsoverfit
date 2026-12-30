# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

**그래픽스오버핏(Graphics Overfit)** 의 정적 HTML 웹사이트. 빌드 시스템이나 프레임워크 없이 순수 HTML, CSS, JavaScript로 구성. 공통 셸·스타일은 `assets/site.css`·`assets/site.js`가 맡고, 페이지 고유 스타일·스크립트는 각 HTML 안에 인라인으로 작성.

- 도메인: graphicsoverfit.co.kr (`CNAME`), 원격: `github.com/jmwfdisk/graphicsoverfit`
- 브랜드 경험 사이트는 별도 저장소(graphicsoverfit.com, iCloud `웹 제작/인터렉티브 그래픽스오버핏/`). 이 사이트는 카탈로그·스토어 담당.
- 이커머스: 자체 브랜드 스토어(`Shop/` + `api/`), 무신사, 네이버 스마트스토어(외부 링크)
- 루트에는 package.json, 번들러, 린터, 테스트 러너 없음 (`api/`만 npm 사용)
- `AGENTS.md`는 이 파일의 사본(Codex용, git 미추적). 이 파일을 고치면 `AGENTS.md`도 같이 갱신할 것 (첫 3줄의 제목·대상 도구만 다름).

## 개발 환경

```bash
python3 doc/dev_server.py        # http://localhost:8090 — 캐시 없는 미리보기 서버 (추천)
python3 -m http.server 8080       # 기본 서버. 캐시 지시를 안 보내 Safari가 예전 HTML을 다시 보여 줄 수 있음 (⌥⌘R 필요)
cd api && npm run dev             # 결제 Worker + 관리자 화면 로컬 (포트 8787, 관리자는 http://localhost:8787/admin/). 최초 1회 npm install && npm run db:local(스키마 + 기본 상품), .dev.vars는 .dev.vars.example 복사
cd api && npm run deploy          # Worker 배포 (= npx wrangler deploy). 시크릿은 npx wrangler secret put NAME
cd api && npm run db:remote       # 배포 D1에 schema.sql 적용 (CREATE TABLE IF NOT EXISTS 라 재실행 안전)
cd api && npm run add-admin       # 관리자 계정 추가·비밀번호 변경 (배포 DB, 대화형 — 사용자가 터미널에서 실행). 로컬 DB는 뒤에 -- --local
curl https://gof-shop-api.k-market-pages.workers.dev/health   # 배포 Worker 생존 확인
```

```bash
python3 tools/build-i18n.py            # 영문 · 일본어 페이지(/en/ , /ja/) 다시 만들기. 번역이 빠진 문구가 있으면 멈춘다
python3 tools/build-i18n.py --missing  # 번역이 빠진 문구만 나열 (--unused : 더는 안 쓰는 사전 항목)
```

`npm run dev`(wrangler dev)와 `wrangler deploy`는 이 맥에 `npx wrangler login`이 되어 있어야 한다(2026-12-16에 로그인함). 로그인이 풀리면 출력 없이 멈추거나 인증 오류가 나므로, 그때는 사용자에게 터미널에서 `cd api && npx wrangler login`을 부탁할 것.

브라우저 주소는 `localhost`로 접속할 것 — 사용자 맥의 `127.0.0.1:8080`에는 .com 사이트 서버가 따로 떠 있어 다른 사이트가 나온다. Worker CORS는 `localhost`·`127.0.0.1`의 모든 포트를 허용하므로 8090에서도 API 호출 가능.

빌드, 린트, 테스트 명령어는 존재하지 않습니다. 인라인 JS 문법 검증은 `<script>` 블록을 추출해 `node --check`로, 공용 스크립트는 `node --check assets/site.js`로 확인.

배포: `main` 브랜치 push → GitHub Pages 자동 배포 (graphicsoverfit.co.kr, 1~2분 소요). **push는 사용자가 로컬 확인 후 "배포"/"배포해줘"라고 할 때만** — 수정 후에는 로컬 미리보기로 보고하고 기다린다. push 후 `curl`로 라이브에 바뀐 문자열이 보일 때까지 폴링해 확인하고 보고. 방문자 캐시 때문에 최대 10분쯤 옛 화면이 보일 수 있음.

**화면 검증 방법** : 헤드리스 크롬 `--screenshot`은 가상 시간에서 CSS 전환이 멈춰 보이고 스크롤 연동·클릭 상태를 못 본다. 원격 디버깅(CDP)으로 실제 스크롤·클릭하며 캡처할 것(Node 24 내장 `WebSocket`으로 충분, 별도 패키지 불필요). 헤드리스 창은 500px보다 좁게 그리지 못하므로 실제 폰 폭은 실기기로 확인. 도구는 `doc/tools/`(git 미추적)에 있음 :

```bash
cd doc/tools && node sweep.mjs http://localhost:8090 1440      # 14개 페이지 가로 넘침·깨진 이미지·JS 오류·푸터·뱃지 일괄 점검
node doc/tools/snap.mjs <url> <폭> <out.png> [JS식]            # 한 장 캡처 + 값 확인
# cdplib.mjs : open(width,height) → goto / ev(JS 실행) / shot / errors / requests
```

CDP 직접 연결 시 `/json` 목록에서 `type === 'page'`를 골라야 함(첫 항목이 `browser_ui`면 innerHeight가 1). 토스 위젯을 부르는 주문서는 캡처가 2분 넘게 걸릴 수 있음.

## 문서와 git 추적 정책

새 세션은 `doc/개발일지.md`를 먼저 읽고 시작할 것 (변경 이력·현재 상태·미해결 항목). 작업 후 개발일지에 항목을 추가.

**의도적으로 git 미추적 유지** (저장소가 공개 배포용이므로 iCloud로만 공유): `doc/`, `AGENTS.md`, `이미지소스/`, 디자인 소스(`.psd`/`.psb`/`.pxm`/`.ai`), 각 폴더의 `test*.html`. `.gitignore`에는 `.vscode/`·`.DS_Store`·`api/.dev.vars`·`api/node_modules/`·`api/.wrangler/`만 등록되어 있으므로 **`git add -A`/`git add .` 금지** — 변경한 파일만 명시적으로 add.

## 재디자인 (2026-10-04 배포, 커밋 `f1df78f`)

레이아웃 구성은 antimetal.com 참고, 색·글씨·버튼은 graphicsoverfit.com 기준, 푸터는 사이트맵형. 14개 페이지 적용 후 `main`에 합쳐 배포함(`redesign` 브랜치는 로컬에 남아 있음). 이력·결정은 `doc/재디자인_계획.md`·개발일지.

- 백업 : 태그 `backup-2026-10-04-pre-redesign` (재디자인 전 `main`, 검정 테마·사이드바 구조). 2차 샘플(사이드바 유지안)은 `doc/samples/v2-sidebar/`.
- 옛 구조 그대로 남은 페이지 : `Brand Culture/Brand Culture.html`, `Concept art/Concept art.html` (메뉴·사이트맵에서 연결하지 않음. 살릴 때 새 틀로 다시 만들 것).

## 사이트 구조

```
index.html                              # 메인 : 히어로(한 번 재생 후 멈추는 GIF) · 제품 4칸 · 컬렉션 스크롤 연동 · 2027 Collection 띠 · 룩북 · FAQ · 프로모 팝업
기본페이지.html                          # 최소 페이지 템플릿 (새 페이지는 이걸 복사)
NewTrending/new-arrivals.html           # 제품 그리드 + 상세 모달
NewTrending/limited-edition.html
NewTrending/Upcoming Collection.html    # 2027 Collection 배너 + 출시 예정 카드 5개(시즌 순 : 여름 → 가을 → 겨울, 한정판은 LIMITED 뱃지) + 상세 모달 + 안내 문구
look book/Curator.html                  # 큐레이터 사진 그리드 + 확대 모달(착용 제품 링크)
look book/Model.html                    # "COMING SOON" 안내만
Shop/Shop.html                          # 스토어 목록 + 상세 모달(옵션·장바구니). ?p=상품id 로 바로 열림
Shop/checkout.html                      # 주문서 + 토스 결제위젯
Shop/success.html, fail.html            # 결제 결과
Shop/login.html                         # 회원 로그인·가입 (카카오 · 구글. 비밀번호 없음). 로그인 뒤 #ticket / 처음이면 #join 으로 돌아옴
Shop/mypage.html                        # 마이페이지 (적립금·쿠폰·코드 등록·주문 내역·내 정보·광고 수신·탈퇴). 로그인 안 했으면 login.html 로
Shop/order.html                         # 비회원 주문 조회 (주문번호 + 연락처 → 상태·송장·취소 금액, 반품 접수로 연결). ?orderId= 로 주문번호 미리 채움
Shop/return.html                        # 교환·반품 접수 (주문 조회 → 접수 → 완료)
Shop/terms.html, privacy.html           # 약관·개인정보처리방침
en/ , ja/                               # 영문 · 일본어 페이지 (생성물 — 직접 고치지 말 것. 아래 "영문 · 일본어 페이지" 참고)
i18n/strings.json                       # 번역 사전 (한국어 → en · ja)
tools/build-i18n.py                     # 영문 · 일본어 페이지 생성기 (파이썬 표준 라이브러리만)
assets/site.css, site.js                # ★ 공용 스타일·셸 (전 페이지). 같은 폴더의 `site 2.css`·`site 2.js`는 옛 사본(미추적) — 참조·수정 금지
Shop/config.js, products.js, cart.js    # ★ 공용 스크립트 (설정·사업자 정보 / 상품 목록 로더 / 장바구니)
Shop/member.js                          # 회원 로그인 상태 (`GOFMember` — 토큰 보관·API 호출·로그아웃). 회원 기능을 쓰는 페이지만 config.js 다음에 로드
image/                                  # 루트 공용 이미지 (mainlogo2.png = 메뉴 로고, 슬라이더, 팝업)
robots.txt, sitemap.xml                 # 검색엔진용. 사이트맵에는 검색에 나와야 할 페이지만(메인·스토어·제품·룩북·약관) — 그런 페이지를 새로 만들면 여기에 추가.
                                        # 검색에서 뺄 페이지(주문서·결제 결과·로그인·마이페이지·주문 조회·반품·옛 구조 페이지·템플릿)는 robots.txt 가 아니라 각 페이지의 `<meta name="robots" content="noindex">`. `index.html`의 `google-site-verification`·`naver-site-verification` 태그는 지우지 말 것(구글 로그인 브랜딩 인증·검색 등록의 소유 확인)
api/                                    # Cloudflare Worker + D1 (결제·주문·반품 API + 상품 DB + 관리자 페이지). GitHub Pages가 서빙해도 무해
api/public/admin/                       # 관리자 화면 (Worker가 /admin/ 으로 서빙. index.html·admin.css·admin.js)
```

각 섹션 폴더는 자체 `image/` 디렉토리를 가짐.

## 아키텍처

### 공통 셸 (`assets/site.js`가 주입)

페이지에는 빈 자리만 두고 site.js가 채운다. **메뉴·사이트맵 링크는 `assets/site.js` 한 곳에서만 수정**하고, 링크·로고 경로는 스크립트 위치 기준으로 자동 계산되므로 페이지 깊이에 맞춰 고칠 필요가 없다.

```html
<link rel="stylesheet" href="…/assets/site.css" />
…
<div id="site-header"></div>
<main id="main"><section class="section section--first"> … </section></main>
<div id="site-footer"></div>
<script src="…/Shop/config.js"></script>
<script src="…/Shop/cart.js"></script>
<script src="…/assets/site.js"></script>   <!-- 반드시 마지막, 동기 로드 -->
```

- **로드 순서가 중요** : site.js가 동기 실행으로 푸터(`[data-legal-footer]`)와 `.cart-badge` 자리를 만든 뒤, config.js·cart.js의 `DOMContentLoaded` 핸들러가 그 자리를 채운다. site.js를 `defer`/`async`로 바꾸거나 앞에 두면 사업자 정보·뱃지가 비게 된다.
- **상단 메뉴** `.top-nav` : 떠 있는 캡슐 3개 — 왼쪽 드롭다운(Look Book / New & Trending / Shop, `MENU` 배열. Shop 아래에 BRAND Store · 주문 조회 · MUSINSA Store), 가운데 로고(`.nav-brand`, 스크롤 60px 넘으면 `.scrolled`로 로고만 남김 — `--spring` 곡선으로 폭 전환), 오른쪽 Login(로그인 상태면 My → 마이페이지, `[data-member-link]`) + Cart 뱃지 + Brand store. 768px 이하는 `☰ Menu` → `.mobile-menu` 패널.
- **구역 이동 버튼** `.jump` : `main` 바로 아래 `<section>` 단위로 위·아래 이동 → 본문 구역은 `main > section`으로 둘 것.
- **푸터** : 큰 브랜드 글씨 + 사이트맵 4칸(Shop / Explore / Brand / Coming soon) + 법정 표시(`GOF_legalFooterHTML`) + © 줄. Brand Culture는 graphicsoverfit.com 새 탭, Concept art·Design Studio는 "Coming soon" 칸(링크 없음).

### 영문 · 일본어 페이지 (`/en/` , `/ja/`)

카탈로그 7페이지(메인 · New Arrivals · Limited Edition · Upcoming Collection · 룩북 2개 · 스토어 목록)만 영 · 일로 있다. 주문서 · 회원 · 주문 조회 · 반품 · 약관 · 메일은 한국어 전용이고, **해외 손님의 구매는 MUSINSA Global(JP · US)로 보낸다**(해외 직접 판매는 하지 않음 — `doc/다국어_구축계획.md`).

- **한국어 페이지가 원본.** `/en/` · `/ja/`의 HTML은 `tools/build-i18n.py`가 만든 것이라 직접 고치지 않는다. 한국어 페이지의 글자를 고치거나 더하면 `i18n/strings.json`에 번역을 넣고 생성기를 돌린 뒤 **한국어 · 영 · 일 파일을 함께 커밋**한다. 사전에 없는 한국어가 있으면 생성기가 그 문구를 나열하고 멈춘다.
- 사전 : `segments`(한국어 한 덩어리 — 태그 · 따옴표 · 줄바꿈 · `{}`에서 끊긴다. 앞의 `&nbsp;` · `•`는 빼고 적는다), `phrases`(태그나 `${…}`가 섞인 구절 — 원문과 글자 그대로 일치), `pages`(특정 페이지에서만 다르게). `segments`의 번역 값에는 꺾쇠 · 큰따옴표 · 작은따옴표 · 백틱 · 중괄호를 쓸 수 없다(작은따옴표는 `’`).
- 생성기가 하는 일 : 글자 치환, `<html lang>`, 상대 경로(이미지 · CSS · 스크립트는 루트의 것을 그대로 참조), 번역된 페이지끼리의 링크를 같은 언어로, `hreflang` · `canonical`, 한국어 주석과 `<!-- ko-only --> … <!-- /ko-only -->` 구간 제거, 검색 등록 확인 태그 제거.
- 화면 동작이 달라지는 부분은 실행 중에 가른다 : `Shop/config.js`의 `GOF_LANG`(`ko`·`en`·`ja`, `<html lang>` 기준)과 `GOF_INTL`(해외 전용 문구 · MUSINSA Global 주소, 한국어면 `null`). 스토어 모달은 `GOF_INTL`이면 수량 · 합계 · 장바구니 · 바로 구매를 숨기고 "MUSINSA Global에서 구매" 버튼을 보인다. `assets/site.js`는 영 · 일에서 Login · Cart · 주문 조회 · Admin을 빼고 메뉴 링크를 같은 언어로 보낸다.
- 언어 전환 : 오른쪽 캡슐의 `KR/EN/JP` 드롭다운(`.nav-lang`), 768px 이하는 ☰ 메뉴 안, 푸터 © 줄. 브라우저 언어로 자동 이동시키지 않고, 한국어 페이지에 처음 온 외국어 브라우저에 왼쪽 아래 안내(`.lang-hint`)를 한 번 보인다(`localStorage["gof_lang"]`).
- 번역된 페이지 목록은 **두 곳** : 생성기의 `PAGES`와 `assets/site.js`의 `I18N_PAGES`(어긋나면 생성기가 멈춘다). 페이지를 추가하면 한국어 원본에 `hreflang` 4줄, `sitemap.xml`에 영 · 일 주소도 넣는다.
- 상품 : 이름 · 가격은 세 언어 공통. 한 줄 설명 · 소재 · 상세 설명의 번역은 D1 `products.i18n_json`(관리자 상품 편집의 "영문 · 일본어 페이지" 칸, 비우면 한국어). 색상 이름과 공통 안내 문구는 `Shop/products.js`의 `GOF_PRODUCT_TEXT`가 바꾼다 — **색상 이름의 원본은 한국어**(장바구니 · 품절의 키)이므로 화면에는 `GOF.colorLabel(c)`로만 보이고, 비교는 `dataset.color` 같은 원본 값으로 한다.
- 일본어 번역은 원어민 검토를 받지 않은 초안이다.

### 공용 스타일 (`assets/site.css`)

| 토큰 | 값 |
|---|---|
| `--paper` / `--ink` | `#f3f1e9` 배경 / `#20231e` 글자·테두리 |
| `--green` / `--orange` | `#d3ef7a` 포인트 / `#f26b38` 강조·포커스·오류 |
| `--line` / `--muted` / `--soft` | `#c9cbc1` 구분선 / `#54584c` 보조 글자 / `#8d8d83` 비활성 |
| 글씨 | Arial + Apple SD Gothic Neo. 제목은 굵기 950·좁은 자간(`.display`, `--md`, `--sm`), 작은 라벨은 고정폭 대문자(`.label`) |
| `--spring` | 스프링 곡선(`linear()`, 미지원 브라우저는 `cubic-bezier`) |

부품 : `.wrap`(가운데 1240px) · `.section`(`--first`는 상단 메뉴만큼 여백) · `.rule`(점선 구분) · `.section-head`(번호 라벨 + 왼쪽 제목/오른쪽 설명, `--action`은 오른쪽에 버튼) · `.pill`(`--solid`, `--sm`) · `.bracket`(모서리 괄호 점선 상자)·`.btn-bracket` · `.chip`(이미지 위 캡션) · `.log-grid`/`.log-card` · `.product-grid`/`.product` · `.modal`(+ `#productModal` 전용 배치) · `.band`(어두운 띠)·`.window` · `.faq` · `.shop-form`(폼)·`.card-box`·`.btn-full` · `.doc`(약관 문서).

브레이크포인트 : **768px**(메뉴·여백·모달), 900px(메인 2단 → 1단, 주문서, 푸터), 1000px(`.log-grid` 4 → 2칸).

**클래스 이름 충돌 주의** : `.chip`은 공용(이미지 캡션)이라 `Shop.html`의 옵션 버튼은 `.chips .chip`으로 되돌려 쓴다. 제품 모달 전용 규칙은 `#productModal`로 한정되어 있고, 룩북 모달은 `.lb-*` 클래스를 쓴다. 새 클래스를 만들 때 site.css와 겹치는지 확인할 것.

**`hidden` 속성 주의** : `display: flex`·`grid` 등을 준 요소는 `hidden`을 붙여도 그대로 보인다. JS로 `el.hidden`을 켜고 끄는 요소에는 `.클래스[hidden] { display: none; }`을 함께 둘 것(로그인 버튼 `.sso`, 주문서 `.summary .line`에 적용됨). 확인은 `el.hidden` 값이 아니라 `offsetParent`나 캡처로.

### 링크 경로 규칙

본문 안의 링크·이미지는 상대 경로(`./`, `../`). 하위 폴더 페이지는 `../assets/site.css`, `../Shop/config.js` 형태. 메뉴·푸터·로고 경로는 site.js가 처리.

### 페이지별 JS

| 기능 | 위치 | 핵심 로직 |
|---|---|---|
| 목록 ↔ 그림 전환 | `index.html` | `[data-switcher]` 안의 `a[data-key]`를 켜면 같은 key의 `figure`/`img`가 보임. `scroll`은 IntersectionObserver(화면 가운데, 900px 초과만)+마우스·포커스, `hover`는 마우스·포커스만. 컬렉션(`.story`)·큐레이터(`.roster`) 둘 다 `scroll` |
| 프로모 팝업 | `index.html` | `#promo-popup`, `localStorage` `gof_popup_ts`(24시간 비표시), `POPUP_ENABLED` 스위치(현재 false), `showGofPopup()` 전역 헬퍼 |
| 제품 상세 모달 | `NewTrending/*.html` | 인라인 `onclick="showModal([이미지경로...], 제목, 설명HTML)"`. 이미지 배열은 모바일 크롭(`-m*`)을 앞에, 원본 `-f`/`-b`를 뒤에. 제목이 스토어 상품 이름(`GOF.shortName`, 앞의 `[BASIC]` 등 제외)과 같으면 "브랜드 스토어에서 구매" 버튼 표시 |
| 제품 카드 hover | `.product` 공용 | `img.back`이 있으면 hover 시 앞면 ↔ 뒷면 |
| 룩북 갤러리 모달 | `look book/Curator.html` | `galleryMap[key]`·`productInfo[key]` ↔ `img.gallery-item[data-gallery=key]`. 스와이프(50px, `swipeStarted` 가드), ESC |
| 룩북 그리드 페이지네이션 | `look book/Curator.html` | **IIFE로 즉시 실행** — 인라인 `onclick`이 `window.prevGridSlide/nextGridSlide`를 참조하므로 DOMContentLoaded로 감싸지 말 것. 8개씩, 한 묶음뿐이면 CSS가 화살표·도트를 숨김 |

### Shop / api (자체 스토어 + 관리자 페이지)

- 계획·결정 이력: `doc/Shop_직접구매_토스페이먼츠_연동계획.md`, `doc/관리자페이지_구축계획.md`. 결제는 토스페이먼츠 결제위젯 v2, 승인은 Worker가 수행.
- **상품의 원본은 D1 `products` 테이블 하나** (관리자 페이지에서 편집). 스토어 화면은 `GET /products`로 읽고, 서버의 주문 금액 계산(`catalog.js` `priceItems`)도 같은 테이블을 읽는다. **상품·가격·품절을 코드에서 고치지 말 것** — `Shop/products.js`는 목록을 받아 화면용 모양으로 바꾸는 로더일 뿐이다. 서버는 클라이언트가 보낸 금액을 무시한다.
- **방문 분석** : 세 갈래다. ① 자체 집계 — `Shop/config.js`가 모든 페이지에서 `POST /t`로 한 줄을 보내고(`api/src/stats.js`, 쿠키 없음, D1 `stats_daily`에 날짜 · 종류 · 항목별 횟수만 쌓음. 하루 방문자는 그날만 쓰는 임의 값 + IP + 브라우저 정보의 해시로 구분하고 다음 날 지운다), 관리자 화면 "방문 분석"(`#stats`, `GET /admin/api/stats`)이 이것과 `orders`를 읽는다. ② GA4 ③ 네이버 애널리틱스 — `Shop/config.js`의 `GOF_ANALYTICS`에 측정 ID를 넣으면 켜진다(빈 값이면 불러오지 않고, localhost에서도 안 불러온다). 이벤트는 `GOF_track(이름, 값)` 하나로 자체 집계와 GA4에 같이 보낸다 : `view_item` · `add_to_cart`(스토어 모달) · `begin_checkout`(주문서) · `purchase`(결제 완료) · `global_click`(MUSINSA Global 버튼). 새 이벤트 이름은 `stats.js`의 `EVENTS`에도 넣어야 받는다. `?notrack=1`로 한 번 열면 그 브라우저의 방문은 세지 않는다. 헤드리스 크롬(`navigator.webdriver`, UA의 Headless)은 집계에서 빠지므로 CDP로 시험할 때는 UA와 `webdriver`를 덮어써야 한다. 수집 항목을 바꾸면 `Shop/privacy.html` 4 · 8항도 고칠 것.
- Worker 모듈(`api/src/`) : `index.js`(라우팅 + 손님용 라우트) · `admin.js`(관리자 API) · `catalog.js`(상품 조회·금액 계산·상품 저장 검증) · `toss.js`(토스 호출·취소·상태 변환) · `members.js`(회원 로그인·마이페이지 API·쿠폰/적립금 계산과 예약) · `admin-members.js`(관리자의 회원·쿠폰·혜택·광고 메일 API) · `auth.js`(해시·토큰 도구) · `notify.js`(Resend 메일, 솔라피 알림톡 — 키 없으면 로그만. 2026-12-17 현재 메일은 실제 발송, 알림톡은 미연동. 발신 `support@graphicsoverfit.com`은 발신 전용이고 답장·관리자 알림은 `ADMIN_EMAIL`·`REPLY_TO`로 간다) · `util.js`(공용 도구·요청 제한).
- 손님용 라우트 : `GET /products`(60초 캐시), `GET /img/:id`(올린 사진), `POST /orders`, `/payments/confirm`, `/webhooks/toss`, `GET /orders/lookup`(주문 조회·반품 접수 공용 — 상태·송장·취소 금액·배송지·입금 계좌), `POST /returns`, `POST /t`(방문 집계), `GET /health`. 요청 제한 : IP당 10분에 주문 생성 20회·승인 시도 30회(429 `TOO_MANY_REQUESTS`), 주문 조회는 5회 틀리면 10분 차단(IP 기준 + 주문번호 기준 — `util.js`의 `attempt`·`failedAttempt`·`clearAttempts`, 관리자 로그인도 이메일 기준으로 같은 방식). 이미 결제된 주문의 `/payments/confirm`은 저장된 결제 키와 같은 요청에만 주문 내용을 돌려준다(`ALREADY_PROCESSED`). **매일 03:00(한국 시간) 예약 작업**(`wrangler.toml` `[triggers]`, `index.js` `scheduled`)이 30일 지난 미결제 주문(`READY`·`FAILED`)과 지난 요청 제한 기록을 지운다 — 로컬 시험은 `npx wrangler dev --test-scheduled` 후 `curl "localhost:8787/__scheduled?cron=0+18+*+*+*"`. IPv6는 /64 단위로 한 IP로 친다. 승인 실패는 주문을 `FAILED`로 닫지 않고 `READY`로 둔다(재시도 허용).
- **관리자 페이지** : 배포 주소 `https://gof-shop-api.k-market-pages.workers.dev/admin/`. 짧은 주소 `graphicsoverfit.co.kr/admin`(루트 `admin/index.html`이 그리로 넘김). 푸터 © 줄에 작은 `Admin` 링크(`.footer-admin`, `assets/site.js`)가 이 짧은 주소로 간다. 화면은 `api/public/admin/`(wrangler `[assets]`), API는 `/admin/api/*`.
  - 로그인 : 이메일 + 비밀번호(PBKDF2 해시, D1 `admins`) → HttpOnly·SameSite=Strict 세션 쿠키 12시간(`admin_sessions`, 토큰은 해시로 저장). 로그인 시도 IP당 10분 10회. 계정은 `npm run add-admin`으로만 만든다(시크릿 `ADMIN_TOKEN`·옛 `/admin/cancel`은 없앴다).
  - 값을 바꾸는 요청은 같은 출처 + `X-GOF-Admin: 1` 헤더 필수, 관리자 API에는 CORS 허용 헤더를 붙이지 않는다. 바꾼 내용은 `admin_log`에 남는다.
  - `api/public/_headers`의 CSP가 **인라인 스크립트·인라인 style 속성을 막는다** → 관리자 화면에는 `style="…"`·`onclick="…"`를 쓰지 말고 `admin.css` 클래스와 `addEventListener`를 쓸 것. 화면에 넣는 값은 모두 `esc()`.
  - 회원 메뉴 : 회원관리(검색·광고 수신 필터·상세에서 적립금 조정·쿠폰 지급·메모), 쿠폰 · 혜택(쿠폰 만들기·중지·전체/수신 동의 회원에게 지급, 적립률·최소 사용 적립금·가입 적립금·가입 쿠폰), 메일 발송(광고 메일 — 시험 발송, 수신 동의 회원에게 발송, 기록).
  - 기능 : 주문 목록(탭·검색·CSV)·상세(발송 처리 → 고객에게 메일·알림톡, 메모, 전액·부분 취소 → 고객에게 취소 안내 메일), 교환·반품(승인·거절·교환 완료·환불 → 환불 안내 메일), 상품(추가·수정·삭제·사진 올리기·색상×사이즈 품절·한정 판매 종료일), 스토어 설정(안내 문구·메인 제품 칸·변경 기록).
- **회원 (카카오 · 구글 로그인, 비밀번호 없음)** : 사이트와 API의 도메인이 달라 쿠키 대신 **Bearer 토큰**을 쓴다(브라우저 `localStorage["gof_member"]`, 서버에는 해시만 `member_sessions`, 30일). 흐름 : `GET /auth/{kakao|google}/start?origin=` → 제공자 → `/auth/{…}/callback` → `Shop/login.html#ticket=`(기존 회원, `POST /auth/exchange`) 또는 `#join=`(처음, `POST /auth/join` — 이름·연락처·이메일 + 만 14세·약관·개인정보 필수 동의, 광고 수신 선택). 같은 이메일이면 카카오·구글이 한 회원으로 묶이는데, **양쪽 모두 제공자가 확인해 준 이메일일 때만**이다(`members.email_verified` — 회원이 직접 적거나 고친 이메일은 0. 남의 이메일을 적어 둔 계정에 그 이메일의 주인이 붙는 것을 막는다). 키(`KAKAO_REST_API_KEY`, `GOOGLE_CLIENT_ID`·`GOOGLE_CLIENT_SECRET`)가 없는 방법은 버튼이 숨겨진다. 로컬은 `.dev.vars`의 `DEV_LOGIN=1`로 가짜 시험 회원 로그인(`login.html?as=숫자`로 열어야 버튼이 보인다. localhost 전용 — 배포 환경에 넣지 말 것).
  - 회원 라우트 : `GET/POST /me`, `/me/orders`, `/me/points`, `POST /me/coupons`(코드 등록), `/me/withdraw`, `/auth/logout`, `GET /unsubscribe`(메일의 수신 거부 링크).
  - **할인** : 주문서가 `Authorization` + `memberCouponId`·`pointsUse`를 보내면 서버가 할인액을 계산하고(`prepareDiscount`), `orders.amount`는 **할인 뒤 실제 결제 금액**, 내역은 `orders.discount_json`. 쿠폰·적립금은 **주문을 만들 때 잡아 두고**, 같은 회원이 새 주문을 만들거나 30분이 지나면 풀린다(풀린 주문의 승인은 `DISCOUNT_EXPIRED`로 거절). 결제 완료 시 구매 적립(`onOrderPaid`, 실결제액 × 적립률), 전액 취소·실패 시 쿠폰·적립금 반환 + 구매 적립 회수(`onOrderClosed`). **부분 취소·반품 환불은 자동 조정 없음** — 관리자가 회원관리에서 직접 반영.
  - 혜택 값은 `settings`의 `member` 키(적립률 0~20%, 최소 사용 적립금, 가입 적립금, 가입 쿠폰). 쿠폰 조건은 만든 뒤 못 고친다(중지 후 새로).
  - 광고 메일 : 제목에 "(광고)" 자동, 본문 아래 발신자·수신 거부 링크, 한국 시간 21~08시 발송 차단, 한 번에 300명까지.
- 주문 상태 : `READY`(결제 전) → `PAID`(발송 대기) → `SHIPPED`(발송 완료) / `WAITING_DEPOSIT`(가상계좌 입금 대기) / `CANCELED` / `FAILED`. 부분 취소는 상태를 바꾸지 않고 `payment_json.cancels`에만 남는다. `SHIPPED`는 토스가 모르는 상태라 `statusFromToss(p, current)`가 유지한다.
- 상품 규칙 : 품절은 색상별 사이즈 배열(`sold_out_json`) — 전 색상 품절이면 카드에 SOLD OUT 덮개, 선택 색상이 전 사이즈 품절이면 모달의 장바구니·바로 구매 비활성, 모달은 품절이 아닌 첫 색상을 기본 선택. **한정 판매 종료일(`limited_until`)은 그날까지 팔고, 지나면 서버가 `SALE_ENDED`로 주문을 거절**하고 화면은 "판매 종료"로 바뀐다(한국 시간 기준). 종료된 상품에 무신사 상품 번호가 있으면 한국어 스토어는 카드 덮개에 "판매 종료" 대신 "판매 중지" + 작은 글씨 "무신사 한정 수량 판매 (재고에 한해)"를 보이고, 모달에는 "무신사 단독 판매" 안내와 "무신사에서 구매" 버튼을 보인다(`Shop.html` `musinsaOnly` — 무신사에서도 판매가 끝나면 관리자 화면에서 무신사 상품 번호를 비울 것). 종료 전에는 카드 이미지 상자 하단 중앙·모달 가격 아래에 종료 알약(768px 이하에서는 연도를 뺀 `.limited-short`). 무신사 상품 번호가 없으면 모달의 무신사 링크 숨김. 숨김(`HIDDEN`) 상품은 스토어·메인 어디에도 안 나오고 주문도 안 된다.
- 상품 사진 : 사이트에 있는 파일은 `Shop/image/…` 같은 사이트 기준 경로로, 관리자가 올린 사진은 D1 `images` 테이블에 저장되어 `/img/ID`로 서빙된다(R2는 계정에서 꺼져 있어 쓰지 않음. 화면에서 긴 변 1400px JPEG로 줄여 올리고 서버 한도 1.5MB). 설명은 일반 글(한 줄 = 한 항목)로 저장하고 `products.js`가 공통 문구·사이즈표와 합쳐 HTML로 만든다.
- 메인 `index.html` 제품 칸은 설정의 `featured`대로 다시 그린다(HTML에 적힌 4칸은 상품 목록을 못 받았을 때의 기본값). 스토어 제목 아래 안내 문구(`#storeNotice`)도 설정값이고 비우면 사라진다.
- D1 테이블 : `orders`·`returns`·`lookup_attempts`·`rate_limits`·`stats_daily`·`stats_visitors`(방문 집계)·`products`(`i18n_json` = 영 · 일 번역)·`images`·`settings`·`admins`·`admin_sessions`·`admin_log`, 회원용 `members`·`member_sessions`·`auth_tickets`·`coupons`·`member_coupons`·`point_log`·`campaigns`. 새 DB는 `schema.sql` + `seed-products.sql`(기본 상품 5개). **`schema.sql`을 바꾸면 `npm run db:remote` → `npm run deploy` 순서**, 기존 테이블에 열을 더할 때는 `migrate-*.sql`을 따로 만들어 한 번만 실행(`ALTER TABLE`은 재실행하면 오류).
- Worker 설정 : 비밀 아닌 값(`ALLOWED_ORIGINS`, `ADMIN_EMAIL`, `REPLY_TO`, `MAIL_FROM`, `SITE_URL`)은 `api/wrangler.toml` `[vars]`, 시크릿 이름 목록은 같은 파일 주석에 있음(발송 안내 알림톡은 `KAKAO_TEMPLATE_SHIP`).
- `Shop/config.js`: `API_BASE`는 localhost면 `http://localhost:8787`(wrangler dev), 아니면 배포된 `https://gof-shop-api.k-market-pages.workers.dev`. `TOSS_CLIENT_KEY`만 여기 둔다. **시크릿 키는 `api/.dev.vars`(git 미추적)·`wrangler secret`에만**.
- `Shop/products.js` 사용법 : `GOF.ready.then(() => { … GOF_PRODUCTS … })`. 브라우저에 보관해 둔 목록(`localStorage["gof_products_v1"]`)으로 먼저 그리고, 새 목록이 오면 `gof:products` 이벤트가 난다. 금액이 중요한 주문서는 `GOF.fresh`(서버 응답)를 기다린다. `config.js` 다음, `cart.js` 앞에 로드.
- 장바구니: `localStorage["gof_cart"]` = `[{id,color,size,qty}]`. 전 페이지가 `Shop/cart.js`를 로드해 상단 메뉴의 `.cart-badge`를 채움. 주문서는 스토어에서 내려간 상품을 장바구니에서 자동으로 뺀다.
- 시크릿은 `npx wrangler secret put TOSS_SECRET_KEY` 등으로 등록하고, 토스 개발자센터에 웹훅 `/webhooks/toss`(PAYMENT_STATUS_CHANGED)를 등록한다.
- `.com` 사이트가 `Shop/Shop.html`, `Shop/Shop.html?p=essential-logo-tee`로 링크하므로 이 주소 체계와 기존 상품 id를 바꾸지 말 것(관리자 화면도 id 수정은 막아 두었다).

## 주요 패턴

**제품 이미지 파일명:** `NewTrending/image/{new|limit|up}/{type}-{num}-{face}[-{variant}].png`
- `new-01-f.png` (앞면), `new-01-b.png` (뒷면)
- FACE: `f` / `b`, VARIANT: `w` (화이트), `m1`–`m5` (모바일 크롭)
- 제품 사진은 흰 배경으로 맞춘다 (`up/up-0{1,2}-{f,b}.jpg`는 투명 PNG 원본을 흰 배경 1000×1000으로 내보낸 것). 원본 위치·배경 제거 방법·실패 사례는 `doc/개발일지.md` 상단 "제품 사진 넣는 법" 참고 — 결과를 캡처로 보여 주고 확인받은 뒤 반영. 스토어 상품 사진은 관리자 페이지에서 올릴 수도 있다.
- 사이즈표: `NewTrending/image/size-sp.png`, `size-youth.png` — 투명 바탕에 밝은 선이라 어두운 판 위에 올려야 보임.

**룩북 이미지:** `look book/image/{모델명}/{n}.jpg` 폴더 단위. 폴더명은 ASCII만 사용 (과거 한글·콜론 포함 폴더명이 GitHub Pages에서 깨져 변경한 이력 있음).

## 외부 링크 (HTML·site.js에 하드코딩)

- Instagram: https://www.instagram.com/graphicsoverfit/
- 브랜드 사이트 (Brand Culture): https://graphicsoverfit.com
- 회원 로그인·검색 등록 콘솔 (사용자 계정으로만 접근) : 카카오 개발자 콘솔(앱 ID 1698896), Google Cloud 프로젝트 `graphicsoverfit`(OAuth 클라이언트·브랜딩), Google Search Console, 네이버 서치어드바이저. Redirect URI는 `https://gof-shop-api.k-market-pages.workers.dev/auth/{kakao|google}/callback` — Worker 주소나 이 경로를 바꾸면 두 콘솔에서도 바꿔야 한다
- 무신사 KR: https://www.musinsa.com/brand/graphicsoverfit/products?categoryCode=001001&gf=A
- 무신사 Global JP/US (index FAQ·팝업): https://global.musinsa.com/{jp|us}/brands/graphicsoverfit
- 네이버 스마트스토어 제품 링크 (Curator 룩북): https://smartstore.naver.com/gomgomgirl/products/{id}

## 문구 작성 규칙 (사용자 지시, 2026-09-28)

- **콜론은 앞뒤 모두 띄어쓴다**: `시행일 : 2026-10-01`, `주문번호 : GOF-…`. 화면 문구, 약관·방침, 알림 메일·알림톡 본문 등 사용자에게 보이는 모든 텍스트에 적용. CSS·JS 코드와 URL은 제외.
- 사업자 정보(상호·대표·주소·전화·사업자등록번호·통신판매업신고·책임자·시행일)는 `Shop/config.js`의 `GOF_BUSINESS` 한 곳에서만 관리. 페이지에는 `<span data-biz="키">`로 참조.
- 코드 주석에는 요청 출처·날짜("사용자 요청으로" 등)를 적지 않는다. 그런 이력은 `doc/개발일지.md`에만.
- 배송·교환 정책 문구는 여러 곳에 있다 : `index.html` FAQ, `Shop/Shop.html` 모달의 "배송 · 교환/반품 안내", `Shop/checkout.html` 동의 문구, `Shop/return.html`, `Shop/success.html`, `api/src/notify.js`(주문·발송·반품 메일). 정책이 바뀌면 전부 함께 고칠 것. 회원·쿠폰·적립금 규칙은 `Shop/terms.html` 제14~16조와 `Shop/privacy.html`에도 적혀 있다.

## 참고 사항

- **한글 파일명·경로는 NFD(자모 분해)로 저장됨** — 도구로 한글 문자열을 검색/치환하면 NFC와 매칭 실패할 수 있으니 라인 번호 기반 편집이나 python 스크립트로 우회. `grep`도 한글 패턴은 실패할 수 있음.
- iCloud 폴더라 `git status`·`git grep` 같은 전체 탐색 명령이 느리거나 멈출 수 있다. 파일을 지정해서 실행.
- 모든 콘텐츠(제품, 룩북, 텍스트)는 하드코딩. CMS나 데이터 레이어 없음.
- Shop 결제·반품 정책: 배송비 무료, 단순 변심 교환·반품 왕복 6,000원 고객 부담(`RETURN_SHIPPING_FEE`), 무신사와 재고 공유(수량 관리 없이 관리자 페이지에서 품절만 수동 전환).
- 디자인 소스(`.psd` 등)는 일부 저장소에 포함되어 있으나 HTML에서 참조하지 않음.
