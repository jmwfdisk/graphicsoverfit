#!/usr/bin/env python3
"""영문 · 일본어 페이지 생성기.

한국어 페이지가 원본이다. 이 스크립트가 한국어 글자를 번역 사전(i18n/strings.json)의 값으로 바꾸고
경로 · 언어 표시를 맞춰 /en/… , /ja/… 에 쓴다. 생성된 HTML 은 직접 고치지 말 것.

    python3 tools/build-i18n.py            # /en/ , /ja/ 다시 만들기 (번역이 빠진 문구가 있으면 멈춘다)
    python3 tools/build-i18n.py --missing  # 번역이 빠진 문구만 나열
    python3 tools/build-i18n.py --unused   # 사전에 있지만 더는 쓰이지 않는 문구 나열
"""
import json, os, posixpath, re, sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SITE = "https://graphicsoverfit.co.kr"
LANGS = {"en": "en", "ja": "ja"}                       # 폴더 이름 → <html lang>
PAGES = [                                              # 번역하는 페이지 (사이트 루트 기준)
    "index.html",
    "NewTrending/new-arrivals.html", "NewTrending/limited-edition.html", "NewTrending/Upcoming Collection.html",
    "look book/Model.html", "look book/Curator.html",
    "Shop/Shop.html",
]
HANGUL = re.compile(r"[가-힣]")
# 한국어 글자가 들어 있는 한 덩어리 : 태그 · 따옴표 · 줄바꿈 · 중괄호에서 끊는다
SEGMENT = re.compile(r"[^<>\"'`\n{}]*[가-힣][^<>\"'`\n{}]*")


PREFIX = re.compile(r"^(?:&nbsp;|\s)*(?:•\s*)?")       # 들여쓰기 · 불릿은 번역 대상에서 뺀다


def strip_comments(text):
    """국내 전용 구간(<!-- ko-only --> … <!-- /ko-only -->)과 한국어가 들어 있는 주석을 지운다."""
    text = re.sub(r"<!-- ko-only -->.*?<!-- /ko-only -->", "", text, flags=re.S)
    text = re.sub(r"<!--.*?-->", lambda m: "" if HANGUL.search(m.group(0)) else m.group(0), text, flags=re.S)
    text = re.sub(r"/\*.*?\*/", lambda m: "" if HANGUL.search(m.group(0)) else m.group(0), text, flags=re.S)
    text = re.sub(r"(^|[ \t;{},)])//[^\n]*", lambda m: m.group(1).rstrip(" \t") if HANGUL.search(m.group(0)) else m.group(0), text, flags=re.M)
    return text


def key_of(segment):
    return re.sub(r"\s+", " ", segment).strip()


def load_dict():
    with open(os.path.join(ROOT, "i18n", "strings.json"), encoding="utf-8") as f:
        return json.load(f)


def translate(text, page, lang, table, missing, used):
    """phrases(태그 · 따옴표를 포함한 긴 구절)를 먼저 바꾸고, 남은 한국어 덩어리를 segments 로 바꾼다."""
    phrases = table.get("phrases", {})
    for src in sorted(phrases, key=len, reverse=True):
        if src in text:
            used.add(("phrases", src))
            text = text.replace(src, phrases[src][lang])
    per_page = table.get("pages", {}).get(page, {})
    segments = table.get("segments", {})

    def swap(m):
        whole = m.group(0)
        head = PREFIX.match(whole).group(0)
        raw = whole[len(head):]
        k = key_of(raw)
        entry = per_page.get(k) or segments.get(k)
        if entry is None or lang not in entry:
            missing.setdefault(k, set()).add(page)
            return whole
        used.add(("pages:" + page, k) if k in per_page else ("segments", k))
        value = entry[lang]
        if re.search(r"[<>\"'`{}]", value):
            raise SystemExit(f"번역에 쓸 수 없는 글자(< > \" ' ` {{ }})가 있습니다 : {k!r} → {value!r}\n  작은따옴표는 ’ 로, 태그가 필요하면 phrases 에 넣으세요.")
        lead = raw[: len(raw) - len(raw.lstrip())]
        tail = raw[len(raw.rstrip()):]
        return head + lead + value + tail

    return SEGMENT.sub(swap, text)


def fix_paths(text, page, lang):
    """페이지가 한 단계 깊은 폴더로 가므로 상대 경로를 맞추고, 번역된 페이지끼리의 링크는 같은 언어로 돌린다."""
    here = posixpath.dirname(page)                        # '' | 'NewTrending' | …
    up = "../" * (len(here.split("/")) if here else 0)    # 원래 페이지에서 사이트 루트까지
    pages = set(PAGES)

    def target(url):
        """상대 주소가 가리키는 사이트 기준 경로 ('' = 메인)"""
        path = re.split(r"[?#]", url, maxsplit=1)[0]
        rest = url[len(path):]
        resolved = posixpath.normpath(posixpath.join(here, path)) if path else page
        if path.endswith("/") or resolved in (".", ""):
            resolved = "index.html"
        return resolved, rest

    def swap(m):
        quote, url = m.group(1), m.group(2)
        if re.match(r"[a-z]+:|//|#|\$", url, re.I):
            return m.group(0)
        resolved, rest = target(url)
        if resolved.startswith(".."):
            return m.group(0)
        if resolved in pages:                              # 번역된 페이지 → 같은 언어의 주소
            dest = "" if resolved == "index.html" else resolved
            return f"{quote}/{lang}/{dest}{rest}"
        return f"{quote}../{up}{resolved}{rest}"           # 그 밖의 파일(이미지 · CSS · 스크립트 · 한국어 전용 페이지)은 원래 자리

    # 따옴표 · 괄호로 시작하는 ./… , ../… 형태의 주소
    return re.sub(r"([\"'`(])((?:\.\.?/)[^\"'`()\s<>]*)", swap, text)


def head_extras(page, lang):
    path = "" if page == "index.html" else page.replace(" ", "%20")
    links = [f'<link rel="canonical" href="{SITE}/{lang}/{path}" />',
             f'<link rel="alternate" hreflang="ko" href="{SITE}/{path}" />',
             f'<link rel="alternate" hreflang="x-default" href="{SITE}/{path}" />']
    links += [f'<link rel="alternate" hreflang="{code}" href="{SITE}/{folder}/{path}" />' for folder, code in LANGS.items()]
    return "\n  ".join(links)


def build(lang, table, missing, used, write=True):
    for page in PAGES:
        with open(os.path.join(ROOT, page), encoding="utf-8") as f:
            text = strip_comments(f.read())
        text = translate(text, page, lang, table, missing, used)
        text = fix_paths(text, page, lang)
        text = re.sub(r'<html lang="ko">', f'<html lang="{LANGS[lang]}">', text, count=1)
        text = re.sub(r'\s*<meta name="(google|naver)-site-verification"[^>]*>', "", text)
        text = re.sub(r'\s*<link rel="(alternate|canonical)"[^>]*>', "", text)
        text = re.sub(r'(<meta (?:property|name)="(?:og|twitter):url" content=")[^"]*"',
                      lambda m: m.group(1) + f'{SITE}/{lang}/' + ("" if page == "index.html" else page.replace(" ", "%20")) + '"', text)
        text = re.sub(r"</head>", "  " + head_extras(page, lang) + "\n</head>", text, count=1)
        if write and not missing:
            out = os.path.join(ROOT, lang, page)
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out, "w", encoding="utf-8") as f:
                f.write(text)
            left = [l for l in text.split("\n") if HANGUL.search(l)]
            if left:
                raise SystemExit(f"{lang}/{page} 에 한국어가 남았습니다 :\n  " + "\n  ".join(l.strip()[:120] for l in left[:10]))


def main():
    table = load_dict()
    with open(os.path.join(ROOT, "assets", "site.js"), encoding="utf-8") as f:
        shell = f.read()
    for page in PAGES:
        if f'"{page}"' not in shell:
            raise SystemExit(f"assets/site.js 의 I18N_PAGES 에 {page} 가 없습니다 (언어 전환 링크가 어긋난다)")
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    missing, used = {}, set()
    for lang in LANGS:                                     # 먼저 빠진 번역이 없는지 본다
        build(lang, table, missing, used, write=False)
    if mode == "--unused":
        for section in ("phrases", "segments"):
            for k in table.get(section, {}):
                if (section, k) not in used:
                    print(f"[{section}] {k}")
        for page, entries in table.get("pages", {}).items():
            for k in entries:
                if ("pages:" + page, k) not in used:
                    print(f"[pages:{page}] {k}")
        return
    if missing:
        print(f"번역이 빠진 문구 {len(missing)}개 (i18n/strings.json 의 segments 에 추가) :", file=sys.stderr)
        for k, where in missing.items():
            print(json.dumps(k, ensure_ascii=False) + "   ← " + ", ".join(sorted(where)))
        sys.exit(0 if mode == "--missing" else 1)
    if mode == "--missing":
        print("빠진 번역 없음")
        return
    for lang in LANGS:
        build(lang, table, {}, set(), write=True)
        print(f"/{lang}/ {len(PAGES)}개 페이지 생성")


if __name__ == "__main__":
    main()
