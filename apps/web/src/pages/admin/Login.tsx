import { useState } from 'react';
import { motion } from 'framer-motion';
import { post } from '../../lib/api';
import { Logo } from '../../components/Logo';
import { Button, Input } from '../../components/admin/ui';

export default function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await post('/admin/login', { password: pw });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative flex min-h-dvh items-center justify-center px-4">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(229,9,20,.16),transparent_55%)]" />
      <motion.form initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} onSubmit={submit} className="relative w-full max-w-sm rounded-2xl border border-line bg-surface/90 p-8 shadow-2xl backdrop-blur">
        <Logo className="mb-6 block text-4xl" />
        <h1 className="mb-1 text-xl font-semibold">Host sign in</h1>
        <p className="mb-6 text-sm text-muted">Enter the admin password you set during setup.</p>
        <Input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" autoComplete="current-password" />
        {err && <p className="mt-3 text-sm text-red-300">{err}</p>}
        <Button variant="primary" className="mt-5 w-full" disabled={!pw || busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </motion.form>
    </div>
  );
}
