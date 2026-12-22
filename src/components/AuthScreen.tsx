import React, { useState } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { GridSightSymbol } from './GridSightLogo';
import { supabase, supabaseConfig } from '../lib/supabase';

interface AuthScreenProps {
  onEnterDemoPreview: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onEnterDemoPreview }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!supabase) {
      setErrorMsg('Sign-in service is not configured for this workspace.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#F7F7F7] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[400px] bg-[#FFFFFF] border border-[#E5E5E5] rounded-2xl shadow-[0_18px_40px_-18px_rgba(17,17,17,0.14)] overflow-hidden animate-card-in">
        {/* Sharp Brand Accent Line */}
        <div className="h-1 bg-[#D92332] w-full" />

        <div className="p-6 sm:p-8 space-y-6">
          {/* Brand Header */}
          <div className="flex flex-col items-center text-center space-y-2.5">
            <GridSightSymbol size={48} theme="light" activePulse />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-[#111111]">
                GridSight <span className="text-[#D92332]">AI</span>
              </h1>
              <p className="text-xs text-[#707070] mt-0.5">
                Ethiopian Electric Utility · Admin & Engineer Sign In
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="bg-[#FDF2F2] border border-[#D92332] text-[#B91C2B] rounded-lg px-3.5 py-2.5 text-xs font-medium animate-enter">
              {errorMsg}
            </div>
          )}

          {/* Clean Single-Page Sign In Form */}
          <form onSubmit={handleSignIn} className="space-y-4">
            <div>
              <label htmlFor="auth-email" className="text-xs font-bold text-[#111111] block mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@eeu.gov.et"
                  required
                  autoComplete="email"
                  className="w-full bg-[#FFFFFF] border border-[#E5E5E5] rounded-lg pl-9 pr-3 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111] transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="text-xs font-bold text-[#111111] block mb-1.5">
                Password
              </label>
              <div className="relative">
                <KeyRound className="h-4 w-4 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  required
                  minLength={6}
                  autoComplete="current-password"
                  className="w-full bg-[#FFFFFF] border border-[#E5E5E5] rounded-lg pl-9 pr-10 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#707070] hover:text-[#111111] transition-colors"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !supabaseConfig.configured}
              className="w-full bg-[#D92332] hover:bg-[#B91C2B] active:scale-[0.99] disabled:opacity-40 text-white font-semibold py-2.5 px-4 rounded-lg text-sm transition-all duration-150 flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>

          <div className="pt-4 border-t border-[#E5E5E5] space-y-2.5">
            {!supabaseConfig.configured && (
              <div className="flex items-center gap-2 text-[11px] font-semibold text-[#707070]">
                <AlertCircle className="h-3.5 w-3.5 text-[#D92332] shrink-0" />
                <span>Cloud authentication is not configured in this workspace</span>
              </div>
            )}
            <button
              type="button"
              onClick={onEnterDemoPreview}
              className="w-full bg-[#111111] hover:bg-[#191919] active:scale-[0.99] text-white font-semibold py-2.5 px-4 rounded-lg text-xs flex items-center justify-center gap-2 transition-all duration-150 whitespace-nowrap"
            >
              <span>Bypass Login · Open Test Workspace</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <p className="text-[11px] text-[#707070] text-center leading-relaxed">
              Test mode runs locally in an isolated sandbox — server data, keys, and live accounts remain protected.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
