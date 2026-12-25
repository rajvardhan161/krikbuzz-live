import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Session } from './api.ts';

export function AuthDialog({ open, onClose, onSignedIn }: { open: boolean; onClose: () => void; onSignedIn: (s: Session) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The native dialog traps focus and closes on Escape by itself.
  useEffect(() => {
    if (open) { setError(''); dialog.current?.showModal(); } else dialog.current?.close();
  }, [open]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError('');
    try { onSignedIn(await api<Session>('POST', creating ? '/auth/signup' : '/auth/login', fields)); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{creating ? 'Create your account' : 'Log in'}</h2>
        {creating && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={creating ? 8 : 1} autoComplete={creating ? 'new-password' : 'current-password'} />
          {creating && <small>At least 8 characters</small>}</label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{busy ? 'One moment' : creating ? 'Create account' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => { setCreating(!creating); setError(''); }}>{creating ? 'I already have an account' : 'Create an account'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </form>
    </dialog>
  );
}
