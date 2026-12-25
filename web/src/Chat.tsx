import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Session } from './api.ts';
import type { MatchView } from './useMatch.ts';

export function Chat({ view, session, onSignIn }: { view: MatchView; session: Session | null; onSignIn: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);

  // Follow new messages, unless the fan has scrolled up to read.
  useEffect(() => { if (list.current && atBottom.current) list.current.scrollTop = list.current.scrollHeight; }, [view.chat]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setError('');
    try {
      await api('POST', `/matches/${view.match!.id}/chat`, { text });
      setText(''); // the message itself arrives over the WebSocket, like everyone else's
      atBottom.current = true;
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <div className="chat">
      {view.chat === null ? <div className="rows skeleton" aria-busy="true" aria-label="Loading chat"><i /><i /></div>
        : view.chat.length === 0 ? <p className="empty">Quiet in the stands. Say something.</p>
          : (
            <ol ref={list} role="log" aria-label="Fan chat" tabIndex={0} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
              {view.chat.map((m) => (
                <li key={m.id} className={m.userId === session?.user.id ? 'mine' : ''}><b>{m.name}</b> <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><p>{m.text}</p></li>
              ))}
            </ol>
          )}
      {error && <p className="error" role="alert">{error}</p>}
      {session ? (
        <form className="send" onSubmit={send}>
          <label className="sr-only" htmlFor="chat-text">Message</label>
          <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Message the stands" autoComplete="off" />
          <button disabled={busy || !text.trim() || !view.match}><SendHorizontal aria-hidden="true" size={20} />{busy ? 'Sending' : 'Send'}</button>
        </form>
      ) : <button className="wide" onClick={onSignIn}>Log in to chat</button>}
    </div>
  );
}
