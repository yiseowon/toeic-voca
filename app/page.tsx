"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { grammarLessons } from "./grammar";
import vocabData from "./vocab.json";
import { scheduleNext } from "./scheduler.mjs";

type Word = { id: number; word: string; meanings: string[] };
type RecordState = { level: number; due: string; seen: number; correct: number; lapses: number; last: string; ease?: number; interval?: number; streak?: number };
type SavedState = { goal: number; completedDays: number; records: Record<string, RecordState>; activity: string[] };
type User = { id: number; username: string; nickname: string; dailyGoal: number | null };
type Entry = { rank: number; nickname: string; correct: number; total: number; percent: number; elapsedMs: number; me: boolean };
type Session = { purpose: "daily" | "review"; ids: number[]; index: number; correct: number; startedAt: number; studyDay: number };
type View = "home" | "cards" | "grammar" | "test" | "done" | "list" | "settings";

const words = vocabData as Word[];
const STORAGE_KEY = "toeic-2109-progress-v1";
const SOURCE_URL = "https://www.dokjongban.com/wp-content/uploads/2024/11/%ED%86%A0%EC%9D%B5-%EB%8B%A8%EC%96%B4%EC%9E%A5-PDF-for-PC-A4size-All.pdf";
const emptyState: SavedState = { goal: 25, completedDays: 0, records: {}, activity: [] };

const localDay = (date = new Date()) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};
const addDays = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return localDay(date); };
const shuffle = <T,>(items: T[]) => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
};
const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z]/g, "");
const formatTime = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const nowMs = () => new Date().getTime();

export default function Home() {
  const [saved, setSaved] = useState<SavedState>(emptyState);
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>("home");
  const [session, setSession] = useState<Session | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [options, setOptions] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [phonetic, setPhonetic] = useState("");
  const [leaderboard, setLeaderboard] = useState<Entry[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "new" | "due" | "mastered">("all");
  const [setupGoal, setSetupGoal] = useState(25);
  const answerInput = useRef<HTMLInputElement>(null);

  const today = localDay();

  useEffect(() => {
    Promise.all([fetch("/api/me").then((r) => r.json()), fetch("/api/progress").then((r) => r.json())])
      .then(([me, progress]) => {
        const account = me.user as User;
        if (!account) { location.replace("/login"); return; }
        setUser(account);
        setSetupGoal(account.dailyGoal || 25);
        if (progress.progress) setSaved({ ...emptyState, ...progress.progress, goal: account.dailyGoal || progress.progress.goal || 25 });
        else {
          try {
            const legacy = localStorage.getItem(STORAGE_KEY);
            if (legacy) setSaved({ ...emptyState, ...JSON.parse(legacy), goal: account.dailyGoal || 25 });
          } catch { /* Start clean if old local data is malformed. */ }
        }
        setReady(true);
      })
      .catch(() => location.replace("/login"));
  }, []);

  useEffect(() => {
    if (!ready || !user) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    const timer = window.setTimeout(() => fetch("/api/progress", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(saved) }), 350);
    return () => window.clearTimeout(timer);
  }, [ready, saved, user]);

  const stats = useMemo(() => {
    const records = Object.values(saved.records);
    return {
      seen: records.length,
      mastered: records.filter((record) => record.level >= 3).length,
      due: records.filter((record) => record.due <= today).length,
      unseen: words.length - records.length,
    };
  }, [saved.records, today]);

  const streak = useMemo(() => {
    const days = new Set(saved.activity); const cursor = new Date(); let count = 0;
    if (!days.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (days.has(localDay(cursor))) { count++; cursor.setDate(cursor.getDate() - 1); }
    return count;
  }, [saved.activity]);

  const current = session ? words[session.ids[session.index] - 1] : null;
  const currentWord = current?.word;
  const sessionIndex = session?.index;

  useEffect(() => {
    if (!currentWord) return;
    const controller = new AbortController();
    fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(currentWord)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : [])
      .then((entries) => setPhonetic(entries?.[0]?.phonetic || entries?.[0]?.phonetics?.find((item: { text?: string }) => item.text)?.text || ""))
      .catch(() => {});
    return () => controller.abort();
  }, [currentWord]);

  useEffect(() => {
    if (view === "test" && sessionIndex !== undefined && sessionIndex % 2 === 1 && !feedback) requestAnimationFrame(() => answerInput.current?.focus());
  }, [view, sessionIndex, feedback]);

  const makeOptions = (word: Word) => {
    const answer = word.meanings.join(" · ");
    const part = word.meanings[0]?.match(/^\(([^)]+)\)/)?.[1];
    const candidates = words.filter((item) => item.id !== word.id && item.meanings[0]?.startsWith(`(${part})`) && item.meanings.join(" · ") !== answer);
    const pool = shuffle(candidates.length >= 3 ? candidates : words.filter((item) => item.id !== word.id)).slice(0, 3);
    setOptions(shuffle([answer, ...pool.map((item) => item.meanings.join(" · "))]));
  };

  const prepareQuestion = (next: Session) => {
    setSession(next); setSelected(null); setTyped(""); setFeedback(null); setRevealed(false);
    if (next.index % 2 === 0) makeOptions(words[next.ids[next.index] - 1]);
  };

  const startDaily = () => {
    const ids = words.filter((word) => !saved.records[word.id]).slice(0, saved.goal).map((word) => word.id);
    if (!ids.length) return startReview();
    setSession({ purpose: "daily", ids, index: 0, correct: 0, startedAt: nowMs(), studyDay: saved.completedDays + 1 });
    setPhonetic(""); setRevealed(false); setView("cards");
  };

  const startReview = () => {
    const ids = shuffle(words.filter((word) => saved.records[word.id]?.due <= today).map((word) => word.id)).slice(0, 50);
    if (!ids.length) return;
    const next = { purpose: "review" as const, ids, index: 0, correct: 0, startedAt: nowMs(), studyDay: saved.completedDays };
    prepareQuestion(next); setView("test");
  };

  const finishCards = () => {
    if (!session) return;
    const next = { ...session, ids: shuffle(session.ids), index: 0, startedAt: nowMs() };
    prepareQuestion(next); setView("test");
  };

  const nextCard = () => {
    if (!session) return;
    const nextIndex = session.index + 1;
    if (nextIndex >= session.ids.length) return finishCards();
    setPhonetic(""); setSession({ ...session, index: nextIndex }); setRevealed(false);
    setView(nextIndex % 10 === 0 ? "grammar" : "cards");
  };

  const schedule = (id: number, rating: 0 | 2) => {
    setSaved((state) => {
      const old = state.records[id] || { level: 0, due: today, seen: 0, correct: 0, lapses: 0, last: "", ease: 2.3, interval: 0, streak: 0 };
      const next = scheduleNext(old, rating);
      return { ...state, records: { ...state.records, [id]: { level: next.level, due: addDays(next.interval), seen: old.seen + 1, correct: old.correct + (rating === 2 ? 1 : 0), lapses: old.lapses + (rating === 0 ? 1 : 0), last: today, ease: next.ease, interval: next.interval, streak: next.streak } }, activity: state.activity.includes(today) ? state.activity : [...state.activity, today] };
    });
  };

  const finishTest = async (result: Session) => {
    setSession(result); setView("done");
    if (result.purpose === "daily") {
      setSaved((state) => ({ ...state, completedDays: Math.max(state.completedDays, result.studyDay) }));
      const response = await fetch("/api/scores", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studyDay: result.studyDay, correct: result.correct, total: result.ids.length, elapsedMs: Math.max(1000, nowMs() - result.startedAt) }) });
      if (response.ok) setLeaderboard((await response.json()).entries || []);
    }
  };

  const recordAnswer = (correct: boolean) => {
    if (!session || !current || feedback) return;
    schedule(current.id, correct ? 2 : 0); setFeedback(correct ? "correct" : "wrong");
    const next = { ...session, correct: session.correct + (correct ? 1 : 0), index: session.index + 1 };
    window.setTimeout(() => {
      if (next.index >= next.ids.length) finishTest(next);
      else prepareQuestion(next);
    }, correct ? 650 : 1500);
  };

  const answerChoice = (index: number) => {
    if (selected !== null || !current) return;
    setSelected(index); recordAnswer(options[index] === current.meanings.join(" · "));
  };
  const answerTyped = (event: FormEvent) => { event.preventDefault(); if (current) recordAnswer(normalize(typed) === normalize(current.word)); };

  const speak = (word: string) => {
    const audio = new Audio(`https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=${encodeURIComponent(word)}`);
    audio.play().catch(() => {
      if (!("speechSynthesis" in window)) return;
      const utterance = new SpeechSynthesisUtterance(word); utterance.lang = "en-US"; utterance.rate = 0.82;
      const voices = speechSynthesis.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
      utterance.voice = voices.find((voice) => /google us english/i.test(voice.name)) || voices[0] || null;
      speechSynthesis.cancel(); speechSynthesis.speak(utterance);
    });
  };

  const saveGoal = async () => {
    const response = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dailyGoal: setupGoal }) });
    if (!response.ok) return;
    setUser((account) => account ? { ...account, dailyGoal: setupGoal } : account);
    setSaved((state) => ({ ...state, goal: setupGoal })); setView("home");
  };

  const resetProgress = () => {
    if (!window.confirm("학습 기록과 순서를 모두 초기화할까요?")) return;
    setSaved({ ...emptyState, goal: saved.goal }); setSession(null); setLeaderboard([]); setView("home");
  };

  const logout = async () => { await fetch("/api/logout", { method: "POST" }); location.href = "/login"; };

  const filteredWords = useMemo(() => {
    const query = search.trim().toLowerCase();
    return words.filter((word) => {
      const record = saved.records[word.id];
      const matches = !query || word.word.toLowerCase().includes(query) || word.meanings.join(" ").includes(query);
      return matches && (filter === "all" || (filter === "new" && !record) || (filter === "due" && record?.due <= today) || (filter === "mastered" && record?.level >= 3));
    });
  }, [search, filter, saved.records, today]);

  if (!ready || !user) return <main className="loading">불러오는 중</main>;

  if (!user.dailyGoal || view === "settings") return (
    <main className="setup-shell">
      <section className="setup-card">
        <button className="brand" onClick={() => user.dailyGoal && setView("home")}>TOEIC 영단어 정복</button>
        <h1>하루 학습량</h1>
        <div className="goal-options">
          {[10, 25, 50].map((goal) => <button key={goal} className={setupGoal === goal ? "active" : ""} onClick={() => setSetupGoal(goal)}><strong>{goal}개</strong><span>약 {Math.ceil(Math.max(0, words.length - stats.seen) / goal)}일</span>{goal === 25 && <i>추천</i>}</button>)}
        </div>
        <button className="primary wide" onClick={saveGoal}>저장</button>
        {user.dailyGoal && <button className="quiet" onClick={() => setView("home")}>취소</button>}
      </section>
    </main>
  );

  if (view === "cards" && session && current) return (
    <main className="study-shell">
      <header className="study-top"><button className="text-button" onClick={() => setView("home")}>나가기</button><div className="session-progress"><i style={{ width: `${(session.index / session.ids.length) * 100}%` }} /></div><span>{session.index + 1}/{session.ids.length}</span></header>
      <section className="study-card word-card">
        <button className="word-button" onClick={() => speak(current.word)}>{current.word}</button>
        <div className="pronunciation"><span>{phonetic}</span><button onClick={() => speak(current.word)}>발음 듣기</button></div>
        <div className="meaning-slot">{revealed && <p>{current.meanings.join(" · ")}</p>}</div>
        <button className="primary reveal" onClick={revealed ? nextCard : () => setRevealed(true)}>{revealed ? "다음" : "뜻 보기"}</button>
      </section>
    </main>
  );

  if (view === "grammar" && session) {
    const lesson = grammarLessons[Math.floor(session.index / 10 - 1) % grammarLessons.length];
    return <main className="study-shell"><header className="study-top"><button className="text-button" onClick={() => setView("home")}>나가기</button><div className="session-progress"><i style={{ width: `${(session.index / session.ids.length) * 100}%` }} /></div><span>{session.index}/{session.ids.length}</span></header><section className="study-card grammar-card"><span>문법 한 조각</span><h1>{lesson.title}</h1><p>{lesson.rule}</p><code>{lesson.example}</code><button className="primary reveal" onClick={() => setView("cards")}>계속</button></section></main>;
  }

  if (view === "test" && session && current) {
    const choice = session.index % 2 === 0;
    return <main className="study-shell"><header className="study-top"><button className="text-button" onClick={() => setView("home")}>나가기</button><div className="session-progress"><i style={{ width: `${(session.index / session.ids.length) * 100}%` }} /></div><span>{session.index + 1}/{session.ids.length}</span></header><section className="study-card test-question">
      {choice ? <><span className="question-label">알맞은 뜻을 고르세요</span><h1>{current.word}</h1><div className="quiz-options">{options.map((option, index) => { const isAnswer = option === current.meanings.join(" · "); const className = selected === null ? "" : isAnswer ? "correct" : selected === index ? "wrong" : "muted"; return <button className={className} key={option} onClick={() => answerChoice(index)}><b>{index + 1}</b><span>{option}</span></button>; })}</div></> : <><span className="question-label">영단어를 입력하세요</span><h2>{current.meanings.join(" · ")}</h2><form className="typing-form" onSubmit={answerTyped}><input ref={answerInput} aria-label="영단어 정답" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} disabled={!!feedback} /><button className="primary" disabled={!!feedback}>확인</button></form></>}
      {feedback && <p className={`answer-feedback ${feedback}`}><b>{feedback === "correct" ? "정답" : "오답"}</b><span>{current.word}</span></p>}
    </section></main>;
  }

  if (view === "done" && session) return (
    <main className="done-shell"><section className="done-card"><button className="brand" onClick={() => setView("home")}>TOEIC 영단어 정복</button><h1>{session.purpose === "daily" ? `${session.studyDay}일차 완료` : "복습 완료"}</h1><div className="score"><strong>{Math.round(session.correct / session.ids.length * 100)}</strong><span>점</span><p>{session.correct}/{session.ids.length} 정답</p></div>
      {session.purpose === "daily" && <div className="leaderboard"><div className="leaderboard-head"><strong>같은 일차 순위</strong><span>{session.studyDay}일차</span></div>{leaderboard.length ? leaderboard.map((entry) => <div className={`rank-row ${entry.me ? "me" : ""}`} key={`${entry.rank}-${entry.nickname}`}><b>{entry.rank}</b><span>{entry.nickname}{entry.me && " (나)"}</span><strong>{entry.percent}점</strong><small>{formatTime(entry.elapsedMs)}</small></div>) : <p>첫 기록입니다.</p>}</div>}
      <button className="primary wide" onClick={() => setView("home")}>홈으로</button></section></main>
  );

  if (view === "list") return <main className="app-shell"><Topbar user={user} view={view} setView={setView} logout={logout} /><section className="word-list-section"><div className="list-heading"><h1>전체 단어</h1><label className="search-box"><span>검색</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="영어 또는 뜻" /></label></div><div className="filters">{(["all", "new", "due", "mastered"] as const).map((item) => <button className={filter === item ? "active" : ""} onClick={() => setFilter(item)} key={item}>{({ all: "전체", new: "미학습", due: "복습", mastered: "암기" })[item]}</button>)}</div><div className="word-table">{filteredWords.map((word) => <div className="word-row" key={word.id}><small>{word.id}</small><strong>{word.word}</strong><span>{word.meanings.join(" · ")}</span><em>{!saved.records[word.id] ? "미학습" : saved.records[word.id].level >= 3 ? "암기" : saved.records[word.id].due <= today ? "복습" : "학습 중"}</em></div>)}</div></section></main>;

  return <main className="app-shell"><Topbar user={user} view={view} setView={setView} logout={logout} /><section className="home"><h1>TOEIC 영단어 정복</h1><div className="home-progress"><div><strong>{stats.seen}</strong><span>/ {words.length}</span></div><div className="bar"><i style={{ width: `${stats.seen / words.length * 100}%` }} /></div><small>{saved.completedDays}일차 · {streak}일 연속</small></div><div className="home-actions"><button className="daily-action" onClick={startDaily}><span>{saved.completedDays + 1}일차</span><strong>{stats.unseen ? `${Math.min(saved.goal, stats.unseen)}개 학습` : "전체 복습"}</strong><i>시작 →</i></button><button onClick={startReview} disabled={!stats.due}><span>오늘 복습</span><strong>{stats.due}</strong><i>{stats.due ? "시작 →" : "완료"}</i></button><button onClick={() => setView("list")}><span>전체 단어</span><strong>{stats.mastered}</strong><i>암기 완료 →</i></button></div></section><footer><div className="footer-copy"><span>© 2026 이서원</span><a href="https://github.com/yiseowon/toeic-voca" target="_blank" rel="noreferrer">GitHub</a><a className="cloudflare" href="https://www.cloudflare.com/" target="_blank" rel="noreferrer"><span>Powered by</span><img src="https://www.cloudflare.com/img/logo-cloudflare-dark.svg" alt="Cloudflare" /></a></div><div><a href={SOURCE_URL} target="_blank" rel="noreferrer">원본 PDF</a><button onClick={resetProgress}>진도 초기화</button></div><small>TOEIC®은 ETS의 등록상표이며, 본 서비스는 ETS의 승인·보증을 받지 않았습니다.</small></footer></main>;
}

function Topbar({ user, view, setView, logout }: { user: User; view: View; setView: (view: View) => void; logout: () => void }) {
  return <header className="topbar"><button className="brand" onClick={() => setView("home")}><img src="/icons/toeic-card.png" alt="" />TOEIC 영단어 정복</button><nav><button className={view === "home" ? "active" : ""} onClick={() => setView("home")}>학습</button><button className={view === "list" ? "active" : ""} onClick={() => setView("list")}>단어</button></nav><div className="account"><button onClick={() => setView("settings")}>{user.nickname}</button><button onClick={logout}>로그아웃</button></div></header>;
}
