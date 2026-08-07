"use client";

import { useEffect, useMemo, useState } from "react";
import vocabData from "./vocab.json";
import { scheduleNext } from "./scheduler.mjs";

type Word = { id: number; word: string; meanings: string[] };
type RecordState = {
  level: number;
  due: string;
  seen: number;
  correct: number;
  lapses: number;
  last: string;
  ease?: number;
  interval?: number;
  streak?: number;
};
type SavedState = {
  goal: number;
  records: Record<string, RecordState>;
  activity: string[];
};
type Session = {
  kind: "learn" | "review" | "test";
  ids: number[];
  index: number;
  retries: number[];
  wrong: number[];
  correct: number;
};

const words = vocabData as Word[];
const STORAGE_KEY = "toeic-2109-progress-v1";
const SOURCE_URL =
  "https://www.dokjongban.com/wp-content/uploads/2024/11/%ED%86%A0%EC%9D%B5-%EB%8B%A8%EC%96%B4%EC%9E%A5-PDF-for-PC-A4size-All.pdf";

const localDay = (date = new Date()) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

const addDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDay(date);
};

const shuffle = <T,>(items: T[]) => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const emptyState: SavedState = { goal: 25, records: {}, activity: [] };

export default function Home() {
  const [saved, setSaved] = useState<SavedState>(emptyState);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<"home" | "study" | "list" | "done">("home");
  const [session, setSession] = useState<Session | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [options, setOptions] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [phonetic, setPhonetic] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "new" | "due" | "mastered">("all");

  const today = localDay();

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setSaved({ ...emptyState, ...JSON.parse(raw) });
    } catch {
      // Keep a clean local state if old browser data is malformed.
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  }, [ready, saved]);

  const stats = useMemo(() => {
    const records = Object.values(saved.records);
    const seen = records.length;
    const mastered = records.filter((r) => r.level >= 3).length;
    const due = records.filter((r) => r.due <= today).length;
    const todayCount = records.filter((r) => r.last === today).length;
    return { seen, mastered, due, todayCount, unseen: words.length - seen };
  }, [saved.records, today]);

  const streak = useMemo(() => {
    const days = new Set(saved.activity);
    let cursor = new Date();
    if (!days.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1);
    let count = 0;
    while (days.has(localDay(cursor))) {
      count++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [saved.activity]);

  const current = session ? words[session.ids[session.index] - 1] : null;

  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    setPhonetic("");
    fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(current.word)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : [])
      .then((entries) => setPhonetic(entries?.[0]?.phonetic || entries?.[0]?.phonetics?.find((item: { text?: string }) => item.text)?.text || ""))
      .catch(() => {});
    return () => controller.abort();
  }, [current?.id]);

  const makeOptions = (word: Word) => {
    const answer = word.meanings.join(" · ");
    const part = word.meanings[0]?.match(/^\(([^)]+)\)/)?.[1];
    const candidates = words
      .filter((item) => item.id !== word.id && item.meanings[0]?.startsWith(`(${part})`) && item.meanings.join(" · ") !== answer)
      .sort((a, b) => Math.abs(a.id - word.id) - Math.abs(b.id - word.id))
      .slice(0, 120);
    const pool = shuffle(candidates.length >= 3 ? candidates : words.filter((item) => item.id !== word.id)).slice(0, 3);
    setOptions(shuffle([answer, ...pool.map((w) => w.meanings.join(" · "))]));
  };

  const begin = (kind: Session["kind"], ids: number[]) => {
    if (!ids.length) return;
    const next = { kind, ids, index: 0, retries: [], wrong: [], correct: 0 };
    setSession(next);
    setRevealed(false);
    setSelected(null);
    setView("study");
    if (kind !== "learn") makeOptions(words[ids[0] - 1]);
  };

  const startLearning = () => {
    const ids = words.filter((w) => !saved.records[w.id]).slice(0, saved.goal).map((w) => w.id);
    if (ids.length) begin("learn", ids);
    else startReview();
  };

  const startReview = () => {
    const ids = words
      .filter((w) => saved.records[w.id]?.due <= today)
      .sort((a, b) => saved.records[a.id].due.localeCompare(saved.records[b.id].due))
      .map((w) => w.id);
    begin("review", ids);
  };

  const startTest = () => {
    const learned = words.filter((w) => saved.records[w.id]);
    begin("test", shuffle(learned.length ? learned : words.slice(0, saved.goal)).slice(0, 20).map((w) => w.id));
  };

  const schedule = (id: number, rating: 0 | 1 | 2) => {
    setSaved((state) => {
      const old = state.records[id] || { level: 0, due: today, seen: 0, correct: 0, lapses: 0, last: "", ease: 2.3, interval: 0, streak: 0 };
      const next = scheduleNext(old, rating);
      return {
        ...state,
        records: {
          ...state.records,
          [id]: {
            level: next.level,
            due: addDays(next.interval),
            seen: old.seen + 1,
            correct: old.correct + (rating === 2 ? 1 : 0),
            lapses: old.lapses + (rating === 0 ? 1 : 0),
            last: today,
            ease: next.ease,
            interval: next.interval,
            streak: next.streak,
          },
        },
        activity: state.activity.includes(today) ? state.activity : [...state.activity, today],
      };
    });
  };

  const resetProgress = () => {
    if (!window.confirm("학습 기록과 복습 일정을 모두 초기화할까요? 이 작업은 되돌릴 수 없습니다.")) return;
    setSaved({ goal: saved.goal, records: {}, activity: [] });
    setSession(null);
    setView("home");
  };

  const speak = (word: string) => {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=${encodeURIComponent(word)}`;
    const audio = new Audio(url);
    audio.play().catch(() => {
      if (!("speechSynthesis" in window)) return;
      const utterance = new SpeechSynthesisUtterance(word);
      utterance.lang = "en-US";
      utterance.rate = 0.82;
      const english = speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
      utterance.voice = english.find((voice) => /google us english/i.test(voice.name)) || english.find((voice) => /samantha|aria|daniel/i.test(voice.name)) || english[0] || null;
      speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
    });
  };

  const advance = (rating: 0 | 1 | 2) => {
    if (!session || !current) return;
    schedule(current.id, rating);
    const retry = rating === 0 && !session.retries.includes(current.id);
    const ids = retry ? [...session.ids, current.id] : session.ids;
    const nextIndex = session.index + 1;
    const nextSession: Session = {
      ...session,
      ids,
      index: nextIndex,
      retries: retry ? [...session.retries, current.id] : session.retries,
      wrong: rating === 0 && !session.wrong.includes(current.id) ? [...session.wrong, current.id] : session.wrong,
      correct: session.correct + (rating === 2 ? 1 : 0),
    };
    if (nextIndex >= ids.length) {
      setSession(nextSession);
      setView("done");
      return;
    }
    setSession(nextSession);
    setRevealed(false);
    setSelected(null);
    if (session.kind !== "learn") makeOptions(words[ids[nextIndex] - 1]);
  };

  const answerQuiz = (index: number) => {
    if (selected !== null || !current) return;
    setSelected(index);
    const correct = options[index] === current.meanings.join(" · ");
    window.setTimeout(() => advance(correct ? 2 : 0), 650);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (view !== "study" || !session) return;
      if (event.key === "Escape") setView("home");
      if (session.kind === "learn") {
        if (event.code === "Space") {
          event.preventDefault();
          setRevealed(true);
        }
        if (revealed && ["1", "2", "3"].includes(event.key)) advance((Number(event.key) - 1) as 0 | 1 | 2);
      } else if (["1", "2", "3", "4"].includes(event.key)) {
        answerQuiz(Number(event.key) - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const filteredWords = useMemo(() => {
    const query = search.trim().toLowerCase();
    return words
      .filter((word) => {
        const record = saved.records[word.id];
        const matches = !query || word.word.includes(query) || word.meanings.some((m) => m.includes(query));
        if (!matches) return false;
        if (filter === "new") return !record;
        if (filter === "due") return record?.due <= today;
        if (filter === "mastered") return record?.level >= 3;
        return true;
      })
      .slice(0, 120);
  }, [filter, saved.records, search, today]);

  if (!ready) return <main className="loading">학습 기록 불러오는 중</main>;

  if (view === "study" && session && current) {
    const isQuiz = session.kind !== "learn";
    const progress = Math.round((session.index / session.ids.length) * 100);
    return (
      <main className="study-shell">
        <div className="study-top">
          <button className="text-button" onClick={() => setView("home")}>끝내기</button>
          <div className="session-progress"><i style={{ width: `${progress}%` }} /></div>
          <span className="counter">{session.index + 1} / {session.ids.length}</span>
        </div>

        <section className={`study-card ${revealed || isQuiz ? "is-open" : ""}`}>
          <span className="word-number">#{current.id} · {session.kind === "learn" ? "새 단어" : session.kind === "review" ? "복습" : "테스트"}</span>
          <h1 className="word-button">{current.word}</h1>
          <div className="pronunciation">
            <span>{phonetic || "발음기호 확인 중"}</span>
            <button onClick={() => speak(current.word)} aria-label={`${current.word} 발음 듣기`}>▶ 발음 듣기</button>
          </div>

          {!isQuiz && !revealed && (
            <button className="reveal" onClick={() => setRevealed(true)}>뜻 확인 <kbd>Space</kbd></button>
          )}

          {!isQuiz && revealed && (
            <div className="answer-panel">
              {current.meanings.map((meaning) => <p key={meaning}>{meaning}</p>)}
              <div className="rating-row">
                <button className="rate again" onClick={() => advance(0)}><b>1</b> 몰라요</button>
                <button className="rate hard" onClick={() => advance(1)}><b>2</b> 헷갈려요</button>
                <button className="rate good" onClick={() => advance(2)}><b>3</b> 알아요</button>
              </div>
            </div>
          )}

          {isQuiz && (
            <div className="quiz-options">
              <p className="quiz-prompt">가장 알맞은 뜻을 고르세요.</p>
              {options.map((option, index) => {
                const answer = current.meanings.join(" · ");
                const state = selected === null ? "" : option === answer ? "correct" : selected === index ? "wrong" : "muted";
                return <button key={`${current.id}-${index}`} className={state} onClick={() => answerQuiz(index)}><b>{index + 1}</b><span>{option}</span></button>;
              })}
            </div>
          )}
        </section>
        <p className="keyboard-help">Space로 뜻 확인 · 숫자 키로 답변 · Esc로 종료</p>
      </main>
    );
  }

  if (view === "done" && session) {
    const originalCount = session.ids.length - session.retries.length;
    return (
      <main className="done-shell">
        <section className="done-card">
          <span className="eyebrow">SESSION COMPLETE</span>
          <h1>오늘 한 번 더<br />기억해냈습니다.</h1>
          <div className="done-stats">
            <div><strong>{originalCount}</strong><span>학습</span></div>
            <div><strong>{session.correct}</strong><span>확실</span></div>
            <div><strong>{session.wrong.length}</strong><span>다시 볼 단어</span></div>
          </div>
          <div className="done-actions">
            {session.wrong.length > 0 && <button className="primary" onClick={() => begin("review", session.wrong)}>틀린 단어 다시</button>}
            <button className="secondary" onClick={() => setView("home")}>오늘 화면으로</button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <nav className="topbar" aria-label="주 메뉴">
        <button className={view === "home" ? "active" : ""} onClick={() => setView("home")}>오늘</button>
        <button className={view === "list" ? "active" : ""} onClick={() => setView("list")}>전체 단어</button>
        <span className="top-stats">{streak}일 연속 · {stats.mastered.toLocaleString()}개 장기 기억</span>
      </nav>

      {view === "home" ? (
        <>
          <section className="today-hero">
            <div className="hero-copy">
              <span className="eyebrow">DAY {Math.min(85, Math.floor(stats.seen / 25) + 1)} / 85</span>
              <h1>{stats.unseen ? <>오늘은 <em>{Math.min(saved.goal, stats.unseen)}개</em>만<br />정확히 기억하기.</> : <>새 단어 완료.<br /><em>기억을 굳힐 차례.</em></>}</h1>
              <p>외운 척 넘기지 않도록 틀린 단어는 세션 끝에 다시 나오고, 기억 상태에 맞춰 복습일이 잡힙니다.</p>
              <button className="primary hero-action" onClick={stats.unseen ? startLearning : startReview} disabled={!stats.unseen && !stats.due}>
                {stats.unseen ? `#${stats.seen + 1}부터 학습 시작` : stats.due ? "오늘 복습 시작" : "오늘 학습 완료"}<span>→</span>
              </button>
            </div>
            <div className="progress-orbit" style={{ "--progress": `${(stats.seen / words.length) * 360}deg` } as React.CSSProperties}>
              <div><strong>{Math.round((stats.seen / words.length) * 100)}%</strong><span>{stats.seen.toLocaleString()} / 2,109</span></div>
            </div>
          </section>

          <section className="action-grid">
            <button className="action-card review-card" onClick={startReview} disabled={!stats.due}>
              <span className="card-label">오늘 복습</span>
              <strong>{stats.due}</strong>
              <p>{stats.due ? "잊기 직전인 단어를 4지선다로 확인합니다." : "밀린 복습이 없습니다."}</p>
              <i>시작 →</i>
            </button>
            <button className="action-card test-card" onClick={startTest}>
              <span className="card-label">빠른 테스트</span>
              <strong>20</strong>
              <p>지금까지 본 단어에서 무작위로 출제합니다.</p>
              <i>시작 →</i>
            </button>
            <div className="action-card plan-card">
              <span className="card-label">하루 분량</span>
              <strong>{saved.goal}</strong>
              <p>현재 속도라면 약 {Math.ceil(stats.unseen / saved.goal)}일 뒤 1회독 완료.</p>
              <div className="goal-picker">
                {[10, 25, 50].map((goal) => <button key={goal} className={saved.goal === goal ? "active" : ""} onClick={() => setSaved((s) => ({ ...s, goal }))}>{goal}</button>)}
              </div>
            </div>
          </section>

          <section className="progress-strip">
            <div><span>오늘 확인</span><strong>{stats.todayCount}</strong></div>
            <div><span>학습한 단어</span><strong>{stats.seen.toLocaleString()}</strong></div>
            <div><span>남은 단어</span><strong>{stats.unseen.toLocaleString()}</strong></div>
            <div><span>연속 학습</span><strong>{streak}일</strong></div>
          </section>
        </>
      ) : (
        <section className="word-list-section">
          <div className="list-heading">
            <div><span className="eyebrow">2,109 WORDS</span><h1>전체 단어</h1></div>
            <label className="search-box"><span>찾기</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="영어 또는 뜻 검색" /></label>
          </div>
          <div className="filters">
            {([['all','전체'],['new','학습 전'],['due','복습 예정'],['mastered','장기 기억']] as const).map(([key,label]) => <button key={key} className={filter === key ? "active" : ""} onClick={() => setFilter(key)}>{label}</button>)}
          </div>
          <div className="word-table">
            {filteredWords.map((word) => {
              const record = saved.records[word.id];
              const status = !record ? "학습 전" : record.level >= 3 ? "장기 기억" : record.due <= today ? "복습 필요" : `${record.due.slice(5).replace('-','.')} 복습`;
              return <div className="word-row" key={word.id}>
                <span className="row-id">{String(word.id).padStart(4,'0')}</span>
                <strong>{word.word}</strong>
                <span className="row-meaning">{word.meanings.join(" · ")}</span>
                <span className={`row-status level-${record?.level || 0}`}>{status}</span>
              </div>;
            })}
          </div>
          <p className="list-note">검색 결과는 최대 120개까지 표시됩니다.</p>
        </section>
      )}

      <footer><span>학습 기록은 이 기기에만 저장됩니다.</span><div><button onClick={resetProgress}>진행 초기화</button><a href={SOURCE_URL} target="_blank" rel="noreferrer">원본 PDF 보기 ↗</a></div></footer>
    </main>
  );
}
