import { Mic } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from './api.ts';

const SUGGESTIONS = ['Who is the top scorer?', 'What is the run rate?', 'Who got out last?', 'Which over went for the most runs?'];
interface Entry { question: string; answer?: string; error?: string }

// Not in TypeScript's browser types yet.
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

export function Ask({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');

  const ask = async (text: string, speak = false) => {
    if (!text.trim() || busy) return;
    setBusy(true); setQuestion('');
    setEntries((list) => [{ question: text }, ...list].slice(0, 10));
    let result: Partial<Entry>;
    try {
      result = await api<{ answer: string }>('POST', `/matches/${matchId}/ask`, { question: text });
      if (speak && 'speechSynthesis' in window) {
        const speech = new SpeechSynthesisUtterance(result.answer);
        speech.lang = 'en-IN';
        window.speechSynthesis.speak(speech);
      }
    } catch (e) { result = { error: (e as Error).message }; }
    setEntries((list) => list.map((entry, i) => (i === 0 ? { ...entry, answer: result.answer, error: result.error } : entry)));
    setBusy(false);
  };

  const listen = () => {
    setVoiceError('');
    const recognition = new Recognition();
    recognition.lang = 'en-IN';
    recognition.onresult = (event: any) => void ask(event.results[0][0].transcript, true); // asked aloud, answered aloud
    recognition.onerror = (event: any) => setVoiceError(event.error === 'not-allowed' ? 'Allow the microphone to ask by voice.' : 'Could not hear that. Try again.');
    recognition.onend = () => setListening(false);
    setListening(true);
    recognition.start();
  };

  return (
    <div className="ask">
      <form className="send" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(question); }}>
        <label className="sr-only" htmlFor="question">Your question about this match</label>
        <input id="question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} placeholder="Ask about this match" autoComplete="off" />
        {Recognition && <button type="button" className="icon mic" onClick={listen} disabled={listening || busy} aria-label={listening ? 'Listening' : 'Ask by voice'} title="Ask by voice"><Mic aria-hidden="true" size={22} /></button>}
        <button disabled={busy || !question.trim()}>Ask</button>
      </form>
      {voiceError && <p className="error" role="alert">{voiceError}</p>}
      <div className="suggestions">{SUGGESTIONS.map((s) => <button key={s} className="quiet" onClick={() => void ask(s)} disabled={busy}>{s}</button>)}</div>
      <ol className="answers" aria-live="polite">
        {entries.map((entry, i) => (
          <li key={entries.length - i}><b>{entry.question}</b>
            {entry.error ? <p className="error">{entry.error}</p> : <p>{entry.answer ?? 'Checking the scorebook…'}</p>}</li>
        ))}
      </ol>
      {entries.length === 0 && <p className="empty">Answers come only from the balls bowled in this match.</p>}
    </div>
  );
}
