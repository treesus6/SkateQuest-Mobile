import { create } from 'zustand';
import { Session, User } from '@supabase/supabase-js';
import * as Sentry from '@sentry/react-native';
import { analytics, SkateEvents } from '../lib/analytics';
import { supabase } from '../lib/supabase';
import { applyPendingReferralCode } from '../lib/pendingReferral';
import { useNotificationStore } from './useNotificationStore';

interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  initialize: () => () => void;
  signUp: (email: string, password: string) => Promise<{ error: any; userId: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<{ error: any }>;
  resetPassword: (email: string) => Promise<{ error: any }>;
}

export function webAuthRedirect(path: string): string | undefined {
  if (typeof window === 'undefined' || !window.location) return undefined;

  const origin = window.location.origin;
  const pathname = window.location.pathname || '';
  if (!origin || origin === 'null') return undefined;

  const isProjectPath =
    pathname === '/SkateQuest-Mobile' || pathname.startsWith('/SkateQuest-Mobile/');
  const projectBase = isProjectPath ? '/SkateQuest-Mobile' : '';
  const redirectPath = path.startsWith('/') ? path : `/${path}`;
  return `${origin}${projectBase}${redirectPath}`;
}

function passwordRecoveryRedirect(): string | undefined {
  return webAuthRedirect('/reset-password');
}

function signupConfirmationRedirect(): string | undefined {
  return webAuthRedirect('/callback');
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  session: null,
  loading: true,

  initialize: () => {
    // getSession and onAuthStateChange can finish in either order. A delayed
    // startup read must never restore an account after SIGNED_OUT or replace
    // a newer account's session after SIGNED_IN.
    let disposed = false;
    let authEventSeen = false;
    const timeout = setTimeout(() => {
      if (!disposed) set({ loading: false });
    }, 10000);

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        clearTimeout(timeout);
        if (disposed || authEventSeen) return;
        set({
          session,
          user: session?.user ?? null,
          loading: false,
        });
        if (session?.user?.id) {
          void applyPendingReferralCode(session.user.id);
        }
      })
      .catch((error) => {
        clearTimeout(timeout);
        if (disposed || authEventSeen) return;
        console.error('Supabase session error:', error);
        set({ loading: false });
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (disposed) return;
      authEventSeen = true;
      clearTimeout(timeout);
      set({
        session,
        user: session?.user ?? null,
        loading: false,
      });

      if (session?.user) {
        void applyPendingReferralCode(session.user.id);
        Sentry.setUser({
          id: session.user.id,
          email: session.user.email,
        });
        analytics.identify(session.user.id, {
          email: session.user.email,
        });
        SkateEvents.signedIn();
        Sentry.addBreadcrumb({
          category: 'auth',
          message: 'User logged in',
          level: 'info',
        });
      } else {
        Sentry.setUser(null);
        analytics.reset();
        SkateEvents.signedOut();
        Sentry.addBreadcrumb({
          category: 'auth',
          message: 'User logged out',
          level: 'info',
        });
      }
    });

    return () => {
      disposed = true;
      clearTimeout(timeout);
      subscription.unsubscribe();
    };
  },

  signUp: async (email: string, password: string) => {
    const emailRedirectTo = signupConfirmationRedirect();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
    });
    return { error, userId: data?.user?.id ?? null };
  },

  signIn: async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  },

  signOut: async () => {
    await supabase.auth.signOut();
  },

  deleteAccount: async () => {
    try {
      const { error } = await supabase.functions.invoke('delete-account', {
        method: 'POST',
      });
      if (error) return { error };

      await supabase.auth.signOut().catch(() => undefined);
      set({ user: null, session: null, loading: false });
      Sentry.setUser(null);
      analytics.reset();
      return { error: null };
    } catch (error) {
      return { error };
    }
  },

  resetPassword: async (email: string) => {
    const redirectTo = passwordRecoveryRedirect();
    const { error } = redirectTo
      ? await supabase.auth.resetPasswordForEmail(email, { redirectTo })
      : await supabase.auth.resetPasswordForEmail(email);
    return { error };
  },
}));

// Clear private notification state synchronously on account transitions, including logout.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) {
    useNotificationStore.getState().setAccount(state.user?.id ?? null);
  }
});
