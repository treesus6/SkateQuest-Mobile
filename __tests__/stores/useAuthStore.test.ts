/// <reference path="../../types/testEnvShims.d.ts" />
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { useAuthStore, webAuthRedirect } from '../../stores/useAuthStore';
import { supabase } from '../../lib/supabase';

type MockFn = { mockReturnValue: (...args: any[]) => any; mockResolvedValue: (...args: any[]) => any; mockRejectedValue: (...args: any[]) => any; mockImplementation: (...args: any[]) => any; mock: { calls: any[][] } };

// Access the mocked supabase auth methods
const mockSignUp = supabase.auth.signUp as unknown as MockFn;
const mockSignInWithPassword = supabase.auth.signInWithPassword as unknown as MockFn;
const mockSignOut = supabase.auth.signOut as unknown as MockFn;
const mockGetSession = supabase.auth.getSession as unknown as MockFn;
const mockOnAuthStateChange = supabase.auth.onAuthStateChange as unknown as MockFn;
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

function setMockWindowLocation(location?: { origin?: string; pathname?: string }) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: location ? { location } : undefined,
  });
}

function restoreWindow() {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'window');
  }
}

describe('useAuthStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    setMockWindowLocation();

    // Reset the store state before each test
    useAuthStore.setState({
      user: null,
      session: null,
      loading: true,
    });

    // Default mock for onAuthStateChange
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
  });

  afterEach(() => {
    restoreWindow();
    jest.useRealTimers();
  });

  describe('web auth redirects', () => {
    it('returns no redirect outside a browser context', () => {
      expect(webAuthRedirect('/callback')).toBeUndefined();
    });

    it('builds confirmation and recovery routes on the SkateQuest apex domain', () => {
      setMockWindowLocation({
        origin: 'https://skatequest.me',
        pathname: '/signup',
      });

      expect(webAuthRedirect('/callback')).toBe('https://skatequest.me/callback');
      expect(webAuthRedirect('reset-password')).toBe(
        'https://skatequest.me/reset-password'
      );
    });

    it('preserves the GitHub Pages project base without matching lookalike paths', () => {
      setMockWindowLocation({
        origin: 'https://treesus6.github.io',
        pathname: '/SkateQuest-Mobile/signup',
      });
      expect(webAuthRedirect('/callback')).toBe(
        'https://treesus6.github.io/SkateQuest-Mobile/callback'
      );

      setMockWindowLocation({
        origin: 'https://treesus6.github.io',
        pathname: '/SkateQuest-Mobile-old/signup',
      });
      expect(webAuthRedirect('/callback')).toBe('https://treesus6.github.io/callback');
    });

    it('rejects an opaque browser origin', () => {
      setMockWindowLocation({ origin: 'null', pathname: '/signup' });
      expect(webAuthRedirect('/callback')).toBeUndefined();
    });
  });

  describe('initial state', () => {
    it('should have null user and session with loading true', () => {
      const state = useAuthStore.getState();

      expect(state.user).toBeNull();
      expect(state.session).toBeNull();
      expect(state.loading).toBe(true);
    });
  });

  describe('initialize', () => {
    it('should set session and user from getSession when successful', async () => {
      const mockUser = { id: 'user-1', email: 'skater@test.com' };
      const mockSession = { user: mockUser, access_token: 'token-abc' };

      mockGetSession.mockResolvedValue({
        data: { session: mockSession },
      });

      const cleanup = useAuthStore.getState().initialize();

      // Wait for the promise to resolve
      await act(async () => {
        await Promise.resolve();
      });

      const state = useAuthStore.getState();
      expect(state.session).toEqual(mockSession);
      expect(state.user).toEqual(mockUser);
      expect(state.loading).toBe(false);

      // Cleanup should be a function
      expect(typeof cleanup).toBe('function');
    });

    it('should set loading to false when getSession returns no session', async () => {
      mockGetSession.mockResolvedValue({
        data: { session: null },
      });

      useAuthStore.getState().initialize();

      await act(async () => {
        await Promise.resolve();
      });

      const state = useAuthStore.getState();
      expect(state.user).toBeNull();
      expect(state.session).toBeNull();
      expect(state.loading).toBe(false);
    });

    it('should set loading to false when getSession fails', async () => {
      mockGetSession.mockRejectedValue(new Error('Network error'));

      useAuthStore.getState().initialize();

      await act(async () => {
        await Promise.resolve();
      });

      const state = useAuthStore.getState();
      expect(state.loading).toBe(false);
    });

    it('should set loading to false after 10 second timeout as fallback', async () => {
      // getSession never resolves
      mockGetSession.mockReturnValue(new Promise(() => {}));

      useAuthStore.getState().initialize();

      // Before timeout
      expect(useAuthStore.getState().loading).toBe(true);

      // Fast-forward 10 seconds
      act(() => {
        jest.advanceTimersByTime(10000);
      });

      expect(useAuthStore.getState().loading).toBe(false);
    });

    it('should subscribe to auth state changes', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      useAuthStore.getState().initialize();

      expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1);
      expect(typeof mockOnAuthStateChange.mock.calls[0][0]).toBe('function');
    });

    it('should update state when auth state changes', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: unknown) => void = () => {};
      mockOnAuthStateChange.mockImplementation(callback => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      useAuthStore.getState().initialize();

      const mockUser = { id: 'user-2', email: 'new@test.com' };
      const mockSession = { user: mockUser, access_token: 'new-token' };

      act(() => {
        authChangeCallback('SIGNED_IN', mockSession);
      });

      const state = useAuthStore.getState();
      expect(state.session).toEqual(mockSession);
      expect(state.user).toEqual(mockUser);
      expect(state.loading).toBe(false);
    });

    it('should set user to null when auth state change has no session', async () => {
      mockGetSession.mockResolvedValue({ data: { session: null } });

      let authChangeCallback: (event: string, session: unknown) => void = () => {};
      mockOnAuthStateChange.mockImplementation(callback => {
        authChangeCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      useAuthStore.getState().initialize();

      act(() => {
        authChangeCallback('SIGNED_OUT', null);
      });

      const state = useAuthStore.getState();
      expect(state.session).toBeNull();
      expect(state.user).toBeNull();
    });

    it('does not resurrect a signed-out account from a delayed startup session read', async () => {
      let resolveRead!: (value: unknown) => void;
      let onAuthChange!: (event: string, session: unknown) => void;
      mockGetSession.mockImplementation(
        () => new Promise(resolve => { resolveRead = resolve; })
      );
      mockOnAuthStateChange.mockImplementation(callback => {
        onAuthChange = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      const cleanup = useAuthStore.getState().initialize();
      act(() => onAuthChange('SIGNED_OUT', null));
      await act(async () => {
        resolveRead({ data: { session: { user: { id: 'old-user' }, access_token: 'old-token' } } });
        await Promise.resolve();
      });

      expect(useAuthStore.getState()).toEqual(expect.objectContaining({
        user: null, session: null, loading: false,
      }));
      cleanup();
    });

    it('does not replace a newly signed-in account with a stale startup account', async () => {
      let resolveRead!: (value: unknown) => void;
      let onAuthChange!: (event: string, session: unknown) => void;
      mockGetSession.mockImplementation(
        () => new Promise(resolve => { resolveRead = resolve; })
      );
      mockOnAuthStateChange.mockImplementation(callback => {
        onAuthChange = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      const cleanup = useAuthStore.getState().initialize();
      const newSession = { user: { id: 'new-user' }, access_token: 'new-token' };
      act(() => onAuthChange('SIGNED_IN', newSession));
      await act(async () => {
        resolveRead({ data: { session: { user: { id: 'old-user' }, access_token: 'old-token' } } });
        await Promise.resolve();
      });

      expect(useAuthStore.getState().user?.id).toBe('new-user');
      expect(useAuthStore.getState().session).toEqual(newSession);
      cleanup();
    });

    it('ignores a delayed startup read and auth event after initialize cleanup', async () => {
      let resolveRead!: (value: unknown) => void;
      let onAuthChange!: (event: string, session: unknown) => void;
      mockGetSession.mockImplementation(
        () => new Promise(resolve => { resolveRead = resolve; })
      );
      mockOnAuthStateChange.mockImplementation(callback => {
        onAuthChange = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      });

      const cleanup = useAuthStore.getState().initialize();
      cleanup();
      act(() => onAuthChange('SIGNED_IN', { user: { id: 'late-user' } }));
      await act(async () => {
        resolveRead({ data: { session: { user: { id: 'late-user' } } } });
        await Promise.resolve();
      });

      expect(useAuthStore.getState()).toEqual(expect.objectContaining({
        user: null, session: null, loading: true,
      }));
    });

    it('should unsubscribe and clear timeout on cleanup', async () => {
      const mockUnsubscribe = jest.fn();
      mockGetSession.mockResolvedValue({ data: { session: null } });
      mockOnAuthStateChange.mockReturnValue({
        data: { subscription: { unsubscribe: mockUnsubscribe } },
      });

      const cleanup = useAuthStore.getState().initialize();
      cleanup();

      expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('signUp', () => {
    it('should call supabase signUp with email and password', async () => {
      mockSignUp.mockResolvedValue({ error: null });

      const result = await useAuthStore.getState().signUp('newuser@test.com', 'password123');

      expect(mockSignUp).toHaveBeenCalledWith({
        email: 'newuser@test.com',
        password: 'password123',
      });
      expect(result.error).toBeNull();
    });

    it('should send the SkateQuest web confirmation redirect when a browser origin exists', async () => {
      setMockWindowLocation({
        origin: 'https://skatequest.me',
        pathname: '/signup',
      });
      mockSignUp.mockResolvedValue({ error: null });

      await useAuthStore.getState().signUp('web@test.com', 'password123');

      expect(mockSignUp).toHaveBeenCalledWith({
        email: 'web@test.com',
        password: 'password123',
        options: { emailRedirectTo: 'https://skatequest.me/callback' },
      });
    });

    it('should return the error when signUp fails', async () => {
      const mockError = { message: 'Email already registered' };
      mockSignUp.mockResolvedValue({ error: mockError });

      const result = await useAuthStore.getState().signUp('existing@test.com', 'password123');

      expect(result.error).toEqual(mockError);
    });
  });

  describe('signIn', () => {
    it('should call supabase signInWithPassword with email and password', async () => {
      mockSignInWithPassword.mockResolvedValue({ error: null });

      const result = await useAuthStore.getState().signIn('skater@test.com', 'password123');

      expect(mockSignInWithPassword).toHaveBeenCalledWith({
        email: 'skater@test.com',
        password: 'password123',
      });
      expect(result.error).toBeNull();
    });

    it('should return the error when signIn fails with invalid credentials', async () => {
      const mockError = { message: 'Invalid login credentials' };
      mockSignInWithPassword.mockResolvedValue({ error: mockError });

      const result = await useAuthStore.getState().signIn('wrong@test.com', 'badpassword');

      expect(result.error).toEqual(mockError);
    });
  });

  describe('signOut', () => {
    it('should call supabase signOut', async () => {
      mockSignOut.mockResolvedValue({ error: null });

      await useAuthStore.getState().signOut();

      expect(mockSignOut).toHaveBeenCalledTimes(1);
    });
  });

  describe('resetPassword', () => {
    it('should call supabase resetPasswordForEmail with the provided email', async () => {
      // The mock for resetPasswordForEmail is not set up in jest.setup.js,
      // so we need to add it here
      (supabase.auth as unknown as { resetPasswordForEmail: jest.Mock }).resetPasswordForEmail = jest.fn().mockResolvedValue({ error: null });

      const result = await useAuthStore.getState().resetPassword('forgot@test.com');

      expect((supabase.auth as unknown as { resetPasswordForEmail: jest.Mock }).resetPasswordForEmail).toHaveBeenCalledWith('forgot@test.com');
      expect(result.error).toBeNull();
    });

    it('should send the SkateQuest web recovery redirect when a browser origin exists', async () => {
      setMockWindowLocation({
        origin: 'https://skatequest.me',
        pathname: '/forgot-password',
      });
      const mockResetPassword = jest.fn().mockResolvedValue({ error: null });
      (supabase.auth as unknown as { resetPasswordForEmail: jest.Mock }).resetPasswordForEmail =
        mockResetPassword;

      await useAuthStore.getState().resetPassword('forgot@test.com');

      expect(mockResetPassword).toHaveBeenCalledWith('forgot@test.com', {
        redirectTo: 'https://skatequest.me/reset-password',
      });
    });

    it('should return the error when resetPassword fails', async () => {
      const mockError = { message: 'User not found' };
      (supabase.auth as unknown as { resetPasswordForEmail: jest.Mock }).resetPasswordForEmail = jest
        .fn()
        .mockResolvedValue({ error: mockError });

      const result = await useAuthStore.getState().resetPassword('unknown@test.com');

      expect(result.error).toEqual(mockError);
    });
  });
});

it('clears the notification cache synchronously when auth changes or signs out', () => {
  const {useNotificationStore} = require('../../stores/useNotificationStore');
  useAuthStore.setState({user: {id:'first'} as any});
  useNotificationStore.getState().addNotification({id:'private',user_id:'first',title:'Private',type:'system',read:false,created_at:'2026-01-01'});
  expect(useNotificationStore.getState().unreadCount).toBe(1);
  useAuthStore.setState({user: {id:'second'} as any});
  expect(useNotificationStore.getState()).toMatchObject({accountId:'second',notifications:[],unreadCount:0});
  useAuthStore.setState({user:null});
  expect(useNotificationStore.getState()).toMatchObject({accountId:null,notifications:[],unreadCount:0});
});
